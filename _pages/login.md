---
title: "登入 / 註冊"
permalink: /login/
layout: single
author_profile: false
robots: "noindex, nofollow"
---

登入後積分會同步到雲端，換設備、清緩存都不丟分。

<form id="auth-form" style="max-width:420px;margin:0 auto;">
  <p><label>電子郵箱<br><input name="email" type="email" required style="width:100%;padding:8px;"></label></p>
  <p><label>密碼<br><input name="password" type="password" required minlength="6" style="width:100%;padding:8px;"></label></p>
  <p>
    <button type="submit" data-mode="signin">登入</button>
    <button type="submit" data-mode="signup">註冊</button>
    <button type="button" id="signout-btn" hidden>登出</button>
  </p>
  <p id="auth-msg" role="status"></p>
</form>

<script type="module">
import { signUp, signIn, signOut, currentUser } from '/assets/js/authSync.js';
const form = document.getElementById('auth-form');
const msg = document.getElementById('auth-msg');
const outBtn = document.getElementById('signout-btn');
function refresh(keepMsg) {
  const u = currentUser();
  // keepMsg 時保留剛顯示的成功/失敗訊息，不被「已登入」蓋掉
  if (!keepMsg) msg.textContent = u ? ('已登入：' + u.email) : '';
  outBtn.hidden = !u;
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const mode = e.submitter?.dataset.mode || 'signin';
  const email = form.email.value.trim();
  const password = form.password.value;
  msg.textContent = '處理中…';
  try {
    if (mode === 'signup') {
      await signUp(email, password);
      msg.textContent = '註冊成功，請查收驗證郵件後登入。';
    } else {
      await signIn(email, password);
      msg.textContent = '登入成功，積分同步中…';
      location.reload();
    }
  } catch (err) { msg.textContent = '失敗：' + err.message; }
  refresh(true);
});
outBtn.addEventListener('click', () => { signOut(); refresh(); });
refresh();
</script>
