// PlayerCore.js
// 負責所有核心播放邏輯、DOM 交互、API 通訊和事件處理

import {
    DOM_ELEMENTS, STORAGE_KEYS, THEMES, MASTER_TRACK_LIST,
    isAllowedAudioUrl, isPlainObject
} from './playerConfig.js';
import { addMusicScore } from './gamificationModule.js';
import { 
    getState, setState, saveSettings, loadSavedSettings, debounce, 
    getUserId, resetCurrentPlaylist, incrementListenTime,
    totalListenMinutes, totalListenSeconds
} from './StateAndUtils.js';

// 🌟 新增：導入 LRC 模組 🌟
import { fetchLRC, parseLRC } from './LrcParser.js'; 
// 🌟 導入結束 🌟

// 🌟 修正步驟 1：添加一個全局標記，確保事件監聽器只綁定一次
let hasInitializedListeners = false;

// 歌詞競態：每次切歌遞增，舊請求回來時 token 不符即丟棄
let lyricsRequestToken = 0;
// 音源輪換：目前歌曲的合格音源與正在嘗試的 index
let currentSources = [];
let currentSourceIndex = 0;
let sourceErrorHandling = false;
let shouldAutoplay = false;
// 統計：同一首「載入」累計實際播放滿 30 秒才送一次（暫停不累計）
let statsTrackKey = null;
let statsAccumulatedSeconds = 0;
let statsSentForLoad = false;
// 音樂計分累加器：每累計播放 60 秒呼叫一次 addMusicScore。
// pause 只清 interval、保留累加（跨暫停/切歌連續計算總聆聽時長）。
let scoreAccumulatorSeconds = 0;
// 播放佇列模型：進頁面按熱門排好後凍結（basePlaylist 快照）；
 // 搜尋結果成為新佇列，五種模式都作用於當前佇列；播放中不重排。
let basePlaylist = null;
// 實際正在播的歌（與佇列索引分離：搜尋後它可能不在佇列內）
let playingOriginalIndex = -1;

// 輕量提示框：短暫顯示後自動消失，用於定時設置等操作回饋，避免覆寫播放標題
let toastTimer = null;
function showToast(message) {
    let toast = document.getElementById('player-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'player-toast';
        toast.style.cssText = 'position:fixed;top:70px;left:50%;transform:translateX(-50%);background:#333;color:#fff;padding:10px 18px;border-radius:6px;z-index:1002;font-weight:bold;box-shadow:0 4px 8px rgba(0,0,0,.2);';
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.style.display = 'none'; }, 3000);
}

function resetStatsForTrack(track) {
    statsTrackKey = track ? `${track.originalIndex}:${track.id}` : null;
    statsAccumulatedSeconds = 0;
    statsSentForLoad = false;
}

// --- 資料模式相關函數 (API) ---

function trackPlayToDatabase(song_id) {
    if (song_id === undefined || song_id === null || song_id === '') {
        console.warn("trackPlayToDatabase: Song ID 無效，跳過數據庫記錄。");
        return;
    }
    // body 只送 user_id + song_id，不送 title 等多餘欄位
    fetch('/api/track', {
        method: 'POST',
        body: JSON.stringify({ user_id: getUserId(), song_id: String(song_id) }),
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000)
    })
    .then(async response => {
        if (!response.ok) { console.error(`播放記錄發送失敗，狀態碼: ${response.status}`); return; }
        // 上報成功後重新拉取全球次數並重繪，讓聽歌次數即刻更新（本地模式本來就即刻+1）
        const counts = await fetchGlobalPlayCounts();
        setState({ globalTrackPlayCounts: counts });
        renderPlaylist();
    })
    .catch(error => {
        console.error('播放記錄發送失敗:', error);
    });
}

