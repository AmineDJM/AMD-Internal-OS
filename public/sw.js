/* Service worker — notifications push (Web Push) pour l'AMD Internal OS (PWA). */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const title = data.title || "AMD Internal OS";
  const options = {
    body: data.body || "",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: data.tag || data.url || "amd-notification",
    renotify: true,
    // Appels entrants : la notification reste affichée jusqu'à interaction + vibre.
    requireInteraction: Boolean(data.requireInteraction),
    vibrate: data.requireInteraction ? [200, 100, 200, 100, 200] : [100],
    data: { url: data.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          if ("navigate" in client) client.navigate(url).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    }),
  );
});

/*
 * LE TERRAIN HORS LIGNE (lot J13, décision 0025) — l'écran « Terrain » s'ouvre sans réseau.
 *
 * Portée VOLONTAIREMENT étroite : seule la page /medical/terrain (réseau d'abord, copie de secours) et les fichiers
 * statiques qu'ELLE charge (empreintés par Next, donc immuables : cache d'abord). Aucune autre page, aucune donnée
 * d'API n'est mise en cache. Les vocaux et photos attendent dans IndexedDB (file de l'écran), pas ici.
 */
const CACHE_TERRAIN = "amd-terrain-v1";
const PAGE_TERRAIN = "/medical/terrain";

/*
 * « MA JOURNÉE » HORS LIGNE (lot 5 du plan CRM & délégués, décision du Super Admin du 14/12/2026).
 *
 * Même principe que le Terrain : réseau d'abord ; sans réseau, la DERNIÈRE COPIE de la page, que l'écran date dans son
 * bandeau. La copie ne contient que ce que la page montre déjà au délégué. Elle n'est gardée que si la réponse EST
 * « Ma journée » (une session expirée renvoie vers /login : rien n'est gardé), elle porte l'heure à laquelle elle a été
 * prise, et elle est REFUSÉE (puis effacée) au-delà de COPIE_MAX_JOURS. Les deux constantes recopient
 * `src/modules/visite-medicale/domaine/hors-ligne.ts` — `hors-ligne.test.ts` vérifie qu'elles sont les mêmes.
 *
 * EFFACÉE EN PASSANT PAR /login : la déconnexion y mène, une session expirée aussi, et une autre personne qui se connecte
 * sur le même téléphone y passe forcément. La copie du Terrain part avec (elle restait jusque-là).
 */
const CACHE_JOURNEE = "amd-journee-v1";
const PAGE_JOURNEE = "/medical/ma-journee";
const COPIE_MAX_JOURS = 7;
const ENTETE_COPIE = "x-amd-copie-le";

const horsLigne = (message) => new Response(message, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });

function garderCopieJournee(res) {
  return res.blob().then((corps) => caches.open(CACHE_JOURNEE).then((c) => c.put(PAGE_JOURNEE, new Response(corps, {
    status: 200,
    headers: { "content-type": res.headers.get("content-type") || "text/html; charset=utf-8", [ENTETE_COPIE]: String(Date.now()) },
  }))));
}

function copieJournee() {
  return caches.match(PAGE_JOURNEE, { cacheName: CACHE_JOURNEE }).then((r) => {
    if (!r) return horsLigne("Hors ligne — ouvrez « Ma journée » une fois avec du réseau pour la garder dans ce téléphone.");
    const prise = Number(r.headers.get(ENTETE_COPIE));
    const age = Date.now() - prise;
    if (!Number.isFinite(prise) || age < 0 || age > COPIE_MAX_JOURS * 86400000) {
      return caches.delete(CACHE_JOURNEE).then(() => horsLigne("Hors ligne — la copie de « Ma journée » avait plus de " + COPIE_MAX_JOURS + " jours : elle a été effacée. Ouvrez l'écran avec du réseau."));
    }
    return r;
  });
}

/** Les fichiers statiques d'une page gardée hors ligne (empreintés par Next, donc immuables : cache d'abord). */
function statiqueDe(req, cache) {
  return caches.match(req, { cacheName: cache }).then((trouve) => trouve || fetch(req).then((res) => {
    if (res.ok) { const copie = res.clone(); caches.open(cache).then((c) => c.put(req, copie)); }
    return res;
  }));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate" && url.pathname === "/login") {
    event.waitUntil(Promise.all([caches.delete(CACHE_JOURNEE), caches.delete(CACHE_TERRAIN)]));
    return;
  }
  if (req.mode === "navigate" && url.pathname === PAGE_JOURNEE) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const finale = new URL(res.url || req.url);
          if (res.ok && !res.redirected && finale.pathname === PAGE_JOURNEE) garderCopieJournee(res.clone());
          return res;
        })
        .catch(() => copieJournee()),
    );
    return;
  }
  if (req.mode === "navigate" && url.pathname === PAGE_TERRAIN) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copie = res.clone(); caches.open(CACHE_TERRAIN).then((c) => c.put(PAGE_TERRAIN, copie)); }
          return res;
        })
        .catch(() => caches.match(PAGE_TERRAIN).then((r) => r || horsLigne("Hors ligne — ouvrez l'écran Terrain une fois avec du réseau."))),
    );
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    const origine = req.referrer || "";
    if (origine.includes(PAGE_JOURNEE)) event.respondWith(statiqueDe(req, CACHE_JOURNEE));
    else if (origine.includes(PAGE_TERRAIN)) event.respondWith(statiqueDe(req, CACHE_TERRAIN));
  }
});
