/**
 * IronLog — iOS PWA Workout, Cardio & Journal Logger
 * Pure ES6+ Architecture with Supabase Cloud Auth/DB & LocalStorage Offline Fallback
 */

const SUPABASE_URL = 'https://wmrvxsuudoyoveccbcev.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndtcnZ4c3V1ZG95b3ZlY2NiY2V2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI1MTEyMzcsImV4cCI6MjEwODA4NzIzN30.c6Kdtsq0qhozud31WJSr8dtCBjXG8OL23o6bIOFisN8';

const CARDIO_PREFIX = '__CARDIO__::';
const JOURNAL_PREFIX = '__JOURNAL__::';

const STORAGE_KEYS = {
  LOGS: 'ironlog_workout_sets_v1',
  EXERCISES: 'ironlog_exercises_v1',
  CARDIO_LOGS: 'ironlog_cardio_logs_v1',
  CARDIO_TYPES: 'ironlog_cardio_types_v1',
  JOURNALS: 'ironlog_workout_journals_v1',
  JOURNAL_DRAFTS: 'ironlog_journal_drafts_v1',
  AUTO_REST: 'ironlog_auto_rest_sec_v1',
  LAST_BACKUP: 'ironlog_last_backup_meta_v1'
};

const DEFAULT_EXERCISES = [
  '槓鈴臥推 (Barbell Bench Press)',
  '啞鈴上斜臥推 (Incline Dumbbell Press)',
  '槓鈴深蹲 (Barbell Squat)',
  '傳統硬舉 (Conventional Deadlift)',
  '滑輪下拉 (Lat Pulldown)',
  '坐姿划船 (Seated Cable Row)',
  '槓鈴肩推 (Overhead Press)',
  '啞鈴側平舉 (Lateral Raise)'
];

const DEFAULT_CARDIO_TYPES = [
  '坡度快走 (Incline Walk)',
  '跑步機慢跑 (Treadmill Run)',
  '樓梯機 / 登階機 (StairMaster)',
  '室內腳踏車 (Stationary Bike)',
  '划船機有氧 (Rowing Machine)',
  '橢圓機 / 滑步機 (Elliptical)',
  '戶外跑步 (Outdoor Run)',
  '跳繩 / HIIT (Jump Rope / HIIT)'
];

const state = {
  supabase: null,
  user: null,
  workoutMode: 'strength', // 'strength' | 'cardio' | 'journal'
  exercises: [],
  cardioTypes: [],
  sets: [],
  cardioLogs: [],
  journals: [],
  journalDrafts: {},
  journalTargetDate: '',
  selectedJournalMood: '',
  calendarYear: new Date().getFullYear(),
  calendarMonth: new Date().getMonth(),
  selectedCalendarDate: null,
  selectedRpe: null,
  selectedCardioRpe: null,
  autoRestSeconds: 90,
  importMode: 'merge',
  lastBackupMeta: null,
  timer: {
    intervalId: null,
    worker: null,
    totalSeconds: 90,
    remainingSeconds: 90,
    endTimeMs: null,
    isRunning: false,
    notifiedForCurrentRun: false
  },
  audioCtx: null
};

// ==========================================
// Helpers: Date, Encoding & Formatting
// ==========================================
function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getCurrentTimeHHMM(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatTimeFromIso(isoStr) {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (isNaN(dt.getTime())) return '';
  return getCurrentTimeHHMM(dt);
}

function normalizeDateKey(rawDate, fallbackCreatedAt) {
  if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return rawDate;
  }
  const dt = new Date(rawDate || fallbackCreatedAt || Date.now());
  if (isNaN(dt.getTime())) return getLocalDateKey();
  return getLocalDateKey(dt);
}

function formatTimeFromSeconds(sec) {
  const safeSec = Math.max(0, Math.ceil(sec));
  const mins = String(Math.floor(safeSec / 60)).padStart(2, '0');
  const secs = String(safeSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function formatNumber(num) {
  return Number(num).toLocaleString('zh-TW', { maximumFractionDigits: 1 });
}

function isUuid(val) {
  return (
    typeof val === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)
  );
}

function encodeCardioForColumn(type, note) {
  return CARDIO_PREFIX + JSON.stringify({ type, note: note || '' });
}

function decodeCardioFromColumn(rawExercise) {
  const stripped = String(rawExercise).slice(CARDIO_PREFIX.length);
  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed.type === 'string') {
      return { type: parsed.type, note: parsed.note || '' };
    }
  } catch {
    // Legacy plain string fallback
  }
  return { type: stripped || '有氧訓練', note: '' };
}

function encodeJournalForColumn(content, mood, updatedAt) {
  return (
    JOURNAL_PREFIX +
    JSON.stringify({
      content: content || '',
      mood: mood || '',
      updatedAt: updatedAt || new Date().toISOString()
    })
  );
}

function decodeJournalFromColumn(rawExercise, fallbackCreatedAt) {
  const stripped = String(rawExercise).slice(JOURNAL_PREFIX.length);
  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === 'object') {
      return {
        content: String(parsed.content || ''),
        mood: String(parsed.mood || ''),
        updatedAt: parsed.updatedAt || fallbackCreatedAt || new Date().toISOString()
      };
    }
  } catch {
    // Plain text fallback
  }
  return {
    content: stripped,
    mood: '',
    updatedAt: fallbackCreatedAt || new Date().toISOString()
  };
}

function showToast(message) {
  const toastEl = document.getElementById('toast');
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toastEl.classList.remove('visible');
  }, 2600);
}

// ==========================================
// Web Audio API Synthesizer (Non-Intrusive Ambient Mode for Music Apps)
// ==========================================
function configureAmbientAudioSession() {
  if ('audioSession' in navigator) {
    try {
      navigator.audioSession.type = 'ambient';
    } catch {
      // Ignore if browser does not support audioSession assignment
    }
  }
}

function ensureAudioContext() {
  configureAmbientAudioSession();
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!state.audioCtx) {
    state.audioCtx = new AudioContextClass();
  }
  if (state.audioCtx.state === 'suspended') {
    state.audioCtx.resume();
  }
  return state.audioCtx;
}

function playBeepSequence() {
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [880, 1174.66, 1318.51, 1760]; // A5 - D6 - E6 - A6 short chime

    notes.forEach((freq, idx) => {
      const startOffset = idx * 0.13;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);

      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.24, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + 0.12);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + startOffset);
      osc.stop(now + startOffset + 0.13);
    });

    clearTimeout(playBeepSequence._suspendTimer);
    playBeepSequence._suspendTimer = setTimeout(() => {
      if (state.audioCtx && state.audioCtx.state === 'running') {
        state.audioCtx.suspend().catch(() => {});
      }
    }, 650);
  } catch (err) {
    console.warn('Web Audio API 無法播放提示音:', err);
  }
}

// ==========================================
// Cross-App System Notification (Web Notifications + Service Worker)
// ==========================================
function isNotificationSupported() {
  return 'Notification' in window;
}

function updateNotificationStatusUI() {
  const bannerBtn = document.getElementById('enable-notify-banner-btn');
  const activeTag = document.getElementById('notify-active-tag');
  const settingsBtn = document.getElementById('request-notify-btn');

  if (!isNotificationSupported()) {
    bannerBtn?.classList.remove('hidden');
    if (bannerBtn) bannerBtn.textContent = '🔔 點此了解 iOS 跨應用通知';
    activeTag?.classList.add('hidden');
    if (settingsBtn) {
      settingsBtn.textContent = '需加入主畫面啟用';
      settingsBtn.classList.remove('ok');
    }
    return;
  }

  const perm = Notification.permission;
  if (perm === 'granted') {
    bannerBtn?.classList.add('hidden');
    activeTag?.classList.remove('hidden');
    if (settingsBtn) {
      settingsBtn.textContent = '已開啟 (Granted)';
      settingsBtn.classList.add('ok');
    }
  } else if (perm === 'denied') {
    bannerBtn?.classList.remove('hidden');
    if (bannerBtn) bannerBtn.textContent = '🔕 通知已封鎖 (點此查看)';
    activeTag?.classList.add('hidden');
    if (settingsBtn) {
      settingsBtn.textContent = '已封鎖 (請至系統設定開啟)';
      settingsBtn.classList.remove('ok');
    }
  } else {
    bannerBtn?.classList.remove('hidden');
    if (bannerBtn) bannerBtn.textContent = '🔔 開啟跨應用通知';
    activeTag?.classList.add('hidden');
    if (settingsBtn) {
      settingsBtn.textContent = '點擊開啟通知權限';
      settingsBtn.classList.remove('ok');
    }
  }
}

async function requestNotificationPermission(silentIfAlreadyGranted = false) {
  if (!isNotificationSupported()) {
    showToast('📱 iPhone 請先「加入主畫面」並從主畫面開啟，即可啟用系統橫幅通知！');
    return false;
  }

  if (Notification.permission === 'granted') {
    updateNotificationStatusUI();
    if (!silentIfAlreadyGranted) {
      showToast('🔔 跨應用系統通知已開啟！');
    }
    return true;
  }

  if (Notification.permission === 'denied') {
    showToast('⚠️ 通知權限已被封鎖，請至手機「設定 -> 通知 -> IronLog」或瀏覽器設定中開啟');
    updateNotificationStatusUI();
    return false;
  }

  try {
    const result = await Notification.requestPermission();
    updateNotificationStatusUI();
    if (result === 'granted') {
      showToast('✅ 已成功開啟跨應用通知！切換 App 也能收到倒數結束提醒');
      return true;
    } else {
      showToast('⚠️ 未授予通知權限，切換 App 時將僅透過背景音訊提醒');
      return false;
    }
  } catch (err) {
    console.warn('請求通知權限失敗:', err);
    return false;
  }
}

async function sendSwMessage(payload) {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    if (reg && reg.active) {
      reg.active.postMessage(payload);
    } else if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(payload);
    }
  } catch (err) {
    console.warn('無法傳送訊息給 Service Worker:', err);
  }
}

async function triggerCrossAppNotification(title, body) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: './icon.svg',
          badge: './icon.svg',
          tag: 'ironlog-rest-timer',
          renotify: true,
          vibrate: [250, 120, 250, 120, 350]
        });
        return;
      }
    }
    new Notification(title, {
      body,
      icon: './icon.svg',
      tag: 'ironlog-rest-timer'
    });
  } catch (err) {
    console.warn('發送系統通知失敗:', err);
  }
}

// ==========================================
// Supabase Client & Dual-Track Storage Logic
// ==========================================
function isSupabaseConfigured() {
  return (
    typeof SUPABASE_URL === 'string' &&
    SUPABASE_URL.startsWith('https://') &&
    SUPABASE_URL !== 'YOUR_SUPABASE_PROJECT_URL' &&
    typeof SUPABASE_ANON_KEY === 'string' &&
    SUPABASE_ANON_KEY.length > 20 &&
    SUPABASE_ANON_KEY !== 'YOUR_SUPABASE_ANON_KEY'
  );
}

function isCloudActive() {
  return Boolean(state.supabase && state.user && navigator.onLine);
}

function initSupabaseClient() {
  if (!isSupabaseConfigured()) {
    state.supabase = null;
    updateAccountUI();
    return;
  }

  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    console.warn('Supabase CDN SDK 尚未載入，降級為本機模式');
    state.supabase = null;
    updateAccountUI();
    return;
  }

  try {
    state.supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

    state.supabase.auth.getSession().then(({ data }) => {
      state.user = data?.session?.user || null;
      updateAccountUI();
      syncDataFromActiveTrack();
    });

    state.supabase.auth.onAuthStateChange((_event, session) => {
      const prevUserId = state.user?.id || null;
      const nextUser = session?.user || null;
      state.user = nextUser;
      updateAccountUI();

      if ((nextUser?.id || null) !== prevUserId) {
        syncDataFromActiveTrack();
      }
    });
  } catch (err) {
    console.error('Supabase 初始化失敗:', err);
    state.supabase = null;
    updateAccountUI();
  }
}

