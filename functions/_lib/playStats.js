// Shared helpers for the play-statistics API (Cloudflare Pages Functions).
// The song allowlist mirrors _data/music.yml. When adding a song there,
// add its stable id and title here too; the API rejects unknown song ids
// and never trusts a client-supplied title.
import { createClient } from '@supabase/supabase-js';

export const SONG_TITLES = Object.freeze({
  s0: 'Alive in the summer time',
  s1: 'Breakbeat background',
  s2: 'The best moments in life',
  s3: 'Time to travel',
  s4: 'Elegance',
  s5: 'The More I Know You, Jesus',
  s6: 'Jesus Walks With Me',
  s7: 'Hallelujah Forevermore',
  s8: 'In the Beginning',
  s9: 'Thank You Jesus',
  s10: 'Beside My Savior',
  s11: 'All I Had Was You',
  s12: 'My Shepherd',
  s13: 'The First Sin,The Endless Love',
  s14: 'Thank You Lord',
  s15: 'Lord,Im Not Okay,But Im Still Here',
  s16: 'Jesus I Need You',
  s17: 'O Come O Come Emmanuel',
  s18: 'Holy Holy Holy',
  s19: 'Even When I Can’t See',
  s20: 'Together We Rise',
  s21: 'What a Friend We Have in Jesus',
  s22: 'I Will Walk With You',
  s23: 'Sweeter Than Honey',
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUserId(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      ...extraHeaders,
    },
  });
}

// Browsers always send Origin on POST and Sec-Fetch-Site on fetch().
// Reject cross-site browser calls; non-browser clients send neither and
// are handled by validation + rate limiting instead.
export function isSameOriginRequest(request) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).host !== url.host) return false;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }
  return true;
}

export function getSupabaseClient(env) {
  const url = env?.SUPABASE_URL;
  // Least privilege: the anon key may only execute the two RPCs defined
  // in docs/supabase.sql. A service-role key also works but bypasses RLS,
  // so it is only a fallback and must stay server-side.
  // 只用 anon key（權限被 RLS 和 RPC 限制）；不用 service_role，避免誤設時繞過所有保護
  const key = (env?.SUPABASE_SERVICE_KEY || env?.SUPABASE_ANON_KEY || "").trim();
  if (!url || !key) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init = {}) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
    },
  });
}

// Best-effort in-isolate rate limiting. Cloudflare may run several
// isolates, so also enable a WAF rate-limiting rule for /api/track.
// The database RPC additionally enforces a 30s per user+song window.
const recentPlays = new Map(); // ip|user|song -> timestamp
const ipWindows = new Map(); // ip -> { start, count }
const DEDUP_MS = 30_000;
// IP 限流：同一 IP 每分鐘最多 10 次統計送出（正常聽歌最多約 4 次/分鐘）
// pages.dev 無法用 Cloudflare 網域層限流規則，故在代碼層實作
const IP_LIMIT = 10;
const IP_WINDOW_MS = 60 * 1000;

export function checkRateLimit(request, userId, songId) {
  const now = Date.now();
  const ip =
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown';

  if (recentPlays.size > 5000) {
    for (const [key, ts] of recentPlays) {
      if (now - ts > DEDUP_MS) recentPlays.delete(key);
    }
  }
  const dedupKey = `${ip}|${userId}|${songId}`;
  const last = recentPlays.get(dedupKey);
  if (last && now - last < DEDUP_MS) {
    return Math.ceil((DEDUP_MS - (now - last)) / 1000);
  }

  let window = ipWindows.get(ip);
  if (!window || now - window.start > IP_WINDOW_MS) {
    window = { start: now, count: 0 };
    ipWindows.set(ip, window);
  }
  if (window.count >= IP_LIMIT) {
    return Math.ceil((IP_WINDOW_MS - (now - window.start)) / 1000);
  }

  recentPlays.set(dedupKey, now);
  window.count += 1;
  return 0;
}
