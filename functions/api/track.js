// functions/api/track.js - Cloudflare Pages Function (POST /api/track)
// Records one play via the atomic increment_play RPC. The client-supplied
// title is ignored; the server-side allowlist title is used instead.
import {
  SONG_TITLES,
  getSupabaseClient,
  isSameOriginRequest,
  isValidUserId,
  checkRateLimit,
  jsonResponse,
} from '../_lib/playStats.js';

const MAX_BODY_BYTES = 1024;

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
  }
  if (!isSameOriginRequest(request)) {
    return jsonResponse({ error: 'Forbidden' }, 403);
  }
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonResponse({ error: 'Unsupported media type' }, 415);
  }
  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413);
  }
  let raw;
  try { raw = await request.text(); } catch {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413);
  }
  let body;
  try { body = JSON.parse(raw); } catch {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
  const userId = body.user_id;
  const songId = body.song_id;
  if (!isValidUserId(userId)) return jsonResponse({ error: 'Invalid request' }, 400);
  if (typeof songId !== 'string' ||
      !Object.prototype.hasOwnProperty.call(SONG_TITLES, songId)) {
    return jsonResponse({ error: 'Invalid request' }, 400);
  }
  const retryAfter = checkRateLimit(request, userId, songId);
  if (retryAfter > 0) {
    return jsonResponse({ error: 'Too many requests' }, 429, {
      'Retry-After': String(retryAfter),
    });
  }
  const supabase = getSupabaseClient(env);
  if (!supabase) return jsonResponse({ error: 'Service unavailable' }, 503);
  try {
    const { error } = await supabase.rpc('increment_play', {
      p_user_id: userId,
      p_song_id: songId,
      p_title: SONG_TITLES[songId],
    });
    if (error) return jsonResponse({ error: 'Service unavailable' }, 503);
    return jsonResponse({ success: true }, 200);
  } catch {
    return jsonResponse({ error: 'Service unavailable' }, 503);
  }
}
