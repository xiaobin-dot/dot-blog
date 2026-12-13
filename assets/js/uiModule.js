// uiModule.js

// ===================================
// 共用：localStorage 安全存取（隱私模式/配額等情況下不崩潰）
// ===================================
function storageGet(key) {
    try {
        return localStorage.getItem(key);
    } catch (e) {
        console.warn('UI Module: 無法讀取 localStorage:', e);
        return null;
    }
}

function storageSet(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch (e) {
        console.warn('UI Module: 無法寫入 localStorage:', e);
    }
}

// ===================================
// V. 主題切換與儲存邏輯（白名單）
// ===================================
const THEMES = ['default', 'neon-theme', 'dos-theme'];

function setTheme(themeName) {
    const theme = THEMES.includes(themeName) ? themeName : 'default';
    const body = document.body;
    if (body) {
        THEMES.forEach((name) => {
            if (name !== 'default') {
                body.classList.remove(name);
            }
        });
        if (theme !== 'default') {
            body.classList.add(theme);
        }
    }
    storageSet('clockTheme', theme);
}

function loadTheme() {
    const savedTheme = storageGet('clockTheme');
    setTheme(THEMES.includes(savedTheme) ? savedTheme : 'default');
}

// ===================================
// VI. 冥想引導模式邏輯
// ===================================
const MEDITATION_INTERVAL_MIN = 60;
const MEDITATION_MESSAGES = [
    '閉上眼睛，深呼吸三次，感受當下的寧靜。',
    '輕輕放下你的肩膀和下巴，放鬆五秒。',
    '專注於你的呼吸，忘卻時間，重新連結自己。',
    '放下生活瑣事，讓心靈放空、清潔。',
    '現在，保持微笑三秒鐘，感受積極的能量。'
];
const MEDITATION_MUSIC = [
    { name: '柔和輕音', path: '/assets/audio/gentle_music.wav' },
    { name: '大自然雨聲', path: '/assets/audio/rain_sound.wav' },
    { name: '寧靜鋼琴', path: '/assets/audio/piano_loop.wav' }
];

let meditationTimer = null;
let meditationCloseTimer = null;
let isMeditationEnabled = false;

function showMeditationPrompt() {
    const modal = document.getElementById('meditation-modal');
    const modalText = document.getElementById('meditation-text');
    const audio = document.getElementById('meditation-audio');

    if (modalText) {
        const randomIndex = Math.floor(Math.random() * MEDITATION_MESSAGES.length);
        modalText.textContent = MEDITATION_MESSAGES[randomIndex];
    }
    if (modal) {
        modal.style.display = 'flex';
    }
    if (audio) {
        audio.play().catch((error) => {
            console.log('冥想音訊自動播放失敗:', error);
        });
    }

    if (meditationCloseTimer !== null) {
        clearTimeout(meditationCloseTimer);
    }
    meditationCloseTimer = setTimeout(closeMeditationPrompt, 30000);
}

function closeMeditationPrompt() {
    const modal = document.getElementById('meditation-modal');
    const audio = document.getElementById('meditation-audio');
    if (meditationCloseTimer !== null) {
        clearTimeout(meditationCloseTimer);
        meditationCloseTimer = null;
    }
    if (modal) {
        modal.style.display = 'none';
    }
    if (audio) {
        audio.pause();
        audio.currentTime = 0;
    }
}

function toggleMeditationMode() {
    const toggleBtn = document.getElementById('meditation-toggle-btn');
    const audio = document.getElementById('meditation-audio');
    isMeditationEnabled = !isMeditationEnabled;

    if (isMeditationEnabled) {
        if (toggleBtn) {
            toggleBtn.textContent = '🧘‍♀️ 關閉冥想';
            toggleBtn.style.backgroundColor = '#dc3545';
        }
        if (audio) {
            audio.load();
            audio.play().catch((error) => console.log('冥想音樂播放失敗:', error));
        }
        meditationTimer = setInterval(showMeditationPrompt, MEDITATION_INTERVAL_MIN * 60 * 1000);
    } else {
        if (toggleBtn) {
            toggleBtn.textContent = '🧘‍♀️ 啟用冥想';
            toggleBtn.style.backgroundColor = '';
        }
        if (meditationTimer !== null) {
            clearInterval(meditationTimer);
            meditationTimer = null;
        }
        closeMeditationPrompt();
    }
}

// ===================================
// VII. 天氣資訊邏輯（Open-Meteo，免 API key；點擊按鈕才定位）
// ===================================
const WEATHER_FETCH_TIMEOUT_MS = 10000;

