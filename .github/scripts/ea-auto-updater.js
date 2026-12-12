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
          tituloOficial: String(obj.title || offerId).trim(),
          creador: String(obj.creator || "").trim(),
          fechaLanzamiento: obj.releaseDate ? String(obj.releaseDate).substring(0, 10) : "",
          precioNormal,
          precioPromocional,
          descuentoPorcentaje: pct,
          descripcion: (obj.description && !String(obj.description).startsWith("$")) ? String(obj.description).trim() : "",
          fuentePortada: imgUrl
        });
      }
    }
    idx += marker.length;
  }
  return prods;
}

async function consultarMarketPacksOficialEAStandalone() {
  const todos = [];
  const seen = new Set();
  for (const pageNum of [1, 2, 3]) {
    const url = `https://www.ea.com/es/games/the-sims/the-sims-4/store/categories/maker-packs?page=${pageNum}`;
    const html = await fetchTexto(url);
    const rsc = decodificarRSC(html);
    for (const p of extraerMarketPacksDeRSC(rsc)) {
      const k = p.offerId.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        todos.push(p);
      }
    }
  }
  return todos;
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
    packs: { nuevos: 0, actualizados: 0, conflictos: 0, errores: [] },
    marketplace: { nuevos: 0, actualizados: 0, ofertasActivas: 0, errores: [] }
  };

  // 1. Leer catálogos existentes
  let catPacks = { version: "1.0.0", ultimaActualizacion: "", totalPacks: 0, packs: [] };
  if (fs.existsSync(packsJsonPath)) {
    catPacks = JSON.parse(fs.readFileSync(packsJsonPath, "utf8"));
  }
  const packsList = Array.isArray(catPacks.packs) ? catPacks.packs : [];

  // 2. Consultar packs tradicionales en EA Store (o fuente mock en pruebas)
  const packsOficiales = [];
  if (typeof opciones._fetchPacksEA === "function") {
    const ext = await opciones._fetchPacksEA();
    if (Array.isArray(ext)) packsOficiales.push(...ext);
  } else {
    for (const cat of CATEGORIAS_EA_PACKS) {
      for (const pageNum of [1, 2]) {
        const url = `https://www.ea.com/es/games/the-sims/the-sims-4/store/categories/${cat.slug}?page=${pageNum}`;
        try {
          const html = await fetchTexto(url);
          const rsc = decodificarRSC(html);
          const encontrados = extraerPacksTradicionalesDeRSC(rsc, cat.tipo);
          encontrados.forEach(p => {
            if (!packsOficiales.some(x => x.slug.toLowerCase() === p.slug.toLowerCase())) {
              packsOficiales.push(p);
            }
          });
        } catch (err) {
          log.packs.errores.push(`${cat.slug} p${pageNum}: ${err.message}`);
        }
      }
    }
  }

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

      const capturasRel = [];
      for (let i = 0; i < (eaPack.capturasRemotas || []).slice(0, 6).length; i++) {
        const capRel = await descargarRecursoSiNecesario(
          webRoot,
          `img/packs/${catConf.carpeta}/galeria/${idNuevo}-cap-${i + 1}.webp`,
          eaPack.capturasRemotas[i],
          opciones._fetchImagen
        );
        if (capRel) capturasRel.push(capRel);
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
        precioSugerido: typeof eaPack.precioNormal === "number"
          ? (eaPack.precioNormal === 0 ? "Gratis" : `${eaPack.precioNormal.toFixed(2).replace(".", ",")} €`)
          : "",
        descripcion: eaPack.descripcion || "",
        descripcionPendienteEA: !eaPack.descripcion,
        portada: portadaRel || "",
        fuentePortada: eaPack.fuentePortada || "",
        capturas: capturasRel,
        enlaceFuente: eaPack.urlFicha || "",
        // Nunca rellenar icono con Iconospacksfaltantes: se resuelve dinámicamente por categoría hasta que el CMS suba el icono propio
        icono: "",
        estadoVinculacion: "pendiente",
        bloqueos: { total: false, campos: {}, imagenes: {} },
        origenAutoEA: true,
        ultimaActualizacionEA: log.ejecutadoEn
      };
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
          const promoVal = typeof eaPack.precioPromocional === "number" ? eaPack.precioPromocional : null;
          if (existente.precioPromocional !== promoVal) {
            existente.precioPromocional = promoVal;
            existente.descuentoPorcentaje = promoVal !== null ? (eaPack.descuentoPorcentaje || 0) : 0;
            mod = true;
          }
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

      if (Array.isArray(eaPack.capturasRemotas) && eaPack.capturasRemotas.length > 0 && !(blq.total || imgsBlq.capturas)) {
        const actuales = Array.isArray(existente.capturas) ? [...existente.capturas] : [];
        let capAdded = false;
        for (let i = 0; i < eaPack.capturasRemotas.slice(0, 6).length; i++) {
          const targetRel = `img/packs/${carpeta}/galeria/${existente.id}-cap-${actuales.length + 1}.webp`;
          const saved = await descargarRecursoSiNecesario(webRoot, targetRel, eaPack.capturasRemotas[i], opciones._fetchImagen);
          if (saved && !actuales.includes(saved)) {
            actuales.push(saved);
            capAdded = true;
          }
        }
        if (capAdded) {
          existente.capturas = actuales;
          mod = true;
        }
      }

      if (mod) {
        existente.ultimaActualizacionEA = log.ejecutadoEn;
        log.packs.actualizados++;
      }
    }
  }

  catPacks.packs = packsList;
  catPacks.totalPacks = packsList.length;
  catPacks.ultimaActualizacion = log.ejecutadoEn;
  fs.mkdirSync(path.dirname(packsJsonPath), { recursive: true });
  fs.writeFileSync(packsJsonPath, JSON.stringify(catPacks, null, 2), "utf8");

  // 3. Sincronizar Market Packs usando la lógica oficial verificada (o módulo local marketplace-catalog)
  let catMarket = { version: "1.0", ultimaActualizacion: "", totalItems: 0, items: [] };
  if (fs.existsSync(marketJsonPath)) {
    catMarket = JSON.parse(fs.readFileSync(marketJsonPath, "utf8"));
  }
  const mItems = Array.isArray(catMarket.items) ? catMarket.items : [];

  const aplicarListaMarketEA = async (listaEA) => {
    const mapaM = new Map();
    mItems.forEach(m => {
      if (m.offerId) mapaM.set(m.offerId.toLowerCase(), m);
      if (m.id) mapaM.set(m.id.toLowerCase(), m);
    });
    for (const eaM of (listaEA || [])) {
      const key = (eaM.offerId || eaM.id || "").toLowerCase();
      let ex = key ? mapaM.get(key) : null;
      if (!ex) {
        const idM = `mp-${slugifyId(eaM.offerId || eaM.tituloOficial)}`;
        const portM = eaM.fuentePortada
          ? await descargarRecursoSiNecesario(webRoot, `img/packs/marketplace/portadas/${idM}.webp`, eaM.fuentePortada, opciones._fetchImagen)
          : null;
        ex = {
          id: idM,
          offerId: eaM.offerId || idM,
          codigo: "",
          tipo: "Market Pack",
          clasificacionEA: "Marketplace",
          tipoContenido: eaM.tipoContenido || "",
          nombreOficial: eaM.tituloOficial || eaM.nombreOficial || idM,
          nombreCorto: eaM.tituloOficial || eaM.nombreOficial || idM,
          creador: eaM.creador || "Oficial",
          fechaLanzamiento: eaM.fechaLanzamiento || "",
          precioNormal: eaM.precioNormal ?? null,
          precioSugerido: typeof eaM.precioNormal === "number" ? `${eaM.precioNormal} Moola` : "",
          precioPromocional: typeof eaM.precioPromocional === "number" ? eaM.precioPromocional : null,
          descuentoPorcentaje: eaM.descuentoPorcentaje || 0,
          estadoPromocion: typeof eaM.precioPromocional === "number" ? "oferta_activa" : "sin_oferta",
          ofertaVerificada: true,
          fechaFinPromo: eaM.fechaFinPromo || null,
          ultimaVerificacionEA: log.ejecutadoEn,
          descripcion: eaM.descripcion || "",
          portada: portM || "",
          capturas: [],
          icono: "",
          estadoVinculacion: "pendiente",
          bloqueos: { total: false, campos: {}, imagenes: {} }
        };
        mItems.unshift(ex);
        log.marketplace.nuevos++;
      } else if (!(ex.bloqueos?.total) && !(ex.esGratuito === true || ex.tipoGratuidad === "permanente" || ex.tipoGratuidad === "temporal_promocional")) {
        const camposBlq = ex.bloqueos?.campos || {};
        if (typeof eaM.precioNormal === "number" && !camposBlq.precioNormal && ex.precioNormal !== eaM.precioNormal) {
          ex.precioNormal = eaM.precioNormal;
          log.marketplace.actualizados++;
        }
        if (!camposBlq.precioPromocional) {
          const nuevaPromo = typeof eaM.precioPromocional === "number" ? eaM.precioPromocional : null;
          if (ex.precioPromocional !== nuevaPromo || ex.estadoPromocion !== (nuevaPromo !== null ? "oferta_activa" : "sin_oferta")) {
            log.marketplace.actualizados++;
          }
          ex.precioPromocional = nuevaPromo;
          ex.descuentoPorcentaje = nuevaPromo !== null ? (eaM.descuentoPorcentaje || 0) : 0;
          ex.estadoPromocion = nuevaPromo !== null ? "oferta_activa" : "sin_oferta";
          ex.ofertaVerificada = true;
          ex.fechaFinPromo = eaM.fechaFinPromo || null;
          ex.ultimaVerificacionEA = log.ejecutadoEn;
        }
      }
      if (ex.estadoPromocion === "oferta_activa") log.marketplace.ofertasActivas++;
    }
    catMarket.items = mItems;
    catMarket.totalItems = mItems.length;
    catMarket.ultimaActualizacion = log.ejecutadoEn;
    catMarket.ultimaVerificacionPromosEA = log.ejecutadoEn;
    fs.writeFileSync(marketJsonPath, JSON.stringify(catMarket, null, 2), "utf8");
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
        }
      } else {
        const listaEA = await consultarMarketPacksOficialEAStandalone();
        await aplicarListaMarketEA(listaEA);
      }
    } catch (err) {
      log.marketplace.errores.push(err.message);
    }
  }

  // 4. Actualizar estado de sincronización y hash técnico (nunca toca config.js)
  let estadoPrev = { entorno, historial: [] };
  if (fs.existsSync(estadoJsonPath)) {
    try { estadoPrev = JSON.parse(fs.readFileSync(estadoJsonPath, "utf8")); } catch (_) {}
  }
  const hashPacks = crypto.createHash("sha256").update(fs.readFileSync(packsJsonPath)).digest("hex").slice(0, 16);
  const hashMarket = fs.existsSync(marketJsonPath)
    ? crypto.createHash("sha256").update(fs.readFileSync(marketJsonPath)).digest("hex").slice(0, 16)
    : "";

  const versionDatos = `${log.ejecutadoEn}#${hashPacks}-${hashMarket}`;
  const historial = [log, ...(Array.isArray(estadoPrev.historial) ? estadoPrev.historial : [])].slice(0, 20);
  const estadoFinal = {
    entorno,
    ultimaEjecucionEA: log.ejecutadoEn,
    versionDatos,
    hashPacks,
    hashMarket,
    ultimosCambios: log,
    historial
  };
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
  extraerPacksTradicionalesDeRSC
};
