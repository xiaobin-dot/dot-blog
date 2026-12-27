// 帳號與積分雲同步：Supabase Auth 郵箱登入，積分綁用戶 ID
// 未登入照舊 local；登入後拉雲端、衝突取總分高者、計分防抖上雲
// 2026-12-27 修復：同步失敗必須出聲（不再靜默吞錯）、登入憑證過期自動刷新
const SUPABASE_URL = 'https://zdpwaixkjzzukprcpkfi.supabase.co';
// anon key 為公開設計，權限由 RLS 控制（只能讀寫自己那行）
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpkcHdhaXhranp6dWtwcmNwa2ZpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcyMzM3NjQsImV4cCI6MjExMjgwOTc2NH0.QkwB3RwFH29oZRxJ6cL62fYmVRqStqnC_kblTvpK1Zc';
let session = null;
try { session = JSON.parse(localStorage.getItem('sb_session') || 'null'); } catch {}

function saveSession(data) {
  session = data;
  // 補上過期時間（秒），舊 session 沒有 expires_at 時用 expires_in 推算
  if (session && !session.expires_at && session.expires_in) {
    session.expires_at = Math.floor(Date.now() / 1000) + session.expires_in;
  }
  localStorage.setItem('sb_session', JSON.stringify(session));
}

async function authFetch(path, body) {
  const r = await fetch(SUPABASE_URL + path, {
    method: 'POST',
    headers: { 'apikey': SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.msg || data.message || data.error_description || ('請求失敗（' + r.status + '）'));
  return data;
}
export async function signUp(email, password) {
  return authFetch('/auth/v1/signup', { email, password });
}
export async function signIn(email, password) {
  const data = await authFetch('/auth/v1/token?grant_type=password', { email, password });
  saveSession(data);
  return data;
}
export function signOut() {
  session = null;
  localStorage.removeItem('sb_session');
}
export function currentUser() { return session?.user || null; }

// 登入憑證約 1 小時過期；過期前自動用 refresh_token 換新的，
// 否則過期後同步會一直失敗（舊版正是靜默失敗、雲端一直是空的）
async function ensureFreshSession() {
  if (!session) throw new Error('尚未登入');
  const now = Math.floor(Date.now() / 1000);
  if (session.expires_at && session.expires_at - now > 60) return;
  if (!session.refresh_token) throw new Error('登入已過期，請重新登入');
  try {
    const data = await authFetch('/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    saveSession(data);
  } catch {
    throw new Error('登入已過期，請重新登入');
  }
}

// 拉雲端積分；無記錄回 null（首次登入走遷移上傳）；請求失敗拋錯，不再假裝無記錄
export async function pullCloudStats() {
  if (!session) return null;
  await ensureFreshSession();
  const r = await fetch(SUPABASE_URL + '/rest/v1/user_stats?select=stats', {
    headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + session.access_token },
  });
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new Error('拉取雲端積分失敗（' + r.status + '）：' + (data.message || data.hint || '未知原因'));
  }
  const rows = await r.json();
  return rows[0]?.stats || null;
}
// 上雲積分（upsert 自己那行）；失敗拋錯，讓呼叫方能提示使用者
export async function pushCloudStats(stats) {
  if (!session) return false;
  await ensureFreshSession();
  const r = await fetch(SUPABASE_URL + '/rest/v1/user_stats', {
    method: 'POST',
    headers: {
      'apikey': SUPABASE_ANON_KEY,
      'Authorization': 'Bearer ' + session.access_token,
      'Content-Type': 'application/json',
      'Prefer': 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({ user_id: session.user.id, stats, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new Error('上傳積分失敗（' + r.status + '）：' + (data.message || data.hint || '未知原因'));
  }
  return true;
}
// 衝突合併：取總分高者，防清緩存丟分
export function mergeStats(local, cloud) {
  if (!cloud) return { result: local, action: 'migrate-upload' };
  if ((cloud.lifetime?.total_score || 0) >= (local.lifetime?.total_score || 0))
    return { result: cloud, action: 'cloud-wins' };
  return { result: local, action: 'local-wins-upload' };
}
