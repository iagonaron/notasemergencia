/* ============================================================================
   sw.js · RESISTENCIA EN CLASE (22-sep-2026, Iago)
   ----------------------------------------------------------------------------
   Por qué existe: el 22-sep las apps de corrección y el Diario móvil se
   quedaron en negro en clase porque Netlify (que sirve los ficheros y, en el
   Diario, el login del equipo) estaba devolviendo 503/429. Supabase estaba
   bien. Este service worker guarda en el propio aparato una copia de la app
   (HTML, JS, CSS, iconos y librerías de CDN) la primera vez que se abre con
   red, y a partir de ahí:
     · la app ABRE SIEMPRE desde la copia local, al instante, aunque Netlify
       esté caído o pida login;
     · en segundo plano se pide la versión nueva y, si la hay, se guarda y se
       avisa («Versión nueva lista · tocar para recargar»);
     · las notas, las semanas y todo lo que es DATO (supabase.co/rest y /rpc)
       van SIEMPRE por red: nunca se guardan ni se sirven de caché.
   Nunca guarda una respuesta que venga de un redirect (la página de login de
   Netlify) ni una que no sea 200: si eso pasara, la copia buena se queda.
   Desactivar: borrar este fichero y el bloque «service worker» del HTML; el
   navegador lo olvida solo al no encontrarlo.
   ============================================================================ */
'use strict';
const VERSION = 'r1-2026-09-22';
const CACHE   = 'lm-clase-' + VERSION;

/* Datos: siempre red, nunca caché */
const SOLO_RED = [
  /supabase\.co\/(rest|rpc|auth|realtime|functions)\//,
  /sentry\.io|sentry-cdn\.com\/api|ingest\./,
];
/* Ficheros públicos de Storage (imágenes de lecciones, soluciones): se cachean
   como parte de la app, con revalidación en segundo plano */
const ES_DATO = (url) => SOLO_RED.some(re => re.test(url.href));

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter(k => k.startsWith('lm-clase-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

function cacheable(req, res) {
  if (!res) return false;
  if (res.redirected) return false;                       // login de Netlify u otro desvío: NUNCA
  if (res.type === 'opaque') return true;                 // CDN (jsDelivr, unpkg, fuentes): sin CORS, vale
  if (!res.ok) return false;
  try {
    const origenPeticion = new URL(req.url).origin;
    const origenRespuesta = res.url ? new URL(res.url).origin : origenPeticion;
    if (origenPeticion === self.location.origin && origenRespuesta !== self.location.origin) return false;
  } catch (e) { return false; }
  return true;
}

async function avisarNuevaVersion(req) {
  try {
    if (req.mode !== 'navigate') return;
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    cs.forEach(c => c.postMessage({ tipo: 'nueva-version', url: req.url }));
  } catch (e) {}
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url; try { url = new URL(req.url); } catch (_) { return; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
  if (ES_DATO(url)) return;                                // datos: el navegador va a red tal cual

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const enCache = await cache.match(req, { ignoreVary: true, ignoreSearch: false });

    const red = fetch(req).then(async (res) => {
      if (cacheable(req, res)) {
        let cambio = false;
        if (enCache && req.mode === 'navigate') {
          const a = enCache.headers.get('etag') || enCache.headers.get('last-modified') || '';
          const b = res.headers.get('etag') || res.headers.get('last-modified') || '';
          cambio = !!(a && b && a !== b);
        }
        await cache.put(req, res.clone()).catch(() => {});
        if (cambio) avisarNuevaVersion(req);
      }
      return res;
    }).catch(() => null);

    if (enCache) return enCache;                            // abre al instante; la red actualiza detrás
    const res = await red;
    if (res) return res;
    if (req.mode === 'navigate') {
      return new Response(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<body style="margin:0;background:#0b1020;color:#f3f5fb;font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;text-align:center;padding:24px">' +
        '<div><div style="font-size:40px">📡</div><h2 style="margin:8px 0">Sin red y sin copia guardada</h2>' +
        '<p style="color:#aab3c9;max-width:420px">Esta app se guarda en el aparato la primera vez que se abre con conexión. Abre la app una vez con red y, a partir de ahí, arrancará aunque Netlify esté caído.</p>' +
        '<button onclick="location.reload()" style="font:inherit;font-weight:800;padding:10px 18px;border-radius:10px;border:0;background:#ffd600;color:#0b1020">Reintentar</button></div></body>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    return Response.error();
  })());
});
