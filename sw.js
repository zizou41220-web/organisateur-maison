const CACHE_NAME = 'organisateur-maison-v10';
const IMAGE_CACHE_NAME = 'organisateur-images-v1';
const MAX_IMAGE_CACHE_ENTRIES = 150;
const CDN_FETCH_TIMEOUT_MS = 15000;
const APP_SHELL_FETCH_TIMEOUT_MS = 5000;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon-180.png',
  './js/config.js',
  './js/utils.js',
  './js/openfoodfacts.js',
  './js/storage.js',
  './js/scanner.js',
  './js/app.js',
];

const CDN_PRECACHE_ASSETS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js',
  'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/barcode-detector@3.1.0/dist/es/ponyfill.min.js',
];

const PRODUCT_DB_ROOT_HOSTS = [
  'openfoodfacts.org',
  'openbeautyfacts.org',
  'openpetfoodfacts.org',
  'openproductsfacts.org',
];

const PRODUCT_IMAGE_HOSTS = [
  'images.openfoodfacts.org',
  'images.openbeautyfacts.org',
  'images.openpetfoodfacts.org',
  'images.openproductsfacts.org',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(APP_SHELL_ASSETS);
      await Promise.allSettled(CDN_PRECACHE_ASSETS.map((url) => cache.add(url)));
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME && key !== IMAGE_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, timeoutMs = 5000) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (controller) {
        try {
          controller.abort();
        } catch (_) {
          // ignore abort errors
        }
      }
      reject(new Error('network-timeout'));
    }, timeoutMs);

    const fetchOptions = controller ? { signal: controller.signal } : undefined;
    fetch(request, fetchOptions)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function trimImageCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= MAX_IMAGE_CACHE_ENTRIES) return;
    const toDelete = keys.length - MAX_IMAGE_CACHE_ENTRIES;
    for (let i = 0; i < toDelete; i += 1) {
      await cache.delete(keys[i]);
    }
  } catch (_) {
    // ignore cache eviction failures
  }
}

function isProductDbHost(hostname) {
  return PRODUCT_DB_ROOT_HOSTS.some(
    (root) => hostname === root || hostname.endsWith('.' + root)
  );
}

function isProductImageRequest(url) {
  return (
    PRODUCT_IMAGE_HOSTS.includes(url.hostname) &&
    !url.pathname.startsWith('/api/')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Bypass Supabase API & auth traffic
  if (url.hostname.includes('supabase.co')) {
    return;
  }

  // Product thumbnails cache (Cache-First, bounded LRU-like eviction)
  if (isProductImageRequest(url)) {
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetchWithTimeout(request, CDN_FETCH_TIMEOUT_MS);
          if (response && (response.ok || response.type === 'opaque')) {
            cache.put(request, response.clone()).then(() => trimImageCache(cache));
          }
          return response;
        } catch (_) {
          return Response.error();
        }
      })
    );
    return;
  }

  // Bypass Open Food/Beauty/PetFood/Products Facts API calls
  if (
    isProductDbHost(url.hostname) &&
    (url.pathname.startsWith('/api/') || !url.hostname.startsWith('images.'))
  ) {
    return;
  }

  // Same-origin app shell: Stale-While-Revalidate for instant lie-fi loads
  if (url.origin === self.location.origin) {
    const isNavigate = request.mode === 'navigate';
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached =
          (await cache.match(request)) ||
          (isNavigate ? await cache.match(request, { ignoreSearch: true }) : null) ||
          (isNavigate ? await cache.match('./index.html') : null);

        const networkUpdate = fetchWithTimeout(request, APP_SHELL_FETCH_TIMEOUT_MS)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkUpdate);
          return cached;
        }

        const networkResponse = await networkUpdate;
        if (networkResponse) return networkResponse;
        if (isNavigate) {
          const fallback = await cache.match('./index.html');
          if (fallback) return fallback;
        }
        return Response.error();
      })
    );
    return;
  }

  // CDN libraries (supabase-js, html5-qrcode, barcode-detector, zxing-wasm .wasm):
  // Cache-First with background revalidation & generous 15s timeout
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname.endsWith('.cdn.jsdelivr.net')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkUpdate = fetchWithTimeout(request, CDN_FETCH_TIMEOUT_MS)
          .then((response) => {
            if (response && response.ok) {
              cache.put(request, response.clone());
            }
            return response;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkUpdate);
          return cached;
        }

        const networkResponse = await networkUpdate;
        if (networkResponse) return networkResponse;
        return Response.error();
      })
    );
  }
});