function loadLocalSetsFromStorage() {
  try {
    const rawSets = localStorage.getItem(STORAGE_KEYS.LOGS);
    const parsed = rawSets ? JSON.parse(rawSets) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadLocalCardioFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CARDIO_LOGS);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadLocalJournalsFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.JOURNALS);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadJournalDraftsFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.JOURNAL_DRAFTS);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function loadStateFromStorage() {
  state.journalTargetDate = getLocalDateKey();

  try {
    const rawExercises = localStorage.getItem(STORAGE_KEYS.EXERCISES);
    state.exercises = rawExercises ? JSON.parse(rawExercises) : [...DEFAULT_EXERCISES];
    if (!Array.isArray(state.exercises) || state.exercises.length === 0) {
      state.exercises = [...DEFAULT_EXERCISES];
    }
  } catch {
    state.exercises = [...DEFAULT_EXERCISES];
  }

  try {
    const rawCardioTypes = localStorage.getItem(STORAGE_KEYS.CARDIO_TYPES);
    state.cardioTypes = rawCardioTypes ? JSON.parse(rawCardioTypes) : [...DEFAULT_CARDIO_TYPES];
    if (!Array.isArray(state.cardioTypes) || state.cardioTypes.length === 0) {
      state.cardioTypes = [...DEFAULT_CARDIO_TYPES];
    }
  } catch {
    state.cardioTypes = [...DEFAULT_CARDIO_TYPES];
  }

  state.sets = loadLocalSetsFromStorage();
  state.cardioLogs = loadLocalCardioFromStorage();
  state.journals = loadLocalJournalsFromStorage();
  state.journalDrafts = loadJournalDraftsFromStorage();

  const savedAutoRest = localStorage.getItem(STORAGE_KEYS.AUTO_REST);
  if (savedAutoRest !== null) {
    state.autoRestSeconds = Number(savedAutoRest);
  }

  try {
    const rawBackupMeta = localStorage.getItem(STORAGE_KEYS.LAST_BACKUP);
    state.lastBackupMeta = rawBackupMeta ? JSON.parse(rawBackupMeta) : null;
  } catch {
    state.lastBackupMeta = null;
  }
}

function saveExercisesToStorage() {
  localStorage.setItem(STORAGE_KEYS.EXERCISES, JSON.stringify(state.exercises));
}

function saveCardioTypesToStorage() {
  localStorage.setItem(STORAGE_KEYS.CARDIO_TYPES, JSON.stringify(state.cardioTypes));
}

function saveSetsToStorage() {
  localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(state.sets));
}

function saveCardioLogsToStorage() {
  localStorage.setItem(STORAGE_KEYS.CARDIO_LOGS, JSON.stringify(state.cardioLogs));
}

function saveJournalsToStorage() {
  localStorage.setItem(STORAGE_KEYS.JOURNALS, JSON.stringify(state.journals));
}

function saveJournalDraftsToStorage() {
  localStorage.setItem(STORAGE_KEYS.JOURNAL_DRAFTS, JSON.stringify(state.journalDrafts));
}

function mapSupabaseRowToSet(row) {
  return {
    id: String(row.id),
    date: normalizeDateKey(row.date, row.created_at),
    time: formatTimeFromIso(row.created_at),
    exercise: row.exercise,
    weight: Number(row.weight),
    reps: Number(row.reps),
    rpe: row.rpe !== null && row.rpe !== undefined ? String(row.rpe) : null
  };
}

function mapSupabaseRowToCardio(row) {
  const decoded = decodeCardioFromColumn(row.exercise);
  return {
    id: String(row.id),
    date: normalizeDateKey(row.date, row.created_at),
    time: formatTimeFromIso(row.created_at),
    type: decoded.type,
    note: decoded.note,
    minutes: Math.max(1, Number(row.reps) || 1),
    rpe: row.rpe !== null && row.rpe !== undefined ? String(row.rpe) : null
  };
}

function mapSupabaseRowToJournal(row) {
  const decoded = decodeJournalFromColumn(row.exercise, row.created_at);
  return {
    id: String(row.id),
    date: normalizeDateKey(row.date, row.created_at),
    content: decoded.content,
    mood: decoded.mood,
    updatedAt: decoded.updatedAt
  };
}

async function syncDataFromActiveTrack() {
  if (isCloudActive()) {
    try {
      const { data, error } = await state.supabase
        .from('workout_logs')
        .select('*')
        .order('created_at', { ascending: true });

      if (error) throw error;

      const cloudSets = [];
      const cloudCardio = [];
      const journalByDate = new Map();

      (data || []).forEach((row) => {
        const rawEx = String(row.exercise || '');
        if (rawEx.startsWith(CARDIO_PREFIX)) {
          cloudCardio.push(mapSupabaseRowToCardio(row));
        } else if (rawEx.startsWith(JOURNAL_PREFIX)) {
          const j = mapSupabaseRowToJournal(row);
          if (!journalByDate.has(j.date)) {
            journalByDate.set(j.date, j);
          } else {
            const prev = journalByDate.get(j.date);
            if ((j.updatedAt || '') >= (prev.updatedAt || '')) {
              journalByDate.set(j.date, j);
            }
          }
        } else {
          cloudSets.push(mapSupabaseRowToSet(row));
        }
      });

      state.sets = cloudSets;
      state.cardioLogs = cloudCardio;
      state.journals = Array.from(journalByDate.values());

      // Merge any custom strength exercises found in cloud records
      const cloudExercises = cloudSets.map((s) => s.exercise).filter(Boolean);
      const mergedExercises = Array.from(new Set([...state.exercises, ...cloudExercises]));
      if (mergedExercises.length !== state.exercises.length) {
        state.exercises = mergedExercises;
        saveExercisesToStorage();
      }

      // Merge any custom cardio types found in cloud records
      const cloudCardioTypes = cloudCardio.map((c) => c.type).filter(Boolean);
      const mergedCardioTypes = Array.from(new Set([...state.cardioTypes, ...cloudCardioTypes]));
      if (mergedCardioTypes.length !== state.cardioTypes.length) {
        state.cardioTypes = mergedCardioTypes;
        saveCardioTypesToStorage();
      }
    } catch (err) {
      console.warn('從 Supabase 讀取失敗，自動降級使用 localStorage:', err);
      state.sets = loadLocalSetsFromStorage();
      state.cardioLogs = loadLocalCardioFromStorage();
      state.journals = loadLocalJournalsFromStorage();
      showToast('⚠️ 雲端讀取失敗，已切換為本機離線紀錄');
    }
  } else {
    state.sets = loadLocalSetsFromStorage();
    state.cardioLogs = loadLocalCardioFromStorage();
    state.journals = loadLocalJournalsFromStorage();
  }

  renderAllViews();
}

function renderAllViews() {
  const selectEl = document.getElementById('exercise-select');
  const cardioSelectEl = document.getElementById('cardio-select');
  renderExerciseSelect(selectEl ? selectEl.value : undefined);
  renderCardioSelect(cardioSelectEl ? cardioSelectEl.value : undefined);
  renderJournalEditorForDate(state.journalTargetDate || getLocalDateKey());
  renderTodaySets();
  renderHistoryAndStats();
  renderCloudBackupStatus();
  updateAccountUI();
}

function updateAccountUI() {
  const headerLoginBtn = document.getElementById('header-login-btn');
  const headerUserPill = document.getElementById('header-user-pill');
  const headerUserEmail = document.getElementById('header-user-email');

  const settingsUserEmail = document.getElementById('settings-user-email');
  const storageTrackLabel = document.getElementById('storage-track-label');
  const supabaseModeBadge = document.getElementById('supabase-mode-badge');
  const settingsLoginBtn = document.getElementById('settings-login-btn');
  const settingsLogoutBtn = document.getElementById('settings-logout-btn');

  if (state.user) {
    const email = state.user.email || '已登入使用者';
    headerLoginBtn?.classList.add('hidden');
    headerUserPill?.classList.remove('hidden');
    if (headerUserEmail) headerUserEmail.textContent = email;

    if (settingsUserEmail) settingsUserEmail.textContent = email;
    settingsLoginBtn?.classList.add('hidden');
    settingsLogoutBtn?.classList.remove('hidden');

    if (navigator.onLine) {
      if (storageTrackLabel) storageTrackLabel.textContent = '☁️ Supabase 雲端資料庫 (workout_logs)';
      if (supabaseModeBadge) {
        supabaseModeBadge.textContent = '雲端同步中';
        supabaseModeBadge.classList.add('ok');
      }
    } else {
      if (storageTrackLabel) storageTrackLabel.textContent = '📴 離線暫存 (localStorage Fallback)';
      if (supabaseModeBadge) {
        supabaseModeBadge.textContent = '離線 Fallback';
        supabaseModeBadge.classList.remove('ok');
      }
    }
  } else {
    headerLoginBtn?.classList.remove('hidden');
    headerUserPill?.classList.add('hidden');

    if (settingsUserEmail) {
      settingsUserEmail.textContent = isSupabaseConfigured()
        ? '未登入'
        : '未登入（尚未設定 Supabase 金鑰）';
    }
    if (storageTrackLabel) storageTrackLabel.textContent = '📱 本機 localStorage (Fallback)';
    if (supabaseModeBadge) {
      supabaseModeBadge.textContent = '本機離線模式';
      supabaseModeBadge.classList.remove('ok');
    }
    settingsLoginBtn?.classList.remove('hidden');
    settingsLogoutBtn?.classList.add('hidden');
  }
}

// ==========================================
// Auth Modal & Actions
// ==========================================
function openAuthModal() {
  const modal = document.getElementById('auth-modal');
  const feedback = document.getElementById('auth-feedback');
  if (!modal) return;
  modal.classList.remove('hidden');

  if (!isSupabaseConfigured()) {
    setAuthFeedback(
      '請先在 app.js 頂部填入您的 SUPABASE_URL 與 SUPABASE_ANON_KEY 後重新整理頁面。',
      false
    );
  } else if (feedback) {
    feedback.classList.add('hidden');
  }
  document.getElementById('auth-email-input')?.focus();
}

function closeAuthModal() {
  document.getElementById('auth-modal')?.classList.add('hidden');
}

function setAuthFeedback(message, isSuccess = false) {
  const feedback = document.getElementById('auth-feedback');
  if (!feedback) return;
  feedback.textContent = message;
  feedback.classList.toggle('success', isSuccess);
  feedback.classList.remove('hidden');
}

async function handleAuthSubmit(mode) {
  if (!isSupabaseConfigured() || !state.supabase) {
    setAuthFeedback(
      '尚未設定 Supabase 金鑰！請打開 app.js 第 6~7 行填入 SUPABASE_URL 與 SUPABASE_ANON_KEY。',
      false
    );
    return;
  }

  const email = document.getElementById('auth-email-input').value.trim();
  const password = document.getElementById('auth-password-input').value;

  if (!email || !password) {
    setAuthFeedback('請完整輸入 Email 與密碼。', false);
    return;
  }
  if (password.length < 6) {
    setAuthFeedback('密碼長度請至少輸入 6 個字元。', false);
    return;
  }

  const signInBtn = document.getElementById('auth-signin-btn');
  const signUpBtn = document.getElementById('auth-signup-btn');
  signInBtn.disabled = true;
  signUpBtn.disabled = true;

  try {
    if (mode === 'signup') {
      const { data, error } = await state.supabase.auth.signUp({ email, password });
      if (error) throw error;

      if (data?.session) {
        setAuthFeedback('✅ 註冊並登入成功！', true);
        showToast(`🎉 歡迎加入，${email}！`);
        setTimeout(closeAuthModal, 600);
      } else {
        setAuthFeedback(
          '✅ 註冊成功！若您的 Supabase 專案有開啟 Email 驗證，請先至信箱點擊確認信後再登入。',
          true
        );
      }
    } else {
      const { error } = await state.supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;

      setAuthFeedback('✅ 登入成功！正在同步雲端訓練紀錄...', true);
      showToast(`☁️ 已登入：${email}`);
      setTimeout(closeAuthModal, 500);
    }
  } catch (err) {
    setAuthFeedback(`驗證失敗：${err.message || '請確認帳號密碼是否正確'}`, false);
  } finally {
    signInBtn.disabled = false;
    signUpBtn.disabled = false;
  }
}

