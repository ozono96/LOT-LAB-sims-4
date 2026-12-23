/* ==========================================================
   EA-AUTO-UPDATER.JS — Actualizador autónomo EA Store -> Web
   Funciona en GitHub Actions (sin PC ni CMS) y en local.
   ========================================================== */
"use strict";

const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");

const ROOT_DEFAULT = path.resolve(__dirname, "..", "..", "Web");

const CATEGORIAS_EA_PACKS = [
  { slug: "expansion-packs", tipo: "Expansión", carpeta: "expansiones", prefijo: "EP" },
  { slug: "game-packs", tipo: "Contenido", carpeta: "contenido", prefijo: "GP" },
  { slug: "stuff-packs", tipo: "Accesorios", carpeta: "accesorios", prefijo: "SP" },
  { slug: "kits", tipo: "Kits", carpeta: "kits", prefijo: "TK" }
];

function carpetaPorTipoPack(tipo) {
  const t = String(tipo || "").toLowerCase();
  if (t.includes("expan")) return "expansiones";
  if (t.includes("contenid")) return "contenido";
  if (t.includes("accesori")) return "accesorios";
  if (t.includes("kit")) return "kits";
  if (t.includes("base")) return "base";
  if (t.includes("gratuit")) return "gratuitos";
  return "otros";
}

function normalizarClave(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/los\s+sims\s*[™®]?\s*4[:\s-]*/gi, "")
    .replace(/the\s+sims\s*[™®]?\s*4[:\s-]*/gi, "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function slugifyId(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function esErrorReintentableEA(err) {
  const msg = String(err?.message || err || "");
  return /Timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|EPIPE|socket hang up|HTTP (429|5\d\d)/i.test(msg);
}

async function ejecutarConReintentosEA(fn, opciones = {}) {
  const maxIntentos = Math.max(1, Number(opciones.maxIntentos) || 3);
  const baseEsperaMs = Math.max(0, Number(opciones.baseEsperaMs ?? 500));
  let ultimoErr = null;
  for (let intento = 1; intento <= maxIntentos; intento++) {
    try {
      return await fn(intento);
    } catch (err) {
      ultimoErr = err;
      if (intento >= maxIntentos || !esErrorReintentableEA(err)) {
        throw err;
      }
      if (baseEsperaMs > 0) {
        await new Promise(r => setTimeout(r, baseEsperaMs * intento));
      }
    }
  }
  throw ultimoErr;
}

function fetchTexto(url, timeoutMs = 15000, redirects = 4) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-ES,es;q=0.9"
      },
      timeout: timeoutMs
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const nextUrl = res.headers.location.startsWith("http")
          ? res.headers.location
          : new URL(res.headers.location, url).toString();
        return fetchTexto(nextUrl, timeoutMs, redirects - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} en ${url}`));
      }
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => resolve(data));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error(`Timeout en ${url}`)); });
  });
}

function fetchBuffer(url, timeoutMs = 20000, redirects = 4) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "image/webp,image/png,image/jpeg,image/*,*/*;q=0.8"
      },
      timeout: timeoutMs
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        const nextUrl = res.headers.location.startsWith("http")
          ? res.headers.location
          : new URL(res.headers.location, url).toString();
        return fetchBuffer(nextUrl, timeoutMs, redirects - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} descargando imagen`));
      }
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Timeout descargando imagen")); });
  });
}

function esImagenValidaBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 1000) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return "png";
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return "jpg";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

function decodificarRSC(html) {
  if (!html) return "";
  return String(html)
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function extraerObjetoJsonBalanceado(texto, posInicio) {
  const start = texto.lastIndexOf("{", posInicio);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < Math.min(texto.length, start + 25000); i++) {
    const ch = texto[i];
    if (ch === '"' && texto[i - 1] !== "\\") {
      inString = !inString;
    } else if (!inString) {
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(texto.substring(start, i + 1));
          } catch (_) {
            return null;
          }
        }
      }
    }
  }
  return null;
}

function parseIntMoola(val) {
  if (val === null || val === undefined || String(val).includes("$undefined")) return null;
  if (typeof val === "number" && !isNaN(val)) return Math.round(val);
  const cleaned = String(val).replace(/[.,](?=\d{3}(?:\D|$))/g, "");
  const m = cleaned.match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

function extraerPrecioEuroPI(piObj) {
  if (!piObj || typeof piObj !== "object") return null;
  const parseEur = (v) => {
    if (v === null || v === undefined || String(v).includes("$undefined")) return null;
    if (typeof v === "number" && !isNaN(v)) return Math.round(v * 100) / 100;
    const s = String(v).replace(",", ".").replace(/[^0-9.]/g, "");
    const n = parseFloat(s);
    return isNaN(n) ? null : Math.round(n * 100) / 100;
  };
  const actual = parseEur(piObj.amount !== undefined ? piObj.amount : piObj.displayPrice);
  const orig = parseEur(piObj.originalAmount !== undefined ? piObj.originalAmount : piObj.originalDisplayPrice);
  if (actual === null) return null;
  const hasPromo = orig !== null && actual >= 0 && actual < orig;
  const normal = hasPromo ? orig : actual;
  const promo = hasPromo ? actual : null;
  const pct = hasPromo ? Math.round(((normal - promo) / normal) * 100) : 0;
  return { precioNormal: normal, precioPromocional: promo, descuentoPorcentaje: pct };
}

function extraerDatosDeFichaTradicionalRSC(rsc, url = "") {
  let descripcionLarga = "";
  const chunksMapa = mapearChunksRSC(rsc);
  const pdpMatch = rsc.match(/PdpDetailsSection_details-content[^}]*"description":"([^"]+)"/);
  if (pdpMatch) {
    descripcionLarga = pdpMatch[1];
  } else {
    const matches = [...rsc.matchAll(/"description":"([^"]+)"/g)];
    for (const m of matches) {
      const txt = m[1];
      if (txt.length > 80 && !txt.startsWith("SIMS-D2C_") && !txt.startsWith("PDP_") && !txt.includes("LANDING-PAGE")) {
        descripcionLarga = txt;
        break;
      }
    }
  }
  if (descripcionLarga.startsWith("$") && chunksMapa.has(descripcionLarga.toLowerCase())) {
    descripcionLarga = chunksMapa.get(descripcionLarga.toLowerCase());
  }
  if (descripcionLarga) {
    descripcionLarga = descripcionLarga.replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
  }

  // Solo extraer el carrusel propio del producto ("componentName":"screenshots-and-videos"),
  // evitando los carruseles globales de la landing y recomendaciones de Market Packs (/bundle/).
  const capturas = [];
  let idxMedia = 0;
  while ((idxMedia = rsc.indexOf('"media":', idxMedia + 1)) !== -1) {
    const endArr = rsc.indexOf("]", idxMedia);
    if (endArr === -1) continue;
    const mediaChunk = rsc.substring(idxMedia, endArr + 1);
    if (!mediaChunk.includes('"screenshots-and-videos"')) continue;

    let pos = 0;
    while ((pos = mediaChunk.indexOf("{", pos)) !== -1) {
      const itemObj = extraerObjetoJsonBalanceado(mediaChunk, pos + 1);
      if (itemObj && itemObj.src && typeof itemObj.src === "string") {
        const esScreenshot = itemObj.type === "Screenshot" || itemObj.impressionProps?.cmsType === "Screenshot";
        const u = itemObj.src;
        if (esScreenshot && u.startsWith("https://") && !u.includes("/bundle/") && !u.includes("i.ytimg.com") && !capturas.includes(u)) {
          capturas.push(u);
        }
      }
      pos += 1;
    }
    if (capturas.length > 0) break;
  }

  return { descripcionLarga, capturasRemotas: capturas, url };
}

async function consultarFichaPackTradicionalEA(slug, fetchTextoFn = fetchTexto) {
  const url = `https://www.ea.com/es/games/the-sims/the-sims-4/buy/addon/${encodeURIComponent(slug)}`;
  try {
    const html = await fetchTextoFn(url);
    const rsc = decodificarRSC(html);
    const datos = extraerDatosDeFichaTradicionalRSC(rsc, url);
    return { ok: true, ...datos };
  } catch (err) {
    return { ok: false, url, error: err.message };
  }
}

