---
title: "聯繫我"
permalink: /contact/
layout: single
author_profile: true
header:
  overlay_color: "#444"
  overlay_image: /assets/images/blog-header.jpg
---


歡迎留言或合作邀約，請填寫下列表單。我會在 72 小時內回覆（通常更快 😄）。

<!-- 自建聯絡表單：提交到本站 /api/contact，留言存入自己的 Supabase，不經過 Google -->
<form id="contact-form" style="max-width:640px;margin:0 auto;">
  <p><label>名字 *<br><input name="name" required maxlength="100" style="width:100%;padding:8px;"></label></p>
  <p><label>電子郵箱（Email）*<br><input name="email" type="email" required maxlength="200" style="width:100%;padding:8px;"></label></p>
  <p><label>主題<br><input name="subject" maxlength="200" style="width:100%;padding:8px;"></label></p>
  <p><label>留言內容 *<br><textarea name="message" required maxlength="5000" rows="6" style="width:100%;padding:8px;"></textarea></label></p>
  <!-- 蜜罐欄位：正常訪客看不到，機器人自動填寫會被擋下 -->
  <p style="display:none;"><label>網站<input name="website" tabindex="-1" autocomplete="off"></label></p>
  <p><label><input type="checkbox" required> 我同意我的資料僅用於本次聯繫，並已閱讀<a href="/privacy/" target="_blank" rel="noopener">隱私政策</a>。</label></p>
  <p><button type="submit" class="btn btn--primary">提交</button></p>
  <p id="contact-result" role="status"></p>
</form>
<script>
// 表單提交：用 fetch 送到本站接口，成功後顯示感謝訊息，不跳轉頁面
document.getElementById('contact-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  var result = document.getElementById('contact-result');
  var data = Object.fromEntries(new FormData(e.target).entries());
  result.textContent = '送出中…';
  try {
    var res = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (res.ok) {
      e.target.reset();
      result.textContent = '謝謝你的留言，我會盡快回復 😄';
    } else {
      result.textContent = '送出失敗，請稍後再試。';
    }
  } catch (err) {
    result.textContent = '送出失敗，請檢查網路後再試。';
  }
});
</script>
