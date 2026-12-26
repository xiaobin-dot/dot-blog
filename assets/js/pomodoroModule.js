// pomodoroModule.js

import { addPomodoroScore } from './gamificationModule.js';

// ===================================
// 配置與狀態
// ===================================
const WORK_TIME = 25 * 60;
const BREAK_TIME = 5 * 60;
const TICK_MS = 250;
const VIBRATION_MAX_MS = 30 * 1000;

let remainingSeconds = WORK_TIME;
let isRunning = false;
let timerInterval = null;
let isWorkMode = true;
// 計時以結束時間戳為準，背景分頁節流 interval 也不會漂移
let endAt = null;
// 上次結算計分/剩餘的時間戳，用來算實際經過秒數
let lastSettledAt = null;
// 尚未滿 60 秒的工作秒數累加器（暫停時保留，不清零）
let scoreAccumulatorSeconds = 0;

// DOM 元素（initialize 時取得並檢查）
let timerDisplay = null;
let timerMode = null;
let statusMessage = null;
let startBtn = null;
let pauseBtn = null;
let resetBtn = null;
let soundToggle = null;
let alarmAudio = null;

let vibrationInterval = null;
let vibrationTimeout = null;
const VIBRATE_PATTERN = [1000, 500, 500, 500];

// ===================================
// 輔助函數
// ===================================

function formatTime(seconds) {
    const safe = Math.max(0, Math.floor(seconds));
    const min = Math.floor(safe / 60);
    const sec = safe % 60;
    const pad = (num) => (num < 10 ? '0' + num : String(num));
    return `${pad(min)}:${pad(sec)}`;
}

function stopVibration() {
    if (vibrationInterval !== null) {
        clearInterval(vibrationInterval);
        vibrationInterval = null;
    }
    if (vibrationTimeout !== null) {
        clearTimeout(vibrationTimeout);
        vibrationTimeout = null;
    }
    if ('vibrate' in navigator) {
        navigator.vibrate(0);
    }
}

/**
 * @description 停止所有提醒（聲音和振動）。
 */
function stopAlarm() {
    if (alarmAudio) {
        alarmAudio.pause();
        alarmAudio.currentTime = 0;
    }
    stopVibration();
}

/**
 * @description 播放聲音並啟動振動；振動最多持續 VIBRATION_MAX_MS 後自動停止。
 */
function playAlarm() {
    if (soundToggle && soundToggle.checked && alarmAudio) {
        alarmAudio.play().catch((e) => console.error('番茄鐘音訊播放失敗:', e));
    }

    stopVibration();
    if ('vibrate' in navigator) {
        let patternIndex = 0;
        const cycleMs = VIBRATE_PATTERN.reduce((sum, val) => sum + val, 0);
        const vibrateOnce = () => {
            navigator.vibrate(VIBRATE_PATTERN[patternIndex]);
            patternIndex = (patternIndex + 2) % VIBRATE_PATTERN.length;
        };
        vibrateOnce();
        vibrationInterval = setInterval(vibrateOnce, cycleMs);
        vibrationTimeout = setTimeout(stopVibration, VIBRATION_MAX_MS);
    }
}

/**
 * @description 結算自上次結算以來實際經過的工作秒數，每滿 60 秒計分一次。
 * @param {number} untilMs 結算截止時間戳（不超過 endAt，避免把超時也算進去）
 */
function settleScore(untilMs) {
    if (lastSettledAt === null) {
        lastSettledAt = untilMs;
        return;
    }
    const elapsedSeconds = Math.max(0, (untilMs - lastSettledAt) / 1000);
    lastSettledAt = untilMs;
    if (!isWorkMode) return;

    scoreAccumulatorSeconds += elapsedSeconds;
    while (scoreAccumulatorSeconds >= 60) {
        scoreAccumulatorSeconds -= 60;
        addPomodoroScore(false);
    }
}

function updateDisplay() {
    if (timerDisplay) {
        timerDisplay.textContent = formatTime(remainingSeconds);
    }
}

// ===================================
// 核心計時邏輯
// ===================================