function resolverCodigoPackTradicional(pack, packsList, eaPack = {}) {
  if (pack.codigo) return { codigo: pack.codigo, colision: false };
  const slug = String(pack.slugEA || eaPack.slug || "");
  const mSlug = slug.match(/-(ep|gp|sp|tk|fp|bg)(\d{1,3})$/i);
  const catConf = CATEGORIAS_EA_PACKS.find(c => c.tipo === (pack.tipo || eaPack.tipo));
  const prefijo = mSlug ? mSlug[1].toUpperCase() : (catConf ? catConf.prefijo : "PK");

  let cand = "";
  if (mSlug) {
    cand = `${prefijo}${mSlug[2].padStart(2, "0")}`;
  } else {
    let maxN = 0;
    for (const p of (packsList || [])) {
      const m = String(p.codigo || "").match(new RegExp(`^${prefijo}(\\d+)$`, "i"));
      if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
    }
    cand = `${prefijo}${String(maxN + 1).padStart(2, "0")}`;
  }

  const col = (packsList || []).find(o => o !== pack && String(o.codigo || "").toUpperCase() === cand.toUpperCase());
  if (col) {
    return { codigo: cand, colision: true, conPackId: col.id };
  }
  return { codigo: cand, colision: false };
}

function resolverVinculacionAutomaticaPack(pack, packsList, eaPack = {}, dbPacks = []) {
  if (!pack || !pack.id) return { vinculado: false, motivo: "id_invalido" };
  if (!pack.enlaceFuente && (eaPack.urlFicha || pack.slugEA)) {
    pack.enlaceFuente = eaPack.urlFicha || `https://www.ea.com/es/games/the-sims/the-sims-4/buy/addon/${encodeURIComponent(pack.slugEA)}`;
  }

  const resCod = resolverCodigoPackTradicional(pack, packsList, eaPack);
  if (resCod.colision) {
    pack.estadoVinculacion = "pendiente";
    pack.conflictoVinculacion = {
      motivo: "colision_codigo",
      codigoCandidato: resCod.codigo,
      conItemId: resCod.conPackId,
      detectadoEn: new Date().toISOString()
    };
    return { vinculado: false, motivo: "colision_codigo", codigoCandidato: resCod.codigo };
  }
  if (!pack.codigo) pack.codigo = resCod.codigo;

  if (!pack.lotlab && Array.isArray(dbPacks) && dbPacks.length > 0) {
    const nk = normalizarClave(pack.nombreCorto || pack.nombreOficial);
    const matchDb = dbPacks.find(d =>
      (d.code && String(d.code).toUpperCase() === String(pack.codigo).toUpperCase())
      || (nk && normalizarClave(d.name || d.nombre) === nk)
    );
    if (matchDb) {
      pack.lotlab = {
        nombre: matchDb.name || matchDb.nombre || pack.nombreCorto,
        codigo: matchDb.code || pack.codigo,
        tipo: matchDb.tipo || pack.tipo,
        tieneSolares: Boolean(matchDb.tieneSolares || (matchDb.totalSolares > 0)),
        totalSolares: Number(matchDb.totalSolares || 0),
        confianza: 100
      };
    }
  }

  if (pack.codigo && pack.enlaceFuente) {
    delete pack.conflictoVinculacion;
    pack.estadoVinculacion = "vinculado";
    return { vinculado: true, codigo: pack.codigo };
  }
  pack.estadoVinculacion = "pendiente";
  return { vinculado: false, motivo: "datos_incompletos" };
}

function mapearChunksRSC(rsc) {
  const mapa = new Map();
  const re = /(?:^|\n)([0-9a-f]+):T[0-9a-f]+,/gi;
  let m;
  const entradas = [];
  while ((m = re.exec(rsc)) !== null) {
    entradas.push({ id: m[1].toLowerCase(), idx: m.index + m[0].length });
  }
  for (let i = 0; i < entradas.length; i++) {
    const start = entradas[i].idx;
    const end = i + 1 < entradas.length ? rsc.lastIndexOf("\n", entradas[i + 1].idx) : rsc.length;
    if (end > start) {
      mapa.set(`$${entradas[i].id}`, rsc.slice(start, end).trim());
    }
  }
  return mapa;
}

