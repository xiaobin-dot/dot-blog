// playerConfig.js
// 負責靜態配置、常量、主數據列表的初始化與 URL 白名單驗證。
// 注意：前端不保存任何後端金鑰；統計一律經同源 /api/* 端點。

// Audio fallback chain: gateway -> jsDelivr -> Statically -> GitHub raw,
// all serving the same files from the xiaobin-dot/music repository.
const ALLOWED_AUDIO_HOSTS = new Set([
    'audio-gateway.vercel.app',
    'cdn.jsdelivr.net',
    'cdn.statically.io',
    'raw.githubusercontent.com',
]);
const ALLOWED_LYRICS_HOSTS = new Set(['lyrics-proxy.ksbfkzbm.workers.dev']);

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        && (Object.getPrototypeOf(value) === Object.prototype
            || Object.getPrototypeOf(value) === null);
}

/**
 * URL 白名單：只接受
 *  - 同源相對路徑（/path、./path、../path 或不含 scheme 的相對路徑），或
 *  - https 且 host 在 allowedHosts 白名單內的絕對 URL。
 * 一律拒絕 credentials（user:pass@）、protocol-relative（//host）、
 * 反斜線與控制字元，避免繞過解析差異。
 */
function isAllowedUrl(value, allowedHosts) {
    if (typeof value !== 'string') return false;
    const url = value.trim();
    if (!url || url !== value) return false;
    if (/[\s\u0000-\u001f\u007f\\]/.test(url)) return false;
    if (url.startsWith('//')) return false;

    const schemeMatch = url.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
    if (!schemeMatch) {
        // 相對路徑：以目前 origin 解析後必須仍同源且無 credentials。
        try {
            const base = (typeof window !== 'undefined' && window.location)
                ? window.location.origin : 'https://invalid.local';
            const parsed = new URL(url, base);
            return parsed.origin === base && !parsed.username && !parsed.password;
        } catch {
            return false;
        }
    }
    if (schemeMatch[1].toLowerCase() !== 'https') return false;
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:'
            && allowedHosts.has(parsed.hostname)
            && !parsed.username && !parsed.password
            && (parsed.port === '' || parsed.port === '443');
    } catch {
        return false;
    }
}

export function isAllowedAudioUrl(value) {
    return isAllowedUrl(value, ALLOWED_AUDIO_HOSTS);
}

export function isAllowedLyricsUrl(value) {
    return isAllowedUrl(value, ALLOWED_LYRICS_HOSTS);
}

export { isPlainObject };

// ------------------------------------
// 1. 準備數據和狀態追蹤（逐首驗證型別，不合格者剔除）
// ------------------------------------
const MASTER_TRACK_LIST = (function () {
    const trackDataArray = (typeof window !== 'undefined')
        ? window.PLAYER_GLOBAL_DATA?.trackDataArray : undefined;

    if (!Array.isArray(trackDataArray) || trackDataArray.length === 0) {
        console.error("錯誤: Liquid 注入的 trackDataArray 數據未找到或為空。");
        return [];
    }
    const tracks = [];
    trackDataArray.forEach((track, index) => {
        if (!isPlainObject(track)) return;
        const { title, artist, id, sources, lrcPath } = track;
        if (typeof title !== 'string' || !title.trim()) return;
        if (typeof artist !== 'string' || !artist.trim()) return;
        const idOk = (typeof id === 'string' && id.trim().length > 0)
            || (typeof id === 'number' && Number.isFinite(id));
        if (!idOk) return;
        if (!Array.isArray(sources)) return;
        const validSources = sources.filter(isAllowedAudioUrl);
        if (validSources.length === 0) return;
        // lrcPath 可為字串或陣列（依序 fallback，例如 proxy 第一、本地第二）。
        const lrcCandidates = Array.isArray(lrcPath) ? lrcPath
            : (typeof lrcPath === 'string' ? [lrcPath] : []);
        const lrcPaths = lrcCandidates.filter(isAllowedLyricsUrl);
        tracks.push({
            id: String(id),
            title,
            artist,
            sources: validSources,
            originalIndex: index,
            lrcPaths,
            lrcPath: lrcPaths[0] || null
        });
    });
    return tracks;
})();

// ------------------------------------
// 2. DOM 元素 & 儲存鍵常量
// ------------------------------------
const DOM_ELEMENTS = {
    audio: document.getElementById('main-audio'),
    playerTitle: document.querySelector('#custom-audio-player h3'),
    prevButton: document.getElementById('prev-button'),
    modeButton: document.getElementById('mode-button'),
    nextButton: document.getElementById('next-button'),
    dataModeToggleBtn: document.getElementById('data-mode-toggle-btn'),
    timerToggleButton: document.getElementById('timer-toggle-btn'),
    timerMenu: document.getElementById('timer-menu'),
    totalListenTimeSpan: document.getElementById('total-listen-time'),
    remainingTimerSpan: document.getElementById('remaining-timer'),
    playlistSearchInput: document.getElementById('playlist-search'),
    themeToggleBtn: document.getElementById('theme-toggle-btn'),
    themeMenu: document.getElementById('theme-menu'),
    currentThemeName: document.getElementById('current-theme-name'),
    themeOptions: document.querySelectorAll('#theme-menu .theme-option'),
    playlistUl: document.getElementById('playlist'),
    lyricsContainer: document.getElementById('lyrics-container'),
    lyricsContent: document.getElementById('lyrics-content'),
    lyricsPlaceholder: document.getElementById('lyrics-placeholder')
};

const STORAGE_KEYS = {
    PLAY_COUNT: 'audioTrackPlayCounts',
    DATA_MODE: 'audioPlayerDataMode',
    VOLUME: 'audioPlayerVolume',
    MUTED: 'audioPlayerMuted',
    MODE: 'audioPlayerMode',
    LAST_ORIGINAL_INDEX: 'audioPlayerOriginalIndex',
    LAST_TIME: 'audioPlayerTime',
    THEME: 'userThemePreference'
};

const THEMES = {
    LIGHT: 'light', DARK: 'dark', GREY: 'grey', BLUE: 'blue',
    GREEN: 'green', PURPLE: 'purple', PINK: 'pink', YELLOW: 'yellow', RED: 'red'
};

export {
    MASTER_TRACK_LIST, DOM_ELEMENTS, STORAGE_KEYS, THEMES
};
