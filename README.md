# 個人部落格

以 Jekyll + Minimal Mistakes 主題建置的個人部落格，部署在 Cloudflare Pages，
並附音樂播放器、時鐘／番茄鐘、遊戲化簽到與播放統計等功能。

## 架構

- **靜態站**：Jekyll 4.3 + `mmistakes/minimal-mistakes@4.28.1`（remote theme），
  文章在 `_posts/`，頁面在 `_pages/`，自訂版面在 `_layouts/`、`_includes/`。
- **部署**：Cloudflare Pages。`_headers` 提供全站安全標頭（CSP 等）與快取策略，
  會被複製進輸出目錄。
- **播放統計 API**：Cloudflare Pages Functions
  （`functions/api/stats.js`、`functions/api/track.js`，共用
  `functions/_lib/playStats.js`）。只接受同源請求、歌曲白名單、限流，
  後端資料存於 Supabase，anon key 只能執行兩個 RPC（見 `docs/supabase.sql`）。
- **PWA**：`manifest.json` + `service-worker.js`（固定快取名稱、離線回退、
  音訊快取上限 50 首）。
- **CI**：`.github/workflows/ci.yml` 在 push / PR 時只做 Jekyll build 驗證，
  不部署。

## Cloudflare Pages 設定

在 Cloudflare Pages 建立專案並連接此 repo，建置設定填：

| 項目 | 值 |
| --- | --- |
| Build command | `bundle exec jekyll build` |
| Build output directory | `_site` |
| Root directory | （留空，repo 根目錄） |

`functions/` 目錄會被 Pages 自動辨識為 Pages Functions，不需另外設定；
它已列入 `_config.yml` 的 `exclude`，不會被 Jekyll 複製進 `_site`。

## 環境變數

在 Cloudflare Pages 後台 Settings → Environment variables 設定
（名稱清單見 `.env.example`，不要把真實值寫進 repo）：

- `SUPABASE_URL`：Supabase 專案網址（https）。
- `SUPABASE_ANON_KEY`：Supabase anon key。權限已收斂為只能執行
  `increment_play` 與 `get_global_play_counts` 兩個 RPC。

## Supabase 初始化（先跑 SQL）

部署前，先到 Supabase 後台的 SQL Editor 執行一次 `docs/supabase.sql`：
它會建立 `play_logs` 資料表、啟用 RLS、撤銷 anon/authenticated 的直接存取，
並建立上述兩個 RPC。若資料表已存在但欄位型別不同，先依檔案內註解調整再執行。

## 本地開發

需求：Ruby 3.3、Node.js 18 以上。

```bash
bundle install
bundle exec jekyll serve   # http://localhost:4000
```

播放統計 API 是 Pages Functions，本地測試需用 Wrangler
（`npx wrangler pages dev _site`）並自備 `.dev.vars`（勿提交）。
只檢查 JS 語法可跑：

```bash
npm run check
```

## 功能清單

- 文章、分類／二級分類、標籤、存檔頁與本地站內搜尋（`search.json`，無外部 CDN）。
- 音樂頁：播放器、歌詞、播放統計（全站次數 + 個人紀錄）。
- 時鐘頁：時鐘、天氣與番茄鐘。
- 遊戲化：每日簽到、閱讀計分、等級與徽章儀表板（資料存 localStorage）。
- PWA：可安裝、離線閱讀已快取頁面、音訊快取。
- 隱私：`robots.txt` 與頁面 robots 設定預設封鎖搜尋引擎索引；
  Google Analytics 在 `_layouts/analytics.html`，不需要可整段移除。

## 音樂 CDN fallback

播放器會逐個嘗試每首歌的來源，一個 CDN 不通就自動切下一個：

- **音源**：`_data/music.yml` 每首歌的 `sources` 是陣列。播放出錯時
  播放器自動輪換到下一個來源，保留目前播放位置與播放/暫停狀態，
  全部來源失敗才顯示錯誤訊息。
- **歌詞**：`lrcPath` 可寫字串或陣列，依序嘗試。目前有本地歌詞檔的
  8 首歌已設定為「lyrics proxy 第一、本地 `assets/lyrics/` 第二」，
  proxy 掛掉時會自動改讀本地歌詞。
- **目前狀態**：音樂檔存放在 GitHub 倉庫 `xxyzyh-code/music`（根目錄，
  main 分支），每首歌已設定四路來源：audio-gateway → jsDelivr →
  Statically → GitHub raw，任一條不通自動切下一條。搬到新帳戶時，
  把 `_data/music.yml` 裡的 `xxyzyh-code/music` 換成新倉庫路徑即可。
  新增來源的寫法範例：

  ```yaml
  sources:
    - "https://audio-gateway.vercel.app/api/歌名.mp3"
    - "https://備援CDN/歌名.mp3"   # 新增這一行
  lrcPath:
    - "https://lyrics-proxy.ksbfkzbm.workers.dev/歌名.lrc"
    - "/assets/lyrics/歌名.lrc"
  ```

- **白名單提醒**：新 CDN 的 host 必須同步加入
  `assets/js/playerConfig.js` 的音源/歌詞白名單，以及 `_headers` 的
  CSP `media-src`（音源）/ `connect-src`（歌詞），否則會被瀏覽器擋下。
  新增歌曲時也要同步 `functions/_lib/playStats.js` 的歌曲白名單。

## 待主人親手處理清單

- [ ] `_config.yml`：改 `title`、`description`，並把 `url` 改成新站正式網址
      （目前保留舊值並註解「上傳前必改」）。
- [ ] `_config.yml`：填作者 `links`（新 GitHub / Twitter 等），需要聯絡信箱再加回 `email`。
- [ ] 在 Supabase 執行 `docs/supabase.sql`，並確認舊資料是否要搬移。
- [ ] 在 Cloudflare Pages 設定 `SUPABASE_URL`、`SUPABASE_ANON_KEY` 環境變數。
- [ ] 舊站曾外洩的第三方 API key 一律作廢／輪換，不要沿用舊 git 歷史。
- [ ] 確認 Google Analytics 量測 ID 是否換新，或移除 `_layouts/analytics.html` 的 GA。
- [ ] 確認聯絡表單（Google 表單）是否沿用或換新表單。
- [ ] 檢查 `robots.txt` 與 noindex 設定是否符合新站想被索引的程度。