function extraerBundleIdDeUrl(url) {
  const m = String(url || "").match(/\/bundle\/(\d+)\//i);
  return m ? m[1] : null;
}

function clasificarTipoContenidoMarketplace({ titulo = "", descripcion = "", descripcionLarga = "", caracteristicas = [] } = {}) {
  const fuentePrincipal = [descripcionLarga, descripcion, Array.isArray(caracteristicas) ? caracteristicas.join(" ") : ""]
    .filter(Boolean)
    .join(" ")
    .trim();
  const baseTexto = (fuentePrincipal || String(titulo || "")).toLowerCase();
  if (!baseTexto.trim()) return "";

  const casRegex = /\b(prendas?|guardarropa|vestuario|peinados?|cabello|pelo|maquillaje|labial|pesta[ñn]as|u[ñn]as|manicura|calzado|zapatos?|tacones|botas|zapatillas|pendientes|collares?|pulseras?|anillos?|gafas|ropa|camiseta|pantal[oó]n|falda|vestido|traje|atuendo|jers[eé]is?|jersey|rebeca|sudadera|trenz[ao]s?|coletas?|sombrero|crear un sim|cas|tejidos? transpirables|deportivos?|accesorios?\s+(?:de\s+(?:vestir|moda)|para\s+(?:tus\s+)?sims|cas))\b/gi;
  const buildRegex = /\b(muebles?|mobiliario|decoraci[oó]n|sillas?|sof[aá]s?|mesas?|camas?|l[aá]mparas?|alfombras?|papel pintado|suelos?|paredes?|estanter[ií]as?|cocinas?|ba[ñn]os?|aseos?|dormitorios?|sal[oó]n|comedor|oficina|chimenea|jarr[oó]n|velas?|macetas?|plantas?|cuadros?|art[ií]culos?\s+de\s+hogar|porche|patio|modo construir(?:\s*\/\s*comprar)?)\b/gi;

  const contarUnicos = (regex, txt) => {
    const matches = txt.match(regex) || [];
    return new Set(matches.map(m => m.toLowerCase().trim())).size;
  };

  const casCount = contarUnicos(casRegex, baseTexto);
  const buildCount = contarUnicos(buildRegex, baseTexto);
  const casExplicito = /\b(crear un sim|cas)\b/i.test(baseTexto);
  const buildExplicito = /\b(modo construir(?:\s*\/\s*comprar)?|construir y comprar)\b/i.test(baseTexto);

  if ((casExplicito && buildExplicito) || (casCount >= 2 && buildCount >= 2)) return "ambos";
  if (casCount > 0 && buildCount === 0) return "cas";
  if (buildCount > 0 && casCount === 0) return "construir_comprar";
  if (casCount > 0 && buildCount > 0) {
    if (casCount > buildCount) return "cas";
    if (buildCount > casCount) return "construir_comprar";
  }
  return "";
}

function extraerDatosDeFichaMarketRSC(rsc, url = "", targetOfferId = "") {
  let descripcionLarga = "";
  const chunksMapa = mapearChunksRSC(rsc);
  const pdpMatch = rsc.match(/PdpDetailsSection_details-content[^}]*"description":"([^"]+)"/);
  if (pdpMatch) {
    descripcionLarga = pdpMatch[1];
  } else {
    const matches = [...rsc.matchAll(/"description":"([^"]+)"/g)];
    for (const m of matches) {
      const txt = m[1];
      if (txt.length > 80 && !txt.startsWith("SIMS-D2C_") && !txt.startsWith("PDP_") && !txt.includes("LANDING-PAGE")) {
        descripcionLarga = txt;
        break;
      }
    }
  }
  if (descripcionLarga.startsWith("$") && chunksMapa.has(descripcionLarga.toLowerCase())) {
    descripcionLarga = chunksMapa.get(descripcionLarga.toLowerCase());
  }
  if (descripcionLarga) {
    descripcionLarga = descripcionLarga.replace(/\\n/g, "\n").replace(/\\"/g, '"').trim();
  }

  const bundleImgs = [];
  let idxMedia = 0;
  while ((idxMedia = rsc.indexOf('"media":', idxMedia + 1)) !== -1) {
    const endArr = rsc.indexOf("]", idxMedia);
    if (endArr === -1) continue;
    const mediaChunk = rsc.substring(idxMedia, endArr + 1);
    if (mediaChunk.includes("sims4cdn.ea.com/media/bundle/")) {
      const srcRegex = /"src":"(https:\/\/sims4cdn\.ea\.com\/media\/bundle\/[^"]+)"/g;
      let sm;
      while ((sm = srcRegex.exec(mediaChunk)) !== null) {
        const u = sm[1];
        if (!bundleImgs.includes(u) && !u.includes("portrait_image") && !u.includes("web_thumbnails")) {
          bundleImgs.push(u);
        }
      }
      if (bundleImgs.length > 0) break;
    }
  }

  if (bundleImgs.length === 0) {
    const imgMatches = [...rsc.matchAll(/https:\/\/sims4cdn\.ea\.com\/media\/bundle\/\d+\/[a-f0-9-]+\/[^"'\s\\]+\.(?:png|jpg|jpeg|webp)/g)];
    for (const m of imgMatches) {
      const u = m[0];
      if (!bundleImgs.includes(u) && !u.includes("portrait_image") && !u.includes("web_thumbnails")) {
        bundleImgs.push(u);
      }
    }
  }

  const bundleId = bundleImgs.map(extraerBundleIdDeUrl).find(Boolean)
    || extraerBundleIdDeUrl(rsc)
    || null;

  // Extraer precio normal y promocional en Moolas de la ficha individual (OfferForVirtualCurrency)
  let precioNormal = null;
  let precioPromocional = null;
  let descuentoPorcentaje = 0;
  let tienePrecioOficial = false;
  const targetNorm = String(targetOfferId || "").trim().toLowerCase();
  const slugUrl = decodeURIComponent(String(url || "").split("?")[0].replace(/\/+$/, "").split("/").pop() || "").trim().toLowerCase();
  const prodsFicha = extraerMarketPacksDeRSC(rsc);
  const prodMatch = prodsFicha.find(p => {
    const oid = String(p.offerId || "").trim().toLowerCase();
    return (targetNorm && oid === targetNorm) || (slugUrl && oid === slugUrl);
  }) || (prodsFicha.length === 1 ? prodsFicha[0] : null);

  if (prodMatch && typeof prodMatch.precioNormal === "number") {
    tienePrecioOficial = true;
    precioNormal = prodMatch.precioNormal;
    precioPromocional = typeof prodMatch.precioPromocional === "number" ? prodMatch.precioPromocional : null;
    descuentoPorcentaje = prodMatch.descuentoPorcentaje || 0;
  }

  return {
    descripcionLarga,
    imagenesBundle: bundleImgs,
    bundleId,
    url,
    tienePrecioOficial,
    precioNormal,
    precioPromocional,
    descuentoPorcentaje
  };
}

async function consultarFichaMakerPackEAStandalone(offerId, fetchTextoFn = null) {
  const url = `https://www.ea.com/es/games/the-sims/the-sims-4/buy/maker-packs/${encodeURIComponent(offerId)}`;
  const fnFetch = typeof fetchTextoFn === "function"
    ? fetchTextoFn
    : (u) => ejecutarConReintentosEA(() => fetchTexto(u));
  try {
    const html = await fnFetch(url);
    const rsc = decodificarRSC(html);
    const datos = extraerDatosDeFichaMarketRSC(rsc, url, offerId);
    return { ok: true, ...datos };
  } catch (err) {
    return { ok: false, url, error: err.message };
  }
}

function resolverVinculacionAutomaticaMarket(item, listaItems, eaM = {}) {
  if (!item || !item.id || !item.offerId) {
    if (item) item.estadoVinculacion = "pendiente";
    return { vinculado: false, motivo: "identificador_incompleto" };
  }
  const bundleId = item.bundleId
    || eaM.bundleId
    || extraerBundleIdDeUrl(item.fuentePortada || eaM.fuentePortada || "")
    || null;
  if (bundleId && !item.bundleId) item.bundleId = bundleId;

  const enlaceFuente = (item.enlaceFuente && String(item.enlaceFuente).trim())
    || (eaM.enlaceFuente && String(eaM.enlaceFuente).trim())
    || `https://www.ea.com/es/games/the-sims/the-sims-4/buy/maker-packs/${encodeURIComponent(item.offerId)}`;
  item.enlaceFuente = enlaceFuente;
  if (!item.fuenteOficial) item.fuenteOficial = "Electronic Arts — EA Store Maker Packs";
  if (!item.confianza) item.confianza = "verificada";
  if (!item.nombreEn) item.nombreEn = String(item.offerId).replace(/_/g, " ");
  if (!item.clasificacionEA || item.clasificacionEA === "Marketplace") {
    item.clasificacionEA = "The Sims 4 Marketplace / Maker Pack";
  }
  if (!item.clasificacionLotLab) item.clasificacionLotLab = "Maker Pack";
  if (!item.tipo || item.tipo === "Market Pack") item.tipo = "Maker Pack";

  if (!item.codigo || !item.idPersonalizado) {
    const cand = bundleId
      ? `MP-${bundleId}`
      : `MP-${slugifyId(item.offerId).toUpperCase()}`;
    const colision = (listaItems || []).find(o => o !== item && (o.codigo === cand || o.idPersonalizado === cand));
    if (colision) {
      item.estadoVinculacion = "pendiente";
      item.conflictoVinculacion = {
        motivo: "colision_codigo",
        codigoCandidato: cand,
        conItemId: colision.id,
        detectadoEn: new Date().toISOString()
      };
      return { vinculado: false, motivo: "colision_codigo", codigoCandidato: cand };
    }
    if (!item.codigo) item.codigo = cand;
    if (!item.idPersonalizado) item.idPersonalizado = cand;
  }

  delete item.conflictoVinculacion;
  item.estadoVinculacion = "vinculado";
  return { vinculado: true, codigo: item.codigo };
}

function extraerMarketPacksDeRSC(rsc) {
  const prods = [];
  const seen = new Set();
  let idx = 0;
  const marker = '"type":"OfferForVirtualCurrency"';
  while ((idx = rsc.indexOf(marker, idx)) !== -1) {
    const obj = extraerObjetoJsonBalanceado(rsc, idx);
    if (obj && (obj.offerId || obj.slug) && obj.creator) {
      const offerId = String(obj.offerId || obj.slug).trim();
      const key = offerId.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        const pi = obj.nonSubscriberPricingInfo || obj.priceInfo || {};
        const actual = parseIntMoola(pi.amount !== undefined ? pi.amount : pi.displayPrice);
        const orig = parseIntMoola(pi.originalAmount !== undefined ? pi.originalAmount : pi.originalDisplayPrice);
        const hasPromo = orig !== null && actual !== null && actual >= 0 && actual < orig;
        const precioNormal = hasPromo ? orig : actual;
        const precioPromocional = hasPromo ? actual : null;
        const pct = hasPromo ? Math.round(((precioNormal - precioPromocional) / precioNormal) * 100) : 0;
        const imgUrl = (obj.keyArtTallImage && !String(obj.keyArtTallImage).includes("$undefined"))
          ? obj.keyArtTallImage
          : ((obj.keyArtWideImage && !String(obj.keyArtWideImage).includes("$undefined")) ? obj.keyArtWideImage : "");
        prods.push({
          offerId,
          bundleId: extraerBundleIdDeUrl(imgUrl),
          tituloOficial: String(obj.title || offerId).trim(),
          creador: String(obj.creator || "").trim(),
          fechaLanzamiento: obj.releaseDate ? String(obj.releaseDate).substring(0, 10) : "",
          precioNormal,
          precioPromocional,
          descuentoPorcentaje: pct,
          descripcion: (obj.description && !String(obj.description).startsWith("$")) ? String(obj.description).trim() : "",
          fuentePortada: imgUrl,
          enlaceFuente: `https://www.ea.com/es/games/the-sims/the-sims-4/buy/maker-packs/${encodeURIComponent(offerId)}`
        });
      }
    }
    idx += marker.length;
  }
  return prods;
}

async function consultarMarketPacksOficialEAStandalone(fetchTextoFn = null) {
  const todos = [];
  const seen = new Set();
  const errores = [];
  const fnFetch = typeof fetchTextoFn === "function"
    ? fetchTextoFn
    : (u) => ejecutarConReintentosEA(() => fetchTexto(u));
  for (const pageNum of [1, 2, 3]) {
    const url = `https://www.ea.com/es/games/the-sims/the-sims-4/store/categories/maker-packs?page=${pageNum}`;
    try {
      const html = await fnFetch(url);
      const rsc = decodificarRSC(html);
      for (const p of extraerMarketPacksDeRSC(rsc)) {
        const k = p.offerId.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          todos.push(p);
        }
      }
    } catch (err) {
      errores.push(`maker-packs p${pageNum}: ${err.message}`);
    }
  }
  return { items: todos, errores };
}

function extraerPacksTradicionalesDeRSC(rsc, tipoDefecto) {
  const res = [];
  const seen = new Set();
  let idx = 0;
  const marker = '"slug":"';
  while ((idx = rsc.indexOf(marker, idx)) !== -1) {
    const obj = extraerObjetoJsonBalanceado(rsc, idx);
    if (obj && obj.slug && obj.title && (obj.nonSubscriberPricingInfo || obj.priceInfo || obj.keyArtTallImage)) {
      const slug = String(obj.slug).trim();
      const key = slug.toLowerCase();
      if (!seen.has(key) && !String(obj.type || "").includes("VirtualCurrency")) {
        seen.add(key);
        const pi = obj.nonSubscriberPricingInfo || obj.priceInfo || null;
        const pInfo = extraerPrecioEuroPI(pi);
        const portada = (obj.keyArtTallImage && !String(obj.keyArtTallImage).includes("$undefined"))
          ? obj.keyArtTallImage
          : ((obj.keyArtWideImage && !String(obj.keyArtWideImage).includes("$undefined")) ? obj.keyArtWideImage : "");
        const desc = (obj.description && !String(obj.description).startsWith("$")) ? String(obj.description).trim() : "";
        res.push({
          slug,
          nombreOficial: String(obj.title).trim(),
          tipo: tipoDefecto,
          fechaLanzamiento: obj.releaseDate ? String(obj.releaseDate).substring(0, 10) : "",
          precioNormal: pInfo ? pInfo.precioNormal : null,
          precioPromocional: pInfo ? pInfo.precioPromocional : null,
          descuentoPorcentaje: pInfo ? pInfo.descuentoPorcentaje : 0,
          descripcion: desc,
          fuentePortada: portada,
          capturasRemotas: Array.isArray(obj.screenshots) ? obj.screenshots.filter(u => typeof u === "string" && u.startsWith("http")) : [],
          urlFicha: `https://www.ea.com/es/games/the-sims/the-sims-4/buy/addon/${encodeURIComponent(slug)}`
        });
      }
    }
    idx += marker.length;
  }
  return res;
}

