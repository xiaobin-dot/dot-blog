// 帳號與積分雲同步：Supabase Auth 郵箱登入，積分綁用戶 ID
// 未登入照舊 local；登入後拉雲端、衝突取總分高者、計分防抖上雲
const SUPABASE_URL = 'https://zdpwaixkjzzukprcpkfi.supabase.co';
// anon key 為公開設計，權限由 RLS 控制（只能讀寫自己那行）
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpkcHdhaXhranp6dWtwcmNwa2ZpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY2MTk5ODksImV4cCI6MjA4MjE5NTk4OX0.9wY4bA_zfH4Hq-0dUoVwF9jXv5c6n8p2qR7sT1uW3yA';
let session = null;
try { session = JSON.parse(localStorage.getItem('sb_session') || 'null'); } catch {}

async function authFetch(path, body) {
  const r = await fetch(SUPABASE_URL + path, {
    method: 'POST',
    headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.msg || data.message || '請求失敗');
  return data;
}
export async function signUp(email, password) {
  return authFetch('/auth/v1/signup', { email, password });
}
export async function signIn(email, password) {
  const data = await authFetch('/auth/v1/token?grant_type=password', { email, password });
  session = data;
  localStorage.setItem('sb_session', JSON.stringify(data));
  return data;
}
export function signOut() {
  session = null;
  localStorage.removeItem('sb_session');
}
export function currentUser() { return session?.user || null; }

// 拉雲端積分；無記錄回 null（首次登入走遷移上傳）
export async function pullCloudStats() {
  if (!session) return null;
  const r = await fetch(SUPABASE_URL + '/rest/v1/user_stats?select=stats', {
    headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + session.access_token },
  });
  if (!r.ok) return null;
  const rows = await r.json();
  return rows[0]?.stats || null;
}
// 上雲積分（upsert 自己那行）
export async function pushCloudStats(stats) {
  if (!session) return;
  await fetch(SUPABASE_URL + '/rest/v1/user_stats', {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': 'Bearer ' + session.access_token,
      'Content-Type': 'application/json',
      'Prefer': 'resolution=merge-duplicates',
    },
    body: JSON.stringify({ user_id: session.user.id, stats, updated_at: new Date().toISOString() }),
  });
}
// 衝突合併：取總分高者，防清緩存丟分
export function mergeStats(local, cloud) {
  if (!cloud) return { result: local, action: 'migrate-upload' };
  if ((cloud.lifetime?.total_score || 0) >= (local.lifetime?.total_score || 0))
    return { result: cloud, action: 'cloud-wins' };
  return { result: local, action: 'local-wins-upload' };
}
