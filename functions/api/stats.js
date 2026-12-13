// functions/api/stats.js - Cloudflare Pages Function (GET /api/stats)
// Returns global play counts as { "s0": 150, ... } via a narrow RPC.
// Same-origin only, no CORS headers, no error details leaked.
import {
  SONG_TITLES,
  getSupabaseClient,
  isSameOriginRequest,
  jsonResponse,
} from '../_lib/playStats.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
  }
  if (!isSameOriginRequest(request)) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }
  const supabase = getSupabaseClient(env);
  if (!supabase) return jsonResponse({ error: 'Service unavailable' }, 503);
  try {
    const { data, error } = await supabase.rpc('get_global_play_counts');
    if (error || !Array.isArray(data)) {
      return jsonResponse({ error: 'Service unavailable' }, 503);
    }
    const counts = {};
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      const songId = row.song_id;
      if (!Object.prototype.hasOwnProperty.call(SONG_TITLES, songId)) continue;
      const total = Number(row.total_plays);
      if (!Number.isFinite(total) || total < 0) continue;
      counts[songId] = Math.floor(total);
    }
    return jsonResponse(counts, 200, {
      'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
    });
  } catch {
    return jsonResponse({ error: 'Service unavailable' }, 503);
  }
}