async function descargarRecursoSiNecesario(webRoot, relPathObjetivo, remoteUrl, fetchImgFn = fetchBuffer) {
  if (!remoteUrl || !String(remoteUrl).startsWith("http")) return null;
  const absActual = path.join(webRoot, relPathObjetivo);
  if (fs.existsSync(absActual) && fs.statSync(absActual).size > 1000) {
    return relPathObjetivo;
  }
  try {
    const buf = await fetchImgFn(remoteUrl);
    const ext = esImagenValidaBuffer(buf);
    if (!ext) return null;
    const finalRel = relPathObjetivo.replace(/\.(webp|png|jpg|jpeg)$/i, `.${ext}`);
    const finalAbs = path.join(webRoot, finalRel);
    fs.mkdirSync(path.dirname(finalAbs), { recursive: true });
    fs.writeFileSync(finalAbs, buf);
    return finalRel.replace(/\\/g, "/");
  } catch (_) {
    return null;
  }
}

function calcularHashSemanticoCatalogo(data, tipo = "market") {
  if (!data || typeof data !== "object") return "";
  const CAMPOS_TIEMPO_RAIZ = new Set(["ultimaActualizacion", "ultimaVerificacionPromosEA"]);
  const CAMPOS_TIEMPO_ITEM = new Set(["ultimaVerificacionEA", "ultimaActualizacionEA", "ultimoIntentoEA"]);

  const normalizar = (val, enItem = false) => {
    if (Array.isArray(val)) return val.map(v => normalizar(v, enItem));
    if (val && typeof val === "object") {
      const out = {};
      for (const k of Object.keys(val).sort()) {
        if (enItem && CAMPOS_TIEMPO_ITEM.has(k)) continue;
        if (val[k] === undefined) continue;
        if (enItem && k === "ultimoErrorPromo" && val[k] === null) continue;
        out[k] = normalizar(val[k], enItem);
      }
      return out;
    }
    return val;
  };

  const copia = {};
  for (const k of Object.keys(data).sort()) {
    if (CAMPOS_TIEMPO_RAIZ.has(k)) continue;
    if (k === "resumenPromocionesEA" && data[k] && typeof data[k] === "object") {
      const resSinTs = {};
      for (const rk of Object.keys(data[k]).sort()) {
        if (rk === "ultimaComprobacion") continue;
        resSinTs[rk] = data[k][rk];
      }
      copia[k] = resSinTs;
      continue;
    }
    if ((tipo === "packs" && k === "packs") || (tipo === "market" && k === "items")) {
      copia[k] = Array.isArray(data[k]) ? data[k].map(it => normalizar(it, true)) : [];
      continue;
    }
    copia[k] = normalizar(data[k], false);
  }
  return crypto.createHash("sha256").update(JSON.stringify(copia)).digest("hex");
}

function registrarConflictoCampo(item, campo, valorLocal, valorEA) {
  if (!item.conflictosSync || typeof item.conflictosSync !== "object") {
    item.conflictosSync = {};
  }
  item.conflictosSync[campo] = {
    valorLocal,
    valorOficialEA: valorEA,
    detectadoEn: new Date().toISOString(),
    resuelto: false
  };
}

