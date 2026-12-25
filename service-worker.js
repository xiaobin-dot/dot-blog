// service-worker.js
// Fixed cache names; bump the version suffix when the precache list or
// caching strategy changes. Only caches with the "blog-" prefix that are
// not the current versions are deleted on activate, so other apps sharing
// the origin keep their caches.
const STATIC_CACHE = 'blog-static-v3';
const AUDIO_CACHE = 'blog-audio-v4';
const CURRENT_CACHES = [STATIC_CACHE, AUDIO_CACHE];
const MAX_AUDIO_ITEMS = 50;
const AUDIO_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'cdn.statically.io',
  'raw.githubusercontent.com',
    'rawcdn.githack.com',
]);

// Only files that actually exist in the built site.
const PRECACHE_URLS = [
  '/',
  '/assets/images/avatar-192.png',
  '/assets/css/custom_player.css',
  '/assets/css/theme.css',
  '/assets/css/gamification.css',
  '/manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith('blog-') && !CURRENT_CACHES.includes(key))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function hasSensitiveQuery(url) {
  for (const name of url.searchParams.keys()) {
    const lower = name.toLowerCase();
    if (lower.includes('token') || lower.includes('key') || lower.includes('signature')) {
      return true;
    }
  }
  return false;
}

async function trimAudioCache(cache) {
  let keys = await cache.keys();
  while (keys.length > MAX_AUDIO_ITEMS) {
    await cache.delete(keys[0]);
    keys = await cache.keys();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch { return; }
  if (url.pathname.startsWith('/api/')) return;

  const sameOrigin = url.origin === self.location.origin;

  // 音頻：完整檔案為核心、Range 為讀取接口。
  // 有完整緩存時，普通請求直接返回，Range 請求從完整檔案截取對應
  // 字節構造 206 響應（拖進度條也走緩存）。
  // 無緩存時向 CDN 請求完整檔案（忽略 Range），響應流立即交給播放器
  // 邊播邊下，副本在後台寫入緩存，不阻塞首次播放。
  if (request.destination === 'audio') {
    if (!sameOrigin && !AUDIO_HOSTS.has(url.hostname)) return;
    if (hasSensitiveQuery(url)) return;
    event.respondWith((async () => {
      const cache = await caches.open(AUDIO_CACHE);
      // 緩存鍵用去掉查詢串的 URL，同一首歌不同 CDN 來源各自緩存
      const cacheKey = url.origin + url.pathname;
      const cached = await cache.match(cacheKey);
      const range = request.headers.get('range');
      if (cached) {
        // 重新構造響應（緩存裡是 CORS 響應，直接交給 no-cors 媒體元素會被拒）
        const buf = await cached.arrayBuffer();
        if (!range) {
          return new Response(buf, { status: 200, headers: {
            'Content-Type': cached.headers.get('Content-Type') || 'audio/mp4',
            'Accept-Ranges': 'bytes',
          }});
        }
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        if (m) {
          let start = m[1] === '' ? buf.byteLength - Number(m[2]) : Number(m[1]);
          let end = m[2] === '' || m[1] === '' ? buf.byteLength - 1 : Math.min(Number(m[2]), buf.byteLength - 1);
          start = Math.max(0, start);
          if (start < buf.byteLength && end >= start) {
            return new Response(buf.slice(start, end + 1), {
              status: 206,
              headers: {
                'Content-Type': cached.headers.get('Content-Type') || 'audio/mp4',
                'Content-Range': `bytes ${start}-${end}/${buf.byteLength}`,
                'Accept-Ranges': 'bytes',
              },
            });
          }
        }
        return new Response(buf, { status: 200, headers: {
          'Content-Type': cached.headers.get('Content-Type') || 'audio/mp4',
          'Accept-Ranges': 'bytes',
        }});
      }
      // 無緩存：播放走原始請求（媒體元素是 no-cors，不能把 CORS 響應
      // 直接交給它，否則瀏覽器判格式錯誤）；完整檔案另行後台下載緩存，
      // 下次播放走本地。緩存失敗不影響本次播放。
      event.waitUntil((async () => {
        try {
          const full = await fetch(cacheKey);
          if (full && full.status === 200) {
            await cache.put(cacheKey, full);
            await trimAudioCache(cache);
          }
        } catch {}
      })());
      return fetch(request);
    })());
    return;
  }

  // Documents: network-first; cache only same-origin 200s without a query
  // string. Offline, fall back to the cached page or the home page.
  if (request.destination === 'document' || request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (sameOrigin && !url.search && response && response.status === 200) {
            const copy = response.clone();
            caches.open(STATIC_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(STATIC_CACHE);
          return (await cache.match(request)) || (await cache.match('/')) ||
            new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Same-origin static assets: stale-while-revalidate.
  if (sameOrigin && ['style', 'script', 'image', 'font'].includes(request.destination)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response && response.status === 200) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // Everything else: do not intercept.
});