async function handleSignOut() {
  if (!state.supabase) return;
  try {
    await state.supabase.auth.signOut();
    state.user = null;
    state.sets = loadLocalSetsFromStorage();
    state.cardioLogs = loadLocalCardioFromStorage();
    state.journals = loadLocalJournalsFromStorage();
    renderAllViews();
    showToast('已登出雲端帳號，切換回本機紀錄');
  } catch (err) {
    showToast(`登出失敗：${err.message || ''}`);
  }
}

// ==========================================
// Rest Countdown Timer (Web Worker + Service Worker)
// ==========================================
function ensureTimerWorker() {
  if (state.timer.worker) return state.timer.worker;
  try {
    const workerCode = `
      let timerId = null;
      let targetEndMs = 0;
      self.onmessage = function(e) {
        const data = e.data || {};
        if (data.cmd === 'START') {
          clearInterval(timerId);
          targetEndMs = data.endTimeMs;
          timerId = setInterval(() => {
            const msLeft = targetEndMs - Date.now();
            if (msLeft <= 0) {
              clearInterval(timerId);
              timerId = null;
              self.postMessage({ type: 'DONE' });
            } else {
              self.postMessage({ type: 'TICK', msLeft });
            }
          }, 200);
        } else if (data.cmd === 'STOP') {
          clearInterval(timerId);
          timerId = null;
        }
      };
    `;
    const blob = new Blob([workerCode], { type: 'application/javascript' });
    const worker = new Worker(URL.createObjectURL(blob));
    worker.onmessage = (e) => {
      const msg = e.data || {};
      if (msg.type === 'TICK') {
        updateTimerDisplayFromNow();
      } else if (msg.type === 'DONE') {
        completeRestTimer();
      }
    };
    state.timer.worker = worker;
    return worker;
  } catch {
    return null;
  }
}

function updateTimerDisplayFromNow() {
  if (!state.timer.isRunning) return;
  const display = document.getElementById('timer-display');
  const progressBar = document.getElementById('timer-progress-bar');

  const msLeft = state.timer.endTimeMs - Date.now();
  const secLeft = Math.max(0, msLeft / 1000);
  state.timer.remainingSeconds = secLeft;

  if (display) display.textContent = formatTimeFromSeconds(secLeft);
  const pct =
    state.timer.totalSeconds > 0
      ? Math.max(0, Math.min(100, (secLeft / state.timer.totalSeconds) * 100))
      : 0;
  if (progressBar) progressBar.style.width = `${pct}%`;

  if (secLeft <= 0) {
    completeRestTimer();
  }
}

function completeRestTimer() {
  if (!state.timer.isRunning && state.timer.notifiedForCurrentRun) return;
  state.timer.isRunning = false;
  state.timer.notifiedForCurrentRun = true;

  clearInterval(state.timer.intervalId);
  state.timer.worker?.postMessage({ cmd: 'STOP' });

  const banner = document.getElementById('timer-banner');
  const display = document.getElementById('timer-display');
  const progressBar = document.getElementById('timer-progress-bar');

  banner?.classList.remove('timer-running');
  banner?.classList.add('timer-finished');
  if (display) display.textContent = '00:00';
  if (progressBar) progressBar.style.width = '0%';

  showToast('🔔 休息結束！準備下一組訓練');

  const exerciseSelect = document.getElementById('exercise-select');
  const exerciseName = exerciseSelect ? exerciseSelect.value : '';

  if (document.visibilityState === 'visible') {
    playBeepSequence();
  } else {
    triggerCrossAppNotification(
      '🔔 IronLog — 組間休息結束！',
      `休息時間到${exerciseName ? `（${exerciseName}）` : ''}，準備開始下一組訓練 💪`
    );
  }
}

function startRestTimer(seconds, options = {}) {
  configureAmbientAudioSession();

  if (isNotificationSupported() && Notification.permission === 'default') {
    requestNotificationPermission(true);
  }

  clearInterval(state.timer.intervalId);

  const banner = document.getElementById('timer-banner');
  const display = document.getElementById('timer-display');
  const progressBar = document.getElementById('timer-progress-bar');

  state.timer.totalSeconds = seconds;
  state.timer.remainingSeconds = seconds;
  state.timer.endTimeMs = Date.now() + seconds * 1000;
  state.timer.isRunning = true;
  state.timer.notifiedForCurrentRun = false;

  banner.classList.remove('timer-finished');
  banner.classList.add('timer-running');
  display.textContent = formatTimeFromSeconds(seconds);
  progressBar.style.width = '100%';

  const exerciseSelect = document.getElementById('exercise-select');
  sendSwMessage({
    type: 'SCHEDULE_REST_NOTIFICATION',
    endTimeMs: state.timer.endTimeMs,
    exercise: exerciseSelect ? exerciseSelect.value : '',
    alwaysNotify: Boolean(options.alwaysNotify)
  });

  const worker = ensureTimerWorker();
  if (worker) {
    worker.postMessage({ cmd: 'START', endTimeMs: state.timer.endTimeMs });
  }

  state.timer.intervalId = setInterval(updateTimerDisplayFromNow, 250);
}

function stopRestTimer() {
  clearInterval(state.timer.intervalId);
  state.timer.worker?.postMessage({ cmd: 'STOP' });
  sendSwMessage({ type: 'CANCEL_REST_NOTIFICATION' });

  state.timer.isRunning = false;
  state.timer.notifiedForCurrentRun = false;

  const banner = document.getElementById('timer-banner');
  const display = document.getElementById('timer-display');
  const progressBar = document.getElementById('timer-progress-bar');

  banner.classList.remove('timer-running', 'timer-finished');
  display.textContent = formatTimeFromSeconds(state.autoRestSeconds || 90);
  progressBar.style.width = '0%';
}

function addSecondsToTimer(extraSeconds) {
  if (!state.timer.isRunning) {
    startRestTimer(extraSeconds);
    return;
  }
  state.timer.endTimeMs += extraSeconds * 1000;
  state.timer.totalSeconds += extraSeconds;

  const exerciseSelect = document.getElementById('exercise-select');
  sendSwMessage({
    type: 'SCHEDULE_REST_NOTIFICATION',
    endTimeMs: state.timer.endTimeMs,
    exercise: exerciseSelect ? exerciseSelect.value : ''
  });
  state.timer.worker?.postMessage({ cmd: 'START', endTimeMs: state.timer.endTimeMs });
  updateTimerDisplayFromNow();
}

// ==========================================
// Mode Switching (Strength / Cardio / Journal)
// ==========================================
function switchWorkoutMode(mode) {
  state.workoutMode = mode;

  document.querySelectorAll('.mode-segment-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.workoutMode === mode);
  });

  document.getElementById('workout-mode-strength')?.classList.toggle('hidden', mode !== 'strength');
  document.getElementById('workout-mode-cardio')?.classList.toggle('hidden', mode !== 'cardio');
  document.getElementById('workout-mode-journal')?.classList.toggle('hidden', mode !== 'journal');

  if (mode === 'journal') {
    renderJournalEditorForDate(state.journalTargetDate || getLocalDateKey());
  }
  renderTodaySets();
}

function jumpToJournalForDate(dateKey) {
  // Ensure we are on Tab 1 (Workout tab)
  const workoutTabBtn = document.querySelector('.tab-btn[data-tab="tab-workout"]');
  if (workoutTabBtn && !workoutTabBtn.classList.contains('active')) {
    workoutTabBtn.click();
  }
  state.journalTargetDate = dateKey || getLocalDateKey();
  switchWorkoutMode('journal');
  document.querySelector('.app-content')?.scrollTo({ top: 0, behavior: 'smooth' });
}

// ==========================================
// UI Rendering: Strength, Cardio & Journal
// ==========================================
function renderExerciseSelect(selectedExerciseName) {
  const selectEl = document.getElementById('exercise-select');
  if (!selectEl) return;
  const currentVal = selectedExerciseName || selectEl.value || state.exercises[0];
  selectEl.innerHTML = '';

  state.exercises.forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    if (name === currentVal) option.selected = true;
    selectEl.appendChild(option);
  });

  updatePrBannerForExercise(selectEl.value);
}

function updatePrBannerForExercise(exerciseName) {
  const prWeightEl = document.getElementById('pr-weight-value');
  const prVolumeEl = document.getElementById('pr-volume-value');
  if (!prWeightEl || !prVolumeEl) return;

  const matchingSets = state.sets.filter((s) => s.exercise === exerciseName);
  if (matchingSets.length === 0) {
    prWeightEl.textContent = '尚無紀錄';
    prVolumeEl.textContent = '--';
    renderLastSessionForExercise(exerciseName, []);
    return;
  }

  let maxWeight = 0;
  let maxWeightReps = 0;
  let maxSingleSetVolume = 0;

  matchingSets.forEach((s) => {
    const w = Number(s.weight) || 0;
    const r = Number(s.reps) || 0;
    const vol = w * r;
    if (w > maxWeight || (w === maxWeight && r > maxWeightReps)) {
      maxWeight = w;
      maxWeightReps = r;
    }
    if (vol > maxSingleSetVolume) {
      maxSingleSetVolume = vol;
    }
  });

  prWeightEl.textContent = `${maxWeight} kg × ${maxWeightReps}`;
  prVolumeEl.textContent = `${formatNumber(maxSingleSetVolume)} kg`;
  renderLastSessionForExercise(exerciseName, matchingSets);
}

function renderLastSessionForExercise(exerciseName, matchingSets) {
  const dateBadgeEl = document.getElementById('last-session-date-badge');
  const summaryEl = document.getElementById('last-session-summary');
  const listEl = document.getElementById('last-session-sets-list');
  if (!dateBadgeEl || !summaryEl || !listEl) return;

  if (!matchingSets || matchingSets.length === 0) {
    dateBadgeEl.textContent = '尚無紀錄';
    summaryEl.textContent = '';
    listEl.innerHTML = `<div class="last-session-empty">此動作尚無歷史訓練紀錄</div>`;
    return;
  }

  const todayKey = getLocalDateKey();
  const uniqueDatesDesc = Array.from(new Set(matchingSets.map((s) => s.date))).sort((a, b) =>
    a < b ? 1 : -1
  );

  const priorDates = uniqueDatesDesc.filter((d) => d < todayKey);
  const targetDate = priorDates.length > 0 ? priorDates[0] : uniqueDatesDesc[0];
  const isTodayFallback = targetDate === todayKey;

  const sessionSets = matchingSets.filter((s) => s.date === targetDate);
  const sessionVolume = sessionSets.reduce(
    (sum, s) => sum + (Number(s.weight) || 0) * (Number(s.reps) || 0),
    0
  );

  dateBadgeEl.textContent = isTodayFallback ? `${targetDate} (今日)` : targetDate;
  summaryEl.textContent = `共 ${sessionSets.length} 組 · 容量 ${formatNumber(sessionVolume)} kg`;

  listEl.innerHTML = sessionSets
    .map((item, idx) => {
      const vol = formatNumber((Number(item.weight) || 0) * (Number(item.reps) || 0));
      const rpeHtml = item.rpe ? `<span class="rpe-tag">RPE ${item.rpe}</span>` : '';
      const rpeAttr = item.rpe ? escapeHtml(item.rpe) : '';
      return `
        <div class="last-session-set-row">
          <div class="last-session-set-left">
            <span class="last-session-set-num">#${idx + 1}</span>
            <div>
              <span class="last-session-set-main">${item.weight} kg × ${item.reps} 次</span>
              ${rpeHtml}
              <span class="last-session-set-vol">(${vol} kg)</span>
            </div>
          </div>
          <button
            type="button"
            class="apply-set-btn"
            data-apply-weight="${item.weight}"
            data-apply-reps="${item.reps}"
            data-apply-rpe="${rpeAttr}"
            title="將此組重量與次數帶入輸入框"
          >套用</button>
        </div>
      `;
    })
    .join('');
}

