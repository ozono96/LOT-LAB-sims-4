/* ==========================================================
   PLANIFICADOR DE GASTOS — LOT-LAB SIMS 4
   js/planificador-core.js
   Motor de datos, persistencia, optimización y cálculo
   ========================================================== */

(function(window) {
    "use strict";

    // ── MONEDAS DISPONIBLES Y CONFIGURACIÓN INICIAL ──
    const MONEDAS_CONFIG = [
        { codigo: "EUR", nombre: "Euro", simbolo: "€", bandera: "eu", decimales: 2 },
        { codigo: "USD", nombre: "Dólar estadounidense", simbolo: "$", bandera: "us", decimales: 2 },
        { codigo: "MXN", nombre: "Peso mexicano", simbolo: "$", bandera: "mx", decimales: 2 },
        { codigo: "ARS", nombre: "Peso argentino", simbolo: "$", bandera: "ar", decimales: 2 },
        { codigo: "COP", nombre: "Peso colombiano", simbolo: "$", bandera: "co", decimales: 0 },
        { codigo: "CLP", nombre: "Peso chileno", simbolo: "$", bandera: "cl", decimales: 0 },
        { codigo: "BRL", nombre: "Real brasileño", simbolo: "R$", bandera: "br", decimales: 2 }
    ];

    // Paquetes oficiales de Moolas (Respaldo garantizado si falla la red)
    const PAQUETES_MOOLAS_DEFAULT = [
        { id: "moola-200", moolas: 200, precio: 1.99 },
        { id: "moola-300", moolas: 300, precio: 2.99 },
        { id: "moola-400", moolas: 400, precio: 3.99 },
        { id: "moola-500", moolas: 500, precio: 4.99 },
        { id: "moola-600", moolas: 600, precio: 5.99 },
        { id: "moola-700", moolas: 700, precio: 6.99 },
        { id: "moola-800", moolas: 800, precio: 7.99 },
        { id: "moola-900", moolas: 900, precio: 8.99 },
        { id: "moola-1000", moolas: 1000, precio: 9.99 },
        { id: "moola-1100", moolas: 1100, precio: 10.99 },
        { id: "moola-1200", moolas: 1200, precio: 11.99 },
        { id: "moola-1300", moolas: 1300, precio: 12.99 },
        { id: "moola-2600", moolas: 2600, precio: 24.99 },
        { id: "moola-5500", moolas: 5500, precio: 49.99 }
    ];

    // ── ESTADO GLOBAL DEL PLANIFICADOR ──
    const Estado = {
        iniciado: false,
        catalogoPacks: [],
        catalogoMarketplace: [],
        itemsPorId: new Map(),
        paquetesMoolas: PAQUETES_MOOLAS_DEFAULT,

        // Moneda y cotizaciones
        monedaActual: "EUR",
        tasasCambio: { EUR: 1.0, USD: 1.0725, MXN: 21.65, ARS: 1065.50, COP: 4720.00, CLP: 1045.00, BRL: 6.18 },
        fechaCotizacion: "2026-11-08",
        fuenteCotizacion: "European Central Bank / Open Exchange Rates",

        // Selección central persistente
        seleccionCentral: new Set(),

        // Vinculación entre catálogo, lista de deseos y calculadora
        deseosVinculada: true,
        deseosSeleccion: new Set(),
        deseosMetadatos: {}, // { [id]: { prioridad: 'normal'|'alta'|'baja', favorito: boolean, proximoObjetivo: boolean, ordenManual: number } }
        deseosCuadrosTexto: [],
        deseosStickers: [],
        deseosLayout: {},
        categoriasAbiertas: [],
        ordenCatalogo: "fecha_desc",
        deseosConfig: {
            titulo: "Mi Lista de Deseos Sims 4",
            estilo: "elegante", // 'elegante' | 'collage'
            ancho: "estandar", // 'compacto' | 'estandar' | 'panoramico' | 'superpanoramico'
            
            // Fondo base (4 modos independientes)
            fondoBaseModo: "web", // 'solido' | 'degradado' | 'tema' | 'web'
            fondoSolidoColor: "#242834",
            fondoDegradadoColor1: "#1e293b",
            fondoDegradadoColor2: "#0f172a",
            fondoDegradadoDireccion: "vertical", // 'vertical' | 'horizontal'

            // Patrones decorativos (capa independiente)
            patronModo: "puntos", // 'ninguno' | 'puntos' | 'plumbobs-ordenados' | 'plumbobs-desordenados'
            patronColorModo: "tema", // 'tema' | 'paleta'
            patronPaletaColores: ["#2ECC71", "#38BDF8", "#F59E0B"], // 1 a 5 colores

            // Retrocompatibilidad
            fondoCollage: "puntos",
            fondoElegante: "web",

            mostrarPrecios: true,
            mostrarTotal: true,
            mostrarInsignias: true
        },

        // Calculadora
        calcVinculada: true,
        calcSeleccion: new Set(),
        calcModoPromo: false
    };

    // ── HELPERS DE PERSISTENCIA (localStorage) ──
    const STORAGE_KEY_SELECCION = "lotlab_plan_seleccion_central";
    const STORAGE_KEY_MONEDA = "lotlab_plan_moneda";
    const STORAGE_KEY_TASAS = "lotlab_plan_tasas_cache";
    const STORAGE_KEY_LISTAS_GUARDADAS = "lotlab_plan_listas_guardadas";
    const STORAGE_KEY_DESEOS_CONFIG = "lotlab_plan_deseos_config";
    const STORAGE_KEY_METADATOS = "lotlab_plan_deseos_metadatos";
    const STORAGE_KEY_CUADROS_TEXTO = "lotlab_plan_deseos_cuadros_texto";
    const STORAGE_KEY_STICKERS = "lotlab_plan_deseos_stickers";
    const STORAGE_KEY_DESEOS_LAYOUT = "lotlab_plan_deseos_layout";
    const STORAGE_KEY_CATEGORIAS_ABIERTAS = "lotlab_plan_categorias_abiertas";
    const STORAGE_KEY_ORDEN_CATALOGO = "lotlab_plan_orden_catalogo";

    function cargarPreferenciasLocales() {
        try {
            const selGuardada = localStorage.getItem(STORAGE_KEY_SELECCION);
            if (selGuardada) {
                const arr = JSON.parse(selGuardada);
                if (Array.isArray(arr)) {
                    Estado.seleccionCentral = new Set(arr);
                    Estado.deseosSeleccion = new Set(arr);
                    Estado.calcSeleccion = new Set(arr);
                }
            }

            const monGuardada = localStorage.getItem(STORAGE_KEY_MONEDA);
            if (monGuardada && MONEDAS_CONFIG.some(m => m.codigo === monGuardada)) {
                Estado.monedaActual = monGuardada;
            }

            const cfgGuardada = localStorage.getItem(STORAGE_KEY_DESEOS_CONFIG);
            if (cfgGuardada) {
                Estado.deseosConfig = { ...Estado.deseosConfig, ...JSON.parse(cfgGuardada) };
            }

            const metaGuardada = localStorage.getItem(STORAGE_KEY_METADATOS);
            if (metaGuardada) {
                Estado.deseosMetadatos = JSON.parse(metaGuardada);
            }

            const layoutGuardado = localStorage.getItem(STORAGE_KEY_DESEOS_LAYOUT);
            if (layoutGuardado) {
                try { Estado.deseosLayout = JSON.parse(layoutGuardado) || {}; } catch(e) {}
            }
            const cuadrosGuardados = localStorage.getItem(STORAGE_KEY_CUADROS_TEXTO);
            if (cuadrosGuardados) {
                Estado.deseosCuadrosTexto = JSON.parse(cuadrosGuardados) || [];
            }
            const stickersGuardados = localStorage.getItem(STORAGE_KEY_STICKERS);
            if (stickersGuardados) {
                try {
                    const parsedStickers = JSON.parse(stickersGuardados);
                    Estado.deseosStickers = Array.isArray(parsedStickers) ? parsedStickers : [];
                } catch(e) {
                    Estado.deseosStickers = [];
                }
            }

            const catGuardadas = localStorage.getItem(STORAGE_KEY_CATEGORIAS_ABIERTAS);
            if (catGuardadas) {
                try {
                    Estado.categoriasAbiertas = JSON.parse(catGuardadas) || [];
                } catch(e) {
                    Estado.categoriasAbiertas = [];
                }
            }

            const ordGuardado = localStorage.getItem(STORAGE_KEY_ORDEN_CATALOGO);
            if (ordGuardado) {
                Estado.ordenCatalogo = ordGuardado;
            }
        } catch (e) {
            console.error("[PlanificadorCore] Error al cargar de localStorage:", e.message, e.stack);
        }
    }

    function guardarSeleccionCentral() {
        try {
            localStorage.setItem(STORAGE_KEY_SELECCION, JSON.stringify([...Estado.seleccionCentral]));
        } catch (e) {}
    }

    function guardarConfigDeseos() {
        try {
            localStorage.setItem(STORAGE_KEY_DESEOS_CONFIG, JSON.stringify(Estado.deseosConfig));
            localStorage.setItem(STORAGE_KEY_METADATOS, JSON.stringify(Estado.deseosMetadatos));
            localStorage.setItem(STORAGE_KEY_CUADROS_TEXTO, JSON.stringify(Estado.deseosCuadrosTexto || []));
            localStorage.setItem(STORAGE_KEY_STICKERS, JSON.stringify(Estado.deseosStickers || []));
            localStorage.setItem(STORAGE_KEY_DESEOS_LAYOUT, JSON.stringify(Estado.deseosLayout || {}));
            localStorage.setItem(STORAGE_KEY_ORDEN_CATALOGO, Estado.ordenCatalogo || "relevancia");
        } catch (e) {}
    }

    function guardarCategoriasAbiertas() {
        try {
            localStorage.setItem(STORAGE_KEY_CATEGORIAS_ABIERTAS, JSON.stringify(Estado.categoriasAbiertas || []));
        } catch (e) {}
    }

    function guardarMoneda() {
        try {
            localStorage.setItem(STORAGE_KEY_MONEDA, Estado.monedaActual);
        } catch (e) {}
    }

    // ── PARSEO DE PRECIOS ──
    function parsePrecioPacks(pack) {
        if (!pack) return { normal: 0, promocional: null, enOferta: false, descuentoPorcentaje: 0, esGratis: true, texto: "Gratis" };
        if (pack.tipo === "Juego base" || pack.tipo === "Pack gratuito") {
            return { normal: 0, promocional: null, enOferta: false, descuentoPorcentaje: 0, esGratis: true, texto: "Gratis" };
        }

        let normal = 0;
        let promocional = null;

        if (pack.precioSugerido !== undefined && pack.precioSugerido !== null && String(pack.precioSugerido).trim() !== "") {
            if (typeof pack.precioSugerido === "number" && !isNaN(pack.precioSugerido)) {
                normal = pack.precioSugerido;
            } else {
                const raw = String(pack.precioSugerido).trim().toLowerCase();
                if (raw === "gratis" || raw === "0" || raw === "0€" || raw === "0,00€") {
                    normal = 0;
                } else {
                    const num = parseFloat(raw.replace("€", "").replace(/\s/g, "").replace(",", "."));
                    normal = isNaN(num) ? 0 : num;
                }
            }
        } else if (typeof pack.precioNormal === "number" && !isNaN(pack.precioNormal)) {
            normal = pack.precioNormal;
        } else if (typeof pack.precio === "number" && !isNaN(pack.precio)) {
            normal = pack.precio;
        }

        const estadoEA = pack.estadoPromocion || "";
        const finPromoTs = pack.fechaFinPromo ? Date.parse(pack.fechaFinPromo) : NaN;
        const promoCaducada = !isNaN(finPromoTs) && finPromoTs < Date.now();
        const errorConsultaPromo = estadoEA === "error_consulta";
        const estadoInvalidoPromo = promoCaducada
            || estadoEA === "sin_oferta"
            || estadoEA === "oferta_finalizada"
            || estadoEA === "error_consulta"
            || estadoEA === "pendiente_comprobar"
            || pack.ofertaVerificada === false;

        if (!estadoInvalidoPromo &&
            pack.enOferta !== false &&
            typeof pack.precioPromocional === "number" &&
            !isNaN(pack.precioPromocional) &&
            pack.precioPromocional >= 0 &&
            pack.precioPromocional < normal) {
            promocional = pack.precioPromocional;
        }

        const enOferta = promocional !== null;
        const descuentoPorcentaje = enOferta && normal > 0
            ? (typeof pack.descuentoPorcentaje === "number" && pack.descuentoPorcentaje > 0
                ? pack.descuentoPorcentaje
                : Math.round((1 - promocional / normal) * 100))
            : 0;
        const esGratis = normal === 0;
        const texto = esGratis ? "Gratis" : `${normal.toFixed(2).replace(".", ",")} €`;
        return {
            normal,
            promocional,
            enOferta,
            descuentoPorcentaje,
            esGratis,
            texto,
            estadoPromocion: promoCaducada ? "oferta_finalizada" : (estadoEA || (enOferta ? "oferta_activa" : "sin_oferta")),
            ofertaVerificada: errorConsultaPromo ? false : (pack.ofertaVerificada !== false),
            errorConsultaPromo,
            fechaFinPromo: pack.fechaFinPromo || null
        };
    }

    function parseMoolaNumber(valor) {
        if (typeof valor === "number" && !isNaN(valor) && isFinite(valor)) {
            return Math.round(valor);
        }
        if (typeof valor === "string") {
            const cleaned = valor.trim().replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(/,(?=\d{3}(?:\D|$))/g, "");
            const match = cleaned.match(/-?\d+/);
            if (match) return parseInt(match[0], 10);
        }
        return null;
    }

    function parsePrecioMarket(item) {
        if (!item) {
            return {
                normal: 0,
                promocional: null,
                esGratis: true,
                texto: "Gratis",
                estadoOferta: "gratuito",
                ofertaVerificada: true,
                descuentoPorcentaje: 0
            };
        }
        const esGratuito = item.esGratuito === true ||
            item.tipoGratuidad === "temporal_promocional" ||
            item.tipoGratuidad === "permanente" ||
            item.precioHistorico === "0 Moola" ||
            (typeof item.precioSugerido === "string" && (item.precioSugerido.toLowerCase().includes("gratis") || item.precioSugerido.toLowerCase().startsWith("0 moola")));

        if (esGratuito) {
            return {
                normal: 0,
                promocional: null,
                esGratis: true,
                texto: "Gratis",
                estadoOferta: "gratuito",
                ofertaVerificada: true,
                descuentoPorcentaje: 0
            };
        }

        let normal = 0;
        const parsedNormal = parseMoolaNumber(item.precioNormal);
        const parsedPrecio = parseMoolaNumber(item.precio);
        const parsedSugerido = parseMoolaNumber(item.precioSugerido);

        if (parsedNormal !== null && parsedNormal >= 0) {
            normal = parsedNormal;
        } else if (parsedPrecio !== null && parsedPrecio >= 0) {
            normal = parsedPrecio;
        } else if (parsedSugerido !== null && parsedSugerido >= 0) {
            normal = parsedSugerido;
        }

        const tieneCampoPromo = item.precioPromocional !== undefined;
        const rawPromo = parseMoolaNumber(item.precioPromocional);
        const finPromoTs = item.fechaFinPromo ? Date.parse(item.fechaFinPromo) : NaN;
        const promoCaducada = !isNaN(finPromoTs) && finPromoTs < Date.now();
        const estadoEA = item.estadoPromocion || "";
        const errorConsultaPromo = estadoEA === "error_consulta";

        let promocional = null;
        let estadoOferta = "no_verificada";
        let ofertaVerificada = false;
        let descuentoPorcentaje = 0;

        if (normal === 0) {
            estadoOferta = "gratuito";
            ofertaVerificada = true;
        } else if (promoCaducada || estadoEA === "sin_oferta" || estadoEA === "oferta_finalizada") {
            promocional = null;
            estadoOferta = promoCaducada || estadoEA === "oferta_finalizada" ? "oferta_finalizada" : "sin_oferta";
            ofertaVerificada = true;
        } else if (errorConsultaPromo || estadoEA === "pendiente_comprobar" || item.ofertaVerificada === false) {
            promocional = null;
            estadoOferta = errorConsultaPromo ? "error_consulta" : "no_verificada";
            ofertaVerificada = false;
        } else if (rawPromo !== null) {
            ofertaVerificada = !errorConsultaPromo;
            if (rawPromo >= 0 && rawPromo < normal) {
                promocional = rawPromo;
                estadoOferta = "en_oferta";
                descuentoPorcentaje = Math.round(((normal - promocional) / normal) * 100);
            } else {
                // Precio promocional igual o superior al normal, o negativo: oferta inválida/inconsistente
                promocional = null;
                estadoOferta = "inconsistente";
            }
        } else if (tieneCampoPromo && item.precioPromocional === null) {
            estadoOferta = "sin_oferta";
            ofertaVerificada = !errorConsultaPromo;
        } else if (typeof item.descuentoPorcentaje === "number" && item.descuentoPorcentaje === 0) {
            estadoOferta = "sin_oferta";
            ofertaVerificada = !errorConsultaPromo;
        } else if (parsedNormal !== null) {
            estadoOferta = "sin_oferta";
            ofertaVerificada = !errorConsultaPromo;
        } else {
            // Sin datos explícitos de oferta (solo precioSugerido): no asumir descuento
            estadoOferta = "no_verificada";
            ofertaVerificada = false;
        }

        const texto = normal > 0 ? `${normal.toLocaleString("es-ES")} Moolas` : "Gratis";
        return {
            normal,
            promocional,
            esGratis: normal === 0,
            texto,
            estadoOferta,
            ofertaVerificada,
            errorConsultaPromo,
            descuentoPorcentaje
        };
    }

    // ── CARGA DE DATOS (Catálogos, Paquetes y Cotizaciones) ──
    async function inicializarCore() {
        if (Estado.iniciado) return true;
        cargarPreferenciasLocales();

        try {
            const assetUrl = typeof window.lotlabAssetUrl === "function" ? window.lotlabAssetUrl : (u => u);
            const [respPacks, respMarket, respMoolas, respTasas] = await Promise.allSettled([
                fetch(assetUrl("data/catalogo-packs.json")).then(r => r.json()),
                fetch(assetUrl("data/catalogo-marketplace.json")).then(r => r.json()),
                fetch(assetUrl("data/moola-paquetes.json")).then(r => r.json()),
                fetch(assetUrl("data/tasas-cambio.json")).then(r => r.json())
            ]);

            // 1. Catálogo Packs tradicionales
            if (respPacks.status === "fulfilled" && respPacks.value?.packs) {
                if (typeof window.registrarMetadatosPacksIconos === "function") {
                    window.registrarMetadatosPacksIconos(respPacks.value.packs);
                }
                Estado.catalogoPacks = respPacks.value.packs.map(p => {
                    const precios = parsePrecioPacks(p);
                    // Mapear categoría del juego canónica
                    let categoriaLimpia = "Kits";
                    const t = (p.tipo || "").toLowerCase();
                    if (t.includes("expansión") || t.includes("expansion")) categoriaLimpia = "Expansiones";
                    else if (t.includes("contenido")) categoriaLimpia = "Packs de contenido";
                    else if (t.includes("accesorio")) categoriaLimpia = "Packs de accesorios";
                    else if (t.includes("kit")) categoriaLimpia = "Kits";
                    else if (t.includes("base") || t.includes("gratuito")) categoriaLimpia = "Packs gratuitos";

                    const itemNorm = {
                        id: p.id,
                        codigo: p.codigo,
                        nombre: p.nombreCorto || p.nombreOficial,
                        nombreOficial: p.nombreOficial,
                        tipoOriginal: p.tipo,
                        categoria: categoriaLimpia,
                        origen: "tradicional",
                        fechaLanzamiento: p.fechaLanzamiento || "",
                        portada: p.portada || (typeof window.iconoRepresentativoCategoriaPack === "function" ? window.iconoRepresentativoCategoriaPack(p.tipo) : "img/Iconospacksfaltantes/Basegame.webp"),
                        icono: typeof window.resolverIconoPack === "function" ? window.resolverIconoPack(p) : (p.icono || "img/Iconospacksfaltantes/Basegame.webp"),
                        precioNormal: precios.normal,
                        precioPromocional: precios.promocional,
                        enOferta: precios.enOferta,
                        estadoPromocion: precios.estadoPromocion,
                        ofertaVerificada: precios.ofertaVerificada,
                        errorConsultaPromo: precios.errorConsultaPromo,
                        fechaFinPromo: precios.fechaFinPromo,
                        descuentoPorcentaje: precios.descuentoPorcentaje,
                        esGratis: precios.esGratis,
                        precioTexto: precios.texto
                    };
                    Estado.itemsPorId.set(itemNorm.id, itemNorm);
                    return itemNorm;
                });
            }

            // 2. Catálogo Marketplace
            if (respMarket.status === "fulfilled" && respMarket.value?.items) {
                if (typeof window.registrarMetadatosPacksIconos === "function") {
                    window.registrarMetadatosPacksIconos(respMarket.value.items);
                }
                Estado.catalogoMarketplace = respMarket.value.items.map(m => {
                    const precios = parsePrecioMarket(m);
                    const tipoContRaw = (m.tipoContenido || "").toLowerCase().trim();
                    let subcat = "Sin clasificar";
                    if (tipoContRaw === "cas") subcat = "CAS";
                    else if (tipoContRaw === "ambos") subcat = "Ambos";
                    else if (tipoContRaw === "construir_comprar" || tipoContRaw === "construir") subcat = "Construir";

                    const itemNorm = {
                        id: m.id || m.codigo,
                        codigo: m.codigo,
                        nombre: m.nombreCorto || m.nombreOficial,
                        nombreOficial: m.nombreOficial,
                        tipoOriginal: m.tipo,
                        tipoContenido: tipoContRaw,
                        categoria: "Market Packs",
                        subcategoria: subcat,
                        creador: m.creador || "Oficial",
                        origen: "marketplace",
                        fechaLanzamiento: m.fechaLanzamiento || "",
                        portada: m.portada || "img/Iconospacksfaltantes/Marketpacks.webp",
                        icono: typeof window.resolverIconoPack === "function" ? window.resolverIconoPack(m, "Marketplace") : (m.icono || "img/Iconospacksfaltantes/Marketpacks.webp"),
                        precioMoolasNormal: precios.normal,
                        precioMoolasPromocional: precios.promocional,
                        estadoOfertaMarket: precios.estadoOferta,
                        ofertaVerificada: precios.ofertaVerificada,
                        errorConsultaPromo: Boolean(precios.errorConsultaPromo),
                        estadoPromocion: m.estadoPromocion || null,
                        ultimaVerificacionEA: m.ultimaVerificacionEA || null,
                        fechaFinPromo: m.fechaFinPromo || null,
                        descuentoMoolasPorcentaje: precios.descuentoPorcentaje,
                        esGratis: precios.esGratis,
                        precioTexto: precios.texto
                    };
                    Estado.itemsPorId.set(itemNorm.id, itemNorm);
                    return itemNorm;
                }).sort((a, b) => {
                    const cmpFecha = (b.fechaLanzamiento || "").localeCompare(a.fechaLanzamiento || "");
                    if (cmpFecha !== 0) return cmpFecha;
                    return (a.nombre || "").localeCompare(b.nombre || "");
                });
            }

            // 3. Paquetes de Moolas (todos los válidos y disponibles del CMS, sin limitar a destacados)
            if (respMoolas.status === "fulfilled" && Array.isArray(respMoolas.value?.paquetes)) {
                Estado.paquetesMoolas = respMoolas.value.paquetes.filter(p =>
                    p && p.activo !== false && p.disponibleEA !== false && Number(p.moolas) > 0
                );
            }

            // 4. Cotizaciones locales
            if (respTasas.status === "fulfilled" && respTasas.value?.tasas) {
                Estado.tasasCambio = { ...Estado.tasasCambio, ...respTasas.value.tasas };
                if (respTasas.value.fechaActualizacion) Estado.fechaCotizacion = respTasas.value.fechaActualizacion;
                if (respTasas.value.fuente) Estado.fuenteCotizacion = respTasas.value.fuente;
            }

            // Actualizar tasas en vivo si hay conexión
            actualizarTasasEnVivo();

            Estado.iniciado = true;
            return true;
        } catch (err) {
            console.error("[PlanificadorCore] Error al inicializar:", err);
            return false;
        }
    }

    // ── ACTUALIZACIÓN DE COTIZACIONES EN VIVO ──
    async function actualizarTasasEnVivo() {
        try {
            // Comprobar si ya se actualizó hoy en este navegador
            const cacheRaw = localStorage.getItem(STORAGE_KEY_TASAS);
            const hoy = new Date().toISOString().slice(0, 10);
            if (cacheRaw) {
                const cache = JSON.parse(cacheRaw);
                if (cache.fecha === hoy && cache.tasas) {
                    Estado.tasasCambio = { ...Estado.tasasCambio, ...cache.tasas };
                    Estado.fechaCotizacion = cache.fecha;
                    return;
                }
            }

            // Llamada a API pública abierta y gratuita (exchangerate-api open version)
            const res = await fetch("https://open.er-api.com/v6/latest/EUR");
            if (!res.ok) throw new Error("HTTP error " + res.status);
            const data = await res.json();
            if (data && data.rates) {
                const nuevasTasas = {};
                ["USD", "MXN", "ARS", "COP", "CLP", "BRL"].forEach(cod => {
                    if (data.rates[cod]) nuevasTasas[cod] = data.rates[cod];
                });
                Estado.tasasCambio = { ...Estado.tasasCambio, ...nuevasTasas };
                Estado.fechaCotizacion = (data.time_last_update_utc ? data.time_last_update_utc.slice(0, 16) : hoy);
                localStorage.setItem(STORAGE_KEY_TASAS, JSON.stringify({
                    fecha: hoy,
                    fechaDisplay: Estado.fechaCotizacion,
                    tasas: nuevasTasas
                }));
            }
        } catch (err) {
            // Mantiene sin problema las cotizaciones de respaldo de data/tasas-cambio.json
            console.info("[PlanificadorCore] Usando cotización almacenada:", Estado.fechaCotizacion);
        }
    }

    // ── CONVERSIÓN DE MONEDA ──
    function convertir(importeEur, codigoMoneda = Estado.monedaActual) {
        if (!importeEur || isNaN(importeEur)) return 0;
        if (codigoMoneda === "EUR") return importeEur;
        const tasa = Estado.tasasCambio[codigoMoneda] || 1;
        return importeEur * tasa;
    }

    function formatearMoneda(importeEur, codigoMoneda = Estado.monedaActual) {
        const conf = MONEDAS_CONFIG.find(m => m.codigo === codigoMoneda) || MONEDAS_CONFIG[0];
        const convertido = convertir(importeEur, codigoMoneda);
        const dec = conf.decimales;
        const formatted = convertido.toLocaleString("es-ES", {
            minimumFractionDigits: dec,
            maximumFractionDigits: dec
        });
        return `${formatted} ${conf.simbolo}`;
    }

    function calcularMCD(a, b) {
        a = Math.abs(Math.round(a));
        b = Math.abs(Math.round(b));
        while (b) {
            const t = b;
            b = a % b;
            a = t;
        }
        return a;
    }

    // ── ALGORITMOS DE OPTIMIZACIÓN DE MOOLAS (100% DINÁMICO DESDE CMS) ──
    function resolverMoolas(targetMoolas, usarPromosParam = null) {
        const crearVacio = (usadas = 0) => ({
            paquetes: [],
            totalMoolas: 0,
            totalPaquetesUnidades: 0,
            costeEuros: 0,
            moolasUsadas: usadas,
            moolasSobrantes: 0,
            costePorMoola: 0,
            costePor100Moolas: 0,
            rentabilidadTexto: "-",
            motivo: "No se requieren paquetes de Moolas para esta selección."
        });

        if (!targetMoolas || targetMoolas <= 0) {
            return { altA: crearVacio(0), altB: crearVacio(0), altB2: crearVacio(0) };
        }

        const modoPromo = (usarPromosParam !== null) ? Boolean(usarPromosParam) : Boolean(Estado.calcModoPromo);

        const pkgs = [...(Estado.paquetesMoolas || [])].filter(p => {
            if (!p || p.activo === false || p.disponibleEA === false) return false;
            const m = Number(p.moolas);
            if (!Number.isFinite(m) || m <= 0) return false;
            const pBase = (typeof p.precioNormal === "number" && Number.isFinite(p.precioNormal))
                ? p.precioNormal
                : Number(p.precio);
            const pEfec = (modoPromo && typeof p.precioPromocional === "number" && Number.isFinite(p.precioPromocional) && p.precioPromocional > 0)
                ? p.precioPromocional
                : pBase;
            return Number.isFinite(pEfec) && pEfec > 0;
        });

        if (pkgs.length === 0) {
            return { altA: crearVacio(targetMoolas), altB: crearVacio(targetMoolas), altB2: crearVacio(targetMoolas) };
        }

        let step = pkgs.reduce((g, p) => calcularMCD(g, Math.round(Number(p.moolas))), 0);
        if (!step || step < 1) step = 1;
        if (targetMoolas % step !== 0) step = calcularMCD(step, targetMoolas % step);

        const pkgItems = pkgs.map((p, idx) => {
            const pBase = (typeof p.precioNormal === "number" && Number.isFinite(p.precioNormal))
                ? p.precioNormal
                : Number(p.precio);
            const precioEfectivo = (modoPromo && typeof p.precioPromocional === "number" && Number.isFinite(p.precioPromocional) && p.precioPromocional > 0 && p.precioPromocional < pBase)
                ? p.precioPromocional
                : pBase;
            return {
                ...p,
                idx,
                moolas: Math.round(Number(p.moolas)),
                precioEfectivo,
                steps: Math.round(Number(p.moolas) / step),
                cents: Math.round(precioEfectivo * 100)
            };
        }).filter(p => p.steps > 0 && p.cents > 0);

        pkgItems.sort((a, b) => b.moolas - a.moolas);

        const maxPackMoolas = Math.max(...pkgItems.map(p => p.moolas), 100);
        const targetSteps = Math.ceil(targetMoolas / step);
        const maxSteps = targetSteps + Math.ceil(maxPackMoolas / step);
        const INF = 1e12;

        // DP exacto: para cada cantidad alcanzable `s * step`, guardar el coste mínimo exacto en céntimos
        // y desempatar únicamente a igualdad exacta de céntimos por menor número de paquetes.
        const dpCost = new Float64Array(maxSteps + 1).fill(INF);
        const dpCount = new Int32Array(maxSteps + 1).fill(1e9);
        const dpParent = new Int32Array(maxSteps + 1).fill(-1);

        dpCost[0] = 0;
        dpCount[0] = 0;

        for (let s = 1; s <= maxSteps; s++) {
            for (const p of pkgItems) {
                if (s >= p.steps) {
                    const prevCost = dpCost[s - p.steps];
                    if (prevCost < INF) {
                        const c = prevCost + p.cents;
                        const cnt = dpCount[s - p.steps] + 1;
                        if (c < dpCost[s] || (c === dpCost[s] && cnt < dpCount[s])) {
                            dpCost[s] = c;
                            dpCount[s] = cnt;
                            dpParent[s] = p.idx;
                        }
                    }
                }
            }
        }

        // DP 2 (para B2): minimizar estrictamente el número de paquetes individuales
        const dpCountMin = new Int32Array(maxSteps + 1).fill(1e9);
        const dpCountCost = new Float64Array(maxSteps + 1).fill(INF);
        const dpCountParent = new Int32Array(maxSteps + 1).fill(-1);

        dpCountMin[0] = 0;
        dpCountCost[0] = 0;

        for (let s = 1; s <= maxSteps; s++) {
            for (const p of pkgItems) {
                if (s >= p.steps && dpCountMin[s - p.steps] < 1e9) {
                    const ncnt = dpCountMin[s - p.steps] + 1;
                    const nc = dpCountCost[s - p.steps] + p.cents;
                    if (ncnt < dpCountMin[s] || (ncnt === dpCountMin[s] && nc < dpCountCost[s])) {
                        dpCountMin[s] = ncnt;
                        dpCountCost[s] = nc;
                        dpCountParent[s] = p.idx;
                    }
                }
            }
        }

        function buildResult(bestS, motivo, usarMinCountDP = false) {
            const costArr = usarMinCountDP ? dpCountCost : dpCost;
            const parentArr = usarMinCountDP ? dpCountParent : dpParent;
            if (bestS === -1 || costArr[bestS] >= INF) {
                return crearVacio(targetMoolas);
            }
            const counts = {};
            let curr = bestS;
            while (curr > 0) {
                const pIdx = parentArr[curr];
                if (pIdx === -1) break;
                const p = pkgItems.find(x => x.idx === pIdx) || pkgs[pIdx];
                if (p) counts[p.id] = (counts[p.id] || 0) + 1;
                curr -= p.steps;
            }

            const lista = [];
            let totalPaquetesUnidades = 0;
            pkgs.forEach(pkg => {
                if (counts[pkg.id]) {
                    const pItem = pkgItems.find(x => x.id === pkg.id) || pkg;
                    const precioUnit = pItem.precioEfectivo || pkg.precio;
                    totalPaquetesUnidades += counts[pkg.id];
                    lista.push({
                        paquete: pkg,
                        cantidad: counts[pkg.id],
                        precioUnitario: precioUnit,
                        subtotalEuros: Math.round(counts[pkg.id] * precioUnit * 100) / 100
                    });
                }
            });

            lista.sort((a, b) => b.paquete.moolas - a.paquete.moolas);

            const totalMoolasObtenidas = bestS * step;
            const waste = Math.max(0, totalMoolasObtenidas - targetMoolas);
            const costeFinal = Math.round(costArr[bestS]) / 100;
            const costePorMoola = totalMoolasObtenidas > 0 ? (costeFinal / totalMoolasObtenidas) : 0;
            const costePor100Moolas = Math.round(costePorMoola * 100 * 10000) / 10000;
            const rentabilidadTexto = totalMoolasObtenidas > 0 ? (costePor100Moolas.toFixed(2).replace(".", ",") + " € / 100 Moolas") : "-";

            return {
                paquetes: lista,
                totalMoolas: totalMoolasObtenidas,
                totalPaquetesUnidades,
                costeEuros: costeFinal,
                moolasUsadas: targetMoolas,
                moolasSobrantes: waste,
                costePorMoola,
                costePor100Moolas,
                rentabilidadTexto,
                motivo
            };
        }

        // Alternativa B: Comprar lo justo (menor desembolso inmediato)
        // Minimiza estrictamente el precio total para cubrir la cantidad solicitada.
        // Desempate a igualdad de precio: menor excedente de Moolas -> menos paquetes.
        let bestB = -1;
        let minCostB = INF;
        let minWasteB = INF;
        let minCountB = INF;

        for (let s = targetSteps; s <= maxSteps; s++) {
            if (dpCost[s] >= INF) continue;
            const costCents = dpCost[s];
            const waste = (s * step) - targetMoolas;
            const count = dpCount[s];

            if (
                bestB === -1 ||
                costCents < minCostB ||
                (costCents === minCostB && (waste < minWasteB || (waste === minWasteB && count < minCountB)))
            ) {
                bestB = s;
                minCostB = costCents;
                minWasteB = waste;
                minCountB = count;
            }
        }

        // Alternativa A: Máxima rentabilidad real (menor coste por 100 Moolas)
        // Evalúa todas las combinaciones válidas en [targetSteps, maxSteps] sin penalizar el saldo sobrante.
        // Toma 2.000 Moolas sobrantes como referencia orientativa:
        //   - Hasta 2.000 Moolas de excedente compite normalmente exigiendo al menos 1,5% de mejora unitaria.
        //   - Por encima de 2.000 Moolas de excedente exige una ventaja económica creciente (+5% por cada 1.000 Moolas extra),
        //     evitando recomendaciones desproporcionadas sin convertir 2.000 en un límite absoluto.
        const rateB = bestB !== -1 ? (dpCost[bestB] / (bestB * step)) : INF;
        const maxOutlayA = bestB !== -1 ? Math.max(dpCost[bestB] * 4, dpCost[bestB] + 3500) : INF;
        const UMBRAL_BASE_MEJORA = 0.015;
        const REF_EXCEDENTE_A = 2000;
        const mejoraMinimaRequerida = (waste) => {
            if (waste <= REF_EXCEDENTE_A) return UMBRAL_BASE_MEJORA;
            return Math.min(0.40, UMBRAL_BASE_MEJORA + ((waste - REF_EXCEDENTE_A) / 1000) * 0.05);
        };

        const candidatosA = [];
        for (let s = targetSteps; s <= maxSteps; s++) {
            if (dpCost[s] >= INF) continue;
            const costCents = dpCost[s];
            const moolasTot = s * step;
            const rate = costCents / moolasTot;
            const waste = moolasTot - targetMoolas;
            if (bestB !== -1 && costCents > minCostB) {
                if (costCents > maxOutlayA) continue;
                const reqMejora = mejoraMinimaRequerida(waste);
                if (rate > rateB * (1 - reqMejora)) continue;
            }
            candidatosA.push({
                s,
                costCents,
                moolasTot,
                rate,
                waste,
                count: dpCount[s]
            });
        }

        let bestA = bestB;
        if (candidatosA.length > 0) {
            candidatosA.sort((a, b) => a.costCents - b.costCents || a.waste - b.waste || a.count - b.count);
            let elegido = candidatosA[0];
            for (const cand of candidatosA) {
                const reqMejora = cand.waste > elegido.waste ? mejoraMinimaRequerida(cand.waste) : UMBRAL_BASE_MEJORA;
                if (cand.rate < elegido.rate * (1 - reqMejora)) {
                    elegido = cand;
                } else if (Math.abs(cand.rate - elegido.rate) <= 1e-12 && cand.costCents < elegido.costCents) {
                    elegido = cand;
                }
            }
            bestA = elegido.s;
        }

        // Alternativa B2: Comprar con menos paquetes (menor número de unidades individuales)
        // Sin perder de vista el coste: descarta combinaciones que encarezcan desproporcionadamente (> 25%) respecto a B1
        // cuando existe una opción razonable con menos unidades. Desempate: menor coste total -> menor sobrante.
        const maxCostB2 = bestB !== -1 ? Math.round(minCostB * 1.25) : INF;
        let bestB2 = -1;
        let minCountB2 = 1e9;
        let minCostB2 = INF;
        let minWasteB2 = INF;

        const buscarBestB2 = (limiteCoste) => {
            let sel = -1, mc = 1e9, mcost = INF, mw = INF;
            for (let s = targetSteps; s <= maxSteps; s++) {
                if (dpCountMin[s] >= 1e9 || dpCountCost[s] >= INF) continue;
                const costCents = dpCountCost[s];
                if (costCents > limiteCoste) continue;
                const count = dpCountMin[s];
                const waste = (s * step) - targetMoolas;
                if (
                    sel === -1 ||
                    count < mc ||
                    (count === mc && (costCents < mcost || (costCents === mcost && waste < mw)))
                ) {
                    sel = s; mc = count; mcost = costCents; mw = waste;
                }
            }
            return { sel, mc, mcost, mw };
        };

        let resB2Search = buscarBestB2(maxCostB2);
        if (resB2Search.sel === -1) resB2Search = buscarBestB2(INF);
        bestB2 = resB2Search.sel;
        minCountB2 = resB2Search.mc;
        minCostB2 = resB2Search.mcost;
        minWasteB2 = resB2Search.mw;

        const resumenA = buildResult(bestA, "");
        const resumenB = buildResult(bestB, "");
        const resumenB2 = buildResult(bestB2, "", true);

        const diferenciaCosteB2VsB1 = (bestB !== -1 && bestB2 !== -1)
            ? Math.round((resumenB2.costeEuros - resumenB.costeEuros) * 100) / 100
            : null;
        resumenB2.diferenciaCosteVsB1 = diferenciaCosteB2VsB1;
        if (bestB2 === -1) {
            resumenB2.motivo = "No existe una combinación válida con los paquetes activos del CMS.";
        } else if (resumenB2.totalPaquetesUnidades === resumenB.totalPaquetesUnidades && resumenB2.costeEuros === resumenB.costeEuros) {
            resumenB2.motivo = `Coincide con Paquetes recomendados: cubre tus ${targetMoolas.toLocaleString("es-ES")} Moolas con solo ${resumenB2.totalPaquetesUnidades} ${resumenB2.totalPaquetesUnidades === 1 ? "paquete" : "paquetes"}.`;
        } else {
            const diffTxt = diferenciaCosteB2VsB1 !== null
                ? (diferenciaCosteB2VsB1 > 0
                    ? `+${diferenciaCosteB2VsB1.toFixed(2).replace(".", ",")} € respecto a Paquetes recomendados`
                    : (diferenciaCosteB2VsB1 < 0
                        ? `${diferenciaCosteB2VsB1.toFixed(2).replace(".", ",")} € respecto a Paquetes recomendados`
                        : "mismo importe que Paquetes recomendados"))
                : "";
            resumenB2.motivo = `Reduce la compra a ${resumenB2.totalPaquetesUnidades} ${resumenB2.totalPaquetesUnidades === 1 ? "paquete individual" : "paquetes individuales"}${diffTxt ? ` (${diffTxt})` : ""}.`;
        }

        const diferenciaGastoVsB = Math.round((resumenA.costeEuros - resumenB.costeEuros) * 100) / 100;
        const mejoraPor100MoolasVsB = Math.round((resumenB.costePor100Moolas - resumenA.costePor100Moolas) * 10000) / 10000;
        const mejoraPorcentajeVsB = resumenB.costePor100Moolas > 0
            ? Math.round((mejoraPor100MoolasVsB / resumenB.costePor100Moolas) * 1000) / 10
            : 0;

        resumenA.diferenciaGastoVsB = diferenciaGastoVsB;
        resumenA.mejoraPor100MoolasVsB = mejoraPor100MoolasVsB;
        resumenA.mejoraPorcentajeVsB = mejoraPorcentajeVsB;
        resumenB.diferenciaGastoVsB = 0;
        resumenB.mejoraPor100MoolasVsB = 0;
        resumenB.mejoraPorcentajeVsB = 0;

        const mismaComb = bestA === bestB;
        if (mismaComb) {
            resumenA.motivo = `Esta combinación ofrece a la vez la mejor rentabilidad unitaria (${resumenA.rentabilidadTexto}) y el menor desembolso inmediato (${resumenA.costeEuros.toFixed(2).replace(".", ",")} €).`;
            resumenB.motivo = `Cubre tus ${targetMoolas.toLocaleString("es-ES")} Moolas con el menor desembolso posible (${resumenB.costeEuros.toFixed(2).replace(".", ",")} €) y coincide con la opción más rentable.`;
        } else {
            const extraMoolas = Math.max(0, resumenA.totalMoolas - resumenB.totalMoolas);
            resumenA.motivo = `Consigue un coste de ${resumenA.rentabilidadTexto} (ahorra ${mejoraPor100MoolasVsB.toFixed(2).replace(".", ",")} € por cada 100 Moolas, un ${mejoraPorcentajeVsB.toFixed(1).replace(".", ",")}% menos que la Alternativa B). Pagas +${diferenciaGastoVsB.toFixed(2).replace(".", ",")} € ahora y recibes +${extraMoolas.toLocaleString("es-ES")} Moolas adicionales para futuras compras.`;
            resumenB.motivo = `Minimiza el desembolso inmediato ahorrando ${diferenciaGastoVsB.toFixed(2).replace(".", ",")} € respecto a la Alternativa A y reduciendo el excedente a ${resumenB.moolasSobrantes.toLocaleString("es-ES")} Moolas.`;
        }

        return {
            altA: resumenA,
            altB: resumenB,
            altB2: resumenB2
        };
    }

    function calcularResumen(idsSet = Estado.seleccionCentral, usarPromos = Estado.calcModoPromo) {
        const seleccion = Array.from(idsSet).map(id => Estado.itemsPorId.get(id)).filter(Boolean);

        const conteo = {
            total: seleccion.length,
            expansiones: 0,
            contenido: 0,
            accesorios: 0,
            kits: 0,
            gratuitos: 0,
            marketplace: 0
        };

        const subtotales = {
            expansiones: { nombre: "Expansiones", slug: "expansiones", count: 0, normal: 0, promo: 0, coste: 0, tienePromo: false },
            contenido: { nombre: "Packs de contenido", slug: "contenido", count: 0, normal: 0, promo: 0, coste: 0, tienePromo: false },
            accesorios: { nombre: "Packs de accesorios", slug: "accesorios", count: 0, normal: 0, promo: 0, coste: 0, tienePromo: false },
            kits: { nombre: "Kits", slug: "kits", count: 0, normal: 0, promo: 0, coste: 0, tienePromo: false },
            gratuitos: { nombre: "Packs gratuitos", slug: "gratuitos", count: 0, normal: 0, promo: 0, coste: 0, tienePromo: false },
            packsOficiales: { nombre: "Packs y Kits oficiales", slug: "tradicional", count: 0, normal: 0, promo: 0, coste: 0, tienePromo: false },
            marketplace: { nombre: "Market Packs", slug: "marketplace", count: 0, normalMoolas: 0, promoMoolas: 0, moolasEfectivas: 0, tienePromo: false }
        };

        let totalPacksNormalEuros = 0;
        let totalPacksPromoEuros = 0;
        let totalMoolasNormal = 0;
        let totalMoolasPromo = 0;

        const packsTradicionales = [];
        const marketPacks = [];

        seleccion.forEach(item => {
            if (item.origen === "tradicional") {
                packsTradicionales.push(item);
                const precio = (typeof item.precioNormal === "number" && !isNaN(item.precioNormal)) ? item.precioNormal : 0;
                const finPackTs = item.fechaFinPromo ? Date.parse(item.fechaFinPromo) : NaN;
                const packCaducado = !isNaN(finPackTs) && finPackTs < Date.now();
                const packEstadoInvalido = packCaducado
                    || item.estadoPromocion === "error_consulta"
                    || item.estadoPromocion === "oferta_finalizada"
                    || item.estadoPromocion === "sin_oferta"
                    || item.estadoPromocion === "pendiente_comprobar"
                    || item.ofertaVerificada === false;
                const tieneDesc = (!packEstadoInvalido && item.enOferta !== false && typeof item.precioPromocional === "number" && item.precioPromocional !== null && item.precioPromocional < precio);
                const precioPromo = (usarPromos && tieneDesc) ? item.precioPromocional : precio;

                totalPacksNormalEuros += precio;
                totalPacksPromoEuros += precioPromo;

                let catTarget = null;
                if (item.categoria === "Expansiones") {
                    conteo.expansiones++;
                    catTarget = subtotales.expansiones;
                } else if (item.categoria === "Packs de contenido") {
                    conteo.contenido++;
                    catTarget = subtotales.contenido;
                } else if (item.categoria === "Packs de accesorios") {
                    conteo.accesorios++;
                    catTarget = subtotales.accesorios;
                } else if (item.categoria === "Kits") {
                    conteo.kits++;
                    catTarget = subtotales.kits;
                } else {
                    conteo.gratuitos++;
                    catTarget = subtotales.gratuitos;
                }

                if (catTarget) {
                    catTarget.count++;
                    catTarget.normal += precio;
                    catTarget.promo += precioPromo;
                    if (tieneDesc) catTarget.tienePromo = true;
                }
            } else if (item.origen === "marketplace") {
                marketPacks.push(item);
                conteo.marketplace++;

                const moolas = (typeof item.precioMoolasNormal === "number" && !isNaN(item.precioMoolasNormal)) ? item.precioMoolasNormal : 0;
                const tieneDescMoolas = (
                    item.estadoOfertaMarket === "en_oferta" &&
                    typeof item.precioMoolasPromocional === "number" &&
                    item.precioMoolasPromocional !== null &&
                    item.precioMoolasPromocional >= 0 &&
                    item.precioMoolasPromocional < moolas
                );
                const moolasPromo = (usarPromos && tieneDescMoolas) ? item.precioMoolasPromocional : moolas;

                totalMoolasNormal += moolas;
                totalMoolasPromo += moolasPromo;

                subtotales.marketplace.count++;
                subtotales.marketplace.normalMoolas += moolas;
                subtotales.marketplace.promoMoolas += moolasPromo;
                if (tieneDescMoolas) {
                    subtotales.marketplace.tienePromo = true;
                    subtotales.marketplace.enOfertaCount = (subtotales.marketplace.enOfertaCount || 0) + 1;
                }
            }
        });

        // Redondear y resolver costes de subtotales por categoría
        ["expansiones", "contenido", "accesorios", "kits", "gratuitos"].forEach(k => {
            const c = subtotales[k];
            c.normal = Math.round(c.normal * 100) / 100;
            c.promo = Math.round(c.promo * 100) / 100;
            c.coste = usarPromos ? c.promo : c.normal;
            c.tienePromo = Boolean(usarPromos && c.tienePromo && c.promo < c.normal);
        });

        subtotales.packsOficiales.count = packsTradicionales.length;
        subtotales.packsOficiales.normal = Math.round(totalPacksNormalEuros * 100) / 100;
        subtotales.packsOficiales.promo = Math.round(totalPacksPromoEuros * 100) / 100;
        subtotales.packsOficiales.coste = usarPromos ? subtotales.packsOficiales.promo : subtotales.packsOficiales.normal;
        subtotales.packsOficiales.tienePromo = Boolean(usarPromos && totalPacksPromoEuros < totalPacksNormalEuros);

        const moolasEfectivas = usarPromos ? totalMoolasPromo : totalMoolasNormal;
        subtotales.marketplace.moolasEfectivas = moolasEfectivas;
        subtotales.marketplace.tienePromo = Boolean(usarPromos && subtotales.marketplace.tienePromo && totalMoolasPromo < totalMoolasNormal);

        // Optimización de paquetes para Moolas
        const optMoolasNormal = resolverMoolas(totalMoolasNormal, false);
        const optMoolas = resolverMoolas(moolasEfectivas, usarPromos);

        const costePacksEur = usarPromos ? totalPacksPromoEuros : totalPacksNormalEuros;
        const costeRealMarketA_Eur = optMoolas.altA ? optMoolas.altA.costeEuros : 0;
        const costeRealMarketB_Eur = optMoolas.altB ? optMoolas.altB.costeEuros : 0;

        const totalNormalAltA_Euros = Math.round((totalPacksNormalEuros + (optMoolasNormal.altA ? optMoolasNormal.altA.costeEuros : 0)) * 100) / 100;
        const totalNormalAltB_Euros = Math.round((totalPacksNormalEuros + (optMoolasNormal.altB ? optMoolasNormal.altB.costeEuros : 0)) * 100) / 100;
        const totalCombinadoAltA_Euros = Math.round((costePacksEur + costeRealMarketA_Eur) * 100) / 100;
        const totalCombinadoAltB_Euros = Math.round((costePacksEur + costeRealMarketB_Eur) * 100) / 100;

        return {
            conteo,
            subtotales,
            packsTradicionales,
            marketPacks,
            totalPacksNormalEuros: Math.round(totalPacksNormalEuros * 100) / 100,
            totalPacksPromoEuros: Math.round(totalPacksPromoEuros * 100) / 100,
            costePacksEuros: Math.round(costePacksEur * 100) / 100,
            tienePromoPacks: Boolean(usarPromos && totalPacksPromoEuros < totalPacksNormalEuros),
            totalMoolasNormal,
            totalMoolasPromo,
            moolasEfectivas,
            tienePromoMarket: Boolean(usarPromos && totalMoolasPromo < totalMoolasNormal),
            optMoolas,
            totalNormalAltA_Euros,
            totalNormalAltB_Euros,
            // Totales combinados
            totalCombinadoAltA_Euros,
            totalCombinadoAltB_Euros,
            tienePromoCombinadoAltA: Boolean(usarPromos && totalCombinadoAltA_Euros < totalNormalAltA_Euros),
            tienePromoCombinadoAltB: Boolean(usarPromos && totalCombinadoAltB_Euros < totalNormalAltB_Euros)
        };
    }

    // ── GESTIÓN DE SELECCIÓN Y VINCULACIÓN ──
    function resolverIdCanonico(rawId) {
        if (rawId === undefined || rawId === null) return "";
        const sId = String(rawId).trim();
        if (!sId) return "";
        if (Estado.itemsPorId.has(sId)) return sId;
        const lower = sId.toLowerCase();
        for (const item of Estado.itemsPorId.values()) {
            if (item && item.codigo && String(item.codigo).trim().toLowerCase() === lower) {
                return item.id;
            }
        }
        return sId;
    }

    function sincronizarParametroSeleccionEnURL() {
        if (typeof window === "undefined" || !window.history || !window.history.replaceState) return;
        try {
            const urlActual = new URL(window.location.href);
            const params = new URLSearchParams(urlActual.search);
            if (!params.has("p")) return;
            const ids = Array.from(Estado.seleccionCentral);
            if (ids.length > 0) params.set("p", ids.join(","));
            else params.delete("p");
            const newSearch = params.toString() ? ("?" + params.toString()) : "";
            const nuevaUrl = `${urlActual.pathname}${newSearch}${window.location.hash || ""}`;
            window.history.replaceState(null, "", nuevaUrl);
        } catch (_) {}
    }

    function notificarCambioSeleccionPlanificador(id = null) {
        sincronizarParametroSeleccionEnURL();
        if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
            try {
                window.dispatchEvent(new CustomEvent("lotlab:planificador-seleccion-actualizada", { detail: { id } }));
            } catch (_) {}
        }
    }

    function toggleSeleccionCentral(rawId) {
        const id = resolverIdCanonico(rawId);
        if (!id || !Estado.itemsPorId.has(id)) return;
        if (Estado.seleccionCentral.has(id)) {
            Estado.seleccionCentral.delete(id);
        } else {
            Estado.seleccionCentral.add(id);
        }
        guardarSeleccionCentral();

        // Si están vinculadas, sincronizar
        if (Estado.deseosVinculada) {
            Estado.deseosSeleccion = new Set(Estado.seleccionCentral);
        }
        if (Estado.calcVinculada) {
            Estado.calcSeleccion = new Set(Estado.seleccionCentral);
        }
        notificarCambioSeleccionPlanificador(id);
    }

    function seleccionarTodosFiltrados(ids) {
        if (!Array.isArray(ids)) return;
        ids.forEach(id => {
            if (Estado.itemsPorId.has(id)) Estado.seleccionCentral.add(id);
        });
        guardarSeleccionCentral();
        if (Estado.deseosVinculada) Estado.deseosSeleccion = new Set(Estado.seleccionCentral);
        if (Estado.calcVinculada) Estado.calcSeleccion = new Set(Estado.seleccionCentral);
        notificarCambioSeleccionPlanificador(null);
    }

    function deseleccionarTodosFiltrados(ids) {
        if (!Array.isArray(ids)) return;
        ids.forEach(id => Estado.seleccionCentral.delete(id));
        guardarSeleccionCentral();
        if (Estado.deseosVinculada) Estado.deseosSeleccion = new Set(Estado.seleccionCentral);
        if (Estado.calcVinculada) Estado.calcSeleccion = new Set(Estado.seleccionCentral);
        notificarCambioSeleccionPlanificador(null);
    }

    function limpiarSeleccionCentral() {
        Estado.seleccionCentral.clear();
        guardarSeleccionCentral();
        if (Estado.deseosVinculada) Estado.deseosSeleccion.clear();
        if (Estado.calcVinculada) Estado.calcSeleccion.clear();
        notificarCambioSeleccionPlanificador(null);
    }

    function eliminarItem(id) {
        if (id === undefined || id === null) return;
        const sId = String(id).trim();
        [...Estado.seleccionCentral].forEach(x => {
            if (String(x).trim() === sId) Estado.seleccionCentral.delete(x);
        });
        [...Estado.deseosSeleccion].forEach(x => {
            if (String(x).trim() === sId) Estado.deseosSeleccion.delete(x);
        });
        [...Estado.calcSeleccion].forEach(x => {
            if (String(x).trim() === sId) Estado.calcSeleccion.delete(x);
        });
        if (Estado.deseosMetadatos) {
            Object.keys(Estado.deseosMetadatos).forEach(k => {
                if (String(k).trim() === sId) delete Estado.deseosMetadatos[k];
            });
        }
        guardarSeleccionCentral();
        guardarConfigDeseos();
        notificarCambioSeleccionPlanificador(sId);
    }

    // ── VINCULACIÓN / DESVINCULACIÓN ──
    function vincularDeseos(activar) {
        Estado.deseosVinculada = !!activar;
        if (Estado.deseosVinculada) {
            // La herramienta desde la que se activa sustituye a la otra
            Estado.deseosSeleccion = new Set(Estado.seleccionCentral);
        }
    }

    function vincularCalculadora(activar) {
        Estado.calcVinculada = !!activar;
        if (Estado.calcVinculada) {
            Estado.calcSeleccion = new Set(Estado.seleccionCentral);
        }
    }

    // ── GESTIÓN DE LISTAS GUARDADAS EN LOCALSTORAGE ──
    function obtenerListasGuardadas() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_LISTAS_GUARDADAS);
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function guardarListaEnStorage(nombre, ids = Array.from(Estado.deseosSeleccion)) {
        const listas = obtenerListasGuardadas();
        const nueva = {
            id: "lista_" + Date.now(),
            nombre: nombre || "Lista " + (listas.length + 1),
            fecha: new Date().toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
            items: ids,
            metadatos: { ...Estado.deseosMetadatos },
            config: { ...Estado.deseosConfig },
            cuadrosTexto: [...(Estado.deseosCuadrosTexto || [])],
            stickers: (Estado.deseosStickers || []).map(s => ({ ...s })),
            layout: { ...(Estado.deseosLayout || {}) }
        };
        listas.unshift(nueva);
        localStorage.setItem(STORAGE_KEY_LISTAS_GUARDADAS, JSON.stringify(listas));
        return nueva;
    }

    function cargarListaGuardada(idLista) {
        const listas = obtenerListasGuardadas();
        const encontrada = listas.find(l => l.id === idLista);
        if (!encontrada) return false;

        Estado.deseosSeleccion = new Set(encontrada.items);
        if (encontrada.metadatos) Estado.deseosMetadatos = { ...encontrada.metadatos };
        if (encontrada.config) Estado.deseosConfig = { ...Estado.deseosConfig, ...encontrada.config };
        if (Array.isArray(encontrada.cuadrosTexto)) Estado.deseosCuadrosTexto = [...encontrada.cuadrosTexto];
        Estado.deseosStickers = Array.isArray(encontrada.stickers) ? encontrada.stickers.map(s => ({ ...s })) : [];
        if (encontrada.layout && typeof encontrada.layout === "object") {
            Estado.deseosLayout = { ...encontrada.layout };
        } else {
            Estado.deseosLayout = {};
        }

        // Si está vinculada, actualiza también la selección central
        if (Estado.deseosVinculada) {
            Estado.seleccionCentral = new Set(encontrada.items);
            guardarSeleccionCentral();
        }
        guardarConfigDeseos();
        return true;
    }

    function eliminarListaGuardada(idLista) {
        let listas = obtenerListasGuardadas();
        listas = listas.filter(l => l.id !== idLista);
        localStorage.setItem(STORAGE_KEY_LISTAS_GUARDADAS, JSON.stringify(listas));
        return listas;
    }

    // ── IMPORTACIÓN / EXPORTACIÓN (.lotlab) ──
    function exportarArchivoLotlab(tipo = "lista-deseos") {
        const ids = tipo === "lista-deseos" ? Array.from(Estado.deseosSeleccion) : Array.from(Estado.seleccionCentral);
        const elementos = ids.map(id => {
            const item = Estado.itemsPorId.get(id);
            const meta = Estado.deseosMetadatos[id] || {};
            return {
                id,
                codigo: item?.codigo || id,
                nombre: item?.nombre || id,
                origen: item?.origen || "tradicional",
                categoria: item?.categoria || "",
                prioridad: meta.prioridad || "normal",
                favorito: !!meta.favorito,
                proximoObjetivo: !!meta.proximoObjetivo,
                conseguido: !!meta.conseguido,
                forzarGrande: meta.forzarGrande !== false,
                ordenManual: meta.ordenManual || 0
            };
        });

        const contenido = {
            formatVersion: 1,
            tipoContenido: tipo, // "lista-deseos" | "planificador-gastos"
            generadoPor: "LOT-LAB Sims 4",
            fecha: new Date().toISOString(),
            titulo: Estado.deseosConfig.titulo || "Mi Lista de Deseos",
            estilo: Estado.deseosConfig.estilo || "elegante",
            configuracion: { ...Estado.deseosConfig },
            elementos: elementos,
            cuadrosTexto: Estado.deseosCuadrosTexto || [],
            stickers: (Estado.deseosStickers || []).map(s => ({ ...s })),
            layout: Estado.deseosLayout || {}
        };

        const blob = new Blob([JSON.stringify(contenido, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        const nombreLimpio = (contenido.titulo || "ListaDeseos").replace(/[^a-zA-Z0-9_\-áéíóúñÁÉÍÓÚÑ]/g, "_");
        a.href = url;
        a.download = `${nombreLimpio}.lotlab`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    function procesarArchivoImportado(data) {
        if (!data || typeof data !== "object") {
            throw new Error("El archivo no contiene un JSON válido");
        }

        // Comprobación de tipo de archivo: Si es Tier List, avisar
        if (data.tipoContenido === "tier-list" || (Array.isArray(data.tiers) && data.modo)) {
            return { esTierList: true, data };
        }

        // Validar que corresponda a Lista de Deseos o Planificador
        const esValido = data.tipoContenido === "lista-deseos" ||
            data.tipoContenido === "planificador-gastos" ||
            Array.isArray(data.elementos);

        if (!esValido) {
            throw new Error("El archivo .lotlab no contiene una estructura reconocida de Lista de Deseos o Planificador");
        }

        const idsImportados = [];
        const nuevosMetadatos = {};

        if (Array.isArray(data.elementos)) {
            data.elementos.forEach((el, idx) => {
                const id = el.id || el.codigo;
                if (id) {
                    idsImportados.push(id);
                    nuevosMetadatos[id] = {
                        prioridad: el.prioridad || "normal",
                        favorito: !!el.favorito,
                        proximoObjetivo: !!el.proximoObjetivo,
                        conseguido: !!el.conseguido,
                        forzarGrande: el.forzarGrande !== false,
                        ordenManual: el.ordenManual !== undefined ? el.ordenManual : idx
                    };
                }
            });
        }

        // Aplicar a estado
        Estado.deseosSeleccion = new Set(idsImportados);
        Estado.deseosMetadatos = { ...Estado.deseosMetadatos, ...nuevosMetadatos };
        if (data.titulo) Estado.deseosConfig.titulo = data.titulo;
        if (data.estilo) Estado.deseosConfig.estilo = data.estilo;
        if (Array.isArray(data.cuadrosTexto)) Estado.deseosCuadrosTexto = [...data.cuadrosTexto];
        Estado.deseosStickers = Array.isArray(data.stickers) ? data.stickers.map(s => ({ ...s })) : [];
        if (data.layout && typeof data.layout === "object") Estado.deseosLayout = { ...data.layout };

        if (Estado.deseosVinculada) {
            Estado.seleccionCentral = new Set(idsImportados);
            guardarSeleccionCentral();
        }
        guardarConfigDeseos();

        return { esTierList: false, cantidad: idsImportados.length };
    }

    // ── GESTIÓN DE URLS PERSONALIZADAS Y SINCRONIZACIÓN DE ESTADO ──
    function sincronizarURL(subvista = null, altOverride = null) {
        if (typeof window === "undefined" || !window.history || !window.history.replaceState) return;
        try {
            const urlActual = new URL(window.location.href);
            const params = new URLSearchParams(urlActual.search);

            // Subvista activa ('calc' | 'deseos' | null)
            const vista = subvista !== null ? subvista : (window.PlanificadorUI?.obtenerVistaActiva?.() || "catalogo");
            if (vista === "calculadora" || vista === "calc") {
                params.set("sub", "calc");
            } else if (vista === "deseos") {
                params.set("sub", "deseos");
            } else {
                params.delete("sub");
            }

            // Selección de productos (p=ID1,ID2,...)
            const ids = Array.from(Estado.seleccionCentral);

            if (ids.length > 0) {
                params.set("p", ids.join(","));
            } else {
                params.delete("p");
            }

            // Moneda si es diferente de EUR
            if (Estado.monedaActual && Estado.monedaActual !== "EUR") {
                params.set("m", Estado.monedaActual);
            } else {
                params.delete("m");
            }

            // Ajustes específicos de calculadora
            if (vista === "calculadora" || vista === "calc") {
                params.set("promo", Estado.calcModoPromo ? "1" : "0");
                const alt = altOverride || window.PlanificadorUI?.obtenerAlternativaMoolas?.() || "altA";
                params.set("alt", alt);
            } else {
                params.delete("promo");
                params.delete("alt");
            }
            params.delete("sync");

            // Ajustes específicos de lista de deseos
            if (vista === "deseos") {
                if (Estado.deseosConfig.estilo && Estado.deseosConfig.estilo !== "elegante") {
                    params.set("estilo", Estado.deseosConfig.estilo);
                } else {
                    params.delete("estilo");
                }
                if (Estado.deseosConfig.estilo === "collage") {
                    if (Estado.deseosConfig.fondoCollage && Estado.deseosConfig.fondoCollage !== "puntos") {
                        params.set("fondo", Estado.deseosConfig.fondoCollage);
                    } else {
                        params.delete("fondo");
                    }
                } else {
                    if (Estado.deseosConfig.fondoElegante && Estado.deseosConfig.fondoElegante !== "web") {
                        params.set("fondo", Estado.deseosConfig.fondoElegante);
                    } else {
                        params.delete("fondo");
                    }
                }
            } else {
                params.delete("estilo");
                params.delete("fondo");
            }

            // Construir nueva URL preservando el hash SPA intacto
            const newSearch = params.toString() ? ("?" + params.toString()) : "";
            const baseHash = (window.location.hash || "#datos/planificador-gastos").split("?")[0];
            const nuevaUrl = `${urlActual.pathname}${newSearch}${baseHash}`;

            window.history.replaceState(null, "", nuevaUrl);
        } catch (e) {
            // Entornos restringidos o sandbox
        }
    }

    function restaurarEstadoDesdeURL() {
        if (typeof window === "undefined") return { vista: "catalogo", altMoolas: "altA" };
        try {
            const urlParams = new URLSearchParams(window.location.search);
            // Si el hash incluye parámetros por enlace directo (p.ej. #datos/planificador-gastos?p=...)
            const hash = window.location.hash || "";
            const hashIdx = hash.indexOf("?");
            if (hashIdx !== -1) {
                const hashParams = new URLSearchParams(hash.substring(hashIdx + 1));
                hashParams.forEach((v, k) => {
                    if (!urlParams.has(k)) urlParams.set(k, v);
                });
            }

            // 1. Restaurar Moneda
            const m = urlParams.get("m");
            if (m && MONEDAS_CONFIG.some(mc => mc.codigo === m.toUpperCase())) {
                Estado.monedaActual = m.toUpperCase();
            }

            // 2. Restaurar Selección de productos
            const pStr = urlParams.get("p");
            if (pStr) {
                const rawIds = pStr.split(",").map(s => s.trim()).filter(Boolean);
                Estado.seleccionCentral.clear();
                Estado.calcSeleccion.clear();
                Estado.deseosSeleccion.clear();

                rawIds.forEach(id => {
                    if (Estado.itemsPorId.has(id)) {
                        Estado.seleccionCentral.add(id);
                        Estado.calcSeleccion.add(id);
                        Estado.deseosSeleccion.add(id);
                    }
                });
            }

            // 3. Ajustes de Calculadora
            if (urlParams.has("promo")) {
                Estado.calcModoPromo = urlParams.get("promo") === "1";
            }
            Estado.calcVinculada = true;

            // 4. Ajustes de Deseos
            if (urlParams.has("estilo")) {
                const est = urlParams.get("estilo");
                if (est === "collage" || est === "elegante") {
                    Estado.deseosConfig.estilo = est;
                }
            }
            if (urlParams.has("fondo")) {
                const f = urlParams.get("fondo");
                if (Estado.deseosConfig.estilo === "collage") {
                    if (f === "puntos" || f === "plumbobs-ordenados" || f === "plumbobs-desordenados" || f === "plumbobs" || f === "web") {
                        Estado.deseosConfig.fondoCollage = (f === "plumbobs" ? "plumbobs-ordenados" : f);
                    }
                } else {
                    if (f === "web" || f === "puntos") {
                        Estado.deseosConfig.fondoElegante = f;
                    }
                }
            }

            // 5. Determinar vista a abrir
            const sub = (urlParams.get("sub") || "").toLowerCase();
            const hashNorm = (window.location.hash || "").toLowerCase();
            let vista = "catalogo";
            if (sub === "calc" || sub === "calculadora" || urlParams.has("calc") || hashNorm.includes("/calc") || hashNorm.includes("/calculadora")) {
                vista = "calculadora";
            } else if (sub === "deseos" || sub === "wishlist" || urlParams.has("deseos") || hashNorm.includes("/deseos") || hashNorm.includes("/wishlist")) {
                vista = "deseos";
            }

            const altMoolas = urlParams.get("alt") || "altA";

            return { vista, altMoolas };
        } catch (e) {
            return { vista: "catalogo", altMoolas: "altA" };
        }
    }

    // Cargar selección guardada inmediatamente para sincronización con fichas públicas antes de inicializar UI
    cargarPreferenciasLocales();

    // ── API PÚBLICA ──
    window.PlanificadorCore = {
        Estado,
        MONEDAS_CONFIG,
        inicializarCore,
        parsePrecioPacks,
        convertir,
        formatearMoneda,
        resolverMoolas,
        calcularResumen,
        resolverIdCanonico,
        toggleSeleccionCentral,
        seleccionarTodosFiltrados,
        deseleccionarTodosFiltrados,
        limpiarSeleccionCentral,
        eliminarItem,
        vincularDeseos,
        vincularCalculadora,
        obtenerListasGuardadas,
        guardarListaEnStorage,
        cargarListaGuardada,
        eliminarListaGuardada,
        exportarArchivoLotlab,
        procesarArchivoImportado,
        guardarConfigDeseos,
        guardarCategoriasAbiertas,
        guardarMoneda,
        sincronizarURL,
        restaurarEstadoDesdeURL
    };

})(window);