// WMO weather_code → 中文描述與圖示
const WEATHER_CODE_MAP = {
    0: { desc: '晴', icon: '☀️' },
    1: { desc: '多雲', icon: '🌤️' },
    2: { desc: '多雲', icon: '⛅' },
    3: { desc: '多雲', icon: '☁️' },
    45: { desc: '霧', icon: '🌫️' },
    48: { desc: '霧', icon: '🌫️' },
    51: { desc: '毛毛雨', icon: '🌦️' },
    53: { desc: '毛毛雨', icon: '🌦️' },
    55: { desc: '毛毛雨', icon: '🌦️' },
    61: { desc: '雨', icon: '🌧️' },
    63: { desc: '雨', icon: '🌧️' },
    65: { desc: '雨', icon: '🌧️' },
    66: { desc: '凍雨', icon: '🌧️' },
    67: { desc: '凍雨', icon: '🌧️' },
    71: { desc: '雪', icon: '🌨️' },
    73: { desc: '雪', icon: '🌨️' },
    75: { desc: '雪', icon: '❄️' },
    77: { desc: '雪', icon: '❄️' },
    80: { desc: '陣雨', icon: '🌦️' },
    81: { desc: '陣雨', icon: '🌦️' },
    82: { desc: '陣雨', icon: '🌦️' },
    85: { desc: '陣雪', icon: '🌨️' },
    86: { desc: '陣雪', icon: '🌨️' },
    95: { desc: '雷雨', icon: '⛈️' },
    96: { desc: '雷雨冰雹', icon: '⛈️' },
    99: { desc: '雷雨冰雹', icon: '⛈️' }
};

let weatherRequestInFlight = false;

function setWeatherText(locationText, tempDescText, iconText) {
    const locationEl = document.getElementById('weather-location');
    const tempDescEl = document.getElementById('weather-temp-desc');
    const iconEl = document.getElementById('weather-icon');
    if (locationEl && locationText !== null) locationEl.textContent = locationText;
    if (tempDescEl && tempDescText !== null) tempDescEl.textContent = tempDescText;
    if (iconEl && iconText !== null) iconEl.textContent = iconText;
}

async function getWeatherData(latitude, longitude) {
    // 座標四捨五入至小數點後 2 位（約城市精度），不送出精確位置
    const lat = Math.round(latitude * 100) / 100;
    const lon = Math.round(longitude * 100) / 100;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        setWeatherText('定位資料無效 🌍', '無法取得有效的座標，請再試一次。', '');
        return;
    }

    const url = 'https://api.open-meteo.com/v1/forecast' +
        `?latitude=${lat}&longitude=${lon}` +
        '&current=temperature_2m,weather_code&timezone=auto';

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WEATHER_FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();

        // 驗證回應欄位型別，不信任外部資料
        const current = (data && typeof data === 'object') ? data.current : null;
        const temp = current ? current.temperature_2m : undefined;
        const weatherCode = current ? current.weather_code : undefined;
        if (!current || typeof current !== 'object' ||
            !Number.isFinite(temp) || !Number.isInteger(weatherCode)) {
            throw new Error('天氣回應格式不正確');
        }

        const mapped = WEATHER_CODE_MAP[weatherCode] || { desc: '未知天氣', icon: '🌍' };
        setWeatherText(
            `約 ${lat.toFixed(2)}, ${lon.toFixed(2)}`,
            `${Math.round(temp)}°C，${mapped.desc}`,
            mapped.icon
        );
    } catch (error) {
        if (error && error.name === 'AbortError') {
            setWeatherText(null, '載入天氣數據逾時，請檢查網路後再試 😓', '');
        } else {
            setWeatherText(null, '載入天氣數據失敗 😓', '');
        }
        console.error('Weather Fetch Error:', error);
    } finally {
        clearTimeout(timeoutId);
    }
}

function fetchWeather() {
    if (weatherRequestInFlight) return;

    if (!navigator.geolocation) {
        setWeatherText('瀏覽器不支援定位。', '此瀏覽器無法取得位置，無法顯示當地天氣。', '');
        return;
    }

    weatherRequestInFlight = true;
    const locateBtn = document.getElementById('weather-locate-btn');
    if (locateBtn) locateBtn.disabled = true;
    setWeatherText('正在定位...', '載入中...', '');

    const finish = () => {
        weatherRequestInFlight = false;
        if (locateBtn) locateBtn.disabled = false;
    };

    navigator.geolocation.getCurrentPosition(
        (position) => {
            getWeatherData(position.coords.latitude, position.coords.longitude)
                .finally(finish);
        },
        (error) => {
            if (error && error.code === error.PERMISSION_DENIED) {
                setWeatherText('定位被拒絕 🌍', '未取得定位權限，無法顯示當地天氣。可在瀏覽器設定中允許定位後再試。', '');
            } else if (error && error.code === error.TIMEOUT) {
                setWeatherText('定位逾時 🌍', '定位花太久了，請再試一次。', '');
            } else {
                setWeatherText('定位失敗 🌍', '請檢查定位權限或網路後再試。', '');
            }
            console.error('Geolocation Error:', error);
            finish();
        },
        { timeout: 10000 }
    );
}

// ===================================
// VIII. 音訊選擇與儲存邏輯
// ===================================
const ALARM_SOUNDS = [
    { name: '經典鈴聲', path: '/assets/audio/alarm_bell.wav' },
    { name: '輕柔鐘聲', path: '/assets/audio/gentle_chime.wav' },
    { name: '電子蜂鳴', path: '/assets/audio/electronic_beep.wav' }
];

