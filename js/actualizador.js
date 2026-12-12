(function () {
    "use strict";

    const CHECK_INTERVAL_MS = 4 * 60 * 1000; // 4 minutos
    const MIN_FOCUS_THROTTLE_MS = 30 * 1000; // 30 segundos entre comprobaciones por foco
    const INITIAL_DELAY_MS = 2000;

    let ultimoCheckMs = 0;
    let buildPospuesto = null;
    let buildDetectado = null;
    let comprobando = false;

    function esVisible(el) {
        if (!el) return false;
        const st = window.getComputedStyle ? window.getComputedStyle(el) : null;
        if (st && (st.display === "none" || st.visibility === "hidden")) return false;
        return el.offsetParent !== null || (st && st.position === "fixed");
    }

    /**
     * Indica si el visitante está realizando una operación activa que no debe interrumpirse.
     */
    window.LOTLAB_TieneActividadPendiente = function () {
        try {
            // 1. Edición activa de texto / formulario
            const active = document.activeElement;
            if (active) {
                const tag = (active.tagName || "").toUpperCase();
                if (tag === "TEXTAREA" || active.isContentEditable) return true;
                if (tag === "INPUT") {
                    const type = (active.type || "text").toLowerCase();
                    if (!["button", "submit", "reset", "checkbox", "radio"].includes(type)) {
                        return true;
                    }
                }
            }

            // 2. Partida activa en "Conoces los solares"
            const vConoces = document.getElementById("ventanaConocesSolares");
            const pJuego = document.getElementById("cjsPantallaJuego");
            if (esVisible(vConoces) && esVisible(pJuego)) return true;

            // 3. Edición activa en Tier List con elementos colocados
            const vTier = document.getElementById("ventanaTierList");
            if (esVisible(vTier)) {
                const colocados = vTier.querySelectorAll(".tier-fila .tier-item, .tier-row .tier-item");
                if (colocados && colocados.length > 0) return true;
            }

            // 4. Planificador abierto con modal de notas/stickers/deseos o selecciones activas
            const vPlan = document.getElementById("ventanaPlanificadorGastos");
            if (esVisible(vPlan)) {
                const modalPlan = vPlan.querySelector(".plan-modal-backdrop, .plan-deseos-modal, [role='dialog']");
                if (modalPlan && esVisible(modalPlan)) return true;
                if (window.PlanificadorCore?.Estado?.seleccionCentral?.size > 0) return true;
            }

            // 5. Cualquier modal o diálogo visible
            const modalesAbiertos = document.querySelectorAll("[role='dialog']:not([hidden]), .modal-deseos-overlay.activo");
            for (const m of modalesAbiertos) {
                if (m.id !== "lotlabUpdateBanner" && esVisible(m)) return true;
            }
        } catch (_) { }
        return false;
    };

    function crearOActualizarBanner(manifestRemoto) {
        let banner = document.getElementById("lotlabUpdateBanner");
        if (!banner) {
            banner = document.createElement("aside");
            banner.id = "lotlabUpdateBanner";
            banner.className = "lotlab-update-banner";
            banner.setAttribute("role", "status");
            banner.setAttribute("aria-live", "polite");
            banner.innerHTML = `
                <div class="lotlab-update-content">
                    <span class="lotlab-update-icon" aria-hidden="true">🧪</span>
                    <div class="lotlab-update-text">
                        <strong>Nueva versión de LOT-LAB disponible</strong>
                        <span class="lotlab-update-sub" id="lotlabUpdateSub"></span>
                    </div>
                </div>
                <div class="lotlab-update-actions">
                    <button type="button" class="lotlab-update-btn-primary" id="lotlabBtnActualizarAhora">Actualizar</button>
                    <button type="button" class="lotlab-update-btn-secondary" id="lotlabBtnActualizarLuego">Más tarde</button>
                </div>
            `;
            document.body.appendChild(banner);

            document.getElementById("lotlabBtnActualizarAhora")?.addEventListener("click", aplicarActualizacion);
            document.getElementById("lotlabBtnActualizarLuego")?.addEventListener("click", () => {
                buildPospuesto = buildDetectado;
                banner.classList.remove("is-visible");
            });
        }

        const subEl = document.getElementById("lotlabUpdateSub");
        if (subEl) {
            const ver = manifestRemoto?.publicVersion || "";
            subEl.textContent = ver ? `v${ver} · Lista para cargar sin perder tus datos` : "Lista para cargar sin perder tus datos";
        }

        // Mostrar sin robar foco
        requestAnimationFrame(() => {
            banner.classList.add("is-visible");
        });
    }

    function aplicarActualizacion() {
        const btn = document.getElementById("lotlabBtnActualizarAhora");
        if (btn) {
            btn.disabled = true;
            btn.textContent = "Actualizando...";
        }

        // Permitir a módulos activos persistir estado pendiente en localStorage antes de recargar
        try {
            window.dispatchEvent(new CustomEvent("lotlab:before-update-reload"));
        } catch (_) { }

        // Refrescar la entrada de index.html en caché HTTP del navegador antes de recargar
        const docUrl = window.location.pathname || "./";
        fetch(docUrl, { cache: "reload", headers: { "Cache-Control": "no-cache" } })
            .catch(() => {})
            .finally(() => {
                window.location.reload();
            });
    }

    async function comprobarNuevaPublicacion(forzar = false) {
        const buildActual = window.__LOTLAB_BUILD__;
        if (!buildActual || !buildActual.technicalBuildId) return false;
        if (comprobando) return false;

        const ahora = Date.now();
        if (!forzar && (ahora - ultimoCheckMs) < MIN_FOCUS_THROTTLE_MS) return false;

        comprobando = true;
        ultimoCheckMs = ahora;

        try {
            const res = await fetch("EXPORT-MANIFEST.json", { cache: "no-store" });
            if (!res || !res.ok) return false;
            const remoto = await res.json();
            const remoteBuildId = remoto && remoto.technicalBuildId ? String(remoto.technicalBuildId) : "";
            if (!remoteBuildId) return false;

            if (remoteBuildId !== String(buildActual.technicalBuildId)) {
                buildDetectado = remoteBuildId;
                if (buildPospuesto === remoteBuildId && !forzar) {
                    return false;
                }
                crearOActualizarBanner(remoto);
                return true;
            }
        } catch (_) {
            // Silencioso si no hay conexión
        } finally {
            comprobando = false;
        }
        return false;
    }

    window.LOTLAB_Actualizador = {
        comprobar: () => comprobarNuevaPublicacion(true),
        tieneActividadPendiente: () => window.LOTLAB_TieneActividadPendiente()
    };

    if (typeof window !== "undefined" && typeof document !== "undefined") {
        setTimeout(() => {
            comprobarNuevaPublicacion(true);
        }, INITIAL_DELAY_MS);

        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible") {
                comprobarNuevaPublicacion(false);
            }
        });

        setInterval(() => {
            if (document.visibilityState === "visible") {
                comprobarNuevaPublicacion(false);
            }
        }, CHECK_INTERVAL_MS);
    }
})();