// Cardio UI Rendering
function renderCardioSelect(selectedCardioName) {
  const selectEl = document.getElementById('cardio-select');
  if (!selectEl) return;
  const currentVal = selectedCardioName || selectEl.value || state.cardioTypes[0];
  selectEl.innerHTML = '';

  state.cardioTypes.forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    if (name === currentVal) option.selected = true;
    selectEl.appendChild(option);
  });

  updateCardioBannerForType(selectEl.value);
}

function updateCardioBannerForType(cardioType) {
  const bestEl = document.getElementById('cardio-best-value');
  const lastEl = document.getElementById('cardio-last-value');
  if (!bestEl || !lastEl) return;

  const matching = state.cardioLogs.filter((c) => c.type === cardioType);
  if (matching.length === 0) {
    bestEl.textContent = '尚無紀錄';
    lastEl.textContent = '--';
    return;
  }

  const maxMinutes = matching.reduce((max, c) => Math.max(max, Number(c.minutes) || 0), 0);
  bestEl.textContent = `${formatNumber(maxMinutes)} 分鐘`;

  const todayKey = getLocalDateKey();
  const sortedDesc = [...matching].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const prior = sortedDesc.find((c) => c.date < todayKey);
  const refItem = prior || sortedDesc[0];
  lastEl.textContent = `${refItem.minutes} 分鐘 (${refItem.date === todayKey ? '今日' : refItem.date})`;
}

function syncCardioPresetHighlight(minutesVal) {
  const num = Number(minutesVal);
  document.querySelectorAll('#cardio-minute-presets .preset-pill').forEach((pill) => {
    pill.classList.toggle('active', Number(pill.dataset.cardioMin) === num);
  });
}

// Journal UI Rendering & Operations
function getSavedJournalForDate(dateKey) {
  return state.journals.find((j) => j.date === dateKey) || null;
}

function updateJournalDotIndicator() {
  const todayKey = getLocalDateKey();
  const saved = getSavedJournalForDate(todayKey);
  const draft = state.journalDrafts[todayKey];
  const hasTodayContent = Boolean(
    (saved && saved.content && saved.content.trim()) ||
      (draft && draft.content && draft.content.trim())
  );
  document.getElementById('journal-segment-dot')?.classList.toggle('hidden', !hasTodayContent);
}

function renderJournalEditorForDate(dateKey) {
  const targetDate = dateKey || getLocalDateKey();
  state.journalTargetDate = targetDate;

  const dateInput = document.getElementById('journal-date-input');
  const textarea = document.getElementById('journal-textarea');
  const badge = document.getElementById('journal-save-badge');
  const deleteBtn = document.getElementById('delete-journal-btn');
  const recentRefBox = document.getElementById('recent-journal-ref');
  if (!dateInput || !textarea || !badge) return;

  dateInput.value = targetDate;

  const saved = getSavedJournalForDate(targetDate);
  const draft = state.journalDrafts[targetDate];

  if (draft) {
    textarea.value = draft.content || '';
    state.selectedJournalMood = draft.mood !== undefined ? draft.mood : saved?.mood || '';
    badge.textContent = '草稿已暫存';
    badge.classList.remove('ok');
  } else if (saved) {
    textarea.value = saved.content || '';
    state.selectedJournalMood = saved.mood || '';
    badge.textContent = isCloudActive() ? '☁️ 已同步日記' : '已儲存';
    badge.classList.add('ok');
  } else {
    textarea.value = '';
    state.selectedJournalMood = '';
    badge.textContent = '尚未撰寫';
    badge.classList.remove('ok');
  }

  deleteBtn?.classList.toggle('hidden', !saved && !draft);

  document.querySelectorAll('#journal-mood-selector .mood-pill').forEach((pill) => {
    pill.classList.toggle('active', pill.dataset.mood === state.selectedJournalMood);
  });

  // Show most recent prior journal entry as reference
  if (recentRefBox) {
    const priorJournals = state.journals
      .filter((j) => j.date < targetDate && j.content && j.content.trim())
      .sort((a, b) => (a.date < b.date ? 1 : -1));

    if (priorJournals.length > 0) {
      const latestPrior = priorJournals[0];
      document.getElementById('recent-journal-date').textContent = latestPrior.date;
      document.getElementById('recent-journal-mood').textContent = latestPrior.mood || '';
      document.getElementById('recent-journal-content').textContent = latestPrior.content;
      recentRefBox.classList.remove('hidden');
    } else {
      recentRefBox.classList.add('hidden');
    }
  }

  updateJournalDotIndicator();
}

function updateLocalJournalDraft() {
  const targetDate = state.journalTargetDate || getLocalDateKey();
  const textarea = document.getElementById('journal-textarea');
  const badge = document.getElementById('journal-save-badge');
  const deleteBtn = document.getElementById('delete-journal-btn');
  if (!textarea) return;

  const content = textarea.value;
  const mood = state.selectedJournalMood || '';
  const saved = getSavedJournalForDate(targetDate);

  if (!content.trim() && !mood && !saved) {
    delete state.journalDrafts[targetDate];
    saveJournalDraftsToStorage();
    if (badge) {
      badge.textContent = '尚未撰寫';
      badge.classList.remove('ok');
    }
    deleteBtn?.classList.add('hidden');
    updateJournalDotIndicator();
    return;
  }

  state.journalDrafts[targetDate] = { content, mood };
  saveJournalDraftsToStorage();

  if (badge) {
    badge.textContent = '草稿已暫存';
    badge.classList.remove('ok');
  }
  deleteBtn?.classList.remove('hidden');
  updateJournalDotIndicator();
}