/**
 * @description 渲染下拉選單的選項，載入偏好並設置監聽器。
 * 選項值一律以白名單（options）驗證，儲存值不在白名單內時退回第一項。
 */
function initializeAudioSelector(selector, options, storageKey, audioElement) {
    if (!selector || !audioElement || !Array.isArray(options) || options.length === 0) {
        console.warn('UI Module: 音訊選擇器缺少必要元素或選項，已略過。');
        return;
    }
    const allowedPaths = options.map((item) => item.path);

    // 1. 以 DOM 建立選項（不用 HTML 字串拼接）
    selector.replaceChildren();
    options.forEach((item) => {
        const option = document.createElement('option');
        option.value = item.path;
        option.textContent = item.name;
        selector.appendChild(option);
    });

    // 2. 載入儲存的偏好；不在白名單內（含舊版路徑）則用第一項
    const savedPath = storageGet(storageKey);
    const selectedPath = allowedPaths.includes(savedPath) ? savedPath : options[0].path;

    // 3. 設置當前選擇並更新 <audio> 的 src
    selector.value = selectedPath;
    audioElement.src = selectedPath;

    // 4. 添加事件監聽器；變更值同樣必須在白名單內
    selector.addEventListener('change', (e) => {
        const newPath = e.target.value;
        if (!allowedPaths.includes(newPath)) {
            console.warn('UI Module: 音訊選擇不在白名單內，已忽略。');
            selector.value = allowedPaths.includes(audioElement.getAttribute('src'))
                ? audioElement.getAttribute('src')
                : options[0].path;
            return;
        }
        audioElement.src = newPath;
        storageSet(storageKey, newPath);

        // 如果是冥想音樂且正在播放，需要重新載入並播放新音源
        if (audioElement.id === 'meditation-audio' && !audioElement.paused) {
            audioElement.load();
            audioElement.play().catch((error) => console.log('冥想音樂播放失敗:', error));
        }
    });
}

/**
 * @description 啟動所有 UI 相關的模組。逐一檢查元素，缺元素只警告、不崩潰，
 * 其餘功能照常啟動。
 */
export function initializeUIModule() {
    // 主題功能
    loadTheme();
    const themeButtons = [
        ['theme-default-btn', 'default'],
        ['theme-neon-btn', 'neon-theme'],
        ['theme-dos-btn', 'dos-theme']
    ];
    themeButtons.forEach(([id, theme]) => {
        const btn = document.getElementById(id);
        if (btn) {
            btn.addEventListener('click', () => setTheme(theme));
        } else {
            console.warn(`UI Module: 找不到 #${id}，主題按鈕未啟動。`);
        }
    });

    // 冥想功能事件監聽器
    const toggleBtn = document.getElementById('meditation-toggle-btn');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', toggleMeditationMode);
    } else {
        console.warn('UI Module: 找不到 #meditation-toggle-btn，冥想切換未啟動。');
    }
    const closeModalBtn = document.getElementById('close-modal-btn');
    if (closeModalBtn) {
        closeModalBtn.addEventListener('click', closeMeditationPrompt);
    } else {
        console.warn('UI Module: 找不到 #close-modal-btn，冥想關閉按鈕未啟動。');
    }
    if (!document.getElementById('meditation-modal')) {
        console.warn('UI Module: 找不到 #meditation-modal，冥想提示將無法顯示。');
    }
    const meditationAudio = document.getElementById('meditation-audio');
    if (!meditationAudio) {
        console.warn('UI Module: 找不到 #meditation-audio，冥想音樂未啟動。');
    }

    // 音訊選擇器（選擇器與 audio 都存在才啟動）
    const alarmSelector = document.getElementById('alarm-selector');
    const alarmAudio = document.getElementById('alarm-audio');
    if (alarmSelector && alarmAudio) {
        initializeAudioSelector(alarmSelector, ALARM_SOUNDS, 'alarmSoundPath', alarmAudio);
    } else {
        console.warn('UI Module: 找不到鈴聲選擇器或 #alarm-audio，鈴聲選擇未啟動。');
    }
    const meditationSelector = document.getElementById('meditation-selector');
    if (meditationSelector && meditationAudio) {
        initializeAudioSelector(meditationSelector, MEDITATION_MUSIC, 'meditationMusicPath', meditationAudio);
    } else {
        console.warn('UI Module: 找不到冥想音樂選擇器或 #meditation-audio，冥想音樂選擇未啟動。');
    }

    // 天氣功能：不自動定位，點擊按鈕才定位
    const weatherLocateBtn = document.getElementById('weather-locate-btn');
    if (weatherLocateBtn) {
        weatherLocateBtn.addEventListener('click', fetchWeather);
    } else {
        console.warn('UI Module: 找不到 #weather-locate-btn，天氣定位未啟動。');
    }
    ['weather-location', 'weather-temp-desc', 'weather-icon'].forEach((id) => {
        if (!document.getElementById(id)) {
            console.warn(`UI Module: 找不到 #${id}，天氣顯示可能不完整。`);
        }
    });

    console.log('UI Module: UI/主題/冥想/音訊選擇功能已啟動。');
}