function finishSession() {
    // 結算到 endAt 為止的實際工作秒數
    if (endAt !== null) {
        settleScore(endAt);
    }
    clearInterval(timerInterval);
    timerInterval = null;
    isRunning = false;
    endAt = null;
    lastSettledAt = null;
    // 本輪未滿 60 秒的餘數不帶到下一輪
    scoreAccumulatorSeconds = 0;

    playAlarm();

    isWorkMode = !isWorkMode;
    remainingSeconds = isWorkMode ? WORK_TIME : BREAK_TIME;
    if (timerMode) {
        timerMode.textContent = isWorkMode ? '模式：工作 (25:00)' : '模式：休息 (05:00)';
    }
    updateDisplay();
    if (statusMessage) {
        statusMessage.textContent = isWorkMode ? '休息結束！開始新一輪工作 💪' : '你太棒了！休息一下吧 🍵';
    }
    if (startBtn) startBtn.disabled = false;
    if (pauseBtn) pauseBtn.disabled = true;
}

function tick() {
    if (!isRunning || endAt === null) return;
    const now = Date.now();
    settleScore(Math.min(now, endAt));
    remainingSeconds = Math.max(0, Math.ceil((endAt - now) / 1000));
    updateDisplay();
    if (now >= endAt) {
        finishSession();
    }
}

function startTimer() {
    if (isRunning) return;
    stopAlarm();
    isRunning = true;
    const now = Date.now();
    endAt = now + remainingSeconds * 1000;
    lastSettledAt = now;
    if (statusMessage) {
        statusMessage.textContent = isWorkMode ? '專注工作 🧠' : '享受休息時光 ☕';
    }
    if (startBtn) startBtn.disabled = true;
    if (pauseBtn) pauseBtn.disabled = false;

    timerInterval = setInterval(tick, TICK_MS);
}

function pauseTimer() {
    if (!isRunning) return;
    const now = Date.now();
    // 先結算實際經過秒數與剩餘秒數，再暫停；累加器餘數保留
    if (endAt !== null) {
        settleScore(Math.min(now, endAt));
        remainingSeconds = Math.max(0, Math.ceil((endAt - now) / 1000));
        // 已到期但 tick 被背景延遲時，直接完成回合而非停在 00:00
        if (now >= endAt) { finishSession(); return; }
    }
    clearInterval(timerInterval);
    timerInterval = null;
    isRunning = false;
    endAt = null;
    lastSettledAt = null;
    updateDisplay();
    if (statusMessage) statusMessage.textContent = '計時已暫停 ⏸️';
    if (startBtn) startBtn.disabled = false;
    if (pauseBtn) pauseBtn.disabled = true;
}

function resetTimer() {
    stopAlarm();
    clearInterval(timerInterval);
    timerInterval = null;
    isRunning = false;
    endAt = null;
    lastSettledAt = null;
    remainingSeconds = isWorkMode ? WORK_TIME : BREAK_TIME;
    scoreAccumulatorSeconds = 0;
    updateDisplay();
    if (statusMessage) statusMessage.textContent = '準備開始！';
    if (startBtn) startBtn.disabled = false;
    if (pauseBtn) pauseBtn.disabled = true;
}

// ===================================
// 啟動
// ===================================

/**
 * @description 啟動番茄鐘模組並設置事件監聽器。缺任何必要元素直接 return。
 */
export function initializePomodoroModule() {
    timerDisplay = document.getElementById('timer-display');
    timerMode = document.getElementById('timer-mode');
    statusMessage = document.getElementById('status-message');
    startBtn = document.getElementById('start-btn');
    pauseBtn = document.getElementById('pause-btn');
    resetBtn = document.getElementById('reset-btn');
    soundToggle = document.getElementById('sound-toggle');
    alarmAudio = document.getElementById('alarm-audio');

    const required = {
        'timer-display': timerDisplay,
        'timer-mode': timerMode,
        'status-message': statusMessage,
        'start-btn': startBtn,
        'pause-btn': pauseBtn,
        'reset-btn': resetBtn,
        'sound-toggle': soundToggle,
        'alarm-audio': alarmAudio
    };
    const missing = Object.keys(required).filter((id) => !required[id]);
    if (missing.length > 0) {
        console.warn(`Pomodoro Module: 缺少必要元素 #${missing.join(', #')}，番茄鐘未啟動。`);
        return;
    }

    updateDisplay();
    timerMode.textContent = isWorkMode ? '模式：工作 (25:00)' : '模式：休息 (05:00)';

    startBtn.addEventListener('click', startTimer);
    pauseBtn.addEventListener('click', pauseTimer);
    resetBtn.addEventListener('click', resetTimer);

    console.log('Pomodoro Module: 番茄鐘功能已啟動。');
}