async function saveJournalEntry(dateKey, contentText, moodText, toastMsg) {
  const targetDate = dateKey || state.journalTargetDate || getLocalDateKey();
  const trimmedContent = String(contentText || '').trim();
  const mood = String(moodText || '').trim();

  if (!trimmedContent && !mood) {
    showToast('請先輸入訓練想法或日記內容');
    return false;
  }

  const nowIso = new Date().toISOString();
  const existing = getSavedJournalForDate(targetDate);

  if (isCloudActive()) {
    try {
      const encoded = encodeJournalForColumn(trimmedContent, mood, nowIso);
      if (existing && isUuid(existing.id)) {
        const { data, error } = await state.supabase
          .from('workout_logs')
          .update({ exercise: encoded })
          .eq('id', existing.id)
          .select()
          .single();

        if (error) throw error;
        const updatedJournal = mapSupabaseRowToJournal(data);
        state.journals = state.journals.map((j) => (j.date === targetDate ? updatedJournal : j));
      } else {
        const { data, error } = await state.supabase
          .from('workout_logs')
          .insert([
            {
              user_id: state.user.id,
              date: targetDate,
              exercise: encoded,
              weight: 0,
              reps: 1,
              rpe: null
            }
          ])
          .select()
          .single();

        if (error) throw error;
        const insertedJournal = mapSupabaseRowToJournal(data);
        state.journals = [
          ...state.journals.filter((j) => j.date !== targetDate),
          insertedJournal
        ];
      }
    } catch (err) {
      console.warn('Supabase 日記同步失敗，降級儲存至本機:', err);
      const fallbackItem = {
        id: existing?.id || `journal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: targetDate,
        content: trimmedContent,
        mood,
        updatedAt: nowIso
      };
      state.journals = [...state.journals.filter((j) => j.date !== targetDate), fallbackItem];
      saveJournalsToStorage();
      delete state.journalDrafts[targetDate];
      saveJournalDraftsToStorage();
      renderJournalEditorForDate(targetDate);
      renderTodaySets();
      renderHistoryAndStats();
      renderCloudBackupStatus();
      showToast('⚠️ 雲端連線異常，日記已安全儲存於本機');
      return true;
    }
  } else {
    const localItem = {
      id: existing?.id || `journal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: targetDate,
      content: trimmedContent,
      mood,
      updatedAt: nowIso
    };
    state.journals = [...state.journals.filter((j) => j.date !== targetDate), localItem];
    saveJournalsToStorage();
  }

  delete state.journalDrafts[targetDate];
  saveJournalDraftsToStorage();

  renderJournalEditorForDate(targetDate);
  renderTodaySets();
  renderHistoryAndStats();
  renderCloudBackupStatus();
  showToast(toastMsg || (isCloudActive() ? '☁️ 已儲存並同步當日練後日記！' : '📝 已儲存當日練後日記！'));
  return true;
}

async function deleteJournalForDate(dateKey) {
  const targetDate = dateKey || state.journalTargetDate || getLocalDateKey();
  const existing = getSavedJournalForDate(targetDate);
  const hasDraft = Boolean(state.journalDrafts[targetDate]);

  if (!existing && !hasDraft) return;

  const confirmed = window.confirm(`確定要刪除 ${targetDate} 的訓練日記嗎？`);
  if (!confirmed) return;

  if (existing && isCloudActive() && isUuid(existing.id)) {
    try {
      const { error } = await state.supabase.from('workout_logs').delete().eq('id', existing.id);
      if (error) throw error;
    } catch (err) {
      console.warn('Supabase 日記刪除失敗:', err);
      showToast('⚠️ 雲端刪除失敗，請檢查網路連線');
      return;
    }
  }

  state.journals = state.journals.filter((j) => j.date !== targetDate);
  if (!isCloudActive()) {
    saveJournalsToStorage();
  }
  delete state.journalDrafts[targetDate];
  saveJournalDraftsToStorage();

  renderJournalEditorForDate(state.journalTargetDate);
  renderTodaySets();
  renderHistoryAndStats();
  renderCloudBackupStatus();
  showToast('已刪除該篇訓練日記');
}

// Today's Combined List Rendering
function renderTodaySets() {
  const todayKey = getLocalDateKey();
  const dateLabelEl = document.getElementById('today-date-label');
  if (dateLabelEl) dateLabelEl.textContent = todayKey;

  const todaySets = state.sets.filter((s) => s.date === todayKey);
  const todayCardio = state.cardioLogs.filter((c) => c.date === todayKey);

  const todayVolume = todaySets.reduce((sum, s) => sum + Number(s.weight) * Number(s.reps), 0);
  const todayCardioMinutes = todayCardio.reduce((sum, c) => sum + (Number(c.minutes) || 0), 0);

  document.getElementById('header-today-sets').textContent = `${todaySets.length} 組`;
  document.getElementById('header-today-volume').textContent = `${formatNumber(todayVolume)} kg`;

  const cardioHeaderWrap = document.getElementById('header-today-cardio-wrap');
  const cardioHeaderText = document.getElementById('header-today-cardio');
  if (cardioHeaderWrap && cardioHeaderText) {
    if (todayCardioMinutes > 0) {
      cardioHeaderText.textContent = `🏃 ${formatNumber(todayCardioMinutes)} 分`;
      cardioHeaderWrap.classList.remove('hidden');
    } else {
      cardioHeaderWrap.classList.add('hidden');
    }
  }

  // Inline Today Journal Preview (shown when not already inside Journal editor mode)
  const previewBox = document.getElementById('today-journal-preview-box');
  if (previewBox) {
    if (state.workoutMode === 'journal') {
      previewBox.innerHTML = '';
    } else {
      const todaySavedJournal = getSavedJournalForDate(todayKey);
      const todayDraft = state.journalDrafts[todayKey];
      const activeText = todayDraft ? todayDraft.content : todaySavedJournal?.content || '';
      const activeMood = todayDraft ? todayDraft.mood : todaySavedJournal?.mood || '';

      if (activeText.trim() || activeMood) {
        const moodHtml = activeMood
          ? `<span class="journal-mood-tag">${escapeHtml(activeMood)}</span>`
          : '';
        const draftLabel = todayDraft ? '（草稿暫存中）' : '';
        previewBox.innerHTML = `
          <div class="journal-inline-card">
            <div class="journal-inline-header">
              <div class="journal-inline-badge-group">
                <span class="journal-inline-label">📝 今日訓練日記 ${draftLabel}</span>
                ${moodHtml}
              </div>
              <button type="button" class="journal-edit-link" data-edit-journal-date="${todayKey}">
                ＋記想法 / 編輯
              </button>
            </div>
            <div class="journal-inline-body">${escapeHtml(activeText.trim() || '（已選擇今日訓練狀態）')}</div>
          </div>
        `;
      } else {
        previewBox.innerHTML = `
          <div class="journal-prompt-bar" data-edit-journal-date="${todayKey}" role="button" tabindex="0">
            <span>💡 訓練中有當下想法或練後心得嗎？</span>
            <span class="journal-prompt-cta">＋ 隨手記下 →</span>
          </div>
        `;
      }
    }
  }

  updateJournalDotIndicator();

  const listEl = document.getElementById('today-sets-list');
  if (!listEl) return;

  if (todaySets.length === 0 && todayCardio.length === 0) {
    listEl.innerHTML = `<div class="empty-state">今日尚無重訓或有氧紀錄，從上方選擇模式開始記錄今天的訓練吧！</div>`;
    return;
  }

  const setsHtml = todaySets
    .map((item, idx) => {
      const rpeHtml = item.rpe ? `<span class="rpe-tag">RPE ${item.rpe}</span>` : '';
      const volume = formatNumber(Number(item.weight) * Number(item.reps));
      return `
        <div class="set-row">
          <div class="set-left">
            <span class="set-index">#${idx + 1}</span>
            <div class="set-title-group">
              <span class="set-exercise-name">${escapeHtml(item.exercise)}</span>
              <span class="set-meta">${item.time || ''} · 容量 ${volume} kg</span>
            </div>
          </div>
          <div class="set-right">
            <div class="set-metrics">
              <span class="set-weight-reps">${item.weight} kg × ${item.reps}</span>
              ${rpeHtml}
            </div>
            <button type="button" class="delete-set-btn" data-delete-id="${item.id}" aria-label="刪除此組">✕</button>
          </div>
        </div>
      `;
    })
    .join('');

  const cardioHtml = todayCardio
    .map((item) => {
      const rpeHtml = item.rpe
        ? `<span class="rpe-tag cardio-rpe-tag">RPE ${escapeHtml(item.rpe)}</span>`
        : '';
      const metaParts = [item.time || '', item.note ? escapeHtml(item.note) : '有氧訓練'].filter(
        Boolean
      );
      return `
        <div class="set-row cardio-row">
          <div class="set-left">
            <span class="set-index cardio-index">🏃</span>
            <div class="set-title-group">
              <span class="set-exercise-name">${escapeHtml(item.type)}</span>
              <span class="set-meta">${metaParts.join(' · ')}</span>
            </div>
          </div>
          <div class="set-right">
            <div class="set-metrics">
              <span class="cardio-duration-badge">${formatNumber(item.minutes)} 分鐘</span>
              ${rpeHtml}
            </div>
            <button type="button" class="delete-set-btn" data-delete-cardio-id="${item.id}" aria-label="刪除此筆有氧">✕</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.innerHTML = setsHtml + cardioHtml;
}

function renderHistoryAndStats() {
  const totalSets = state.sets.length;
  const totalVolume = state.sets.reduce((acc, s) => acc + Number(s.weight) * Number(s.reps), 0);
  const totalTonnage = (totalVolume / 1000).toFixed(2);

  const totalCardioMinutes = state.cardioLogs.reduce(
    (acc, c) => acc + (Number(c.minutes) || 0),
    0
  );
  const totalCardioHours = (totalCardioMinutes / 60).toFixed(1);
  const validJournals = state.journals.filter(
    (j) => (j.content && j.content.trim()) || (j.mood && j.mood.trim())
  );

  // Collect all unique dates across sets, cardioLogs, and journals
  const dateSet = new Set();
  const setsByDate = {};
  const cardioByDate = {};
  const journalByDate = {};

  state.sets.forEach((s) => {
    dateSet.add(s.date);
    if (!setsByDate[s.date]) setsByDate[s.date] = [];
    setsByDate[s.date].push(s);
  });

  state.cardioLogs.forEach((c) => {
    dateSet.add(c.date);
    if (!cardioByDate[c.date]) cardioByDate[c.date] = [];
    cardioByDate[c.date].push(c);
  });

  validJournals.forEach((j) => {
    dateSet.add(j.date);
    journalByDate[j.date] = j;
  });

  const sortedDates = Array.from(dateSet).sort((a, b) => (a < b ? 1 : -1));

  document.getElementById('stat-total-volume').innerHTML = `${formatNumber(totalVolume)} <small>kg</small>`;
  document.getElementById('stat-total-tonnage').textContent = `${totalTonnage} 噸 (Tons)`;
  document.getElementById('stat-total-sets').innerHTML = `${totalSets} <small>組</small>`;
  document.getElementById('stat-total-days').textContent = `共 ${sortedDates.length} 個訓練日`;

  const statCardioEl = document.getElementById('stat-total-cardio');
  const statCardioSubEl = document.getElementById('stat-total-cardio-sub');
  if (statCardioEl && statCardioSubEl) {
    statCardioEl.innerHTML = `${formatNumber(totalCardioMinutes)} <small>分鐘</small>`;
    statCardioSubEl.textContent = `${totalCardioHours} 小時 · 共 ${state.cardioLogs.length} 次`;
  }

  const statJournalsEl = document.getElementById('stat-total-journals');
  const statJournalsSubEl = document.getElementById('stat-total-journals-sub');
  if (statJournalsEl && statJournalsSubEl) {
    statJournalsEl.innerHTML = `${validJournals.length} <small>篇</small>`;
    const latestJournal = [...validJournals].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    statJournalsSubEl.textContent = latestJournal
      ? `最近紀錄：${latestJournal.date}`
      : '紀錄訓練想法與心得';
  }

  // Render Monthly Workout & Cardio Calendar
  renderHistoryCalendar(setsByDate, cardioByDate, journalByDate);

  // Active Date Filter Bar
  const filterBar = document.getElementById('calendar-filter-bar');
  const filterText = document.getElementById('calendar-filter-text');
  if (filterBar && filterText) {
    if (state.selectedCalendarDate) {
      filterText.textContent = `📅 正在檢視：${state.selectedCalendarDate}`;
      filterBar.classList.remove('hidden');
    } else {
      filterBar.classList.add('hidden');
    }
  }

  const container = document.getElementById('history-days-container');
  if (!container) return;

  const datesToRender = state.selectedCalendarDate
    ? [state.selectedCalendarDate]
    : sortedDates;

  if (datesToRender.length === 0) {
    container.innerHTML = `<div class="card"><div class="empty-state">目前還沒有任何歷史重訓、有氧或練後日記紀錄</div></div>`;
    return;
  }

  container.innerHTML = datesToRender
    .map((dateKey) => {
      const daySets = setsByDate[dateKey] || [];
      const dayCardio = cardioByDate[dateKey] || [];
      const dayJournal = journalByDate[dateKey] || null;

      if (daySets.length === 0 && dayCardio.length === 0 && !dayJournal) {
        return `
          <div class="card">
            <div class="day-card-header">
              <span class="day-date-title">${dateKey}</span>
              <span class="muted-caption">尚無紀錄</span>
            </div>
            <div class="empty-state" style="padding: 12px 8px;">此日沒有健身重訓或有氧紀錄</div>
            <div class="journal-prompt-bar" data-edit-journal-date="${dateKey}" role="button" tabindex="0">
              <span>想為這天補充訓練或休息日筆記嗎？</span>
              <span class="journal-prompt-cta">＋ 補寫日記</span>
            </div>
          </div>
        `;
      }

      const dayVol = daySets.reduce((acc, s) => acc + Number(s.weight) * Number(s.reps), 0);
      const dayCardioMin = dayCardio.reduce((acc, c) => acc + (Number(c.minutes) || 0), 0);

      const summaryBadges = [];
      if (daySets.length > 0) {
        summaryBadges.push(
          `<span class="day-summary-badges">${daySets.length} 組 · ${formatNumber(dayVol)} kg</span>`
        );
      }
      if (dayCardioMin > 0) {
        summaryBadges.push(
          `<span class="day-cardio-badge">🏃 ${formatNumber(dayCardioMin)} 分鐘</span>`
        );
      }
      if (daySets.length === 0 && dayCardioMin === 0 && dayJournal) {
        summaryBadges.push(`<span class="muted-caption">📝 訓練日記</span>`);
      }

      const journalHtml = dayJournal
        ? `
          <div class="journal-inline-card">
            <div class="journal-inline-header">
              <div class="journal-inline-badge-group">
                <span class="journal-inline-label">📝 練後日記</span>
                ${dayJournal.mood ? `<span class="journal-mood-tag">${escapeHtml(dayJournal.mood)}</span>` : ''}
              </div>
              <div class="journal-inline-actions">
                <button type="button" class="journal-edit-link" data-edit-journal-date="${dateKey}">編輯</button>
                <button type="button" class="delete-set-btn" data-delete-journal-date="${dateKey}" aria-label="刪除此篇日記">✕</button>
              </div>
            </div>
            ${dayJournal.content ? `<div class="journal-inline-body">${escapeHtml(dayJournal.content)}</div>` : ''}
          </div>
        `
        : `
          <div class="journal-prompt-bar" data-edit-journal-date="${dateKey}" role="button" tabindex="0">
            <span>尚無當日練後日記</span>
            <span class="journal-prompt-cta">＋ 補寫日記</span>
          </div>
        `;

      const setsRowsHtml = daySets
        .map((item, idx) => {
          const rpeHtml = item.rpe ? `<span class="rpe-tag">RPE ${item.rpe}</span>` : '';
          return `
            <div class="set-row">
              <div class="set-left">
                <span class="set-index">#${idx + 1}</span>
                <div class="set-title-group">
                  <span class="set-exercise-name">${escapeHtml(item.exercise)}</span>
                  <span class="set-meta">${item.time || ''}</span>
                </div>
              </div>
              <div class="set-right">
                <div class="set-metrics">
                  <span class="set-weight-reps">${item.weight} kg × ${item.reps}</span>
                  ${rpeHtml}
                </div>
                <button type="button" class="delete-set-btn" data-delete-id="${item.id}" aria-label="刪除此組">✕</button>
              </div>
            </div>
          `;
        })
        .join('');

      const cardioRowsHtml = dayCardio
        .map((item) => {
          const rpeHtml = item.rpe
            ? `<span class="rpe-tag cardio-rpe-tag">RPE ${escapeHtml(item.rpe)}</span>`
            : '';
          const metaParts = [item.time || '', item.note ? escapeHtml(item.note) : '有氧訓練'].filter(
            Boolean
          );
          return `
            <div class="set-row cardio-row">
              <div class="set-left">
                <span class="set-index cardio-index">🏃</span>
                <div class="set-title-group">
                  <span class="set-exercise-name">${escapeHtml(item.type)}</span>
                  <span class="set-meta">${metaParts.join(' · ')}</span>
                </div>
              </div>
              <div class="set-right">
                <div class="set-metrics">
                  <span class="cardio-duration-badge">${formatNumber(item.minutes)} 分鐘</span>
                  ${rpeHtml}
                </div>
                <button type="button" class="delete-set-btn" data-delete-cardio-id="${item.id}" aria-label="刪除此筆有氧">✕</button>
              </div>
            </div>
          `;
        })
        .join('');

      const combinedRows = setsRowsHtml + cardioRowsHtml;

      return `
        <div class="card">
          <div class="day-card-header">
            <span class="day-date-title">${dateKey}</span>
            <div class="day-summary-right">${summaryBadges.join('')}</div>
          </div>
          ${journalHtml}
          ${combinedRows ? `<div class="sets-list">${combinedRows}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

function renderHistoryCalendar(setsByDate, cardioByDate, journalByDate) {
  const gridEl = document.getElementById('calendar-days-grid');
  const titleEl = document.getElementById('cal-month-title');
  const todayBtn = document.getElementById('cal-today-btn');
  const statActiveEl = document.getElementById('cal-stat-active-days');
  const statStrengthEl = document.getElementById('cal-stat-strength-days');
  const statCardioEl = document.getElementById('cal-stat-cardio-days');
  if (!gridEl || !titleEl) return;

  const year = state.calendarYear;
  const month = state.calendarMonth; // 0..11
  const now = new Date();
  const todayKey = getLocalDateKey(now);

  titleEl.textContent = `${year} 年 ${month + 1} 月`;
  if (todayBtn) {
    const isCurrentMonth = year === now.getFullYear() && month === now.getMonth();
    todayBtn.classList.toggle('hidden', isCurrentMonth);
  }

  const firstWeekday = new Date(year, month, 1).getDay(); // 0 (Sun) .. 6 (Sat)
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;

  let activeDaysCount = 0;
  let strengthDaysCount = 0;
  let cardioDaysCount = 0;

  const cellsHtml = [];

  // Leading empty cells
  for (let i = 0; i < firstWeekday; i++) {
    cellsHtml.push(`<div class="cal-day-cell is-empty" aria-hidden="true"></div>`);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${monthPrefix}${String(day).padStart(2, '0')}`;
    const hasStrength = Boolean(setsByDate[dateKey] && setsByDate[dateKey].length > 0);
    const hasCardio = Boolean(cardioByDate[dateKey] && cardioByDate[dateKey].length > 0);
    const hasJournal = Boolean(journalByDate[dateKey]);

    if (hasStrength || hasCardio) activeDaysCount++;
    if (hasStrength) strengthDaysCount++;
    if (hasCardio) cardioDaysCount++;

    const classes = ['cal-day-cell'];
    if (hasStrength && hasCardio) {
      classes.push('has-both');
    } else if (hasStrength) {
      classes.push('has-strength');
    } else if (hasCardio) {
      classes.push('has-cardio');
    } else if (hasJournal) {
      classes.push('has-journal-only');
    }

    if (dateKey === todayKey) classes.push('is-today');
    if (state.selectedCalendarDate === dateKey) classes.push('is-selected');

    const dots = [];
    if (hasStrength) dots.push(`<i class="cal-dot dot-strength"></i>`);
    if (hasCardio) dots.push(`<i class="cal-dot dot-cardio"></i>`);
    if (hasJournal) dots.push(`<i class="cal-dot dot-journal"></i>`);

    const ariaParts = [dateKey];
    if (hasStrength) ariaParts.push(`健身 ${setsByDate[dateKey].length} 組`);
    if (hasCardio) ariaParts.push('有氧');
    if (hasJournal) ariaParts.push('有練後日記');

    cellsHtml.push(`
      <button
        type="button"
        class="${classes.join(' ')}"
        data-cal-date="${dateKey}"
        aria-label="${ariaParts.join('，')}"
      >
        <span class="cal-day-num">${day}</span>
        <span class="cal-dots-row">${dots.join('')}</span>
      </button>
    `);
  }

  gridEl.innerHTML = cellsHtml.join('');
  if (statActiveEl) statActiveEl.textContent = String(activeDaysCount);
  if (statStrengthEl) statStrengthEl.textContent = String(strengthDaysCount);
  if (statCardioEl) statCardioEl.textContent = String(cardioDaysCount);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ==========================================
// Backup: Cloud Share & JSON Export/Import
// ==========================================
function getTotalTrackedRecordCount() {
  return state.sets.length + state.cardioLogs.length + state.journals.length;
}

function buildBackupPayload() {
  return {
    app: 'IronLog',
    version: 2,
    exportedAt: new Date().toISOString(),
    exercises: state.exercises,
    cardioTypes: state.cardioTypes,
    sets: state.sets,
    cardioLogs: state.cardioLogs,
    journals: state.journals
  };
}

function recordBackupSuccess() {
  const nowIso = new Date().toISOString();
  state.lastBackupMeta = {
    timestamp: nowIso,
    setCount: getTotalTrackedRecordCount()
  };
  localStorage.setItem(STORAGE_KEYS.LAST_BACKUP, JSON.stringify(state.lastBackupMeta));
  renderCloudBackupStatus();
}

function renderCloudBackupStatus() {
  const lastBackupEl = document.getElementById('last-backup-time');
  const summaryEl = document.getElementById('local-data-summary');
  const badgeEl = document.getElementById('backup-status-badge');
  if (!lastBackupEl || !summaryEl || !badgeEl) return;

  summaryEl.textContent = `${state.sets.length} 組重訓 · ${state.cardioLogs.length} 筆有氧 · ${state.journals.length} 篇日記`;

  const currentTotal = getTotalTrackedRecordCount();
  if (!state.lastBackupMeta || !state.lastBackupMeta.timestamp) {
    lastBackupEl.textContent = '尚無備份紀錄';
    badgeEl.textContent = currentTotal > 0 ? `${currentTotal} 筆待備份` : '尚未備份';
    badgeEl.classList.remove('ok');
    return;
  }

  const dt = new Date(state.lastBackupMeta.timestamp);
  const formattedTime = `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  lastBackupEl.textContent = formattedTime;

  const unsavedDiff = Math.max(0, currentTotal - (state.lastBackupMeta.setCount || 0));
  if (unsavedDiff === 0) {
    badgeEl.textContent = '已同步最新';
    badgeEl.classList.add('ok');
  } else {
    badgeEl.textContent = `新增 ${unsavedDiff} 筆待備份`;
    badgeEl.classList.remove('ok');
  }
}

async function saveToCloudDrive() {
  const payload = buildBackupPayload();
  const jsonString = JSON.stringify(payload, null, 2);
  const dateStr = getLocalDateKey();
  const fileName = `IronLog_Backup_${dateStr}.json`;

  try {
    const file = new File([jsonString], fileName, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: `IronLog 健身紀錄備份 (${dateStr})`,
        text: `IronLog 訓練備份（${state.sets.length} 組重訓、${state.cardioLogs.length} 筆有氧、${state.journals.length} 篇日記）`,
        files: [file]
      });
      recordBackupSuccess();
      showToast('☁️ 已開啟系統雲端選單並完成備份！');
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      showToast('已取消雲端分享');
      return;
    }
  }

  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: [
          {
            description: 'IronLog JSON 雲端備份檔',
            accept: { 'application/json': ['.json'] }
          }
        ]
      });
      const writable = await handle.createWritable();
      await writable.write(jsonString);
      await writable.close();
      recordBackupSuccess();
      showToast('☁️ 已成功儲存至您選擇的雲端資料夾！');
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        showToast('已取消存檔');
        return;
      }
    }
  }

  exportBackupJson();
}

function exportBackupJson() {
  const payload = buildBackupPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateStr = getLocalDateKey();
  link.href = url;
  link.download = `IronLog_Backup_${dateStr}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  recordBackupSuccess();
  showToast('✅ 已匯出 JSON 備份檔');
}

function importBackupJson(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      const incomingSets = Array.isArray(parsed?.sets) ? parsed.sets : null;
      const incomingCardio = Array.isArray(parsed?.cardioLogs) ? parsed.cardioLogs : [];
      const incomingJournals = Array.isArray(parsed?.journals) ? parsed.journals : [];

      if (!parsed || (!incomingSets && !Array.isArray(parsed?.cardioLogs) && !Array.isArray(parsed?.journals))) {
        showToast('⚠️ 備份檔案格式不正確');
        return;
      }

      if (Array.isArray(parsed.exercises) && parsed.exercises.length > 0) {
        state.exercises = Array.from(new Set([...state.exercises, ...parsed.exercises]));
        saveExercisesToStorage();
      }

      if (Array.isArray(parsed.cardioTypes) && parsed.cardioTypes.length > 0) {
        state.cardioTypes = Array.from(new Set([...state.cardioTypes, ...parsed.cardioTypes]));
        saveCardioTypesToStorage();
      }

      if (isCloudActive()) {
        const setRows = (incomingSets || []).map((s) => ({
          user_id: state.user.id,
          date: s.date || getLocalDateKey(),
          exercise: s.exercise,
          weight: Number(s.weight) || 0,
          reps: Math.max(1, Number(s.reps) || 1),
          rpe: s.rpe !== null && s.rpe !== undefined && s.rpe !== '' ? Number(s.rpe) : null
        }));

        const cardioRows = incomingCardio.map((c) => ({
          user_id: state.user.id,
          date: c.date || getLocalDateKey(),
          exercise: encodeCardioForColumn(c.type || '有氧訓練', c.note || ''),
          weight: 0,
          reps: Math.max(1, Math.round(Number(c.minutes) || 1)),
          rpe: c.rpe !== null && c.rpe !== undefined && c.rpe !== '' ? Number(c.rpe) : null
        }));

        const journalRows = incomingJournals
          .filter((j) => (j.content && j.content.trim()) || (j.mood && j.mood.trim()))
          .map((j) => ({
            user_id: state.user.id,
            date: j.date || getLocalDateKey(),
            exercise: encodeJournalForColumn(j.content, j.mood, j.updatedAt),
            weight: 0,
            reps: 1,
            rpe: null
          }));

        const rowsToInsert = [...setRows, ...cardioRows, ...journalRows];

        if (state.importMode === 'overwrite') {
          await state.supabase.from('workout_logs').delete().eq('user_id', state.user.id);
        }

        if (rowsToInsert.length > 0) {
          const { error } = await state.supabase.from('workout_logs').insert(rowsToInsert);
          if (error) throw error;
        }
        await syncDataFromActiveTrack();
        recordBackupSuccess();
        showToast(`☁️ 已匯入 ${rowsToInsert.length} 筆紀錄至 Supabase 雲端！`);
        return;
      }

      if (state.importMode === 'merge') {
        const setMap = new Map();
        state.sets.forEach((s) => setMap.set(s.id, s));
        (incomingSets || []).forEach((s) => {
          const id = s.id || `${s.date}_${s.time}_${s.exercise}_${s.weight}_${s.reps}`;
          setMap.set(id, { ...s, id });
        });
        state.sets = Array.from(setMap.values());

        const cardioMap = new Map();
        state.cardioLogs.forEach((c) => cardioMap.set(c.id, c));
        incomingCardio.forEach((c) => {
          const id = c.id || `cardio_${c.date}_${c.time}_${c.type}_${c.minutes}`;
          cardioMap.set(id, { ...c, id });
        });
        state.cardioLogs = Array.from(cardioMap.values());

        const journalMap = new Map();
        state.journals.forEach((j) => journalMap.set(j.date, j));
        incomingJournals.forEach((j) => {
          if (!j.date) return;
          journalMap.set(j.date, {
            id: j.id || `journal_${j.date}`,
            date: j.date,
            content: j.content || '',
            mood: j.mood || '',
            updatedAt: j.updatedAt || new Date().toISOString()
          });
        });
        state.journals = Array.from(journalMap.values());
      } else {
        state.sets = incomingSets || [];
        state.cardioLogs = incomingCardio;
        state.journals = incomingJournals;
      }

      saveSetsToStorage();
      saveCardioLogsToStorage();
      saveJournalsToStorage();
      recordBackupSuccess();
      renderAllViews();
      showToast(
        state.importMode === 'merge'
          ? `✅ 智慧合併完成！共 ${state.sets.length} 組重訓、${state.cardioLogs.length} 筆有氧、${state.journals.length} 篇日記`
          : `✅ 完整覆蓋還原完成！`
      );
    } catch (err) {
      console.error(err);
      showToast('⚠️ JSON 匯入失敗，請確認檔案格式或雲端連線');
    }
  };
  reader.readAsText(file);
}

// ==========================================
// Event Listeners & Initialization
// ==========================================
function bindEvents() {
  // Bottom Tab Navigation
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      const title = btn.dataset.title;

      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === targetTab);
      });

      document.getElementById('page-title').textContent = title;
      if (targetTab === 'tab-history') {
        renderHistoryAndStats();
      }
    });
  });

  // Segmented Mode Switcher (Strength / Cardio / Journal)
  document.querySelectorAll('.mode-segment-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchWorkoutMode(btn.dataset.workoutMode);
    });
  });

  // Auth Buttons & Modal Events
  document.getElementById('header-login-btn')?.addEventListener('click', openAuthModal);
  document.getElementById('settings-login-btn')?.addEventListener('click', openAuthModal);
  document.getElementById('header-logout-btn')?.addEventListener('click', handleSignOut);
  document.getElementById('settings-logout-btn')?.addEventListener('click', handleSignOut);
  document.getElementById('close-auth-modal-btn')?.addEventListener('click', closeAuthModal);

  document.getElementById('auth-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'auth-modal') closeAuthModal();
  });

  document.getElementById('auth-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleAuthSubmit('signin');
  });

  document.getElementById('auth-signup-btn')?.addEventListener('click', () => {
    handleAuthSubmit('signup');
  });

  // Online / Offline Automatic Track Switch
  window.addEventListener('online', () => {
    updateAccountUI();
    if (isCloudActive()) {
      syncDataFromActiveTrack();
      showToast('🌐 網路已恢復，已切換至 Supabase 雲端同步');
    }
  });

  window.addEventListener('offline', () => {
    updateAccountUI();
    showToast('📴 目前處於離線狀態，已自動降級為本機儲存');
  });

  // Strength Exercise Change & Custom Exercise Drawer
  const exerciseSelect = document.getElementById('exercise-select');
  exerciseSelect.addEventListener('change', () => {
    updatePrBannerForExercise(exerciseSelect.value);
  });

  const drawer = document.getElementById('custom-exercise-drawer');
  const customInput = document.getElementById('custom-exercise-input');
  document.getElementById('toggle-add-exercise-btn').addEventListener('click', () => {
    drawer.classList.toggle('hidden');
    if (!drawer.classList.contains('hidden')) {
      customInput.focus();
    }
  });

  document.getElementById('save-custom-exercise-btn').addEventListener('click', () => {
    const newName = customInput.value.trim();
    if (!newName) {
      showToast('請輸入動作名稱');
      return;
    }
    if (!state.exercises.includes(newName)) {
      state.exercises.unshift(newName);
      saveExercisesToStorage();
    }
    renderExerciseSelect(newName);
    customInput.value = '';
    drawer.classList.add('hidden');
    showToast(`已新增動作：${newName}`);
  });

  // Cardio Type Change & Custom Cardio Drawer
  const cardioSelect = document.getElementById('cardio-select');
  cardioSelect?.addEventListener('change', () => {
    updateCardioBannerForType(cardioSelect.value);
  });

  const cardioDrawer = document.getElementById('custom-cardio-drawer');
  const customCardioInput = document.getElementById('custom-cardio-input');
  document.getElementById('toggle-add-cardio-btn')?.addEventListener('click', () => {
    cardioDrawer?.classList.toggle('hidden');
    if (cardioDrawer && !cardioDrawer.classList.contains('hidden')) {
      customCardioInput?.focus();
    }
  });

  document.getElementById('save-custom-cardio-btn')?.addEventListener('click', () => {
    const newCardio = customCardioInput.value.trim();
    if (!newCardio) {
      showToast('請輸入有氧項目名稱');
      return;
    }
    if (!state.cardioTypes.includes(newCardio)) {
      state.cardioTypes.unshift(newCardio);
      saveCardioTypesToStorage();
    }
    renderCardioSelect(newCardio);
    customCardioInput.value = '';
    cardioDrawer.classList.add('hidden');
    showToast(`已新增有氧項目：${newCardio}`);
  });

  // Cardio Minute Presets & Input Sync
  const cardioMinutesInput = document.getElementById('cardio-minutes-input');
  document.querySelectorAll('#cardio-minute-presets .preset-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const mins = Number(pill.dataset.cardioMin);
      if (cardioMinutesInput) cardioMinutesInput.value = mins;
      syncCardioPresetHighlight(mins);
    });
  });

  cardioMinutesInput?.addEventListener('input', () => {
    syncCardioPresetHighlight(cardioMinutesInput.value);
  });

  // Cardio RPE Pills
  document.querySelectorAll('#cardio-rpe-selector .cardio-rpe-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const rpeVal = pill.dataset.cardioRpe;
      if (state.selectedCardioRpe === rpeVal) {
        state.selectedCardioRpe = null;
        pill.classList.remove('active');
      } else {
        state.selectedCardioRpe = rpeVal;
        document
          .querySelectorAll('#cardio-rpe-selector .cardio-rpe-pill')
          .forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
      }
    });
  });

  document.getElementById('clear-cardio-rpe-btn')?.addEventListener('click', () => {
    state.selectedCardioRpe = null;
    document
      .querySelectorAll('#cardio-rpe-selector .cardio-rpe-pill')
      .forEach((p) => p.classList.remove('active'));
  });

  // Stepper Buttons (±2.5kg / ±1 rep / ±5 min / ±1 min)
  document.querySelectorAll('.stepper-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.stepTarget;
      const stepDelta = parseFloat(btn.dataset.step);
      const inputEl = document.getElementById(targetId);
      if (!inputEl) return;
      const currentVal = parseFloat(inputEl.value) || 0;
      const minVal = parseFloat(inputEl.min) || 0;
      const nextVal = Math.max(minVal, Math.round((currentVal + stepDelta) * 100) / 100);
      inputEl.value = nextVal;
      if (targetId === 'cardio-minutes-input') {
        syncCardioPresetHighlight(nextVal);
      }
    });
  });

  // Strength RPE Pills
  document.querySelectorAll('#rpe-selector .rpe-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const rpeVal = pill.dataset.rpe;
      if (state.selectedRpe === rpeVal) {
        state.selectedRpe = null;
        pill.classList.remove('active');
      } else {
        state.selectedRpe = rpeVal;
        document.querySelectorAll('#rpe-selector .rpe-pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
      }
    });
  });

  document.getElementById('clear-rpe-btn').addEventListener('click', () => {
    state.selectedRpe = null;
    document.querySelectorAll('#rpe-selector .rpe-pill').forEach((p) => p.classList.remove('active'));
  });

  // Auto Rest Selector Pills
  document.querySelectorAll('#auto-rest-selector .preset-pill').forEach((pill) => {
    if (Number(pill.dataset.rest) === state.autoRestSeconds) {
      document.querySelectorAll('#auto-rest-selector .preset-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
    }
    pill.addEventListener('click', () => {
      state.autoRestSeconds = Number(pill.dataset.rest);
      localStorage.setItem(STORAGE_KEYS.AUTO_REST, String(state.autoRestSeconds));
      document.querySelectorAll('#auto-rest-selector .preset-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
    });
  });

  // Add Strength Set Button
  document.getElementById('add-set-btn').addEventListener('click', async () => {
    const exercise = exerciseSelect.value;
    const weight = parseFloat(document.getElementById('weight-input').value);
    const reps = parseInt(document.getElementById('reps-input').value, 10);

    if (isNaN(weight) || weight < 0) {
      showToast('請輸入有效的重量 (kg)');
      return;
    }
    if (isNaN(reps) || reps < 1) {
      showToast('請輸入有效的次數 (至少 1 次)');
      return;
    }

    const now = new Date();
    const dateStr = getLocalDateKey(now);
    const timeStr = getCurrentTimeHHMM(now);
    const numericRpe = state.selectedRpe !== null ? Number(state.selectedRpe) : null;

    if (isCloudActive()) {
      try {
        const { data, error } = await state.supabase
          .from('workout_logs')
          .insert([
            {
              user_id: state.user.id,
              date: dateStr,
              exercise,
              weight,
              reps,
              rpe: numericRpe
            }
          ])
          .select()
          .single();

        if (error) throw error;

        const insertedSet = mapSupabaseRowToSet(data);
        state.sets.push(insertedSet);
      } catch (err) {
        console.warn('Supabase 寫入失敗，自動降級寫入 localStorage:', err);
        const fallbackSet = {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          date: dateStr,
          time: timeStr,
          exercise,
          weight,
          reps,
          rpe: state.selectedRpe
        };
        state.sets.push(fallbackSet);
        saveSetsToStorage();
        showToast('⚠️ 雲端寫入失敗，已自動轉存至本機 localStorage');
      }
    } else {
      const localSet = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        date: dateStr,
        time: timeStr,
        exercise,
        weight,
        reps,
        rpe: state.selectedRpe
      };
      state.sets.push(localSet);
      saveSetsToStorage();
    }

    updatePrBannerForExercise(exercise);
    renderTodaySets();
    renderHistoryAndStats();
    renderCloudBackupStatus();

    if (state.autoRestSeconds > 0) {
      startRestTimer(state.autoRestSeconds);
      showToast(
        isCloudActive()
          ? `☁️ 已同步雲端！啟動 ${state.autoRestSeconds} 秒休息倒數`
          : `💪 已紀錄！啟動 ${state.autoRestSeconds} 秒休息倒數`
      );
    } else {
      showToast(isCloudActive() ? '☁️ 已同步組數至雲端！' : '💪 已紀錄組數！');
    }
  });

  // Add Cardio Button (Minutes Logger)
  document.getElementById('add-cardio-btn')?.addEventListener('click', async () => {
    const cardioType = cardioSelect ? cardioSelect.value : state.cardioTypes[0];
    const minutes = Math.round(parseFloat(cardioMinutesInput?.value || '0'));
    const noteInput = document.getElementById('cardio-note-input');
    const note = noteInput ? noteInput.value.trim() : '';

    if (isNaN(minutes) || minutes < 1) {
      showToast('請輸入有效的有氧分鐘數（至少 1 分鐘）');
      return;
    }

    const now = new Date();
    const dateStr = getLocalDateKey(now);
    const timeStr = getCurrentTimeHHMM(now);
    const numericRpe = state.selectedCardioRpe !== null ? Number(state.selectedCardioRpe) : null;

    if (isCloudActive()) {
      try {
        const { data, error } = await state.supabase
          .from('workout_logs')
          .insert([
            {
              user_id: state.user.id,
              date: dateStr,
              exercise: encodeCardioForColumn(cardioType, note),
              weight: 0,
              reps: minutes,
              rpe: numericRpe
            }
          ])
          .select()
          .single();

        if (error) throw error;
        state.cardioLogs.push(mapSupabaseRowToCardio(data));
      } catch (err) {
        console.warn('Supabase 有氧寫入失敗，降級寫入 localStorage:', err);
        const fallbackCardio = {
          id: `cardio_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          date: dateStr,
          time: timeStr,
          type: cardioType,
          note,
          minutes,
          rpe: state.selectedCardioRpe
        };
        state.cardioLogs.push(fallbackCardio);
        saveCardioLogsToStorage();
        showToast('⚠️ 雲端寫入失敗，有氧紀錄已轉存至本機');
      }
    } else {
      const localCardio = {
        id: `cardio_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        date: dateStr,
        time: timeStr,
        type: cardioType,
        note,
        minutes,
        rpe: state.selectedCardioRpe
      };
      state.cardioLogs.push(localCardio);
      saveCardioLogsToStorage();
    }

    if (noteInput) noteInput.value = '';
    updateCardioBannerForType(cardioType);
    renderTodaySets();
    renderHistoryAndStats();
    renderCloudBackupStatus();
    showToast(
      isCloudActive()
        ? `☁️ 已紀錄有氧：${minutes} 分鐘（已同步雲端）`
        : `🏃 已紀錄有氧：${minutes} 分鐘！`
    );
  });

  // Journal Events: Date Picker, Quick Thought, Timestamp, Moods, Draft & Save
  const journalDateInput = document.getElementById('journal-date-input');
  journalDateInput?.addEventListener('change', () => {
    if (journalDateInput.value) {
      renderJournalEditorForDate(journalDateInput.value);
    }
  });

  const quickThoughtInput = document.getElementById('quick-thought-input');
  const journalTextarea = document.getElementById('journal-textarea');

  async function handleQuickThoughtAppend() {
    if (!quickThoughtInput || !journalTextarea) return;
    const thought = quickThoughtInput.value.trim();
    if (!thought) {
      showToast('請輸入當下的訓練想法');
      quickThoughtInput.focus();
      return;
    }

    const stamp = `[${getCurrentTimeHHMM()}] ${thought}`;
    const currentText = journalTextarea.value.trim();
    const nextText = currentText ? `${currentText}\n${stamp}` : stamp;
    journalTextarea.value = nextText;
    quickThoughtInput.value = '';

    await saveJournalEntry(
      state.journalTargetDate || getLocalDateKey(),
      nextText,
      state.selectedJournalMood,
      isCloudActive() ? '💡 已記下當下想法並同步至雲端！' : '💡 已記下當下想法並自動存檔！'
    );
  }

  document.getElementById('add-quick-thought-btn')?.addEventListener('click', handleQuickThoughtAppend);
  quickThoughtInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleQuickThoughtAppend();
    }
  });

  document.getElementById('insert-timestamp-btn')?.addEventListener('click', () => {
    if (!journalTextarea) return;
    const stamp = `[${getCurrentTimeHHMM()}] `;
    const start = journalTextarea.selectionStart ?? journalTextarea.value.length;
    const end = journalTextarea.selectionEnd ?? journalTextarea.value.length;
    const before = journalTextarea.value.slice(0, start);
    const after = journalTextarea.value.slice(end);
    const prefixNewline = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const inserted = `${prefixNewline}${stamp}`;
    journalTextarea.value = before + inserted + after;
    const cursor = start + inserted.length;
    journalTextarea.focus();
    journalTextarea.setSelectionRange(cursor, cursor);
    updateLocalJournalDraft();
  });

  document.querySelectorAll('#journal-mood-selector .mood-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const moodVal = pill.dataset.mood;
      if (state.selectedJournalMood === moodVal) {
        state.selectedJournalMood = '';
        pill.classList.remove('active');
      } else {
        state.selectedJournalMood = moodVal;
        document
          .querySelectorAll('#journal-mood-selector .mood-pill')
          .forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
      }
      updateLocalJournalDraft();
    });
  });

  journalTextarea?.addEventListener('input', () => {
    updateLocalJournalDraft();
  });

  document.getElementById('save-journal-btn')?.addEventListener('click', () => {
    saveJournalEntry(
      state.journalTargetDate || getLocalDateKey(),
      journalTextarea ? journalTextarea.value : '',
      state.selectedJournalMood
    );
  });

  document.getElementById('delete-journal-btn')?.addEventListener('click', () => {
    deleteJournalForDate(state.journalTargetDate || getLocalDateKey());
  });

  // Monthly Calendar Navigation & Filter Controls
  document.getElementById('cal-prev-month-btn')?.addEventListener('click', () => {
    state.calendarMonth -= 1;
    if (state.calendarMonth < 0) {
      state.calendarMonth = 11;
      state.calendarYear -= 1;
    }
    renderHistoryAndStats();
  });

  document.getElementById('cal-next-month-btn')?.addEventListener('click', () => {
    state.calendarMonth += 1;
    if (state.calendarMonth > 11) {
      state.calendarMonth = 0;
      state.calendarYear += 1;
    }
    renderHistoryAndStats();
  });

  document.getElementById('cal-today-btn')?.addEventListener('click', () => {
    const now = new Date();
    state.calendarYear = now.getFullYear();
    state.calendarMonth = now.getMonth();
    state.selectedCalendarDate = null;
    renderHistoryAndStats();
  });

  document.getElementById('clear-calendar-filter-btn')?.addEventListener('click', () => {
    state.selectedCalendarDate = null;
    renderHistoryAndStats();
  });

  // Delegated Actions in Main Content (Calendar Day Select, Apply Set, Edit/Delete Journal, Delete Cardio, Delete Set)
  document.querySelector('.app-content').addEventListener('click', async (e) => {
    const calCell = e.target.closest('[data-cal-date]');
    if (calCell) {
      const clickedDate = calCell.dataset.calDate;
      state.selectedCalendarDate =
        state.selectedCalendarDate === clickedDate ? null : clickedDate;
      renderHistoryAndStats();
      return;
    }
    const applyBtn = e.target.closest('.apply-set-btn');
    if (applyBtn) {
      const w = applyBtn.dataset.applyWeight;
      const r = applyBtn.dataset.applyReps;
      const rpe = applyBtn.dataset.applyRpe;

      if (w !== undefined) document.getElementById('weight-input').value = w;
      if (r !== undefined) document.getElementById('reps-input').value = r;

      state.selectedRpe = rpe || null;
      document.querySelectorAll('#rpe-selector .rpe-pill').forEach((p) => {
        p.classList.toggle('active', Boolean(rpe) && p.dataset.rpe === rpe);
      });

      showToast(`已帶入：${w} kg × ${r} 次${rpe ? ` (RPE ${rpe})` : ''}`);
      return;
    }

    const editJournalTrigger = e.target.closest('[data-edit-journal-date]');
    if (editJournalTrigger) {
      const targetDate = editJournalTrigger.dataset.editJournalDate;
      jumpToJournalForDate(targetDate);
      return;
    }

    const deleteJournalTrigger = e.target.closest('[data-delete-journal-date]');
    if (deleteJournalTrigger) {
      const targetDate = deleteJournalTrigger.dataset.deleteJournalDate;
      await deleteJournalForDate(targetDate);
      return;
    }

    const deleteCardioBtn = e.target.closest('[data-delete-cardio-id]');
    if (deleteCardioBtn) {
      const cardioId = deleteCardioBtn.dataset.deleteCardioId;
      if (isCloudActive() && isUuid(cardioId)) {
        try {
          const { error } = await state.supabase.from('workout_logs').delete().eq('id', cardioId);
          if (error) throw error;
        } catch (err) {
          console.warn('Supabase 有氧刪除失敗:', err);
          showToast('⚠️ 雲端刪除失敗，請檢查網路連線');
          return;
        }
      }
      state.cardioLogs = state.cardioLogs.filter((c) => String(c.id) !== String(cardioId));
      if (!isCloudActive()) {
        saveCardioLogsToStorage();
      }
      if (cardioSelect) updateCardioBannerForType(cardioSelect.value);
      renderTodaySets();
      renderHistoryAndStats();
      renderCloudBackupStatus();
      showToast(isCloudActive() ? '☁️ 已從雲端刪除該筆有氧' : '已刪除該筆有氧紀錄');
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-id]');
    if (!deleteBtn) return;
    const setId = deleteBtn.dataset.deleteId;

    if (isCloudActive() && isUuid(setId)) {
      try {
        const { error } = await state.supabase.from('workout_logs').delete().eq('id', setId);
        if (error) throw error;
      } catch (err) {
        console.warn('Supabase 刪除失敗:', err);
        showToast('⚠️ 雲端刪除失敗，請檢查網路連線');
        return;
      }
    }

    state.sets = state.sets.filter((s) => String(s.id) !== String(setId));
    if (!isCloudActive()) {
      saveSetsToStorage();
    }

    updatePrBannerForExercise(exerciseSelect.value);
    renderTodaySets();
    renderHistoryAndStats();
    renderCloudBackupStatus();
    showToast(isCloudActive() ? '☁️ 已從雲端刪除該組紀錄' : '已刪除該組紀錄');
  });

  // Timer Banner Controls
  document.querySelectorAll('[data-timer-set]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = Number(btn.dataset.timerSet);
      startRestTimer(sec);
    });
  });

  document.getElementById('timer-add-15').addEventListener('click', () => {
    addSecondsToTimer(15);
  });

  document.getElementById('timer-stop-btn').addEventListener('click', () => {
    stopRestTimer();
  });

  // Backup & Settings
  document.getElementById('cloud-share-btn').addEventListener('click', saveToCloudDrive);
  document.getElementById('export-json-btn').addEventListener('click', exportBackupJson);

  document.querySelectorAll('#import-mode-selector .preset-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.importMode = pill.dataset.importMode;
      document.querySelectorAll('#import-mode-selector .preset-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
    });
  });

  const importInput = document.getElementById('import-json-input');
  importInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      importBackupJson(e.target.files[0]);
      importInput.value = '';
    }
  });

  // Notification Permission & Cross-App Background Test
  document.getElementById('enable-notify-banner-btn')?.addEventListener('click', () => {
    requestNotificationPermission(false);
  });

  document.getElementById('request-notify-btn')?.addEventListener('click', () => {
    requestNotificationPermission(false);
  });

  document.getElementById('test-bg-notify-btn')?.addEventListener('click', async () => {
    await requestNotificationPermission(true);
    startRestTimer(3, { alwaysNotify: true });
    showToast('⏱️ 已啟動 3 秒測試倒數！請立即切換到其他 App 或主畫面測試');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.timer.isRunning) {
      updateTimerDisplayFromNow();
    }
  });

  document.getElementById('test-sound-btn').addEventListener('click', () => {
    playBeepSequence();
    showToast('🔊 已播放計時完成提示音');
  });

  document.getElementById('clear-all-data-btn').addEventListener('click', async () => {
    const confirmed = window.confirm('確定要清空所有歷史重訓、有氧與訓練日記嗎？此操作無法復原。');
    if (!confirmed) return;

    if (isCloudActive()) {
      try {
        const { error } = await state.supabase
          .from('workout_logs')
          .delete()
          .eq('user_id', state.user.id);
        if (error) throw error;
      } catch (err) {
        showToast(`雲端清空失敗：${err.message || ''}`);
        return;
      }
    } else {
      localStorage.removeItem(STORAGE_KEYS.LOGS);
      localStorage.removeItem(STORAGE_KEYS.CARDIO_LOGS);
      localStorage.removeItem(STORAGE_KEYS.JOURNALS);
    }

    localStorage.removeItem(STORAGE_KEYS.JOURNAL_DRAFTS);
    state.sets = [];
    state.cardioLogs = [];
    state.journals = [];
    state.journalDrafts = {};
    renderAllViews();
    showToast('已清空所有訓練、有氧與日記紀錄');
  });
}

function checkPwaAndServiceWorkerStatus() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const pwaBadge = document.getElementById('pwa-status-badge');
  if (isStandalone) {
    pwaBadge.textContent = '已啟用 (Standalone)';
    pwaBadge.classList.add('ok');
  } else {
    pwaBadge.textContent = '瀏覽器模式 (可加入主畫面)';
  }

  const swBadge = document.getElementById('sw-status-badge');
  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./service-worker.js', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update();
        swBadge.textContent = '已就緒 (離線可用)';
        swBadge.classList.add('ok');
      })
      .catch(() => {
        swBadge.textContent = '需透過 HTTP/HTTPS 啟動';
      });
  } else {
    swBadge.textContent = '不支援';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadStateFromStorage();
  renderExerciseSelect();
  renderCardioSelect();
  renderJournalEditorForDate(state.journalTargetDate);
  renderTodaySets();
  renderHistoryAndStats();
  renderCloudBackupStatus();
  updateNotificationStatusUI();
  bindEvents();
  initSupabaseClient();
  checkPwaAndServiceWorkerStatus();
});