async function fetchGlobalPlayCounts() {
    const modeSpan = document.getElementById('current-data-mode');
    if (modeSpan) modeSpan.textContent = '[載入中...]';
    try {
        const response = await fetch('/api/stats', {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const globalStats = await response.json();
        if (!isPlainObject(globalStats)) throw new Error('回應格式不正確');
        const counts = {};
        for (const [key, value] of Object.entries(globalStats)) {
            if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
                counts[key] = value;
            }
        }
        // 成功後恢復模式標籤，否則會一直停在「載入中...」
        updateDataModeUI();
        return counts;
    } catch (error) {
        // 失敗靜默降級 local（無 alert 打擾使用者）
        console.warn('獲取全球播放次數失敗，已降級為本地統計:', error);
        setState({ dataMode: 'local' });
        updateDataModeUI();
        // 不 saveSettings：只本次降級，不改寫使用者偏好
        return {};
    }
}

// --- UI 輔助函數 ---

function updateDataModeUI() {
    const { dataMode } = getState();
    const modeSpan = document.getElementById('current-data-mode'); 
    if (!modeSpan) return;

    if (dataMode === 'global') {
        modeSpan.textContent = "[全球統計]";
        modeSpan.style.color = 'red'; 
    } else {
        modeSpan.textContent = "[本地統計]";
        modeSpan.style.color = '';
    }
}

function updateModeUI() {
    const { playMode } = getState();
    let modeText;
    
    if (playMode === 1) { modeText = "[ 模式: 單曲循環 ]"; } 
    else if (playMode === 2) { modeText = "[ 模式: 隨機 ]"; } 
    else if (playMode === 3) { modeText = "[ 模式: 自由 ]"; } 
    else if (playMode === 4) { modeText = "[ 模式: 順序循環 ]"; } 
    else { modeText = "[ 模式: 順序停止 ]"; }
    
    DOM_ELEMENTS.modeButton.textContent = modeText;
}

function updatePlaylistHighlight(manualScroll = false) {
    const { currentPlaylist, currentTrackIndex } = getState();
    const listItems = DOM_ELEMENTS.playlistUl.querySelectorAll('li');
    
    listItems.forEach(item => {
        item.classList.remove('playing');
    });
    
    if (currentTrackIndex >= 0 && currentTrackIndex < currentPlaylist.length) {
        // 修正：使用正在播放歌曲的 originalIndex 查找
        const currentlyPlayingOriginalIndex = currentPlaylist[currentTrackIndex].originalIndex; 
        const playingItem = DOM_ELEMENTS.playlistUl.querySelector(`li[data-original-index="${currentlyPlayingOriginalIndex}"]`);
        
        if (playingItem) {
            playingItem.classList.add('playing');
            
            if (!manualScroll) {
                 playingItem.scrollIntoView({
                    behavior: 'smooth', 
                    block: 'nearest'    
                });
            }
        }
    }
}

// --- 歌詞渲染與同步輔助函數 ---

function renderLyrics() {
    const { currentLRC } = getState();
    const contentDiv = DOM_ELEMENTS.lyricsContent;
    
    contentDiv.innerHTML = ''; // 清空舊歌詞
    
    if (!currentLRC || currentLRC.length === 0) {
        const placeholder = document.createElement('p');
        placeholder.id = 'lyrics-placeholder';
        // 未播放任何歌時顯示引導；已選歌但無歌詞才說暫無歌詞
        placeholder.textContent = DOM_ELEMENTS.audio.currentSrc ? '純音樂，暫無歌詞。' : '選一首歌，歌詞會顯示在這裡。';
        contentDiv.appendChild(placeholder);
        return;
    }

    // 渲染所有歌詞行
    const fragment = document.createDocumentFragment();
    currentLRC.forEach((lyric, index) => {
        const p = document.createElement('p');
        p.textContent = lyric.text;
        p.setAttribute('data-index', index); // 使用 index 作為唯一標識
        fragment.appendChild(p);
    });
    contentDiv.appendChild(fragment);
}


function syncLyrics() {
    const { currentLRC, currentLyricIndex } = getState();
    const currentTime = DOM_ELEMENTS.audio.currentTime || 0;
    
    if (!currentLRC || currentLRC.length === 0) return;

    let nextIndex = currentLyricIndex;

    // 優化：從當前索引（或前一行）開始查找，而不是從頭開始
    const startIndex = (currentLyricIndex >= 0 && currentLRC[currentLyricIndex] && currentLRC[currentLyricIndex].time > currentTime) ? 0 : Math.max(0, currentLyricIndex); 

    for (let i = startIndex; i < currentLRC.length; i++) {
        // 如果當前時間大於或等於歌詞的時間戳
        if (currentLRC[i].time <= currentTime) {
            nextIndex = i;
        } else {
            // 由於歌詞已排序，一旦超過當前時間，就可以停止查找
            break;
        }
    }
    
    // 檢查是否需要更新高亮
    if (nextIndex !== currentLyricIndex) {
        setState({ currentLyricIndex: nextIndex });
        
        // 移除舊高亮
        const oldLine = DOM_ELEMENTS.lyricsContent.querySelector(`p.current-line`);
        if (oldLine) {
            oldLine.classList.remove('current-line');
        }

        // 添加新高亮
        const newLine = DOM_ELEMENTS.lyricsContent.querySelector(`p[data-index="${nextIndex}"]`);
        
        if (newLine) {
            newLine.classList.add('current-line');
            
            // 滾動歌詞容器
            const container = DOM_ELEMENTS.lyricsContainer;
            const content = DOM_ELEMENTS.lyricsContent;
            
            // 核心滾動邏輯：讓高亮行居中
            const offsetTop = newLine.offsetTop - content.offsetTop;
            const targetScrollTop = offsetTop - (container.clientHeight / 2) + (newLine.clientHeight / 2);
            
            container.scrollTo({
                top: targetScrollTop,
                behavior: 'smooth' 
            });
        }
    }
}
// --- 歌詞輔助函數結束 ---


function getSystemThemeBasedOnTime() {
    const hour = new Date().getHours();
    return (hour >= 19 || hour < 7) ? THEMES.DARK : THEMES.LIGHT;
}

function applyTheme(desiredTheme, isManual = false) {
    // 主題白名單：只接受 THEMES 的值，其餘一律回退自動（light）
    if (!Object.values(THEMES).includes(desiredTheme)) {
        desiredTheme = THEMES.LIGHT;
        isManual = false;
    }
    const body = document.body;
    let displayName = '';
    
    const allThemes = Object.values(THEMES).map(t => t + '-theme').filter(t => t !== THEMES.LIGHT + '-theme');
    body.classList.remove(...allThemes);

    let themeToApply = desiredTheme;
    let modeText = '【手動】';
    if (isManual) {
        try { localStorage.setItem(STORAGE_KEYS.THEME, desiredTheme === THEMES.LIGHT ? 'light-manual' : desiredTheme); } catch { /* 忽略 */ }
    }
    else if (desiredTheme === THEMES.LIGHT) {
        themeToApply = getSystemThemeBasedOnTime();
        modeText = '【自動】';
    }

    if (themeToApply !== THEMES.LIGHT) {
        body.classList.add(themeToApply + '-theme');
    }
    
    // 映射顯示名稱
    switch(themeToApply) {
        case THEMES.DARK: displayName = '黑色'; break;
        case THEMES.GREY: displayName = '灰色'; break;
        case THEMES.BLUE: displayName = '藍色'; break;
        case THEMES.GREEN: displayName = '綠色'; break;
        case THEMES.PURPLE: displayName = '紫色'; break;
        case THEMES.PINK: displayName = '粉色'; break;
        case THEMES.YELLOW: displayName = '黃色'; break;
        case THEMES.RED: displayName = '紅色'; break;
        default: displayName = '白色';
    }
    
    DOM_ELEMENTS.currentThemeName.textContent = `${displayName} ${modeText}`;
}

function initializeTheme() {
    let storedTheme = null;
    try { storedTheme = localStorage.getItem(STORAGE_KEYS.THEME); } catch { /* 忽略 */ }

    if (storedTheme === 'light-manual') {
        applyTheme(THEMES.LIGHT, true);
    } else if (storedTheme && Object.values(THEMES).includes(storedTheme)) {
        if (storedTheme === THEMES.LIGHT) {
             applyTheme(THEMES.LIGHT, false);
        } else {
             applyTheme(storedTheme, true);
        }
    } else {
        applyTheme(THEMES.LIGHT, false);
    }
}

function updateTotalListenTime() {
    if (DOM_ELEMENTS.audio.paused || DOM_ELEMENTS.audio.ended) return;
    incrementListenTime(); // 來自 StateAndUtils
    DOM_ELEMENTS.totalListenTimeSpan.textContent = 
        `${totalListenMinutes} 分鐘 ${totalListenSeconds} 秒`;
}

function updateTimerCountdown() {
    const { endTime, countdownIntervalId } = getState();
    if (endTime > 0) {
        const remainingMs = endTime - Date.now();
        const remainingS = Math.max(0, Math.floor(remainingMs / 1000));
        
        const minutes = Math.floor(remainingS / 60);
        const seconds = remainingS % 60;
        
        DOM_ELEMENTS.remainingTimerSpan.textContent = 
            `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
            
        if (remainingS === 0) {
            clearSleepTimer(); 
            if (!DOM_ELEMENTS.audio.paused) {
                 DOM_ELEMENTS.audio.pause();
                 DOM_ELEMENTS.playerTitle.textContent = `定時器到期，已暫停播放`;
            }
        }
    }
}

// --- 定時器函數 ---

export function toggleTimerMenu(e) {
        if (e && typeof e.stopPropagation === 'function') {
        e.stopPropagation(); // <--- 🚨 新增：防止點擊事件被干擾
        }
    const isExpanded = DOM_ELEMENTS.timerMenu.classList.toggle('hidden-menu');
    // 🌟 A11Y 增強：設置 aria-expanded
    DOM_ELEMENTS.timerToggleButton.setAttribute('aria-expanded', !isExpanded);
    
    if (!DOM_ELEMENTS.themeMenu.classList.contains('hidden-menu')) {
        DOM_ELEMENTS.themeMenu.classList.add('hidden-menu');
        DOM_ELEMENTS.themeToggleBtn.setAttribute('aria-expanded', false); // 🌟 A11Y 增強
    }
}

export function setSleepTimer(minutes) {
    clearSleepTimer();
    toggleTimerMenu(); 
    
    const delayMilliseconds = minutes * 60 * 1000;
    const newEndTime = Date.now() + delayMilliseconds;
    
    const intervalId = setInterval(updateTimerCountdown, 1000);
    
    const timerId = setTimeout(() => {
        DOM_ELEMENTS.audio.pause(); 
        DOM_ELEMENTS.playerTitle.textContent = `定時器到期，已暫停播放 (${minutes} 分鐘)`;
        clearSleepTimer();
    }, delayMilliseconds);

    setState({ 
        sleepTimerId: timerId, 
        endTime: newEndTime, 
        countdownIntervalId: intervalId 
    });
    
    DOM_ELEMENTS.timerToggleButton.textContent = `定時 (${minutes} 分鐘)`;
    // 設定定時只設定時，不自動開播（睡前設定時被歌聲嚇到是壞體驗）；
    // 提示用通知框顯示，不覆寫「正在播放」標題
    showToast(`定時器已設定：${minutes} 分鐘後自動關閉`);
}

export function clearSleepTimer() {
    const { sleepTimerId, countdownIntervalId } = getState();

    if (sleepTimerId !== null) {
        clearTimeout(sleepTimerId);
    }
    if (countdownIntervalId !== null) {
        clearInterval(countdownIntervalId);
    }
    
    setState({ 
        sleepTimerId: null, 
        endTime: 0, 
        countdownIntervalId: null 
    });
    
    DOM_ELEMENTS.timerToggleButton.textContent = "定時 (未設定)";
    DOM_ELEMENTS.remainingTimerSpan.textContent = "--:--";
    // 取消提示同樣走通知框，不覆寫標題（setSleepTimer 內部呼叫 clear 時不彈提示由呼叫端控制）
}


// --- 播放控制邏輯 ---

function getNextRandomIndex() {
    const { currentPlaylist, currentTrackIndex } = getState();
    let newIndex;
    do {
        newIndex = Math.floor(Math.random() * currentPlaylist.length); 
    } while (newIndex === currentTrackIndex && currentPlaylist.length > 1);
    
    return newIndex;
}

/**
 * 輔助函數：根據文件擴展名推斷 MIME 類型
 * @param {string} src - 資源 URL
 * @returns {string} MIME 類型
 */
function getMimeType(src) {
    const path = String(src).split(/[?#]/)[0];
    const ext = path.includes('.') ? path.split('.').pop().toLowerCase() : '';
    switch (ext) {
        case 'mp3': return 'audio/mpeg';
        case 'm4a':
        case 'aac': return 'audio/mp4';
        case 'ogg':
        case 'oga': return 'audio/ogg';
        case 'wav': return 'audio/wav';
        default: return ''; // 未知副檔名不指定 type，交瀏覽器判斷
    }
}

/**
 * 設定目前歌曲的音源（只掛一個 <source>，error 時由 handleAudioError 輪換）。
 * @param {object} track
 * @param {number} startIndex 起始 source index
 * @param {number} resumeTime 載入後要恢復的播放位置（秒）
 */
// 音頻緩存（頁面層）：首次播放後後台完整下載存入 Cache Storage，
// 下次播放直接用本地 Blob，不走 CDN。播放請求本身不經 SW 攔截
// （Android Chrome 經 SW 轉發媒體請求會報格式錯誤，2026-12-25 實測）。
const AUDIO_CACHE_NAME = 'blog-audio-v4';
let currentBlobUrl = null;
async function cacheTrackInBackground(url) {
    try {
        if (!('caches' in window)) return;
        const cache = await caches.open(AUDIO_CACHE_NAME);
        if (await cache.match(url)) return;
        const resp = await fetch(url);
        if (resp && resp.status === 200) {
            await cache.put(url, resp);
            // 上限 50 首，先進先出淘汰
            const keys = await cache.keys();
            for (let i = 0; i < keys.length - 50; i++) await cache.delete(keys[i]);
        }
    } catch { /* 緩存失敗不影響播放 */ }
}
async function getCachedBlobUrl(url) {
    try {
        if (!('caches' in window)) return null;
        const cache = await caches.open(AUDIO_CACHE_NAME);
        const hit = await cache.match(url);
        if (!hit) return null;
        return URL.createObjectURL(await hit.blob());
    } catch { return null; }
}

function setTrackSources(track, startIndex = 0, resumeTime = 0) {
    currentSources = (Array.isArray(track?.sources) ? track.sources : [])
        .filter(isAllowedAudioUrl);
    currentSourceIndex = Math.min(Math.max(0, startIndex), Math.max(0, currentSources.length - 1));
    const audio = DOM_ELEMENTS.audio;
    audio.innerHTML = ''; // 僅清空
    audio.removeAttribute('src');
    if (currentSources.length === 0) return false;
    const sourceEl = document.createElement('source');
    const srcUrl = currentSources[currentSourceIndex];
    const mime = getMimeType(srcUrl);
    if (mime) sourceEl.type = mime;
    sourceEl.src = srcUrl;
    audio.appendChild(sourceEl);
    // 查本地緩存：命中換 Blob 零流量；超時/未命中用 CDN 並後台緩存
    const cacheCheck = Promise.race([
        getCachedBlobUrl(srcUrl),
        new Promise(r => setTimeout(() => r(null), 400)),
    ]);
    cacheCheck.then(blobUrl => {
        if (currentSources[currentSourceIndex] !== srcUrl) return;
        if (blobUrl) {
            if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
            currentBlobUrl = blobUrl;
            sourceEl.src = blobUrl;
        } else if (shouldAutoplay) {
            // 僅在使用者實際播放時才背景緩存，初始化預載不耗流量
            cacheTrackInBackground(srcUrl);
        }
        if (shouldAutoplay || resumeTime > 0) audio.load();
        if (resumeTime > 0 && Number.isFinite(resumeTime)) {
            audio.addEventListener('loadedmetadata', function restore() {
                audio.removeEventListener('loadedmetadata', restore);
                try { audio.currentTime = resumeTime; } catch { /* 忽略 */ }
            });
        }
        if (shouldAutoplay) audio.play().catch(() => {});
    });
    return true;
}

/**
 * @param {number} index - 歌曲在當前播放列表 currentPlaylist 中的索引
 */
export function playTrack(index) {
    const { currentPlaylist } = getState();
    if (index >= 0 && index < currentPlaylist.length) {
        setState({ currentTrackIndex: index, isStoppedAtEnd: false });
        const track = currentPlaylist[index];
        playingOriginalIndex = track.originalIndex;
        shouldAutoplay = true;
        resetStatsForTrack(track);

        if (!setTrackSources(track, 0, 0)) {
            console.error(`歌曲 ${track.title} 缺少合格的 sources!`);
            DOM_ELEMENTS.playerTitle.textContent = `播放失敗：沒有可用的音源。`;
        }

        // 歌詞載入（競態 token：快速切歌時舊歌詞不覆蓋新歌）
        const token = ++lyricsRequestToken;
        if (track.lrcPaths?.length || track.lrcPath) {
            fetchLRC(track.lrcPaths?.length ? track.lrcPaths : track.lrcPath).then(lrcText => {
                if (token !== lyricsRequestToken) return;
                setState({ currentLRC: parseLRC(lrcText), currentLyricIndex: -1 });
                renderLyrics();
            }).catch(error => {
                if (token !== lyricsRequestToken) return;
                console.error('歌詞文件加載失敗:', error);
                setState({ currentLRC: null, currentLyricIndex: -1 });
                renderLyrics();
            });
        } else {
            setState({ currentLRC: null, currentLyricIndex: -1 });
            renderLyrics();
        }

        DOM_ELEMENTS.playerTitle.textContent = `正在播放：${track.title}`;
        // play 由 setTrackSources 的緩存檢查回調觸發，避免雙重載入
        updatePlaylistHighlight();
        window.location.hash = `song-index-${track.originalIndex}`;
    } else if (index === currentPlaylist.length) {
        shouldAutoplay = false;
        lyricsRequestToken++;
        DOM_ELEMENTS.audio.pause();
        DOM_ELEMENTS.playerTitle.textContent = "播放列表已結束";
        setState({ currentTrackIndex: -1, isStoppedAtEnd: true });
        updatePlaylistHighlight();
        window.location.hash = '';
    }
}


export function playNextTrack() {
    const { currentPlaylist, currentTrackIndex } = getState();
    if (currentPlaylist.length === 0) return;
    
    let nextIndex;
    
    // ⭐️ 修正：不再檢查 playMode。手動切歌總是使用順序循環邏輯 ⭐️
    
    // 如果不是最後一首歌，則播放下一首
    if (currentTrackIndex < 0) { nextIndex = 0; }
    else if (currentTrackIndex < currentPlaylist.length - 1) {
        nextIndex = currentTrackIndex + 1;
    } else { 
        // 已經到達列表末尾，循環到第一首
        nextIndex = 0; 
    }
    
    playTrack(nextIndex);
}


export function playPreviousTrack() {
    const { currentPlaylist, currentTrackIndex } = getState();
    if (currentPlaylist.length === 0) return;
    
    let prevIndex;
    
    // ⭐️ 修正：不再檢查 playMode。手動切歌總是使用順序循環邏輯 ⭐️
    
    // 如果不是第一首歌，則播放上一首
    if (currentTrackIndex < 0) { prevIndex = currentPlaylist.length - 1; }
    else if (currentTrackIndex > 0) {
        prevIndex = currentTrackIndex - 1;
    } else { 
        // 已經到達列表開頭，循環到最後一首
        prevIndex = currentPlaylist.length - 1; 
    }
    
    playTrack(prevIndex);
}


// --- 模式切換邏輯 ---

export function togglePlayMode() {
    let { playMode } = getState();
    // 播放模式: 0 (順序停止) -> 1 (單曲循環) -> 2 (隨機) -> 3 (自由) -> 4 (順序循環) -> 0...
    playMode = (playMode + 1) % 5; 
    setState({ playMode });
    
    updateModeUI();
    DOM_ELEMENTS.playerTitle.textContent = `已切換到 ${DOM_ELEMENTS.modeButton.textContent.replace('[ 模式: ', '').replace(' ]', '')}`;
    // 模式提示短暫顯示 2 秒後切回正在播放標題
    clearTimeout(window.__modeTitleTimer);
    window.__modeTitleTimer = setTimeout(() => {
        const t = MASTER_TRACK_LIST.find(x => x.originalIndex === playingOriginalIndex);
        if (t && !DOM_ELEMENTS.audio.paused) {
            DOM_ELEMENTS.playerTitle.textContent = `正在播放：${t.title}`;
        }
    }, 2000);
    saveSettings(); 
}

export async function toggleDataMode() {
    let { dataMode } = getState();
    dataMode = (dataMode === 'local') ? 'global' : 'local';
    setState({ dataMode });
    updateDataModeUI();
    saveSettings();
    if (dataMode === 'global') {
        const counts = await fetchGlobalPlayCounts();
        setState({ globalTrackPlayCounts: counts });
    }
    // 只重繪計數，不重初始化播放器：播放、歌詞、位置都不受影響
    renderPlaylist();
    if (DOM_ELEMENTS.audio.paused) {
        DOM_ELEMENTS.playerTitle.textContent = `資料模式已切換為：${(dataMode === 'global' ? '全球統計' : '本地統計')}`;
    }
}



// --- 播放列表顯示與排序邏輯 ---

function getTrackDisplayInfo(track) {
    const { dataMode, globalTrackPlayCounts, trackPlayCounts } = getState();
    const originalIndex = track.originalIndex;
    const originalText = track.title + ' - ' + track.artist;
    
    let playCount = 0;
    if (dataMode === 'global') {
        playCount = globalTrackPlayCounts[track.id] || 0; 
    } else {
        playCount = trackPlayCounts[originalIndex] || 0; 
    }
    
    return { originalText, playCount };
}

function renderPlaylist() {
    const { currentPlaylist } = getState();
    const listToRender = currentPlaylist;
    DOM_ELEMENTS.playlistUl.innerHTML = ''; 
    const fragment = document.createDocumentFragment();

    listToRender.forEach((track, index) => {
        const li = document.createElement('li');
        // 修正：
        li.setAttribute('data-original-index', track.originalIndex); // 🌟 關鍵修正：使用固定索引
        li.setAttribute('data-index', index); // 保留 data-index 給 playTrack(index) 傳參用，但高光不用它
        li.setAttribute('tabindex', '0'); // 🌟 A11Y 增強：允許聚焦
        
        const { originalText, playCount } = getTrackDisplayInfo(track);
        
        li.textContent = originalText;
        if (playCount > 0) {
            const countSpan = document.createElement('small');
            countSpan.className = 'play-stats'; 
            countSpan.textContent = ` (${playCount} 次播放)`;
            countSpan.style.fontSize = '0.8em'; 
            countSpan.style.color = '#888'; 
            countSpan.style.marginLeft = '10px';
            li.appendChild(countSpan);
        }
        
        const playTrackAction = () => {
             playTrack(index);
             // ⭐️ 核心修正：在 action 內部再次從狀態中獲取當前 playMode 的值 ⭐️
                if (getState().playMode !== 3) { 
                 setState({ playMode: 3 }); 
                 updateModeUI();
                 saveSettings();
             }
        };
        
        li.addEventListener('click', playTrackAction);
        
        // 🌟 A11Y 增強：支持鍵盤 Enter/Space 觸發點擊
        li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault(); 
                playTrackAction();
            }
        });
        
        fragment.appendChild(li);
    });
    
    DOM_ELEMENTS.playlistUl.appendChild(fragment);    
    // 🌟 修正：將高光操作延遲到當前同步代碼塊完成之後執行
    // 這樣可以確保瀏覽器有時間處理新的 DOM 結構，避免時序問題。
    setTimeout(() => {
        updatePlaylistHighlight(true);
    }, 0); 
}

function sortPlaylistByPlayCount() {
    let { currentPlaylist, currentTrackIndex } = getState();

    if (currentPlaylist.length !== MASTER_TRACK_LIST.length) {
         renderPlaylist(); 
         return;
    }
    
    const sortableList = [...MASTER_TRACK_LIST].map(track => {
        const { playCount } = getTrackDisplayInfo(track);
        return { ...track, playCount: playCount };
    });
    
    sortableList.sort((a, b) => {
        if (b.playCount !== a.playCount) { return b.playCount - a.playCount; }
        return a.originalIndex - b.originalIndex; 
    });
    
    const currentlyPlayingOriginalIndex = currentTrackIndex >= 0 && currentTrackIndex < currentPlaylist.length
        ? currentPlaylist[currentTrackIndex].originalIndex 
        : -1; 
        
    basePlaylist = sortableList;
    setState({ currentPlaylist: sortableList });
    currentPlaylist = sortableList; // 更新本地引用

    
    if (currentlyPlayingOriginalIndex !== -1) {
        const newIndex = currentPlaylist.findIndex(track => track.originalIndex === currentlyPlayingOriginalIndex);
        setState({ currentTrackIndex: newIndex !== -1 ? newIndex : 0 });
    } else {
        setState({ currentTrackIndex: 0 });
    }

    renderPlaylist();
    
    if (currentTrackIndex !== -1 && currentTrackIndex < currentPlaylist.length && !DOM_ELEMENTS.audio.paused && !DOM_ELEMENTS.playlistSearchInput.value.trim()){
        const track = currentPlaylist[currentTrackIndex];
        DOM_ELEMENTS.playerTitle.textContent = `正在播放：${track.title} (歌單已排序)`;
    }
}


function filterPlaylist() {
    const searchText = DOM_ELEMENTS.playlistSearchInput.value.toLowerCase().trim();
    const source = basePlaylist || MASTER_TRACK_LIST;
    const queue = searchText.length > 0
        ? source.filter(track => (track.title + ' ' + track.artist).toLowerCase().includes(searchText))
        : [...source];
    // 搜尋不打斷播放：正在播的歌在新佇列內就重映射索引，不在就標記 -1（播完按新佇列走）
    const newIndex = queue.findIndex(t => t.originalIndex === playingOriginalIndex);
    setState({ currentPlaylist: queue, currentTrackIndex: newIndex });
    renderPlaylist();
    if (queue.length === 0) {
        // 無結果時在歌單區顯示說明，而不是整片空白讓人以為歌單消失
        const li = document.createElement('li');
        li.textContent = `找不到與「${searchText}」相關的歌曲，清空搜尋框可恢復完整歌單。`;
        li.style.cursor = 'default';
        DOM_ELEMENTS.playlistUl.appendChild(li);
    }
}


// --- 外部呼叫函數 (用於 URL 錨點) ---
/**
 * @param {number} originalIndex - 歌曲在 Master List 中的原始索引
 */
export function loadTrack(originalIndex) { 
    
    const isFiltered = DOM_ELEMENTS.playlistSearchInput.value.trim().length > 0;
    if (isFiltered) {
        DOM_ELEMENTS.playlistSearchInput.value = ''; 
        filterPlaylist(); 
    }
    
    const { currentPlaylist } = getState();
    const newIndex = currentPlaylist.findIndex(track => track.originalIndex === originalIndex);
    
    if (newIndex !== -1) {
        if (getState().playMode !== 3) {
            setState({ playMode: 3 }); 
            updateModeUI();
            saveSettings(); 
        }
        playTrack(newIndex);
    } else {
        console.error(`loadTrack 錯誤: 歌曲 (原始索引: ${originalIndex}) 在當前歌單中找不到。`);
        DOM_ELEMENTS.playerTitle.textContent = `錯誤：歌曲找不到。請手動點擊歌單中的其他歌曲。`;
    }
}


// --- 事件處理函數 ---
function handleTrackEnd() {
    const { playMode, currentTrackIndex, currentPlaylist } = getState();

    // 播放次數已在達到統計門檻時計入（本地與全球同一口徑），播完不重複計
    renderPlaylist(); // 只更新次數顯示，佇列順序凍結不重排
    saveSettings(); 
    
    if (playMode === 1) {
        // 單曲循環視為新一次載入播放，統計重新累計
        const loopTrack = MASTER_TRACK_LIST.find(t => t.originalIndex === playingOriginalIndex) || currentPlaylist[currentTrackIndex];
        if (loopTrack) resetStatsForTrack(loopTrack);
        setState({ currentLyricIndex: -1, isStoppedAtEnd: false });
        DOM_ELEMENTS.audio.currentTime = 0; 
        DOM_ELEMENTS.audio.play();
        updatePlaylistHighlight(); 
        return; 
    } 
    
    if (playMode === 3) {
        handlePause();
        DOM_ELEMENTS.audio.pause();
        DOM_ELEMENTS.playerTitle.textContent = "自由模式下，歌曲播放完畢。";
        // ✅ 修正：保留 currentTrackIndex，僅設置停止標記
        setState({ isStoppedAtEnd: true }); 
        updatePlaylistHighlight(); 
        window.location.hash = ''; 
        return; 
    } 
    
    let nextIndex;
    
    if (playMode === 2) { 
        setState({ isStoppedAtEnd: false }); 
        nextIndex = getNextRandomIndex();
    } else if (playMode === 4) { 
        setState({ isStoppedAtEnd: false }); 
        nextIndex = (currentTrackIndex + 1) % currentPlaylist.length;
    } else { // 模式 0 (順序停止)
    if (currentTrackIndex < currentPlaylist.length - 1) { 
        setState({ isStoppedAtEnd: false }); 
        nextIndex = currentTrackIndex + 1;
    } else {
        // 模式 0 (順序停止) 的終止邏輯
        handlePause();
        DOM_ELEMENTS.audio.pause();
        DOM_ELEMENTS.playerTitle.textContent = "播放列表已結束";
        // 🎯 最終決定：僅設置停止標記，讓 currentTrackIndex 保留最後一首歌的索引
        setState({ isStoppedAtEnd: true }); 
        updatePlaylistHighlight(); 
        window.location.hash = ''; 
        return; 
    }
}
    if (nextIndex !== undefined && nextIndex !== -1) {
        playTrack(nextIndex);
    }
}


function incrementPlayCount() {
    const { trackPlayCounts } = getState();
    const track = MASTER_TRACK_LIST.find(t => t.originalIndex === playingOriginalIndex);
    if (track) {
        const key = track.originalIndex;
        const newCounts = { ...trackPlayCounts };
        newCounts[key] = (newCounts[key] || 0) + 1;
        setState({ trackPlayCounts: newCounts });
        try {
            localStorage.setItem(STORAGE_KEYS.PLAY_COUNT, JSON.stringify(newCounts));
        } catch (e) {
            console.warn('無法儲存播放次數到 LocalStorage.', e);
        }
    }
}

// 每實際播放 1 秒呼叫一次（pause 時 interval 被清，故暫停不累計）
function tickPlaybackSecond() {
    if (DOM_ELEMENTS.audio.paused) return;
    // 音樂計分：每累計 60 秒一次（累加器保留跨暫停）
    scoreAccumulatorSeconds++;
    if (scoreAccumulatorSeconds >= 60) {
        scoreAccumulatorSeconds -= 60;
        try { addMusicScore(); } catch (e) { console.warn('音樂計分失敗:', e); }
    }
    // 播放統計（本地與全球同一口徑）：同一首載入達到門檻只計一次
    const { dataMode } = getState();
    if (statsSentForLoad) return;
    const track = MASTER_TRACK_LIST.find(t => t.originalIndex === playingOriginalIndex);
    if (!track) return;
    if (statsTrackKey !== `${track.originalIndex}:${track.id}`) return;
    statsAccumulatedSeconds++;
    // 統計門檻取小：歌曲時長 50% 與 30 秒取較小者
    // 短歌（如 28 秒）聽一半即算，長歌最多等 30 秒，避免一刀切
    const duration = DOM_ELEMENTS.audio.duration;
    const threshold = (Number.isFinite(duration) && duration > 0)
        ? Math.min(30, duration / 2) : 30;
    if (statsAccumulatedSeconds >= threshold) {
        statsSentForLoad = true;
        // 本地次數立即 +1 並刷新顯示；global 模式再送全球統計
        incrementPlayCount();
        renderPlaylist();
        if (dataMode === 'global') trackPlayToDatabase(track.id);
    }
}

function handlePlay() {
    let {
        listenIntervalId, scoreTimerIntervalId, lyricsIntervalId,
        currentTrackIndex, currentPlaylist, isStoppedAtEnd
    } = getState();

    if (isStoppedAtEnd) {
        // 列表結束後再按播放：從目前索引重新載入
        const indexToPlay = (currentTrackIndex >= 0 && currentTrackIndex < currentPlaylist.length)
            ? currentTrackIndex : 0;
        if (indexToPlay !== -1) {
            setState({ currentTrackIndex: indexToPlay });
        }
        setState({ isStoppedAtEnd: false });
    }

    shouldAutoplay = true;
    const playingTrack = MASTER_TRACK_LIST.find(t => t.originalIndex === playingOriginalIndex);
    if (playingTrack) DOM_ELEMENTS.playerTitle.textContent = `正在播放：${playingTrack.title}`;

    if (listenIntervalId === null) {
        listenIntervalId = setInterval(updateTotalListenTime, 1000);
        setState({ listenIntervalId });
    }

    if (scoreTimerIntervalId === null) {
        scoreTimerIntervalId = setInterval(tickPlaybackSecond, 1000);
        setState({ scoreTimerIntervalId });
    }

    if (lyricsIntervalId === null) {
        lyricsIntervalId = setInterval(syncLyrics, 100);
        setState({ lyricsIntervalId });
    }

    // 統計不在 play 事件直接送出：由 tickPlaybackSecond 累計滿 30 秒才送。
    // 若是初始化後直接按播放（未經 playTrack），在此建立統計鍵。
    if (currentTrackIndex >= 0 && currentTrackIndex < currentPlaylist.length) {
        const track = currentPlaylist[currentTrackIndex];
        if (statsTrackKey !== `${track.originalIndex}:${track.id}`) {
            resetStatsForTrack(track);
        }
    }

    saveSettings();
}


function handlePause() {
    const pausedTrack = MASTER_TRACK_LIST.find(t => t.originalIndex === playingOriginalIndex);
    if (pausedTrack && !DOM_ELEMENTS.audio.ended) {
        DOM_ELEMENTS.playerTitle.textContent = `已暫停：${pausedTrack.title}`;
    }
    const { listenIntervalId, scoreTimerIntervalId, lyricsIntervalId } = getState(); // 🌟 修正：確保解構 lyricsIntervalId

    if (listenIntervalId !== null) {
        clearInterval(listenIntervalId);
        setState({ listenIntervalId: null });
    }
    
    if (scoreTimerIntervalId !== null) {
        clearInterval(scoreTimerIntervalId);
        setState({ scoreTimerIntervalId: null });
    }

    // 🌟 新增：停止歌詞同步計時器 🌟
    if (lyricsIntervalId !== null) {
        clearInterval(lyricsIntervalId);
        setState({ lyricsIntervalId: null }); // 🌟 修正：通過 setState 更新全局狀態
    }
    // 🌟 新增結束 🌟
    
    saveSettings();
}

function handleTimeUpdate() {
    // 每 5 秒保存一次播放時間
    // 只有在非停止狀態，且音頻正在播放時才保存時間
    if (!DOM_ELEMENTS.audio.paused && getState().isStoppedAtEnd === false && DOM_ELEMENTS.audio.currentTime % 5 < 1) {
         saveSettings();
    }
}

function handleAudioError(e) {
    // 初始化未播放時的載入錯誤不顯示（空音源觸發的假報錯）
    if (!shouldAutoplay && DOM_ELEMENTS.audio.paused && DOM_ELEMENTS.audio.currentTime === 0) return;
    const audio = DOM_ELEMENTS.audio;
    // <source> 子元素的 error 事件上 audio.error 可能為 null，視為 SRC_NOT_SUPPORTED
    const isSourceError = e.target && e.target.tagName === 'SOURCE';
    const error = audio.error || e.target?.error
        || (isSourceError ? { code: 4, MEDIA_ERR_ABORTED: 1, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 } : null);
    if (!error) return;
    if (error.code === error.MEDIA_ERR_ABORTED) {
        console.warn('音頻載入被終止。');
        return;
    }
    // 還有備援音源：輪換下一個，保留目前播放位置
    if (!sourceErrorHandling && currentSourceIndex + 1 < currentSources.length) {
        sourceErrorHandling = true;
        const resumeTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
        const track = MASTER_TRACK_LIST.find(t => t.originalIndex === playingOriginalIndex);
        console.warn(`音源 ${currentSourceIndex + 1}/${currentSources.length} 失敗，嘗試下一個。`);
        if (track && setTrackSources(track, currentSourceIndex + 1, resumeTime)) {
            if (shouldAutoplay) {
                audio.play().catch(err => console.error("備援音源播放失敗：", err));
            }
        }
        // 釋放防重入旗標（同一次錯誤可能在 source 與 audio 各觸發一次）
        setTimeout(() => { sourceErrorHandling = false; }, 0);
        return;
    }
    if (sourceErrorHandling) return;
    // 全部音源失敗才顯示錯誤
    switch (error.code) {
        case error.MEDIA_ERR_NETWORK:
            DOM_ELEMENTS.playerTitle.textContent = `播放失敗：網絡錯誤或 CDN 連結失效。`;
            break;
        case error.MEDIA_ERR_DECODE:
            DOM_ELEMENTS.playerTitle.textContent = `播放失敗：文件解碼錯誤。`;
            break;
        case error.MEDIA_ERR_SRC_NOT_SUPPORTED:
            DOM_ELEMENTS.playerTitle.textContent = `播放失敗：音源格式不受支持或所有備援失敗。`;
            break;
        default:
            DOM_ELEMENTS.playerTitle.textContent = `播放失敗：未知錯誤。`;
            break;
    }
    console.error(`播放失敗（代碼: ${error.code}），所有音源均已嘗試。`);
}

function handleUrlAnchor(isInitialLoad = false) {
    const hash = window.location.hash;
    
    if (hash.startsWith('#song-index-')) {
        const parts = hash.split('-');
        const originalIndex = parseInt(parts[parts.length - 1]);
        
        if (!isNaN(originalIndex) && originalIndex >= 0 && originalIndex < MASTER_TRACK_LIST.length) {
            
            const trackTitle = MASTER_TRACK_LIST[originalIndex].title;
            
            loadTrack(originalIndex); 
            
            if (isInitialLoad) {
                // 從分享連結載入時，將模式設置為順序停止 (0)
                setState({ playMode: 0 }); // 順序停止
                updateModeUI();
                saveSettings();
            }
            
            DOM_ELEMENTS.playerTitle.textContent = `從分享連結載入：${trackTitle} (正在緩衝...)`;
            const handlePlaying = () => {
                 if (DOM_ELEMENTS.playerTitle.textContent.includes(trackTitle)) { 
                     DOM_ELEMENTS.playerTitle.textContent = `正在播放：${trackTitle}`;
                     DOM_ELEMENTS.audio.removeEventListener('playing', handlePlaying);
                 }
            };
            DOM_ELEMENTS.audio.addEventListener('playing', handlePlaying);
            
            DOM_ELEMENTS.audio.play().catch(error => {
                 DOM_ELEMENTS.playerTitle.textContent = `從分享載入：${trackTitle} (需點擊播放)`;
            });
        }
    }
}


// --- 初始化與事件綁定 ---

async function initializePlayer(isManualToggle = false) {
    
    loadSavedSettings(); 

    // 🛠️ 修正點 4/5：確保播放模式和停止狀態的預設值
    let { playMode, isStoppedAtEnd } = getState(); 
    if (typeof playMode !== 'number' || playMode < 0 || playMode > 4) {
        setState({ playMode: 0 }); // 順序停止
    }
    
    if (typeof isStoppedAtEnd !== 'boolean') {
        setState({ isStoppedAtEnd: false }); 
    }

    // 當重新初始化時，確保停止標記被清除，除非是通過列表結束的邏輯導致的暫停
    if (isStoppedAtEnd === false && DOM_ELEMENTS.audio.paused) {
         setState({ currentLyricIndex: -1 });
         renderLyrics();
    }
    
    let { dataMode } = getState();
    if (dataMode === 'global') {
         const counts = await fetchGlobalPlayCounts();
         setState({ globalTrackPlayCounts: counts });
    }
    
    updateDataModeUI();
    updateModeUI();

    if (DOM_ELEMENTS.playlistSearchInput.value.trim().length > 0) {
        filterPlaylist(); 
    } else {
        resetCurrentPlaylist(); 
        sortPlaylistByPlayCount(); 
    }
    
    const lastPlayedOriginalIndex = window.__LAST_PLAYED_ORIGINAL_INDEX;
    let { currentPlaylist } = getState();
    
    // 將上次播放的索引暫存從 window 移除，不管有沒有找到
    delete window.__LAST_PLAYED_ORIGINAL_INDEX; 

    // 1. 設置 currentTrackIndex
    if (lastPlayedOriginalIndex !== -1) {
        const newIndex = currentPlaylist.findIndex(track => track.originalIndex === lastPlayedOriginalIndex);
        setState({ currentTrackIndex: newIndex !== -1 ? newIndex : 0 });
    } else {
        // 初次訪問，沒有上次播放記錄，設置為播放列表第一首，但不要加載它
        setState({ currentTrackIndex: 0 }); 
    }
    
    let { currentTrackIndex } = getState();
    
    if (currentTrackIndex >= 0 && currentTrackIndex < currentPlaylist.length) {
        const track = currentPlaylist[currentTrackIndex];
        
        // 2. 核心修正：根據是否有上次播放記錄來決定顯示的 UI 標題
        if (lastPlayedOriginalIndex !== -1) {
            // 情況 A: 找到上次播放的歌曲
            DOM_ELEMENTS.playerTitle.textContent = `上次播放：${track.title}`;
        } else {
            // 情況 B: 首次訪問/無記錄
            DOM_ELEMENTS.playerTitle.textContent = `我的音樂播放器`; // 修正為中性標題
        }
        
        // 3. 最終設置音頻狀態（合格音源、單一 source，error 時輪換）
        shouldAutoplay = false;
        playingOriginalIndex = track.originalIndex;
        resetStatsForTrack(track);
        lyricsRequestToken++;
        let savedTimeValue = 0;
        try {
            const savedTime = localStorage.getItem(STORAGE_KEYS.LAST_TIME);
            if (savedTime !== null) {
                const time = Number(savedTime);
                if (Number.isFinite(time) && time > 0) savedTimeValue = time;
                localStorage.removeItem(STORAGE_KEYS.LAST_TIME);
            }
        } catch { /* localStorage 不可用時忽略 */ }
        setTrackSources(track, 0, savedTimeValue);

        updatePlaylistHighlight();
    } else {
         setState({ currentTrackIndex: -1 }); 
         DOM_ELEMENTS.playerTitle.textContent = "我的音樂播放器 (無歌曲)";
    }
    
    initializeTheme();
    
    // 🌟 修正步驟 2：只有在第一次初始化時才綁定事件
    if (!hasInitializedListeners) {
        bindEventListeners();
        hasInitializedListeners = true;
    }
}


function bindEventListeners() {
    // 播放器事件
    DOM_ELEMENTS.audio.addEventListener('volumechange', saveSettings);
    DOM_ELEMENTS.audio.addEventListener('ratechange', saveSettings); 
    DOM_ELEMENTS.audio.addEventListener('loadedmetadata', saveSettings); 
    DOM_ELEMENTS.audio.addEventListener('timeupdate', handleTimeUpdate);
    // 注意：handlePlay 和 handlePause 現在處理 isStoppedAtEnd 狀態
    DOM_ELEMENTS.audio.addEventListener('play', handlePlay);
    DOM_ELEMENTS.audio.addEventListener('pause', handlePause);
    DOM_ELEMENTS.audio.addEventListener('ended', handleTrackEnd);
    DOM_ELEMENTS.audio.addEventListener('error', handleAudioError, true); 

    // 搜索欄事件
    // 即時篩選：input 事件 + 中文輸入法選字結束（compositionend）都觸發，不必按 Enter
    DOM_ELEMENTS.playlistSearchInput.addEventListener('input', debounce(filterPlaylist, 200));
    DOM_ELEMENTS.playlistSearchInput.addEventListener('compositionend', filterPlaylist);
    
    // 主題切換事件
    DOM_ELEMENTS.themeToggleBtn.addEventListener('click', (e) => {
       e.stopPropagation(); // <--- 🚨 新增：防止按鈕點擊時被全局點擊事件立即關閉
        const isExpanded = DOM_ELEMENTS.themeMenu.classList.toggle('hidden-menu');
        // 🌟 A11Y 增強：設置 aria-expanded
        DOM_ELEMENTS.themeToggleBtn.setAttribute('aria-expanded', !isExpanded); 
        
        if (!DOM_ELEMENTS.timerMenu.classList.contains('hidden-menu')) {
            DOM_ELEMENTS.timerMenu.classList.add('hidden-menu');
            DOM_ELEMENTS.timerToggleButton.setAttribute('aria-expanded', false); 
        }
    });
    
    // 🌟 修正：直接將 toggleTimerMenu 函數作為事件處理器綁定
    DOM_ELEMENTS.timerToggleButton.addEventListener('click', toggleTimerMenu);

    // 播放控制按鈕（原生 <button> 的 Enter/Space 會自動觸發 click，不另綁 keydown 以免重複）
    DOM_ELEMENTS.prevButton?.addEventListener('click', playPreviousTrack);
    DOM_ELEMENTS.modeButton?.addEventListener('click', togglePlayMode);
    DOM_ELEMENTS.nextButton?.addEventListener('click', playNextTrack);
    DOM_ELEMENTS.dataModeToggleBtn?.addEventListener('click', toggleDataMode);

    // 🌟 A11Y 增強：主題菜單項
    DOM_ELEMENTS.themeOptions.forEach(option => {
        const clickAction = (e) => {
                    e.stopPropagation(); // <--- 🚨 新增：防止點擊事件被干擾
             const selectedTheme = e.currentTarget.getAttribute('data-theme');
             applyTheme(selectedTheme, true); 
             DOM_ELEMENTS.themeMenu.classList.add('hidden-menu'); 
             DOM_ELEMENTS.themeToggleBtn.setAttribute('aria-expanded', false);
        };
        
        option.addEventListener('click', clickAction);
        
        // 支持鍵盤 Enter/Space 觸發
        option.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault(); 
                // 必須使用 clickAction，因為 e.currentTarget 可能已經被替換為內層元素
                clickAction(e); 
            }
        });
    });

    // 定時器菜單項：data-minutes / data-action 驅動，click 與 Enter/Space 同步
    DOM_ELEMENTS.timerMenu.querySelectorAll('.menu-item').forEach(item => {
        const activate = (e) => {
            e.stopPropagation();
            if (item.dataset.action === 'cancel-timer') {
                clearSleepTimer();
                toggleTimerMenu();
                return;
            }
            const minutes = Number(item.dataset.minutes);
            if ([10, 30, 60].includes(minutes)) setSleepTimer(minutes);
        };
        item.addEventListener('click', activate);
        item.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                activate(e);
            }
        });
    });

// --- 舊的全局點擊事件 ---
// 全局點擊事件 (用於關閉菜單)
document.addEventListener('click', (e) => {
    const target = e.target;
    
    // 關閉主題菜單
    if (!DOM_ELEMENTS.themeMenu.contains(target) && !DOM_ELEMENTS.themeToggleBtn.contains(target)) {
        DOM_ELEMENTS.themeMenu.classList.add('hidden-menu');
        DOM_ELEMENTS.themeToggleBtn.setAttribute('aria-expanded', false);
    }
    // 關閉定時器菜單
    if (!DOM_ELEMENTS.timerMenu.contains(target) && !DOM_ELEMENTS.timerToggleButton.contains(target)) {
        DOM_ELEMENTS.timerMenu.classList.add('hidden-menu');
        DOM_ELEMENTS.timerToggleButton.setAttribute('aria-expanded', false);
    }
});



    // 每小時自動檢查主題
    setInterval(() => {
        let storedTheme = null;
        try { storedTheme = localStorage.getItem(STORAGE_KEYS.THEME); } catch { /* 忽略 */ }
        if (storedTheme === THEMES.LIGHT) {
            applyTheme(THEMES.LIGHT, false);
        }
    }, 1000 * 60 * 60);
}


// --- 初始啟動 (DOMContentLoaded) ---
document.addEventListener('DOMContentLoaded', async () => {
    await initializePlayer();
    handleUrlAnchor(true);
});


// 導出 initializePlayer，以防外部代碼需要重新初始化
export { initializePlayer };
