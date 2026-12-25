// StateAndUtils.js
// 負責狀態管理、LocalStorage 存取和輔助函數

import {
    DOM_ELEMENTS, STORAGE_KEYS, MASTER_TRACK_LIST, isPlainObject
} from './playerConfig.js';

// --- 狀態變量 ---
let currentPlaylist = []; 
let currentTrackIndex = 0; 
let playMode = 0; // 0: 順序停止, 1: 單曲循環, 2: 隨機, 3: 自由, 4: 順序循環
let dataMode = 'local';
let trackPlayCounts = {}; 
let globalTrackPlayCounts = {}; 

let sleepTimerId = null; 
let endTime = 0; 
let countdownIntervalId = null; 
let listenIntervalId = null; 
let scoreTimerIntervalId = null; 
let scoreAccumulatorSeconds = 0; 

// 🌟 核心修正：新增狀態變量 🌟
// 當歌曲因播放列表結束（模式 0 或 3）而停止時，設為 true。
let isStoppedAtEnd = false; 

// 🌟 新增：歌詞同步狀態 🌟
let currentLRC = null;         // 儲存解析後的歌詞陣列
let lyricsIntervalId = null;   // 歌詞同步的 setInterval ID
let currentLyricIndex = -1;    // 當前高亮的歌詞行索引
// 🌟 新增結束 🌟

// --- 實用工具函數 ---

export function debounce(func, delay) {
    let timeoutId;
    return function(...args) {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
            func.apply(this, args);
        }, delay);
    };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let memoryUserId = null;

function generateUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    // 非安全上下文等 randomUUID 不可用時的 v4 後備
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(bytes);
    } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getUserId() {
    try {
        const stored = localStorage.getItem('anon_user_id');
        if (stored && UUID_RE.test(stored)) {
            memoryUserId = stored;
            return stored;
        }
        // 不存在或格式不合（舊值/被竄改）一律重生
        const id = memoryUserId && UUID_RE.test(memoryUserId) ? memoryUserId : generateUuid();
        memoryUserId = id;
        try { localStorage.setItem('anon_user_id', id); } catch { /* 記憶體保存即可 */ }
        return id;
    } catch {
        // localStorage 不可用（隱私模式/被封鎖）：回傳本次工作階段的記憶體 UUID
        if (!memoryUserId) memoryUserId = generateUuid();
        return memoryUserId;
    }
}

// --- 設置保存/載入邏輯 ---

export function saveSettings() {
    try {
        localStorage.setItem(STORAGE_KEYS.VOLUME, DOM_ELEMENTS.audio.volume);
        localStorage.setItem(STORAGE_KEYS.MUTED, DOM_ELEMENTS.audio.muted);
        localStorage.setItem(STORAGE_KEYS.MODE, playMode);
        localStorage.setItem(STORAGE_KEYS.DATA_MODE, dataMode);  
        
        // 注意：isStoppedAtEnd 狀態不需持久化，它在每次載入時都應該是 false。
        
        if (currentTrackIndex >= 0 && currentTrackIndex < currentPlaylist.length) {
            const track = currentPlaylist[currentTrackIndex];
            localStorage.setItem(STORAGE_KEYS.LAST_ORIGINAL_INDEX, track.originalIndex); 
        } else {
            localStorage.removeItem(STORAGE_KEYS.LAST_ORIGINAL_INDEX); 
        }
        
        if (DOM_ELEMENTS.audio.currentTime > 0) {
             // 只有在播放器沒有手動暫停時，才保存時間，避免在結束時保存 0
             localStorage.setItem(STORAGE_KEYS.LAST_TIME, DOM_ELEMENTS.audio.currentTime);
        } else {
             localStorage.removeItem(STORAGE_KEYS.LAST_TIME);
        }
        localStorage.setItem(STORAGE_KEYS.PLAY_COUNT, JSON.stringify(trackPlayCounts));
        
    } catch (e) {
        console.warn('LocalStorage is not available or blocked.', e);
    }
}

