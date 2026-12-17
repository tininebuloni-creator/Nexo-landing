/* PampaAgricola - service worker (PWA offline).
 * Subí CACHE_VERSION en cada publicación (o que lo inyecte el build) para renovar el shell.
 * - Shell (html/js/css locales): se precachea y se sirve del caché (stale-while-revalidate).
 * - HTML y data/*.json: red primero, con caché como respaldo offline (la semilla nunca queda vieja).
 * - Fuentes de Google: se guardan al usarlas online y quedan disponibles offline.
 * - API, sync, ARCA y otros orígenes: no se tocan.
 */
const CACHE_VERSION = "v1-pluv1";
const CACHE = "pampaagricola-" + CACHE_VERSION;

const SHELL = [
  "./",
  "index.html",
  "scripts/pluviometria.js",
  "pampa-brand.css",
  "pampa-trial-guard.js",
  "pampa-license-expiry-ui.js",
  "pampa-sync-envelope.js",
  "pampa-core-sync.js",
  "pampa-report-voice.js",
  "pampa-arca-web.js",
  "arca-web-tambo.js",
  "lsp-hacienda-tambo.js",
  "lume-retenciones.js",
  "collares.js",
  "analisis-suelo.js",
  "sigsa-txt.js",
  "asistente-ia.js",
  "pampaia-source.js",
  "pampa-privacy-popup.js",
  "trial-progress.js",
  "vendor/pampa-seat-control.js",
  "vendor/dexie.min.js",
  "vendor/pampa-license-key.js",
  "vendor/pampa-license-verify.js",
  "vendor/pampa-search.js",
  "vendor/pampa-fiscal-normativa.js",
  "vendor/boletin-oficial.browser.js",
  "vendor/xlsx.full.min.js",
  "vendor/jspdf.umd.min.js",
  "vendor/leaflet/leaflet.js",
  "vendor/leaflet/leaflet.css",
  "data/datosSemillaDemo.json",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  // Imágenes que Leaflet pide con rutas relativas a su CSS (marcadores y control de capas).
  "vendor/leaflet/images/marker-icon.png",
  "vendor/leaflet/images/marker-icon-2x.png",
  "vendor/leaflet/images/marker-shadow.png",
  "vendor/leaflet/images/layers.png",
  "vendor/leaflet/images/layers-2x.png",
];

// Tipografías de Google: no se pueden precachear (el CSS trae URLs variables); se guardan al usarlas online.
const HOSTS_FUENTES = ["fonts.googleapis.com", "fonts.gstatic.com"];

const RUTAS_SIN_CACHE = /^\/(api|sync|health|fiscal)(\/|$)/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        // allSettled: un archivo faltante no debe romper la instalación completa.
        Promise.allSettled(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      // Solo borra cachés de esta app: las otras apps comparten el dominio y tienen los suyos.
      .then((claves) => Promise.all(claves.filter((k) => k.startsWith("pampatambo-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function guardable(respuesta) {
  // Las fuentes llegan como respuesta opaca (no-cors): también se pueden guardar.
  return respuesta && (respuesta.ok || respuesta.type === "opaque");
}

function redPrimero(request) {
  return fetch(request)
    .then((respuesta) => {
      if (respuesta && respuesta.ok) {
        const copia = respuesta.clone();
        caches.open(CACHE).then((c) => c.put(request, copia));
      }
      return respuesta;
    })
    .catch(() => caches.match(request).then((hit) => hit || caches.match("index.html")));
}

function obsoletoMientrasRevalida(request) {
  return caches.match(request).then((hit) => {
    const red = fetch(request)
      .then((respuesta) => {
        if (respuesta && respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((c) => c.put(request, copia));
        }
        return respuesta;
      })
      .catch(() => hit);
    return hit || red;
  });
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (HOSTS_FUENTES.includes(url.hostname)) {
    event.respondWith(
      caches.match(request).then((hit) => {
        const red = fetch(request)
          .then((respuesta) => {
            if (guardable(respuesta)) {
              const copia = respuesta.clone();
              caches.open(CACHE).then((c) => c.put(request, copia));
            }
            return respuesta;
          })
          .catch(() => hit || Response.error());
        return hit || red;
      }),
    );
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (RUTAS_SIN_CACHE.test(url.pathname)) return;

  const esHtml = request.mode === "navigate" || url.pathname.endsWith(".html");
  const esDatos = url.pathname.includes("/data/") && url.pathname.endsWith(".json");
  if (esHtml || esDatos) {
    event.respondWith(redPrimero(request));
    return;
  }
  event.respondWith(obsoletoMientrasRevalida(request));
});
