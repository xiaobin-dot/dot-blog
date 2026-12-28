# 小寫博客

以 Jekyll + Minimal Mistakes 主題建置的個人部落格，部署在 Cloudflare Pages（quietdot.dev），
附音樂播放器、時鐘／番茄鐘、遊戲化簽到、播放統計、帳號登入與積分雲同步等功能。

## 架構

- **靜態站**：Jekyll 4.3 + Minimal Mistakes 4.28.1（remote theme，釘定 commit），
  文章在 `_posts/`，頁面在 `_pages/`，自訂版面在 `_layouts/`、`_includes/`。
  依賴由 `Gemfile.lock` 鎖定版本，升級需刻意更新並驗證。
- **部署**：Cloudflare Pages（單一部署）。`_headers` 提供全站安全標頭
  （CSP、HSTS 等）與快取策略。
- **播放統計 API**：Cloudflare Pages Functions
  （`functions/api/stats.js`、`functions/api/track.js`，共用
  `functions/_lib/playStats.js`）。只接受同源請求、歌曲白名單、限流，
  後端資料存於 Supabase，anon key 只能執行兩個 RPC（見 `docs/supabase.sql`），
  資料庫層另有格式校驗。統計只存匿名 UUID、歌曲、次數與最後播放時間。
- **帳號與雲同步**：Supabase Auth 郵箱註冊／登入（`/login/` 頁，
  `assets/js/authSync.js`）。登入後遊戲化積分同步到 `user_stats` 表
  （RLS 限本人讀寫，衝突取總分高者，首次登入遷移本地積分）；
  本地積分依帳號分區儲存，防切帳號串分。同步失敗會在頁面提示原因，
  登入憑證過期自動刷新。anon key 為公開設計，權限由 RLS 與 RPC 收斂。
- **聯絡表單**：自架表單（`functions/api/contact.js`），存 Supabase
  `contact_messages`，Resend 郵件通知，90 天自動刪除；蜜罐＋限流防垃圾。
- **流量統計**：Cloudflare Web Analytics（無 cookie、不存訪客 IP）。
- **PWA**：`manifest.json` + `service-worker.js`（離線回退、靜態快取；
  音訊由頁面層 Cache Storage 快取，上限 50 首，第二次播放零流量）。
- **CI**：`.github/workflows/ci.yml` 在 push / PR 時只做 Jekyll build 驗證，
  不部署。

## Cloudflare Pages 設定

| 項目 | 值 |
| --- | --- |
| Build command | `bundle install && bundle exec jekyll build` |
| Build output directory | `_site` |
| Root directory | （留空，repo 根目錄） |

`functions/` 會被 Pages 自動辨識為 Pages Functions；它已列入
`_config.yml` 的 `exclude`，不會被 Jekyll 複製進 `_site`。

環境變數（Cloudflare Pages 後台 Settings → Variables and secrets，
不要把真實值寫進 repo）：

- `SUPABASE_URL`：Supabase 專案網址（https）。
- `SUPABASE_ANON_KEY`：Supabase anon key，權限收斂為只能執行
  `increment_play` 與 `get_global_play_counts` 兩個 RPC。

Supabase 初始化：到 SQL Editor 執行一次 `docs/supabase.sql`，
建立 `play_logs`、`contact_messages`、`user_stats` 資料表、啟用 RLS
並建立播放統計與聯絡表單 RPC。注意 `user_stats` 需授予
`authenticated` 角色 select/insert/update（SQL 檔內含），漏授權會 403。
Auth 的 Site URL 需設為正式域名，否則驗證信回跳 localhost。

## 本地開發

需求：Ruby 3.2 以上、Node.js 18 以上。

```bash
bundle install
bundle exec jekyll serve   # http://localhost:4000
```

播放統計 API 是 Pages Functions，本地測試需用 Wrangler
（`npx wrangler pages dev _site`）並自備 `.dev.vars`（勿提交）。
只檢查 JS 語法可跑 `npm run check`。

## 功能清單

- 文章、分類／子分類、標籤、存檔頁與本地站內搜尋（`search.json`）。
  一篇文章一個一級分類。文章頁底部有分享按鈕
  （Facebook、X、LINE、Telegram）。
- 音樂頁：五種播放模式（自由、順序停止、順序循環、單曲循環、隨機）、
  搜尋結果即播放佇列、歌詞同步、本地／全球播放統計、多主題、睡眠定時。
  播放計數門檻為 min(30 秒, 歌曲時長 50%)，本地與全球一致；
  全球統計有資料庫層 IP 雜湊限流。音訊頁面層快取（上限 50 首 FIFO），
  第二次播放走本地 Blob 零流量。
- 時鐘頁：時鐘、天氣（Open-Meteo，點擊才定位）與番茄鐘。
- 遊戲化：每日簽到、閱讀計分（含防掛機檢查）、聽歌與番茄鐘計分、
  等級與徽章儀表板。週末與年度／臨時活動積分倍率（取高不疊加，
  只加單位分不加時長）。資料存 localStorage，登入後雲同步（見下）。
- 帳號：郵箱註冊／驗證／登入，頂欄登入入口；積分、等級、連續簽到、
  徽章整包雲同步，清緩存重登可恢復。清緩存會一併清登入狀態，需重登。
- 聯絡頁：自架表單＋郵件通知，留言 90 天自動刪除。
- 隱私政策頁（`/privacy/`）：說明聯絡、統計、帳號雲同步的資料處理。
- PWA：可安裝、離線閱讀已快取頁面。
- 隱私：`robots.txt` 與頁面 robots 設定封鎖搜尋引擎與 AI 爬蟲索引。

## 音樂 CDN fallback

播放器逐個嘗試每首歌的來源，一個 CDN 不通自動切下一個，
保留播放位置與播放／暫停狀態，全部失敗才顯示錯誤。

- **音源**：音樂檔存放在 GitHub 倉庫 `xiaobin-dot/music`，
  `_data/music.yml` 每首歌四路來源，順序為
  jsDelivr → Statically → rawcdn.githack → GitHub raw
  （raw 最易限流，放最後備）。
- **歌詞**：`lrcPath` 依序嘗試 lyrics proxy 與本地 `assets/lyrics/`。
- **白名單提醒**：新 CDN 的 host 必須同步加入
  `assets/js/playerConfig.js` 的白名單、`service-worker.js` 與
  `_headers` 的 CSP，否則會被瀏覽器擋下；新增歌曲時同步
  `functions/_lib/playStats.js` 的歌曲白名單與 `docs/supabase.sql`
  的 song_id 校驗範圍。