async function ejecutarActualizacionAutonomaEA(opciones = {}) {
  const webRoot = opciones.webRoot ? path.resolve(opciones.webRoot) : ROOT_DEFAULT;
  const entorno = opciones.entorno || process.env.LOTLAB_ENV || "local";
  const packsJsonPath = path.join(webRoot, "data", "catalogo-packs.json");
  const marketJsonPath = path.join(webRoot, "data", "catalogo-marketplace.json");
  const estadoJsonPath = path.join(webRoot, "data", "sync-catalogos-estado.json");

  const log = {
    entorno,
    ejecutadoEn: new Date().toISOString(),
    hayCambiosRelevantes: false,
    packs: { nuevos: 0, actualizados: 0, conflictos: 0, cambiosReales: false, errores: [] },
    marketplace: { nuevos: 0, actualizados: 0, ofertasActivas: 0, erroresConsulta: 0, datosIncompletos: 0, cambiosReales: false, errores: [] }
  };

  // 1. Leer catálogos existentes
  const packsExistia = fs.existsSync(packsJsonPath);
  let catPacks = { version: "1.0.0", ultimaActualizacion: "", totalPacks: 0, packs: [] };
  if (packsExistia) {
    catPacks = JSON.parse(fs.readFileSync(packsJsonPath, "utf8"));
  }
  const semBeforePacks = packsExistia ? calcularHashSemanticoCatalogo(catPacks, "packs") : "";
  const packsList = Array.isArray(catPacks.packs) ? catPacks.packs : [];

  // 2. Consultar packs tradicionales en EA Store (o fuente mock en pruebas)
  const packsOficiales = [];
  const categoriasPackConError = new Set();
  if (typeof opciones._fetchPacksEA === "function") {
    const ext = await opciones._fetchPacksEA();
    if (Array.isArray(ext)) packsOficiales.push(...ext);
  } else {
    for (const cat of CATEGORIAS_EA_PACKS) {
      for (const pageNum of [1, 2, 3]) {
        const url = `https://www.ea.com/es/games/the-sims/the-sims-4/store/categories/${cat.slug}?page=${pageNum}`;
        try {
          const html = await ejecutarConReintentosEA(() => fetchTexto(url));
          const rsc = decodificarRSC(html);
          const encontrados = extraerPacksTradicionalesDeRSC(rsc, cat.tipo);
          if (encontrados.length === 0) break;
          encontrados.forEach(p => {
            if (!packsOficiales.some(x => x.slug.toLowerCase() === p.slug.toLowerCase())) {
              packsOficiales.push(p);
            }
          });
        } catch (err) {
          categoriasPackConError.add(cat.tipo);
          log.packs.errores.push(`${cat.slug} p${pageNum}: ${err.message}`);
        }
      }
    }
  }

  // Cargar Base Maestra opcional si existe en webRoot/data/database.json para vinculación automática
  let dbPacks = [];
  const dbPath = path.join(webRoot, "data", "database.json");
  if (fs.existsSync(dbPath)) {
    try {
      const dbJson = JSON.parse(fs.readFileSync(dbPath, "utf8"));
      if (Array.isArray(dbJson.packs)) dbPacks = dbJson.packs;
    } catch (_) {}
  }
  const fetchFichaPackFn = typeof opciones._fetchFichaPack === "function"
    ? opciones._fetchFichaPack
    : (slug) => consultarFichaPackTradicionalEA(slug);

  // Índice de packs existentes sin duplicados
  const mapaPacksExist = new Map();
  packsList.forEach(p => {
    if (p.id) mapaPacksExist.set(`id:${p.id.toLowerCase()}`, p);
    if (p.slugEA) mapaPacksExist.set(`slug:${p.slugEA.toLowerCase()}`, p);
    const nk = normalizarClave(p.nombreOficial || p.nombreCorto);
    if (nk) mapaPacksExist.set(`nom:${nk}`, p);
    if (p.nombreEn) mapaPacksExist.set(`nom:${normalizarClave(p.nombreEn)}`, p);
  });

  for (const eaPack of packsOficiales) {
    const slugKey = `slug:${String(eaPack.slug || "").toLowerCase()}`;
    const nomKey = `nom:${normalizarClave(eaPack.nombreOficial)}`;
    let existente = mapaPacksExist.get(slugKey) || mapaPacksExist.get(nomKey) || null;

    if (!existente) {
      const catConf = CATEGORIAS_EA_PACKS.find(c => c.tipo === eaPack.tipo) || { carpeta: carpetaPorTipoPack(eaPack.tipo), prefijo: "PK" };
      const idNuevo = `${catConf.prefijo.toLowerCase()}-${slugifyId(eaPack.slug || eaPack.nombreOficial)}`;
      if (mapaPacksExist.has(`id:${idNuevo}`)) continue;

      const portadaRel = eaPack.fuentePortada
        ? await descargarRecursoSiNecesario(webRoot, `img/packs/${catConf.carpeta}/portadas/${idNuevo}.webp`, eaPack.fuentePortada, opciones._fetchImagen)
        : null;

      let descLarga = "";
      let capturasRemotas = Array.isArray(eaPack.capturasRemotas) ? [...eaPack.capturasRemotas] : [];
      let estadoGaleria = "pendiente_comprobar";
      if (capturasRemotas.length === 0 && eaPack.slug) {
        const fichaP = await fetchFichaPackFn(eaPack.slug);
        if (!fichaP || !fichaP.ok) {
          estadoGaleria = "error_consulta";
          if (fichaP?.error) log.packs.errores.push(`PDP pack ${eaPack.slug}: ${fichaP.error}`);
        } else {
          descLarga = fichaP.descripcionLarga || "";
          capturasRemotas = Array.isArray(fichaP.capturasRemotas) ? fichaP.capturasRemotas : [];
          if (capturasRemotas.length === 0) estadoGaleria = "sin_galeria_ea";
        }
      }

      const capturasRel = [];
      let falloDescargaPack = false;
      for (let i = 0; i < capturasRemotas.slice(0, 6).length; i++) {
        const capRel = await descargarRecursoSiNecesario(
          webRoot,
          `img/packs/${catConf.carpeta}/galeria/${idNuevo}-cap-${i + 1}.webp`,
          capturasRemotas[i],
          opciones._fetchImagen
        );
        if (capRel) capturasRel.push(capRel);
        else falloDescargaPack = true;
      }
      if (capturasRemotas.length > 0) {
        estadoGaleria = falloDescargaPack ? "error_descarga" : "disponible";
      }

      const nuevoPack = {
        id: idNuevo,
        slugEA: eaPack.slug,
        codigo: "",
        tipo: eaPack.tipo,
        nombreOficial: eaPack.nombreOficial,
        nombreCorto: eaPack.nombreOficial.replace(/Los Sims™?\s*4[:\s-]*/i, "").trim() || eaPack.nombreOficial,
        fechaLanzamiento: eaPack.fechaLanzamiento || "",
        precioNormal: eaPack.precioNormal,
        precioPromocional: eaPack.precioPromocional,
        descuentoPorcentaje: eaPack.descuentoPorcentaje || 0,
        estadoPromocion: (typeof eaPack.precioPromocional === "number" && eaPack.precioPromocional < eaPack.precioNormal) ? "oferta_activa" : "sin_oferta",
        ofertaVerificada: true,
        fechaFinPromo: eaPack.fechaFinPromo || null,
        ultimaVerificacionEA: log.ejecutadoEn,
        precioSugerido: typeof eaPack.precioNormal === "number"
          ? (eaPack.precioNormal === 0 ? "Gratis" : `${eaPack.precioNormal.toFixed(2).replace(".", ",")} €`)
          : "",
        descripcion: descLarga || eaPack.descripcion || "",
        descripcionLarga: descLarga || eaPack.descripcion || "",
        descripcionPendienteEA: !(descLarga || eaPack.descripcion),
        portada: portadaRel || "",
        fuentePortada: eaPack.fuentePortada || "",
        capturas: capturasRel,
        estadoGaleria,
        enlaceFuente: eaPack.urlFicha || "",
        // Nunca rellenar icono con Iconospacksfaltantes: se resuelve dinámicamente por categoría hasta que el CMS suba el icono propio
        icono: "",
        lotlab: null,
        estadoVinculacion: "pendiente",
        estadoEA: "disponible",
        estadoVinculacionEA: "pendiente",
        estadoBaseMaestra: "pendiente_base_maestra",
        estadoRecursos: (portadaRel && capturasRel.length > 0) ? "completo" : (portadaRel ? "parcial" : "pendiente"),
        visibleEnWeb: true,
        bloqueos: { total: false, campos: {}, imagenes: {} },
        origenAutoEA: true,
        ultimaActualizacionEA: log.ejecutadoEn
      };
      resolverVinculacionAutomaticaPack(nuevoPack, packsList, eaPack, dbPacks);
      nuevoPack.estadoVinculacionEA = nuevoPack.enlaceFuente ? "vinculado" : "pendiente";
      nuevoPack.estadoBaseMaestra = nuevoPack.lotlab ? "integrado" : "pendiente_base_maestra";
      packsList.push(nuevoPack);
      mapaPacksExist.set(`id:${idNuevo}`, nuevoPack);
      mapaPacksExist.set(slugKey, nuevoPack);
      mapaPacksExist.set(nomKey, nuevoPack);
      log.packs.nuevos++;
    } else {
      const blq = existente.bloqueos || { total: false, campos: {}, imagenes: {} };
      const camposBlq = blq.campos || {};
      const imgsBlq = blq.imagenes || {};
      let mod = false;

      if (!existente.slugEA && eaPack.slug) existente.slugEA = eaPack.slug;

      const aplicarCampo = (campo, valEA) => {
        if (valEA === undefined || valEA === null || valEA === "") return;
        if (existente[campo] === valEA) return;
        if (blq.total || camposBlq[campo]) {
          registrarConflictoCampo(existente, campo, existente[campo], valEA);
          log.packs.conflictos++;
          return;
        }
        existente[campo] = valEA;
        mod = true;
      };

      aplicarCampo("nombreOficial", eaPack.nombreOficial);
      aplicarCampo("fechaLanzamiento", eaPack.fechaLanzamiento);
      if (!existente.descripcion || existente.descripcionPendienteEA) {
        aplicarCampo("descripcion", eaPack.descripcion);
        if (eaPack.descripcion) existente.descripcionPendienteEA = false;
      }

      if (typeof eaPack.precioNormal === "number") {
        aplicarCampo("precioNormal", eaPack.precioNormal);
        if (!blq.total && !camposBlq.precioPromocional) {
          const promoVal = typeof eaPack.precioPromocional === "number" && eaPack.precioPromocional < eaPack.precioNormal
            ? eaPack.precioPromocional
            : null;
          const prevEstadoPromo = existente.estadoPromocion || (existente.precioPromocional !== null && existente.precioPromocional !== undefined ? "oferta_activa" : "sin_oferta");
          const nuevoEstadoPromo = promoVal !== null
            ? "oferta_activa"
            : (prevEstadoPromo === "oferta_activa" ? "oferta_finalizada" : "sin_oferta");
          if (existente.precioPromocional !== promoVal || existente.estadoPromocion !== nuevoEstadoPromo || existente.enOferta !== (promoVal !== null)) {
            existente.precioPromocional = promoVal;
            existente.enOferta = promoVal !== null;
            existente.descuentoPorcentaje = promoVal !== null ? (eaPack.descuentoPorcentaje || Math.round(((eaPack.precioNormal - promoVal) / eaPack.precioNormal) * 100)) : 0;
            existente.estadoPromocion = nuevoEstadoPromo;
            existente.fechaFinPromo = eaPack.fechaFinPromo || null;
            mod = true;
          }
          existente.ofertaVerificada = true;
          existente.ultimaVerificacionEA = log.ejecutadoEn;
        }
      }

      const carpeta = carpetaPorTipoPack(existente.tipo || eaPack.tipo);
      if (eaPack.fuentePortada && (!existente.portada || (existente.fuentePortada && existente.fuentePortada !== eaPack.fuentePortada))) {
        if (blq.total || imgsBlq.portada) {
          registrarConflictoCampo(existente, "portada", existente.portada, eaPack.fuentePortada);
          log.packs.conflictos++;
        } else {
          const portRel = await descargarRecursoSiNecesario(
            webRoot,
            `img/packs/${carpeta}/portadas/${existente.id}.webp`,
            eaPack.fuentePortada,
            opciones._fetchImagen
          );
          if (portRel) {
            existente.portada = portRel;
            existente.fuentePortada = eaPack.fuentePortada;
            mod = true;
          }
        }
      }

      const galeriaVaciaPack = !Array.isArray(existente.capturas) || existente.capturas.length === 0;
      const necesitaFichaPack = (galeriaVaciaPack && existente.estadoGaleria !== "sin_galeria_ea" && !(blq.total || imgsBlq.capturas))
        || existente.estadoGaleria === "pendiente_comprobar"
        || existente.estadoGaleria === "error_consulta"
        || existente.estadoGaleria === "error_descarga";
      let remCapturas = Array.isArray(eaPack.capturasRemotas) ? [...eaPack.capturasRemotas] : [];
      if (necesitaFichaPack && remCapturas.length === 0 && (existente.slugEA || eaPack.slug)) {
        const fichaP = await fetchFichaPackFn(existente.slugEA || eaPack.slug);
        if (!fichaP || !fichaP.ok) {
          existente.estadoGaleria = galeriaVaciaPack ? "error_consulta" : "disponible";
          if (fichaP?.error) log.packs.errores.push(`PDP pack ${existente.slugEA || eaPack.slug}: ${fichaP.error}`);
        } else {
          if (fichaP.descripcionLarga && !existente.descripcionLarga && !(blq.total || camposBlq.descripcion)) {
            existente.descripcionLarga = fichaP.descripcionLarga;
            mod = true;
          }
          remCapturas = Array.isArray(fichaP.capturasRemotas) ? fichaP.capturasRemotas : [];
          if (remCapturas.length === 0 && galeriaVaciaPack) {
            existente.estadoGaleria = "sin_galeria_ea";
          }
        }
      }

      if (remCapturas.length > 0 && !(blq.total || imgsBlq.capturas)) {
        const actuales = Array.isArray(existente.capturas) ? [...existente.capturas] : [];
        let capAdded = false;
        let falloDesc = false;
        for (let i = 0; i < remCapturas.slice(0, 6).length; i++) {
          const existenteEnPos = actuales[i];
          if (existenteEnPos && fs.existsSync(path.join(webRoot, existenteEnPos)) && fs.statSync(path.join(webRoot, existenteEnPos)).size > 1000) {
            continue;
          }
          const targetRel = `img/packs/${carpeta}/galeria/${existente.id}-cap-${i + 1}.webp`;
          const saved = await descargarRecursoSiNecesario(webRoot, targetRel, remCapturas[i], opciones._fetchImagen);
          if (saved && !actuales.includes(saved)) {
            actuales.push(saved);
            capAdded = true;
          } else if (!saved) {
            falloDesc = true;
          }
        }
        if (capAdded) {
          existente.capturas = actuales;
          mod = true;
        }
        existente.estadoGaleria = falloDesc ? "error_descarga" : (actuales.length > 0 ? "disponible" : existente.estadoGaleria);
      }

      if (!blq.total && (!existente.codigo || existente.estadoVinculacion !== "vinculado")) {
        const prevEst = existente.estadoVinculacion;
        resolverVinculacionAutomaticaPack(existente, packsList, eaPack, dbPacks);
        if (existente.estadoVinculacion !== prevEst) mod = true;
      }
      existente.estadoEA = "disponible";
      existente.estadoVinculacionEA = existente.enlaceFuente ? "vinculado" : "pendiente";
      existente.estadoBaseMaestra = existente.lotlab ? "integrado" : "pendiente_base_maestra";
      existente.estadoRecursos = (existente.portada && Array.isArray(existente.capturas) && existente.capturas.length > 0)
        ? "completo"
        : (existente.portada ? "parcial" : "pendiente");
      existente.visibleEnWeb = true;

      if (mod) {
        existente.ultimaActualizacionEA = log.ejecutadoEn;
        log.packs.actualizados++;
      }
    }
  }

  // Si alguna categoría de packs falló al consultar EA, marcar error_consulta sin borrar precioNormal ni ofertas válidas previas
  if (categoriasPackConError.size > 0) {
    const slugsConsultados = new Set(packsOficiales.map(p => String(p.slug || "").toLowerCase()));
    for (const p of packsList) {
      if (categoriasPackConError.has(p.tipo) && !slugsConsultados.has(String(p.slugEA || "").toLowerCase())) {
        p.estadoPromocion = "error_consulta";
        p.ofertaVerificada = false;
      }
    }
  }

  catPacks.packs = packsList;
  catPacks.totalPacks = packsList.length;
  const semAfterPacks = calcularHashSemanticoCatalogo(catPacks, "packs");
  const packsCambiaron = !packsExistia || semAfterPacks !== semBeforePacks;
  log.packs.cambiosReales = packsCambiaron;
  if (packsCambiaron) {
    catPacks.ultimaActualizacion = log.ejecutadoEn;
    fs.mkdirSync(path.dirname(packsJsonPath), { recursive: true });
    fs.writeFileSync(packsJsonPath, JSON.stringify(catPacks, null, 2), "utf8");
  }

  // 3. Sincronizar Market Packs usando la lógica oficial verificada (o módulo local marketplace-catalog)
  const marketExistia = fs.existsSync(marketJsonPath);
  let catMarket = { version: "1.0", ultimaActualizacion: "", totalItems: 0, items: [] };
  if (marketExistia) {
    catMarket = JSON.parse(fs.readFileSync(marketJsonPath, "utf8"));
  }
  const semBeforeMarket = marketExistia ? calcularHashSemanticoCatalogo(catMarket, "market") : "";
  const mItems = Array.isArray(catMarket.items) ? catMarket.items : [];

  const aplicarEstadoPromoMarket = (ex, fuente) => {
    const camposBlq = ex.bloqueos?.campos || {};
    const nowTs = Date.parse(log.ejecutadoEn) || Date.now();
    const tienePrecio = Boolean(fuente && typeof fuente.precioNormal === "number" && !isNaN(fuente.precioNormal));

    if (!fuente || fuente.ok === false) {
      if (ex.fechaFinPromo) {
        const finTs = Date.parse(ex.fechaFinPromo);
        if (!isNaN(finTs) && finTs < nowTs && !camposBlq.precioPromocional) {
          ex.precioPromocional = null;
          ex.enOferta = false;
          ex.descuentoPorcentaje = 0;
          ex.estadoPromocion = "oferta_finalizada";
          ex.ofertaVerificada = true;
          ex.fechaFinPromo = null;
          ex.ultimoErrorPromo = null;
          log.marketplace.actualizados++;
          return;
        }
      }
      ex.estadoPromocion = "error_consulta";
      ex.ofertaVerificada = false;
      ex.ultimoErrorPromo = fuente?.error || "No se pudo consultar el precio actual en EA Store";
      ex.ultimoIntentoEA = log.ejecutadoEn;
      return;
    }

    if (!tienePrecio || fuente.tienePrecioOficial === false) {
      if (ex.fechaFinPromo) {
        const finTs = Date.parse(ex.fechaFinPromo);
        if (!isNaN(finTs) && finTs < nowTs && !camposBlq.precioPromocional) {
          ex.precioPromocional = null;
          ex.enOferta = false;
          ex.descuentoPorcentaje = 0;
          ex.estadoPromocion = "oferta_finalizada";
          ex.ofertaVerificada = true;
          ex.fechaFinPromo = null;
          ex.ultimoErrorPromo = null;
          log.marketplace.actualizados++;
          return;
        }
      }
      ex.estadoPromocion = "datos_incompletos";
      ex.ofertaVerificada = false;
      ex.ultimoErrorPromo = "Respuesta de EA sin bloque de precio oficial";
      ex.ultimoIntentoEA = log.ejecutadoEn;
      return;
    }

    if (!camposBlq.precioNormal && ex.precioNormal !== fuente.precioNormal) {
      ex.precioNormal = fuente.precioNormal;
      log.marketplace.actualizados++;
    }

    if (!camposBlq.precioPromocional) {
      const baseNormal = typeof fuente.precioNormal === "number" ? fuente.precioNormal : (ex.precioNormal ?? 0);
      const nuevaPromo = typeof fuente.precioPromocional === "number" && fuente.precioPromocional >= 0 && fuente.precioPromocional < baseNormal
        ? fuente.precioPromocional
        : null;
      const prevEstado = ex.estadoPromocion || (ex.precioPromocional !== null && ex.precioPromocional !== undefined ? "oferta_activa" : "sin_oferta");
      const nuevoEstado = nuevaPromo !== null
        ? "oferta_activa"
        : ((prevEstado === "oferta_activa" || ex.enOferta === true || (typeof ex.precioPromocional === "number" && ex.precioPromocional !== null)) ? "oferta_finalizada" : "sin_oferta");
      const nuevoPct = nuevaPromo !== null && baseNormal > 0
        ? (fuente.descuentoPorcentaje || Math.round(((baseNormal - nuevaPromo) / baseNormal) * 100))
        : 0;
      if (ex.precioPromocional !== nuevaPromo || ex.estadoPromocion !== nuevoEstado || ex.descuentoPorcentaje !== nuevoPct || ex.enOferta !== (nuevaPromo !== null)) {
        log.marketplace.actualizados++;
      }
      ex.precioPromocional = nuevaPromo;
      ex.enOferta = nuevaPromo !== null;
      ex.descuentoPorcentaje = nuevoPct;
      ex.estadoPromocion = nuevoEstado;
      ex.ofertaVerificada = true;
      ex.fechaFinPromo = nuevaPromo !== null ? (fuente.fechaFinPromo || null) : null;
      ex.ultimoErrorPromo = null;
      ex.ultimaVerificacionEA = log.ejecutadoEn;
      ex.ultimoIntentoEA = log.ejecutadoEn;
    }
  };

  const aplicarListaMarketEA = async (listaEA) => {
    const mapaM = new Map();
    mItems.forEach(m => {
      if (m.offerId) mapaM.set(m.offerId.toLowerCase(), m);
      if (m.id) mapaM.set(m.id.toLowerCase(), m);
    });
    const fetchFichaFn = typeof opciones._fetchFichaMarket === "function"
      ? opciones._fetchFichaMarket
      : (offerId) => consultarFichaMakerPackEAStandalone(offerId);

    const ofertasProcesadas = new Set();
    for (const eaM of (listaEA || [])) {
      const key = (eaM.offerId || eaM.id || "").toLowerCase();
      if (key) ofertasProcesadas.add(key);
      let ex = key ? mapaM.get(key) : null;
      const esNuevo = !ex;

      if (!ex) {
        const idM = `mp-${slugifyId(eaM.offerId || eaM.tituloOficial)}`;
        const portM = eaM.fuentePortada
          ? await descargarRecursoSiNecesario(webRoot, `img/packs/marketplace/portadas/${idM}.webp`, eaM.fuentePortada, opciones._fetchImagen)
          : null;
        ex = {
          id: idM,
          offerId: eaM.offerId || idM,
          bundleId: eaM.bundleId || extraerBundleIdDeUrl(eaM.fuentePortada) || null,
          codigo: "",
          idPersonalizado: "",
          tipo: "Maker Pack",
          clasificacionEA: "The Sims 4 Marketplace / Maker Pack",
          clasificacionLotLab: "Maker Pack",
          tipoContenido: eaM.tipoContenido || clasificarTipoContenidoMarketplace({
            titulo: eaM.tituloOficial || eaM.nombreOficial,
            descripcion: eaM.descripcion
          }),
          nombreOficial: eaM.tituloOficial || eaM.nombreOficial || idM,
          nombreCorto: eaM.tituloOficial || eaM.nombreOficial || idM,
          nombreEn: (eaM.offerId || idM).replace(/_/g, " "),
          creador: eaM.creador || "Oficial",
          fechaLanzamiento: eaM.fechaLanzamiento || "",
          precioNormal: eaM.precioNormal ?? null,
          precioSugerido: typeof eaM.precioNormal === "number" ? `${eaM.precioNormal} Moola` : "",
          precioPromocional: typeof eaM.precioPromocional === "number" ? eaM.precioPromocional : null,
          enOferta: typeof eaM.precioPromocional === "number",
          descuentoPorcentaje: eaM.descuentoPorcentaje || 0,
          estadoPromocion: typeof eaM.precioPromocional === "number" ? "oferta_activa" : (typeof eaM.precioNormal === "number" ? "sin_oferta" : "datos_incompletos"),
          ofertaVerificada: typeof eaM.precioNormal === "number",
          fechaFinPromo: eaM.fechaFinPromo || null,
          ultimoErrorPromo: null,
          ultimaVerificacionEA: typeof eaM.precioNormal === "number" ? log.ejecutadoEn : null,
          ultimoIntentoEA: log.ejecutadoEn,
          descripcion: eaM.descripcion || "",
          descripcionLarga: eaM.descripcionLarga || eaM.descripcion || "",
          portada: portM || "",
          fuentePortada: eaM.fuentePortada || "",
          estadoPortada: portM ? "descargada" : "pendiente",
          capturas: [],
          estadoGaleria: "pendiente_comprobar",
          icono: "",
          enlaceFuente: eaM.enlaceFuente || `https://www.ea.com/es/games/the-sims/the-sims-4/buy/maker-packs/${encodeURIComponent(eaM.offerId || idM)}`,
          fuenteOficial: "Electronic Arts — EA Store Maker Packs",
          confianza: "verificada",
          lotlab: null,
          estadoVinculacion: "pendiente",
          estadoEA: "disponible",
          estadoVinculacionEA: "vinculado",
          estadoBaseMaestra: "pendiente_base_maestra",
          estadoRecursos: portM ? "parcial" : "pendiente",
          visibleEnWeb: true,
          bloqueos: { total: false, campos: {}, imagenes: {} }
        };
        mItems.unshift(ex);
        mapaM.set((ex.offerId || "").toLowerCase(), ex);
        mapaM.set(ex.id.toLowerCase(), ex);
        log.marketplace.nuevos++;
      } else if (!(ex.bloqueos?.total) && !(ex.esGratuito === true || ex.tipoGratuidad === "permanente" || ex.tipoGratuidad === "temporal_promocional")) {
        aplicarEstadoPromoMarket(ex, {
          ok: true,
          tienePrecioOficial: typeof eaM.precioNormal === "number",
          precioNormal: eaM.precioNormal,
          precioPromocional: eaM.precioPromocional,
          descuentoPorcentaje: eaM.descuentoPorcentaje,
          fechaFinPromo: eaM.fechaFinPromo || null
        });
      }

      // Completar ficha individual (galería, descripción larga, bundleId, tipoContenido) cuando falten o estén pendientes
      const blq = ex.bloqueos || { total: false, campos: {}, imagenes: {} };
      const imgsBlq = blq.imagenes || {};
      const galeriaVacia = !Array.isArray(ex.capturas) || ex.capturas.length === 0;
      const necesitaFicha = esNuevo
        || (galeriaVacia && ex.estadoGaleria !== "sin_galeria_ea" && !(blq.total || imgsBlq.capturas))
        || ex.estadoGaleria === "pendiente_comprobar"
        || ex.estadoGaleria === "error_consulta"
        || ex.estadoGaleria === "error_descarga"
        || !ex.enlaceFuente
        || !ex.bundleId
        || !ex.descripcionLarga
        || ex.estadoVinculacion === "pendiente";

      if (necesitaFicha && ex.offerId && !blq.total) {
        let ficha = null;
        if (Array.isArray(eaM.imagenesBundle) || eaM.descripcionLarga) {
          ficha = {
            ok: true,
            descripcionLarga: eaM.descripcionLarga || "",
            imagenesBundle: Array.isArray(eaM.imagenesBundle) ? eaM.imagenesBundle : [],
            bundleId: eaM.bundleId || extraerBundleIdDeUrl((eaM.imagenesBundle || [])[0] || eaM.fuentePortada || ""),
            url: eaM.enlaceFuente || ex.enlaceFuente
          };
        } else {
          ficha = await fetchFichaFn(ex.offerId);
        }

        if (!ficha || !ficha.ok) {
          ex.estadoGaleria = galeriaVacia ? "error_consulta" : "disponible";
          if (ficha?.error) log.marketplace.errores.push(`PDP ${ex.offerId}: ${ficha.error}`);
        } else {
          if (ficha.bundleId && !ex.bundleId) ex.bundleId = ficha.bundleId;
          if (ficha.url && !ex.enlaceFuente) ex.enlaceFuente = ficha.url;
          if (ficha.descripcionLarga && !ex.descripcionLarga && !(blq.campos?.descripcionLarga)) {
            ex.descripcionLarga = ficha.descripcionLarga;
          }
          if (!ex.tipoContenido) {
            const clas = clasificarTipoContenidoMarketplace({
              titulo: ex.nombreOficial || ex.nombreCorto,
              descripcion: ex.descripcion,
              descripcionLarga: ex.descripcionLarga
            });
            if (clas) ex.tipoContenido = clas;
          }

          if (!(imgsBlq.capturas)) {
            const urlsGal = Array.isArray(ficha.imagenesBundle) ? ficha.imagenesBundle : [];
            if (urlsGal.length === 0) {
              if (galeriaVacia) ex.estadoGaleria = "sin_galeria_ea";
            } else {
              const actuales = Array.isArray(ex.capturas) ? [...ex.capturas] : [];
              const nuevas = [];
              let falloDescarga = false;
              for (let i = 0; i < urlsGal.length; i++) {
                const existenteEnPos = actuales[i];
                if (existenteEnPos && fs.existsSync(path.join(webRoot, existenteEnPos)) && fs.statSync(path.join(webRoot, existenteEnPos)).size > 1000) {
                  nuevas.push(existenteEnPos);
                  continue;
                }
                const capRel = await descargarRecursoSiNecesario(
                  webRoot,
                  `img/packs/marketplace/galeria/${ex.id}-cap-${i + 1}.webp`,
                  urlsGal[i],
                  opciones._fetchImagen
                );
                if (capRel) {
                  nuevas.push(capRel);
                } else {
                  falloDescarga = true;
                }
              }
              if (nuevas.length > 0 && JSON.stringify(nuevas) !== JSON.stringify(actuales)) {
                ex.capturas = nuevas;
                if (!esNuevo) log.marketplace.actualizados++;
              }
              if (falloDescarga) {
                ex.estadoGaleria = "error_descarga";
                log.marketplace.errores.push(`Descarga galería incompleta para ${ex.id}`);
              } else if (nuevas.length > 0) {
                ex.estadoGaleria = "disponible";
              }
            }
          }
        }
      }

      if (!blq.total && ex.estadoVinculacion !== "vinculado") {
        const prevEstado = ex.estadoVinculacion;
        resolverVinculacionAutomaticaMarket(ex, mItems, eaM);
        if (!esNuevo && ex.estadoVinculacion !== prevEstado) {
          log.marketplace.actualizados++;
        }
      }
      ex.estadoEA = "disponible";
      ex.estadoVinculacionEA = ex.enlaceFuente ? "vinculado" : "pendiente";
      ex.estadoBaseMaestra = ex.lotlab ? "integrado" : "pendiente_base_maestra";
      ex.estadoRecursos = (ex.portada && Array.isArray(ex.capturas) && ex.capturas.length > 0)
        ? "completo"
        : (ex.portada ? "parcial" : "pendiente");
      ex.visibleEnWeb = true;
      if (ex.estadoPromocion === "oferta_activa") log.marketplace.ofertasActivas++;
    }

    // EA SSR solo devuelve los 30 Maker Packs más recientes en el listado;
    // verificar los restantes ítems de pago directamente en su ficha oficial /buy/maker-packs/<offerId>
    const restantesMkt = mItems.filter(it => {
      if (!it || !it.offerId) return false;
      if (it.bloqueos?.total) return false;
      if (it.esGratuito === true || it.tipoGratuidad === "permanente" || it.tipoGratuidad === "temporal_promocional") return false;
      return !ofertasProcesadas.has(it.offerId.toLowerCase());
    });

    const BATCH_MKT = 5;
    for (let i = 0; i < restantesMkt.length; i += BATCH_MKT) {
      const lote = restantesMkt.slice(i, i + BATCH_MKT);
      await Promise.all(lote.map(async (ex) => {
        let ficha = null;
        try {
          ficha = await fetchFichaFn(ex.offerId);
        } catch (errF) {
          ficha = { ok: false, error: errF.message || "Error consultando ficha EA" };
        }
        aplicarEstadoPromoMarket(ex, ficha);
        if (!ficha || !ficha.ok) {
          log.marketplace.errores.push(`Ficha ${ex.offerId}: ${ficha?.error || "error de consulta"}`);
        } else if (!ficha.tienePrecioOficial) {
          log.marketplace.errores.push(`Ficha ${ex.offerId}: respuesta incompleta sin precio oficial`);
        }
        if (ex.estadoPromocion === "oferta_activa") log.marketplace.ofertasActivas++;
      }));
    }

    const resumenMkt = {
      total: mItems.length,
      ofertasActivas: 0,
      sinOferta: 0,
      ofertasFinalizadas: 0,
      datosIncompletos: 0,
      erroresConsulta: 0,
      pendientes: 0,
      gratuitos: 0,
      ultimaComprobacion: log.ejecutadoEn
    };
    for (const it of mItems) {
      if (!it) continue;
      if (it.esGratuito === true || it.tipoGratuidad === "permanente" || it.tipoGratuidad === "temporal_promocional") {
        resumenMkt.gratuitos++;
        continue;
      }
      if (it.estadoPromocion === "oferta_activa") resumenMkt.ofertasActivas++;
      else if (it.estadoPromocion === "oferta_finalizada") resumenMkt.ofertasFinalizadas++;
      else if (it.estadoPromocion === "sin_oferta") resumenMkt.sinOferta++;
      else if (it.estadoPromocion === "datos_incompletos") resumenMkt.datosIncompletos++;
      else if (it.estadoPromocion === "error_consulta") resumenMkt.erroresConsulta++;
      else resumenMkt.pendientes++;
    }
    log.marketplace.ofertasActivas = resumenMkt.ofertasActivas;
    log.marketplace.erroresConsulta = resumenMkt.erroresConsulta;
    log.marketplace.datosIncompletos = resumenMkt.datosIncompletos;

    catMarket.items = mItems;
    catMarket.totalItems = mItems.length;
    catMarket.resumenPromocionesEA = resumenMkt;
    const semAfterMarket = calcularHashSemanticoCatalogo(catMarket, "market");
    const marketCambio = !marketExistia || semAfterMarket !== semBeforeMarket;
    log.marketplace.cambiosReales = marketCambio;
    if (marketCambio) {
      catMarket.ultimaActualizacion = log.ejecutadoEn;
      catMarket.ultimaVerificacionPromosEA = log.ejecutadoEn;
      fs.mkdirSync(path.dirname(marketJsonPath), { recursive: true });
      fs.writeFileSync(marketJsonPath, JSON.stringify(catMarket, null, 2), "utf8");
    }
  };

  if (typeof opciones._fetchMarketEA === "function") {
    const extMarket = await opciones._fetchMarketEA();
    await aplicarListaMarketEA(extMarket);
  } else if (!opciones.soloPacks) {
    try {
      if (webRoot === ROOT_DEFAULT && fs.existsSync(path.join(__dirname, "marketplace-catalog.js"))) {
        const mktMgr = require("./marketplace-catalog.js");
        if (typeof mktMgr.verificarPromocionesMarketplaceEA === "function") {
          const resMkt = await mktMgr.verificarPromocionesMarketplaceEA();
          log.marketplace.actualizados += resMkt?.cambios || 0;
          log.marketplace.ofertasActivas = resMkt?.resumen?.ofertasActivas || 0;
          if (fs.existsSync(marketJsonPath)) {
            const postMarket = JSON.parse(fs.readFileSync(marketJsonPath, "utf8"));
            log.marketplace.cambiosReales = !marketExistia || calcularHashSemanticoCatalogo(postMarket, "market") !== semBeforeMarket;
          }
        }
      } else {
        const resLista = await consultarMarketPacksOficialEAStandalone();
        if (Array.isArray(resLista.errores) && resLista.errores.length > 0) {
          log.marketplace.errores.push(...resLista.errores);
        }
        await aplicarListaMarketEA(resLista.items || []);
      }
    } catch (err) {
      log.marketplace.errores.push(err.message);
    }
  }

  log.hayCambiosRelevantes = Boolean(log.packs.cambiosReales || log.marketplace.cambiosReales);

  // 4. Actualizar estado de sincronización y hash técnico (siempre persiste diagnóstico aunque no haya cambios)
  let estadoPrev = { entorno, historial: [] };
  if (fs.existsSync(estadoJsonPath)) {
    try { estadoPrev = JSON.parse(fs.readFileSync(estadoJsonPath, "utf8")); } catch (_) {}
  }
  const hashPacks = fs.existsSync(packsJsonPath)
    ? crypto.createHash("sha256").update(fs.readFileSync(packsJsonPath)).digest("hex").slice(0, 16)
    : "";
  const hashMarket = fs.existsSync(marketJsonPath)
    ? crypto.createHash("sha256").update(fs.readFileSync(marketJsonPath)).digest("hex").slice(0, 16)
    : "";

  const versionDatos = `${log.ejecutadoEn}#${hashPacks}-${hashMarket}`;
  const historial = [log, ...(Array.isArray(estadoPrev.historial) ? estadoPrev.historial : [])].slice(0, 20);
  const estadoFinal = {
    entorno,
    ultimaEjecucionEA: log.ejecutadoEn,
    hayCambiosRelevantes: log.hayCambiosRelevantes,
    versionDatos,
    hashPacks,
    hashMarket,
    ultimosCambios: log,
    historial
  };
  fs.mkdirSync(path.dirname(estadoJsonPath), { recursive: true });
  fs.writeFileSync(estadoJsonPath, JSON.stringify(estadoFinal, null, 2), "utf8");

  return estadoFinal;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const envArg = args.find(a => a.startsWith("--env="));
  const rootArg = args.find(a => a.startsWith("--root="));
  const entorno = envArg ? envArg.split("=")[1] : (process.env.LOTLAB_ENV || "local");
  const webRoot = rootArg ? path.resolve(rootArg.slice("--root=".length)) : ROOT_DEFAULT;
  ejecutarActualizacionAutonomaEA({ entorno, webRoot })
    .then(est => {
      console.log("[EA-Auto-Updater] Completado:", JSON.stringify(est.ultimosCambios));
    })
    .catch(err => {
      console.error("[EA-Auto-Updater] Error:", err);
      process.exit(1);
    });
}

module.exports = {
  ejecutarActualizacionAutonomaEA,
  calcularHashSemanticoCatalogo,
  ejecutarConReintentosEA,
  consultarMarketPacksOficialEAStandalone,
  consultarFichaMakerPackEAStandalone,
  extraerPacksTradicionalesDeRSC,
  extraerDatosDeFichaTradicionalRSC,
  extraerMarketPacksDeRSC,
  extraerDatosDeFichaMarketRSC,
  resolverVinculacionAutomaticaMarket,
  resolverVinculacionAutomaticaPack,
  clasificarTipoContenidoMarketplace
};