export function loadSavedSettings() {
    try {
        const audio = DOM_ELEMENTS.audio;
        
        const savedVolume = localStorage.getItem(STORAGE_KEYS.VOLUME);
        if (savedVolume !== null) {
            const volume = Number(savedVolume);
            if (Number.isFinite(volume)) {
                audio.volume = Math.max(0, Math.min(1, volume));
            }
        }
        const savedMuted = localStorage.getItem(STORAGE_KEYS.MUTED);
        if (savedMuted !== null) {
            audio.muted = (savedMuted === 'true');
        }
        
        const savedMode = localStorage.getItem(STORAGE_KEYS.MODE);
        const mode = savedMode === null ? NaN : Number(savedMode);
        playMode = (Number.isInteger(mode) && mode >= 0 && mode <= 4) ? mode : 0;

        const savedCounts = localStorage.getItem(STORAGE_KEYS.PLAY_COUNT);
        if (savedCounts) {
            const parsed = JSON.parse(savedCounts);
            trackPlayCounts = {};
            if (isPlainObject(parsed)) {
                for (const [key, value] of Object.entries(parsed)) {
                    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
                        trackPlayCounts[key] = value;
                    }
                }
            }
        }
        
        const savedDataMode = localStorage.getItem(STORAGE_KEYS.DATA_MODE);
        if (savedDataMode && (savedDataMode === 'local' || savedDataMode === 'global')) {
            dataMode = savedDataMode;
        }

        const savedOriginalIndex = localStorage.getItem(STORAGE_KEYS.LAST_ORIGINAL_INDEX);
        if (savedOriginalIndex !== null) {
            const originalIndex = Number(savedOriginalIndex);
            if (Number.isInteger(originalIndex)
                && MASTER_TRACK_LIST.some(t => t.originalIndex === originalIndex)) {
                // 將上次播放的索引暫存，供 PlayerCore 初始化時查找
                window.__LAST_PLAYED_ORIGINAL_INDEX = originalIndex;
            } else {
                 localStorage.removeItem(STORAGE_KEYS.LAST_ORIGINAL_INDEX);
                 window.__LAST_PLAYED_ORIGINAL_INDEX = -1;
            }
        } else {
             window.__LAST_PLAYED_ORIGINAL_INDEX = -1;
        }

        // 清理不再存在的歌曲計數
        const currentKeys = MASTER_TRACK_LIST.map(t => t.originalIndex.toString());
        let keysToDelete = [];
        for (const key in trackPlayCounts) {
            if (!currentKeys.includes(key)) {
                keysToDelete.push(key);
            }
        }
        keysToDelete.forEach(key => delete trackPlayCounts[key]);
        try {
            localStorage.setItem(STORAGE_KEYS.PLAY_COUNT, JSON.stringify(trackPlayCounts));
        } catch { /* 寫回失敗不影響本次載入 */ }
        
    } catch (e) {
        console.warn('Failed to load settings from LocalStorage.', e);
    }
}

// 導出狀態變量的 Getters 和 Setters
export const getState = () => ({
    currentPlaylist, currentTrackIndex, playMode, dataMode, 
    trackPlayCounts, globalTrackPlayCounts, sleepTimerId, endTime, countdownIntervalId,
    listenIntervalId, scoreTimerIntervalId, scoreAccumulatorSeconds,
    // 🌟 導出 isStoppedAtEnd 🌟
    isStoppedAtEnd,
    // 🌟 導出新增狀態 🌟
    currentLRC, lyricsIntervalId, currentLyricIndex
});


export const setState = (newState) => {
    if (newState.currentPlaylist !== undefined) currentPlaylist = newState.currentPlaylist;
    if (newState.currentTrackIndex !== undefined) currentTrackIndex = newState.currentTrackIndex;
    if (newState.playMode !== undefined) playMode = newState.playMode;
    if (newState.dataMode !== undefined) dataMode = newState.dataMode;
    if (newState.trackPlayCounts !== undefined) trackPlayCounts = newState.trackPlayCounts;
    if (newState.globalTrackPlayCounts !== undefined) globalTrackPlayCounts = newState.globalTrackPlayCounts;

    if (newState.sleepTimerId !== undefined) sleepTimerId = newState.sleepTimerId;
    if (newState.endTime !== undefined) endTime = newState.endTime;
    if (newState.countdownIntervalId !== undefined) countdownIntervalId = newState.countdownIntervalId;
    if (newState.listenIntervalId !== undefined) listenIntervalId = newState.listenIntervalId;
    if (newState.scoreTimerIntervalId !== undefined) scoreTimerIntervalId = newState.scoreTimerIntervalId;
    if (newState.scoreAccumulatorSeconds !== undefined) scoreAccumulatorSeconds = newState.scoreAccumulatorSeconds;

    // 🌟 設置 isStoppedAtEnd 🌟
    if (newState.isStoppedAtEnd !== undefined) isStoppedAtEnd = newState.isStoppedAtEnd;
    
    // 🌟 設置新增狀態 🌟
    if (newState.currentLRC !== undefined) currentLRC = newState.currentLRC;
    if (newState.lyricsIntervalId !== undefined) lyricsIntervalId = newState.lyricsIntervalId;
    if (newState.currentLyricIndex !== undefined) currentLyricIndex = newState.currentLyricIndex;
};


// 導出重置歌單
export function resetCurrentPlaylist() {
    currentPlaylist = [...MASTER_TRACK_LIST]; 
}

// 導出計數器
export let totalListenMinutes = 0;
export let totalListenSeconds = 0;
export function incrementListenTime() {
    totalListenSeconds++;
    if (totalListenSeconds >= 60) {
        totalListenMinutes++;
        totalListenSeconds = 0;
    }
}
export function resetListenTime() {
    totalListenMinutes = 0;
    totalListenSeconds = 0;
}
