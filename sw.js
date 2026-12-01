// ============================================================================
// BrawlVault PWA Service Worker (Network-First + Safe Cache-Busting & Auth)
// ============================================================================

const MEDIA_CACHE = "brawlvault-media-v1";
const RUNTIME_CACHE = "brawlvault-runtime-v1";
const ALLOWED_CACHES = new Set([MEDIA_CACHE, RUNTIME_CACHE]);

const PRECACHE_URLS = [
  "/favicon.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/apple-touch-icon.png",
];

const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="theme-color" content="#09090b" />
  <title>Offline • BrawlVault</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#09090b;color:#fafafa;font-family:system-ui,-apple-system,sans-serif;padding:24px;box-sizing:border-box}
    .card{max-width:400px;width:100%;background:#111115;border:1px solid rgba(255,255,255,0.1);border-radius:16px;padding:26px 22px;text-align:center}
    .star{display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:12px;background:rgba(245,183,39,0.12);border:1px solid rgba(245,183,39,0.4);color:#f5b727;font-size:24px;margin-bottom:12px}
    h1{margin:0 0 8px;font-size:20px;letter-spacing:0.02em}
    p{margin:0 0 18px;font-size:14px;color:#9ca3af;line-height:1.5}
    button{background:#f5b727;color:#09090b;border:0;border-radius:10px;padding:10px 18px;font-weight:800;font-size:14px;cursor:pointer}
  </style>
</head>
<body>
  <div class="card">
    <div class="star">★</div>
    <h1>You're Offline</h1>
    <p>BrawlVault needs an internet connection to fetch live Brawl Stars Ranked stats and AI recommendations.</p>
    <button type="button" onclick="location.reload()">Try Again</button>
  </div>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(MEDIA_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => (!ALLOWED_CACHES.has(key) ? caches.delete(key) : Promise.resolve()))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isImmutableMedia(pathname) {
  return (
    pathname.startsWith("/assets/brawlers/") ||
    pathname.startsWith("/assets/maps/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/favicon.svg"
  );
}

function isAuthCallback(url) {
  const sp = url.searchParams;
  return (
    sp.has("code") ||
    sp.has("access_token") ||
    sp.has("refresh_token") ||
    sp.has("token_hash") ||
    sp.has("error_description")
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept cross-origin API, Supabase Auth, Google OAuth, or CDN traffic
  if (url.origin !== self.location.origin) return;
  if (isAuthCallback(url)) return;

  // 1. Local static portraits, maps & app icons: cache-first with network fallback
  if (isImmutableMedia(url.pathname)) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok && fresh.type === "basic") {
            cache.put(req, fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          return hit || Response.error();
        }
      })
    );
    return;
  }

  // 2. HTML, JS, CSS & manifest: strict network-first so cache-busted deploys always load fresh
  event.respondWith(
    fetch(req)
      .then((fresh) => {
        if (fresh && fresh.ok && fresh.type === "basic") {
          const copy = fresh.clone();
          caches
            .open(RUNTIME_CACHE)
            .then((cache) => cache.put(req, copy))
            .catch(() => {});
        }
        return fresh;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          return new Response(OFFLINE_HTML, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return Response.error();
      })
  );
});
