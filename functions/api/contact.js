// 聯絡表單接口：接收訪客留言，存入 Supabase contact_messages 表
// 安全措施：同源檢查、蜜罐欄位、長度限制、每 IP 頻率限制
const rateMap = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
    },
  });
}

export async function onRequestPost({ request, env }) {
  // 同源檢查：擋跨站偽造提交
  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host) return json({ error: 'Forbidden' }, 403);
    } catch { return json({ error: 'Forbidden' }, 403); }
  }
  // 頻率限制：同一 IP 每分鐘最多 3 次
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const hits = (rateMap.get(ip) || []).filter(t => now - t < 60000);
  if (hits.length >= 3) return json({ error: 'Too many requests' }, 429);
  hits.push(now); rateMap.set(ip, hits);

  // 解析前先限本文大小（16KB 足夠留言），避免超大請求耗資源
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 16384) return json({ error: 'Payload too large' }, 413);
  // 實際讀取位元組再驗一次，防 Content-Length 缺失或偽造
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 16384) return json({ error: 'Payload too large' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: 'Bad request' }, 400); }
  if (!body || typeof body !== 'object') return json({ error: 'Bad request' }, 400);
  // 蜜罐：正常訪客看不到的欄位被填 = 機器人，假裝成功不存入
  if (body.website) return json({ ok: true });

  const name = String(body.name || '').trim().slice(0, 100);
  const email = String(body.email || '').trim().slice(0, 200);
  const subject = String(body.subject || '').trim().slice(0, 200);
  const message = String(body.message || '').trim().slice(0, 5000);
  if (!name || !message || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json({ error: 'Invalid fields' }, 400);
  }
  if (!env.SUPABASE_URL || !((env.SUPABASE_SERVICE_KEY || "").trim() || (env.SUPABASE_ANON_KEY || "").trim())) return json({ error: 'Service unavailable' }, 503);

  // 透過受限 RPC 寫入（資料庫層再驗證一次，anon 無法直接讀寫表）
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/submit_contact_message`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: ((env.SUPABASE_SERVICE_KEY || "").trim() || (env.SUPABASE_ANON_KEY || "").trim()),
      Authorization: `Bearer ${((env.SUPABASE_SERVICE_KEY || "").trim() || (env.SUPABASE_ANON_KEY || "").trim())}`,
    },
    body: JSON.stringify({ p_name: name, p_email: email, p_subject: subject, p_message: message }),
  });
  if (!res.ok) return json({ error: 'Service unavailable' }, 503);

  // 新留言郵件通知：設定 RESEND_API_KEY 與 CONTACT_NOTIFY_EMAIL 後自動寄到站長信箱
  // 未設定時跳過，留言仍正常存入資料庫
  if (env.RESEND_API_KEY && env.CONTACT_NOTIFY_EMAIL) {
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: '小寫博客 <onboarding@resend.dev>',
          to: [env.CONTACT_NOTIFY_EMAIL],
          subject: `【小寫博客】新留言：${subject || '（無主題）'}`,
          text: `名字：${name}\n電子郵箱：${email}\n主題：${subject}\n\n${message}`,
        }),
      });
    } catch (e) { /* 通知失敗不影響留言存入 */ }
  }
  return json({ ok: true });
}
