/* =========================================================
   BarqChat v6.1 Pro — المحرك الفوري + واجهة مكالمات الفيديو الاحترافية (app.js)
   Zero-Fetch PublicKeys + deflate-raw + WebP + ICE Batching
   Pro Fullscreen Video HUD + Draggable PiP + Screen Share + Minimize
   ========================================================= */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, signInAnonymously, GoogleAuthProvider, signInWithPopup
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getDatabase, ref, set, get, push, update, remove,
  onValue, onChildAdded, onDisconnect, runTransaction
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import {
  CryptoKit, MediaKit, VoiceRecorder, QRScanner, VoiceCallEngine, SoundKit,
  normalizeArabicDigits, normalizeUsername, isValidUsername,
  generateRandomUsername, extractUsernameFromText,
  formatFileSize, formatDuration, formatLastSeen, formatDayDivider, inspectFileSafety
} from './crypto-media.js';

/* ---------------------------------------------------------
   1. إعدادات الربط بمشروع Firebase (barqchat)
   --------------------------------------------------------- */
const firebaseConfig = {
  apiKey: "AIzaSyClGImVQjvVegjuno0RLVMlqO5OOIhVUCI",
  authDomain: "barqchat.firebaseapp.com",
  databaseURL: "https://barqchat-default-rtdb.firebaseio.com",
  projectId: "barqchat",
  storageBucket: "barqchat.firebasestorage.app",
  messagingSenderId: "987977036638",
  appId: "1:987977036638:web:5e875aabb86363227a15cf",
  measurementId: "G-5JYDRZYFHZ"
};

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getDatabase(fbApp);
const googleProvider = new GoogleAuthProvider();

/* ---------------------------------------------------------
   2. مفاتيح التخزين المحلي الدائم والحالة العامة
   --------------------------------------------------------- */
const STORE = {
  SESSION: 'barq_v5_session',
  LAST_USER: 'barq_v5_last_username',
  DEVICE: 'barq_v5_device',
  PINS: 'barq_v5_pins',
  PREFS: 'barq_v5_prefs',
  SURFACE_CHATS: 'barq_v5_surface_chats',
  VAULT_CHATS: 'barq_v5_vault_chats',
  KEY_CACHE: 'barq_v6_key_cache',
  OUTBOX: 'barq_v5_outbox',
  CALLS: 'barq_v5_calls',
  BLOCKED: 'barq_v5_blocked',
  THEME: 'barq_v5_theme',
  PWA_DISMISSED: 'barq_v5_pwa_dismissed'
};

const state = {
  fbReady: false,
  fbConnected: false,
  authMode: 'login',
  appMode: 'surface',      // 'surface' | 'vault'
  activeTab: 'chats',      // 'chats' | 'contacts' | 'calls' | 'squads' | 'settings'
  session: null,
  device: null,
  prefs: {
    pushEnabled: false,
    uiSounds: true,
    showPresence: true,
    screenSecurity: true,
    sealedSender: true,
    incognitoKeyboard: true,
    intrusionAlerts: true
  },
  config: {
    inviteOnly: false,
    authorizedDomains: [],
    broadcast: null
  },
  chats: { surface: {}, vault: {} },
  keyCache: {},
  callTargetCache: {},
  outbox: [],
  callsLog: [],
  missedCallsCount: 0,
  blockedIds: [],
  onlineMap: {},
  presenceSubs: {},
  activeChatKey: null,
  unreadWhileScrolled: 0,
  searchQuery: '',
  contactsFilter: '',
  searchFilter: 'all',
  replyTo: null,
  editingMsgId: null,
  selectedMsg: null,
  viewOnceArmed: false,
  pendingVoiceBlob: null,
  pendingVoiceAudio: null,
  pendingTotpSecret: null,
  pendingChatParam: null,
  incomingCallOffer: null,
  callEngine: null,
  callUI: {
    minimized: false,
    fitContain: false,
    hudTimer: null,
    screenStream: null,
    wasCamBeforeShare: false,
    peerStates: {}
  },
  qrScanner: new QRScanner(),
  voiceRecorder: null,
  activeAudio: null,
  deferredPwaPrompt: null,
  lastTypingSent: 0,
  unsubscribers: [],
  chatUnsubscribers: []
};

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

/* ---------------------------------------------------------
   3. الإشعارات، إشعارات النظام الخارجية، ونوافذ التأكيد
   --------------------------------------------------------- */
function toast(message, type = 'info', duration = 3400) {
  const box = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

async function sendExternalNotification(title, body, chatId = null) {
  if (!state.prefs.pushEnabled) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (!document.hidden) return;

  const opts = {
    body,
    icon: './icon.svg',
    badge: './icon.svg',
    vibrate: [180, 80, 180],
    tag: chatId ? `barq-${chatId}` : 'barq-general',
    renotify: true,
    data: { url: './', chatId }
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, opts);
        return;
      }
    }
    new Notification(title, opts);
  } catch (_) {}
}

function openModal(id) {
  const el = $(id);
  if (el) {
    el.classList.remove('hidden');
    refreshIcons();
  }
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.add('hidden');
}

function confirmAction({ title, guidance, body, confirmText = 'تأكيد' }) {
  return new Promise((resolve) => {
    $('confirm-title').textContent = title;
    $('confirm-guidance').textContent = guidance || 'يرجى تأكيد الإجراء قبل المتابعة.';
    $('confirm-body').textContent = body || '';
    $('btn-confirm-yes').textContent = confirmText;
    openModal('confirm-modal');

    const cleanup = (res) => {
      closeModal('confirm-modal');
      $('btn-confirm-yes').onclick = null;
      $('btn-confirm-no').onclick = null;
      $('btn-confirm-close').onclick = null;
      resolve(res);
    };

    $('btn-confirm-yes').onclick = () => cleanup(true);
    $('btn-confirm-no').onclick = () => cleanup(false);
    $('btn-confirm-close').onclick = () => cleanup(false);
  });
}

function promptInputModal({ title, desc, placeholder = '••••', isPassword = false }) {
  return new Promise((resolve) => {
    $('pin-modal-title').textContent = title;
    $('pin-modal-desc').textContent = desc;
    const input = $('pin-input-field');
    input.type = isPassword ? 'password' : 'text';
    input.value = '';
    input.placeholder = placeholder;
    openModal('pin-modal');
    setTimeout(() => input.focus(), 60);

    const submit = () => cleanup(input.value.trim() || null);
    const onKey = (e) => { if (e.key === 'Enter') submit(); };
    const closeBtn = $('pin-modal').querySelector('.modal-close');
    const onCancel = () => cleanup(null);

    const cleanup = (val) => {
      closeModal('pin-modal');
      $('btn-pin-submit').onclick = null;
      input.removeEventListener('keydown', onKey);
      if (closeBtn) closeBtn.removeEventListener('click', onCancel);
      resolve(val);
    };

    $('btn-pin-submit').onclick = submit;
    input.addEventListener('keydown', onKey);
    if (closeBtn) closeBtn.addEventListener('click', onCancel);
  });
}

function formatTime(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function detectDeviceLabel() {
  const ua = navigator.userAgent;
  let os = 'جهاز';
  if (/Android/i.test(ua)) os = 'أندرويد';
  else if (/iPhone|iPad/i.test(ua)) os = 'آيفون / آيباد';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac/i.test(ua)) os = 'Mac';
  const browser = /Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'متصفح';
  return `${os} • ${browser}`;
}

function showUploadStatus(show, text = 'جاري ضغط وتشفير المرفق وإرساله...') {
  $('upload-status-text').textContent = text;
  $('upload-status-bar').classList.toggle('hidden', !show);
}

/* ---------------------------------------------------------
   4. التخزين المحلي الدائم وكاش المفاتيح السريع (Zero-Fetch)
   --------------------------------------------------------- */
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
}

function loadJSON(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}

function loadPersistedSession() {
  let saved = loadJSON(STORE.SESSION);
  if (!saved) {
    const legacy = loadJSON('barq_v4_session') || loadJSON('barq_v3_session');
    if (legacy && (legacy.username || legacy.barqId)) {
      saved = {
        username: normalizeUsername(legacy.username || legacy.barqId),
        name: legacy.name || 'مستخدم بارق',
        bio: legacy.bio || '',
        avatar: legacy.avatar || '',
        totpEnabled: Boolean(legacy.totpEnabled),
        totpSecret: legacy.totpSecret || null,
        googleLinked: Boolean(legacy.googleLinked),
        googleUidHash: legacy.googleUidHash || null
      };
      saveJSON(STORE.SESSION, saved);
    }
  }
  return saved;
}

async function ensureLocalDevice() {
  let dev = loadJSON(STORE.DEVICE) || loadJSON('barq_v4_device');
  if (!dev || !dev.deviceId || !dev.privateKey || !dev.publicKey) {
    const keys = await CryptoKit.generateAsymmetricKeys();
    dev = {
      deviceId: CryptoKit.generateDeviceId(),
      label: detectDeviceLabel(),
      publicKey: keys.publicKey,
      privateKey: keys.privateKey
    };
  }
  saveJSON(STORE.DEVICE, dev);
  state.device = dev;
  return dev;
}

function loadLocalData() {
  state.chats.surface = loadJSON(STORE.SURFACE_CHATS, null) || loadJSON('barq_v4_surface_chats', {});
  state.chats.vault = loadJSON(STORE.VAULT_CHATS, null) || loadJSON('barq_v4_vault_chats', {});
  state.keyCache = loadJSON(STORE.KEY_CACHE, {});
  state.outbox = loadJSON(STORE.OUTBOX, []);
  state.callsLog = loadJSON(STORE.CALLS, []);
  state.blockedIds = loadJSON(STORE.BLOCKED, []);
  const savedPrefs = loadJSON(STORE.PREFS, {});
  state.prefs = { ...state.prefs, ...savedPrefs };
  SoundKit.enabled = Boolean(state.prefs.uiSounds);
  purgeExpiredDisappearingMessages();
}

function persistChats(mode = state.appMode) {
  const key = mode === 'vault' ? STORE.VAULT_CHATS : STORE.SURFACE_CHATS;
  const slim = {};
  for (const [chatKey, chat] of Object.entries(state.chats[mode])) {
    slim[chatKey] = {
      ...chat,
      messages: (chat.messages || []).slice(-120).map((m) =>
        m.viewOnce && m.opened ? { ...m, mediaData: null } : m
      )
    };
  }
  saveJSON(key, slim);
}

function purgeExpiredDisappearingMessages() {
  const now = Date.now();
  for (const mode of ['surface', 'vault']) {
    let changed = false;
    for (const chat of Object.values(state.chats[mode])) {
      if (!chat.messages) continue;
      const before = chat.messages.length;
      chat.messages = chat.messages.filter((m) => !m.expiresAt || m.expiresAt > now);
      if (chat.messages.length !== before) changed = true;
    }
    if (changed) persistChats(mode);
  }
}

function applyPrivacyPrefsToUI() {
  $('toggle-push-notifications').checked = Boolean(state.prefs.pushEnabled && Notification?.permission === 'granted');
  $('toggle-ui-sounds').checked = Boolean(state.prefs.uiSounds);
  $('toggle-show-presence').checked = Boolean(state.prefs.showPresence);
  $('toggle-screen-security').checked = Boolean(state.prefs.screenSecurity);
  $('toggle-sealed-sender').checked = Boolean(state.prefs.sealedSender);
  $('toggle-incognito-kb').checked = Boolean(state.prefs.incognitoKeyboard);
  $('toggle-intrusion-alerts').checked = Boolean(state.prefs.intrusionAlerts);
  SoundKit.enabled = Boolean(state.prefs.uiSounds);

  const pushLbl = $('push-status-label');
  if (!('Notification' in window)) {
    pushLbl.textContent = 'المتصفح لا يدعم إشعارات النظام';
  } else if (Notification.permission === 'denied') {
    pushLbl.textContent = 'محظورة — اضغط قفل الرابط بالأعلى واسمح بالإشعارات';
  } else if (state.prefs.pushEnabled && Notification.permission === 'granted') {
    pushLbl.textContent = 'مفعّلة — تصل الإشعارات لشريط الهاتف';
  } else {
    pushLbl.textContent = 'تصل الإشعارات لشريط الهاتف العلوي';
  }

  const incog = state.prefs.incognitoKeyboard;
  [$('msg-input'), $('smart-search-input')].forEach((el) => {
    if (!el) return;
    el.setAttribute('autocomplete', incog ? 'off' : 'on');
    el.setAttribute('autocorrect', incog ? 'off' : 'on');
    el.setAttribute('spellcheck', incog ? 'false' : 'true');
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(STORE.THEME, theme);
  const meta = $('meta-theme-color');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#070d0c' : '#00a884');
  const lbl = $('theme-label');
  if (lbl) lbl.textContent = theme === 'dark' ? 'الوضع الليلي الزجاجي' : 'الوضع النهاري الفاتح';
}

/* ---------------------------------------------------------
   5. محرك المفاتيح الخفيف (publicKeys)
   --------------------------------------------------------- */
async function publishMyPublicKey() {
  if (!state.fbReady || !state.session || !state.device) return;
  try {
    await set(ref(db, `publicKeys/${state.session.username}/${state.device.deviceId}`), {
      pk: state.device.publicKey,
      ts: Date.now()
    });
  } catch (_) {}
}

async function fetchTargetDeviceKeysFromNetwork(targetUsername) {
  await ensureFirebaseAuth();
  let entries = [];

  try {
    const pkSnap = await get(ref(db, `publicKeys/${targetUsername}`));
    const pkVal = pkSnap.val();
    if (pkVal && typeof pkVal === 'object') {
      entries = Object.entries(pkVal)
        .filter(([, v]) => v && v.pk)
        .map(([deviceId, v]) => ({ deviceId, publicKey: v.pk, ts: v.ts || 0 }));
    }
  } catch (_) {}

  if (entries.length === 0) {
    try {
      const devSnap = await get(ref(db, `users/${targetUsername}/devices`));
      const devs = devSnap.val() || {};
      entries = Object.entries(devs)
        .filter(([, d]) => d && !d.killCommand && d.publicKey)
        .map(([deviceId, d]) => ({ deviceId, publicKey: d.publicKey, ts: d.lastSeen || 0 }));
    } catch (_) {}
  }

  entries.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const trimmed = entries.slice(0, 3);

  if (trimmed.length > 0) {
    state.keyCache[targetUsername] = { devices: trimmed, fetchedAt: Date.now() };
    saveJSON(STORE.KEY_CACHE, state.keyCache);
  }
  return trimmed;
}

async function getTargetDeviceKeysFast(targetUsername, forceRefresh = false) {
  const cached = state.keyCache[targetUsername];
  const now = Date.now();

  if (!forceRefresh && cached && Array.isArray(cached.devices) && cached.devices.length > 0) {
    if (now - (cached.fetchedAt || 0) > 300000) {
      fetchTargetDeviceKeysFromNetwork(targetUsername).catch(() => {});
    }
    return cached.devices;
  }

  return fetchTargetDeviceKeysFromNetwork(targetUsername);
}

/* ---------------------------------------------------------
   6. مزامنة جهات الاتصال الموثوقة والمراقبة اللحظية للاتصال
   --------------------------------------------------------- */
async function syncContactToCloud(chat) {
  if (!state.fbReady || !state.session || !chat || chat.isSquad || chat.pendingApproval) return;
  const payload = {
    id: chat.id,
    name: chat.name || chat.id,
    alias: chat.alias || '',
    avatar: chat.avatar || '',
    bio: chat.bio || '',
    isGroup: Boolean(chat.isGroup),
    desc: chat.desc || '',
    members: chat.isGroup ? (chat.members || []) : null,
    admins: chat.isGroup ? (chat.admins || []) : null,
    adminsOnly: chat.isGroup ? Boolean(chat.adminsOnly) : false,
    pinned: Boolean(chat.pinned),
    muted: Boolean(chat.muted),
    updatedAt: Date.now()
  };
  try {
    await set(ref(db, `users/${state.session.username}/contacts/${chat.id}`), payload);
  } catch (_) {}
}

async function removeContactFromCloud(contactId) {
  if (!state.fbReady || !state.session || !contactId) return;
  try {
    await remove(ref(db, `users/${state.session.username}/contacts/${contactId}`));
  } catch (_) {}
}

function subscribeToSinglePeerPresence(peerUsername) {
  if (!state.fbReady || !peerUsername || state.presenceSubs[peerUsername]) return;

  const unsubPres = onValue(ref(db, `presence/${peerUsername}`), (snap) => {
    const val = snap.val() || {};
    const devices = Object.entries(val).filter(([k]) => k !== 'typing');
    const isOnline = devices.length > 0;
    let latestTs = state.onlineMap[peerUsername]?.lastSeen || 0;
    devices.forEach(([, d]) => {
      if (d && d.lastSeen && d.lastSeen > latestTs) latestTs = d.lastSeen;
    });

    state.onlineMap[peerUsername] = { online: isOnline, lastSeen: latestTs };
    if (state.activeChatKey === peerUsername) updateActiveChatHeaderPresence();
    if (state.activeTab === 'chats') renderContactsList();
    if (state.activeTab === 'contacts') renderSavedContactsList();
  });

  get(ref(db, `activity/${peerUsername}/lastActive`)).then((s) => {
    if (s.exists() && !state.onlineMap[peerUsername]?.lastSeen) {
      state.onlineMap[peerUsername] = {
        online: Boolean(state.onlineMap[peerUsername]?.online),
        lastSeen: s.val()
      };
      if (state.activeChatKey === peerUsername) updateActiveChatHeaderPresence();
    }
  }).catch(() => {});

  state.presenceSubs[peerUsername] = unsubPres;
}

function watchAllTrustedContactsPresence() {
  const allUsers = new Set();
  for (const mode of ['surface', 'vault']) {
    for (const c of Object.values(state.chats[mode])) {
      if (!c.isGroup && !c.isSquad) allUsers.add(c.id);
    }
  }
  allUsers.forEach((u) => subscribeToSinglePeerPresence(u));
}

async function pullTrustedContactsFromCloud(showToast = false) {
  if (!state.fbReady || !state.session) return;
  try {
    const snap = await get(ref(db, `users/${state.session.username}/contacts`));
    const cloudContacts = snap.val() || {};
    let count = 0;

    for (const [cid, info] of Object.entries(cloudContacts)) {
      if (!info || cid === state.session.username || state.blockedIds.includes(cid)) continue;

      const entry = ensureChatEntry('surface', cid, {
        name: info.alias || info.name || cid,
        alias: info.alias || '',
        avatar: info.avatar || '',
        bio: info.bio || '',
        desc: info.desc || '',
        isGroup: Boolean(info.isGroup),
        members: info.members || [],
        admins: info.admins || (info.admin ? [info.admin] : []),
        adminsOnly: Boolean(info.adminsOnly),
        pendingApproval: false
      });
      entry.pinned = Boolean(info.pinned);
      entry.muted = Boolean(info.muted);
      if (info.alias) entry.alias = info.alias;
      if (info.avatar) entry.avatar = info.avatar;
      if (info.bio !== undefined) entry.bio = info.bio;
      count++;

      if (!entry.isGroup) {
        subscribeToSinglePeerPresence(cid);
        getTargetDeviceKeysFast(cid).catch(() => {});
      }
    }

    persistChats('surface');
    if (state.appMode === 'surface') {
      renderContactsList();
      if (state.activeTab === 'contacts') renderSavedContactsList();
    }
    if (showToast) toast(`تمت مزامنة ${count} جهة اتصال ومجموعة بنجاح.`, 'success');
  } catch (_) {
    if (showToast) toast('تعذر مزامنة جهات الاتصال الآن.', 'warning');
  }
}

/* ---------------------------------------------------------
   7. الإعدادات العامة من Firebase
   --------------------------------------------------------- */
function isDomainAuthorized() {
  const allowed = state.config.authorizedDomains;
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  const host = location.hostname.toLowerCase();
  return allowed.some((d) => String(d).trim().toLowerCase() === host);
}

function subscribeGlobalConfig() {
  const unsub = onValue(ref(db, 'config'), (snap) => {
    const cfg = snap.val() || {};
    state.config.inviteOnly = Boolean(cfg.inviteOnly);
    state.config.authorizedDomains = Array.isArray(cfg.authorizedDomains)
      ? cfg.authorizedDomains
      : Object.values(cfg.authorizedDomains || {});

    if (cfg.awarenessText && cfg.awarenessText.trim()) {
      $('awareness-text').textContent = cfg.awarenessText.trim();
    }

    const badge = $('invite-req-badge');
    if (badge) badge.textContent = state.config.inviteOnly ? 'مطلوب حالياً' : 'اختياري';

    if (cfg.broadcast && cfg.broadcast.active && cfg.broadcast.text) {
      $('admin-broadcast-text').textContent = cfg.broadcast.text;
      $('admin-broadcast-bar').classList.remove('hidden');
    } else {
      $('admin-broadcast-bar').classList.add('hidden');
    }

    if (!isDomainAuthorized()) {
      toast('هذا النطاق غير معتمد لدى إدارة BarqChat.', 'error', 9000);
    }
  });
  state.unsubscribers.push(unsub);
}

/* ---------------------------------------------------------
   8. تسجيل الدخول الذكي جداً + إنشاء الحساب + Google + TOTP
   --------------------------------------------------------- */
function switchAuthTab(mode) {
  state.authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');

  $('field-display-name').classList.toggle('hidden', mode === 'login');
  $('auth-invite-wrap').classList.toggle('hidden', mode === 'login');
  $('btn-gen-username').classList.toggle('hidden', mode === 'login');
  $('username-avail-hint').classList.add('hidden');
  $('btn-smart-switch-register').classList.add('hidden');

  $('auth-submit-label').textContent = mode === 'login' ? 'دخول آمن' : 'إنشاء حسابي الآن';
  refreshIcons();
}

let smartCheckTimer = null;
function handleSmartUsernameTyping(inputEl, hintEl, suggestBtn = null) {
  clearTimeout(smartCheckTimer);
  const raw = normalizeUsername(inputEl.value);
  if (suggestBtn) suggestBtn.classList.add('hidden');

  if (!raw) {
    hintEl.classList.add('hidden');
    return;
  }

  if (!isValidUsername(raw)) {
    hintEl.textContent = 'اكتب 3 إلى 24 حرفاً إنجليزياً أو أرقاماً بدون مسافات.';
    hintEl.className = 'field-hint err';
    hintEl.classList.remove('hidden');
    return;
  }

  hintEl.textContent = state.authMode === 'login'
    ? 'جاري التحقق من الحساب...'
    : 'جاري فحص توفر الاسم...';
  hintEl.className = 'field-hint';
  hintEl.classList.remove('hidden');

  smartCheckTimer = setTimeout(async () => {
    try {
      await ensureFirebaseAuth();
      const snap = await get(ref(db, `users/${raw}/createdAt`));
      const exists = snap.exists();

      if (state.authMode === 'register') {
        if (exists) {
          hintEl.textContent = `@${raw} محجوز مسبقاً — اختر اسماً آخر أو اضغط توليد عشوائي`;
          hintEl.className = 'field-hint err';
        } else {
          hintEl.textContent = `@${raw} متاح وممتاز ✓`;
          hintEl.className = 'field-hint ok';
        }
      } else {
        if (exists) {
          hintEl.textContent = `تم التعرف على الحساب @${raw} ✓`;
          hintEl.className = 'field-hint ok';
        } else {
          hintEl.classList.add('hidden');
          if (suggestBtn) {
            $('smart-suggest-text').textContent = `@${raw} غير مسجل بعد — اضغط لإنشاء حساب جديد به فوراً`;
            suggestBtn.classList.remove('hidden');
          }
        }
      }
    } catch (_) {
      hintEl.classList.add('hidden');
    }
  }, 300);
}

async function generateAvailableUsername() {
  for (let i = 0; i < 8; i++) {
    const candidate = generateRandomUsername();
    try {
      const snap = await get(ref(db, `users/${candidate}/createdAt`));
      if (!snap.exists()) return candidate;
    } catch (_) {
      return candidate;
    }
  }
  return generateRandomUsername();
}

async function enforceMandatoryTOTP(username, user, deviceLabel) {
  if (!user.totpEnabled || !user.totpSecret) return true;
  const otp = await promptInputModal({
    title: 'التحقق الإلزامي — تطبيق المصادقة',
    desc: 'تطبيق المصادقة مفعّل على هذا الحساب. أدخل الرمز السداسي للمتابعة:',
    placeholder: '000000'
  });
  const ok = await CryptoKit.verifyTOTP(user.totpSecret, otp);
  if (!ok) {
    await push(ref(db, `alerts/${username}`), {
      type: 'failed_2fa',
      deviceLabel,
      ts: Date.now()
    });
    throw new Error('رمز تطبيق المصادقة غير صحيح — تم رفض الدخول.');
  }
  return true;
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!isDomainAuthorized()) return toast('هذا النطاق غير معتمد.', 'error');

  const password = normalizeArabicDigits($('auth-password').value).trim();
  if (password.length < 6) return toast('أدخل كلمة مرور من 6 أحرف أو أرقام على الأقل.', 'warning');

  const submitBtn = $('btn-auth-submit');
  submitBtn.disabled = true;
  $('auth-submit-label').textContent = state.authMode === 'register'
    ? 'جاري إنشاء وتشفير حسابك...'
    : 'جاري تأمين الدخول...';

  try {
    await ensureFirebaseAuth();
    if (state.authMode === 'register') await registerIdentity(password);
    else await loginIdentity(password);
  } catch (err) {
    toast(err.message || 'تعذر إتمام العملية، تحقق من الاتصال.', 'error');
  } finally {
    submitBtn.disabled = false;
    $('auth-submit-label').textContent = state.authMode === 'register' ? 'إنشاء حسابي الآن' : 'دخول آمن';
  }
}

async function registerIdentity(password, googleUidHash = null, forcedUsername = null) {
  const username = forcedUsername || normalizeUsername($('auth-username').value);
  if (!isValidUsername(username)) {
    throw new Error('اختر اسم مستخدم صحيحاً (3-24 حرفاً إنجليزياً أو أرقاماً بدون مسافات).');
  }

  const existing = await get(ref(db, `users/${username}/createdAt`));
  if (existing.exists()) {
    throw new Error(`اسم المستخدم @${username} محجوز مسبقاً، اختر اسماً آخر.`);
  }

  const displayName = $('auth-name').value.trim() || username;
  const inviteCode = normalizeArabicDigits($('auth-invite-code').value).trim().toUpperCase();
  if (state.config.inviteOnly && !inviteCode && !googleUidHash) {
    throw new Error('التسجيل حالياً مقتصر على رموز الدعوة فقط.');
  }

  let validatedInvite = null;
  if (inviteCode) {
    const invSnap = await get(ref(db, `invites/${inviteCode}`));
    const inv = invSnap.val();
    if (!inv || !inv.active) throw new Error('رمز الدعوة غير صالح أو موقوف.');
    if (inv.expiresAt && Date.now() > inv.expiresAt) throw new Error('انتهت صلاحية رمز الدعوة.');
    if ((inv.usedCount || 0) >= (inv.maxUses || 1)) throw new Error('اكتمل العدد المسموح به لهذا الرمز.');
    validatedInvite = inviteCode;
  }

  const passHash = await CryptoKit.hashSecret(password, username);
  const dev = await ensureLocalDevice();
  const now = Date.now();

  if (validatedInvite) {
    await runTransaction(ref(db, `invites/${validatedInvite}/usedCount`), (c) => (c || 0) + 1);
  }

  await Promise.all([
    set(ref(db, `users/${username}`), {
      name: displayName,
      bio: '',
      avatar: '',
      passHash,
      publicKey: dev.publicKey,
      createdAt: now,
      banned: false,
      burned: false,
      invitedBy: validatedInvite || null,
      totpEnabled: false,
      totpSecret: null,
      googleLinked: Boolean(googleUidHash),
      devices: {
        [dev.deviceId]: {
          label: dev.label,
          publicKey: dev.publicKey,
          addedAt: now,
          lastSeen: now,
          killCommand: false
        }
      }
    }),
    set(ref(db, `publicKeys/${username}/${dev.deviceId}`), { pk: dev.publicKey, ts: now }),
    set(ref(db, `activity/${username}`), { lastActive: now, createdAt: now, name: displayName }),
    googleUidHash ? set(ref(db, `recoveryIndex/${googleUidHash}`), { username }) : Promise.resolve()
  ]);

  state.session = {
    username,
    name: displayName,
    bio: '',
    avatar: '',
    totpEnabled: false,
    totpSecret: null,
    googleLinked: Boolean(googleUidHash),
    googleUidHash: googleUidHash || null
  };
  saveJSON(STORE.SESSION, state.session);
  localStorage.setItem(STORE.LAST_USER, username);
  toast(`تم إنشاء حسابك @${username} بنجاح!`, 'success', 4000);
  await openAppShellInstant();
  connectRealtimeInBackground();
}

async function loginIdentity(password) {
  let username = normalizeUsername($('auth-username').value);

  let snap = await get(ref(db, `users/${username}`));
  if (!snap.exists() && /^\d{6}$/.test(username)) {
    const legacyId = `BRQ-${username}`;
    const legacySnap = await get(ref(db, `users/${legacyId}`));
    if (legacySnap.exists()) { username = legacyId; snap = legacySnap; }
  } else if (!snap.exists() && /^brq-\d{6}$/.test(username)) {
    const legacyUpper = username.toUpperCase();
    const legacySnap = await get(ref(db, `users/${legacyUpper}`));
    if (legacySnap.exists()) { username = legacyUpper; snap = legacySnap; }
  }

  const user = snap.val();
  if (!user || user.burned) {
    $('smart-suggest-text').textContent = `@${username} غير مسجل — اضغط لإنشاء حساب جديد به الآن`;
    $('btn-smart-switch-register').classList.remove('hidden');
    throw new Error('هذا الاسم غير مسجل — يمكنك إنشاؤه بضغطة واحدة من الزر أعلاه.');
  }
  if (user.banned) throw new Error('تم تجميد هذا الحساب من الإدارة.');

  const dev = await ensureLocalDevice();
  const h5 = await CryptoKit.hashSecret(password, username);
  const h4 = await CryptoKit.sha256Hex(`barqchat-v4::${username}::${password}`);
  const hLegacy = await CryptoKit.sha256Hex(`${username}::${password}`);
  if (h5 !== user.passHash && h4 !== user.passHash && hLegacy !== user.passHash) {
    await push(ref(db, `alerts/${username}`), {
      type: 'wrong_password',
      deviceLabel: dev.label,
      ts: Date.now()
    });
    throw new Error('كلمة المرور غير صحيحة.');
  }

  await enforceMandatoryTOTP(username, user, dev.label);
  await completeUserLogin(username, user, dev, null);
}

async function completeUserLogin(username, user, dev, googleUidHash = null) {
  const existingDevices = user.devices || {};
  const isKnown = Boolean(existingDevices[dev.deviceId] && !existingDevices[dev.deviceId].killCommand);
  const now = Date.now();

  await Promise.all([
    set(ref(db, `users/${username}/devices/${dev.deviceId}`), {
      label: dev.label,
      publicKey: dev.publicKey,
      addedAt: existingDevices[dev.deviceId]?.addedAt || now,
      lastSeen: now,
      killCommand: false
    }),
    set(ref(db, `publicKeys/${username}/${dev.deviceId}`), {
      pk: dev.publicKey,
      ts: now
    })
  ]);

  if (!isKnown && Object.keys(existingDevices).length > 0) {
    await push(ref(db, `alerts/${username}`), {
      type: 'new_device_login',
      deviceLabel: dev.label,
      ts: now
    });
  }

  state.session = {
    username,
    name: user.name || username,
    bio: user.bio || '',
    avatar: user.avatar || '',
    totpEnabled: Boolean(user.totpEnabled),
    totpSecret: user.totpSecret || null,
    googleLinked: Boolean(user.googleLinked),
    googleUidHash: googleUidHash || state.session?.googleUidHash || null
  };
  saveJSON(STORE.SESSION, state.session);
  localStorage.setItem(STORE.LAST_USER, username);
  await openAppShellInstant();
  connectRealtimeInBackground();
}

async function handleGoogleAuth() {
  if (!isDomainAuthorized()) return toast('هذا النطاق غير معتمد.', 'error');

  $('btn-google-auth').disabled = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const uidHash = await CryptoKit.sha256Hex(`google-link:${result.user.uid}`);
    await signInAnonymously(auth);
    state.fbReady = true;

    const idxSnap = await get(ref(db, `recoveryIndex/${uidHash}`));
    const idx = idxSnap.val();
    const mappedUser = idx ? (idx.username || idx.barqId) : null;

    if (mappedUser) {
      const userSnap = await get(ref(db, `users/${mappedUser}`));
      const user = userSnap.val();
      if (!user || user.burned || user.banned) throw new Error('الحساب المرتبط غير متاح حالياً.');

      const dev = await ensureLocalDevice();
      await enforceMandatoryTOTP(mappedUser, user, dev.label);
      await completeUserLogin(mappedUser, user, dev, uidHash);
      toast(`مرحباً بعودتك @${mappedUser}`, 'success');
    } else {
      const autoUsername = await generateAvailableUsername();
      const randomPass = CryptoKit.generateTOTPSecret();
      $('auth-name').value = 'عضو بارق';
      await registerIdentity(randomPass, uidHash, autoUsername);
    }
  } catch (err) {
    if (err.code === 'auth/operation-not-allowed') {
      toast('فعّل مزوّد Google في Firebase Authentication أولاً.', 'warning', 6000);
    } else if (err.code !== 'auth/popup-closed-by-user') {
      toast(err.message || 'تعذر الدخول عبر Google.', 'error');
    }
  } finally {
    $('btn-google-auth').disabled = false;
  }
}

/* ---------------------------------------------------------
   9. الإقلاع الخاطف مع شاشة «جاري تأمين الاتصال...»
   --------------------------------------------------------- */
async function openAppShellInstant() {
  await ensureLocalDevice();

  const pins = loadJSON(STORE.PINS, {});
  if (pins.surfacePinHash) {
    $('boot-screen').classList.add('hidden');
    const entered = await promptInputModal({
      title: 'قفل BarqChat',
      desc: 'أدخل رمز القفل للمتابعة:',
      isPassword: true
    });
    const hash = entered ? await CryptoKit.hashSecret(entered, 'surface-pin') : '';
    if (hash !== pins.surfacePinHash) {
      toast('الرمز غير صحيح.', 'error');
      return false;
    }
  }

  loadLocalData();
  applyPrivacyPrefsToUI();

  const { username, name, bio, avatar } = state.session;
  $('boot-screen').classList.add('hidden');
  $('auth-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');

  $('my-username-display').textContent = `@${username}`;
  $('settings-name-input').value = name || '';
  $('settings-bio-input').value = bio || '';
  updateAvatarUI($('settings-avatar-img'), $('settings-avatar-fallback'), avatar, name);
  refreshTotpUI();
  $('google-link-status').textContent = state.session.googleLinked
    ? 'مرتبط بنجاح للاستعادة'
    : 'غير مرتبط (اختياري)';

  if (!state.callEngine) initVoiceCallEngine();
  setAppMode('surface');
  switchMainView('chats');
  renderContactsList();
  renderSavedContactsList();
  renderCallsList();
  refreshIcons();
  return true;
}

async function ensureFirebaseAuth() {
  if (state.fbReady && auth.currentUser) return;
  await signInAnonymously(auth);
  state.fbReady = true;
}

function registerPresenceHeartbeat() {
  if (!state.fbReady || !state.session || !state.device) return;
  const { username, name } = state.session;
  const { deviceId, label, publicKey } = state.device;
  const presRef = ref(db, `presence/${username}/${deviceId}`);

  if (state.prefs.showPresence) {
    set(presRef, { online: true, lastSeen: Date.now(), publicKey, label }).catch(() => {});
    onDisconnect(presRef).remove();
    update(ref(db, `activity/${username}`), { lastActive: Date.now(), name }).catch(() => {});
  } else {
    remove(presRef).catch(() => {});
  }
}

async function flushOutboxQueue() {
  if (!state.fbReady || !state.session || state.outbox.length === 0) return;
  const pending = [...state.outbox];
  state.outbox = [];
  saveJSON(STORE.OUTBOX, []);

  for (const item of pending) {
    try {
      await sendEncryptedToUser(item.target, item.packet);
      const mode = item.packet.vault ? 'vault' : 'surface';
      const key = item.packet.groupId || item.packet.squadId || item.target;
      const chat = state.chats[mode][key];
      const msg = chat?.messages?.find((m) => m.msgId === item.packet.msgId);
      if (msg && msg.status === 'queued') {
        msg.status = 'sent';
        persistChats(mode);
      }
    } catch (_) {
      state.outbox.push(item);
    }
  }
  saveJSON(STORE.OUTBOX, state.outbox);
  if (state.activeChatKey) renderMessages(false);
  renderContactsList();
}

async function connectRealtimeInBackground() {
  try {
    await ensureFirebaseAuth();

    onValue(ref(db, '.info/connected'), (snap) => {
      state.fbConnected = Boolean(snap.val());
      if (state.fbConnected && state.session) {
        registerPresenceHeartbeat();
        publishMyPublicKey();
        flushOutboxQueue();
      }
    });

    subscribeGlobalConfig();

    if (!state.session) return;
    const { username } = state.session;
    const dev = await ensureLocalDevice();

    startRealtimeListeners();
    publishMyPublicKey();
    watchAllTrustedContactsPresence();
    flushOutboxQueue();

    const [devSnap, bannedSnap] = await Promise.all([
      get(ref(db, `users/${username}/devices/${dev.deviceId}`)),
      get(ref(db, `users/${username}/banned`))
    ]);

    if (devSnap.exists() && devSnap.val().killCommand) {
      return executeSelfDestruct('تم إعدام هذا الجهاز عن بُعد.');
    }
    if (bannedSnap.val() === true) {
      return executeSelfDestruct('تم إيقاف هذا الحساب من الإدارة.');
    }

    await set(ref(db, `users/${username}/devices/${dev.deviceId}`), {
      label: dev.label,
      publicKey: dev.publicKey,
      addedAt: devSnap.val()?.addedAt || Date.now(),
      lastSeen: Date.now(),
      killCommand: false
    });

    pullTrustedContactsFromCloud(false);
    renderSettingsDevices();

    if (state.pendingChatParam) {
      const target = state.pendingChatParam;
      state.pendingChatParam = null;
      startChatWithUsername(target);
    }
  } catch (err) {
    console.warn('[Background Sync]', err);
  }
}

function updateAvatarUI(imgEl, fallbackEl, avatarData, name) {
  if (avatarData) {
    imgEl.src = avatarData;
    imgEl.classList.remove('hidden');
    fallbackEl.classList.add('hidden');
  } else {
    imgEl.classList.add('hidden');
    fallbackEl.classList.remove('hidden');
    fallbackEl.textContent = (name || 'ب').trim().charAt(0) || 'ب';
  }
}

function startRealtimeListeners() {
  state.unsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.unsubscribers = [];

  const { username } = state.session;
  const { deviceId } = state.device;

  registerPresenceHeartbeat();

  const u1 = onValue(ref(db, `users/${username}/devices/${deviceId}/killCommand`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم تصفير هذا الجهاز عن بُعد.');
  });
  const u2 = onValue(ref(db, `users/${username}/banned`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم إيقاف هذا الحساب من الإدارة.');
  });

  const u3 = onChildAdded(ref(db, `mailbox/${username}/${deviceId}`), async (snap) => {
    const envelope = snap.val();
    await remove(snap.ref);
    if (!envelope || !envelope.enc) return;
    try {
      const plainJson = await CryptoKit.decryptPayload(state.device.privateKey, envelope.enc);
      const packet = JSON.parse(plainJson);
      const sender = packet.fromUsername || (envelope.fromBarqId !== 'sealed' ? envelope.fromBarqId : null);
      if (sender) await handleIncomingPacket(sender, packet);
    } catch (err) {
      console.warn('[Relay]', err);
    }
  });

  const u4 = onChildAdded(ref(db, `signals/${username}/${deviceId}`), async (snap) => {
    const sig = snap.val();
    await remove(snap.ref);
    if (!sig) return;
    if (sig.type === 'call_offer' && sig.ts && (Date.now() - sig.ts > 45000)) return;
    handleIncomingCallSignal(sig);
  });

  const u5 = onChildAdded(ref(db, `alerts/${username}`), async (snap) => {
    const alert = snap.val();
    await remove(snap.ref);
    if (!alert || !state.prefs.intrusionAlerts) return;
    if (alert.type === 'wrong_password' || alert.type === 'failed_2fa') {
      toast(`إنذار أمني: محاولة دخول فاشلة من (${alert.deviceLabel})`, 'error', 8000);
    } else if (alert.type === 'new_device_login') {
      toast(`دخول جديد بحسابك من (${alert.deviceLabel})`, 'warning', 8000);
      renderSettingsDevices();
    } else if (alert.type === 'wrong_pin') {
      toast(`إدخال رمز سري خاطئ على (${alert.deviceLabel})`, 'error', 7000);
    }
  });

  const u6 = onChildAdded(ref(db, `userNotices/${username}`), async (snap) => {
    const notice = snap.val();
    await remove(snap.ref);
    if (!notice || !notice.text) return;
    $('admin-broadcast-text').textContent = `إشعار خاص: ${notice.text}`;
    $('admin-broadcast-bar').classList.remove('hidden');
    toast(`إشعار من الإدارة: ${notice.text}`, 'warning', 7000);
  });

  state.unsubscribers.push(u1, u2, u3, u4, u5, u6);
}

/* ---------------------------------------------------------
   10. محرك المكالمات وواجهة الفيديو الاحترافية (HUD + PiP + Screen Share)
   --------------------------------------------------------- */
async function getCallTargetDevicesFast(targetUsername, forceRefresh = false) {
  const cached = state.callTargetCache[targetUsername];
  if (!forceRefresh && cached && cached.deviceIds.length > 0 && (Date.now() - cached.fetchedAt < 90000)) {
    return cached.deviceIds;
  }

  const keys = await getTargetDeviceKeysFast(targetUsername, forceRefresh);
  const deviceIds = keys.map((k) => k.deviceId);
  if (deviceIds.length > 0) {
    state.callTargetCache[targetUsername] = { deviceIds, fetchedAt: Date.now() };
  }
  return deviceIds;
}

async function sendCallSignalToUser(targetUsername, sig) {
  await ensureFirebaseAuth();
  const isInitial = sig.type === 'call_offer' || sig.type === 'call_mesh_offer';
  const deviceIds = await getCallTargetDevicesFast(targetUsername, isInitial);

  if (deviceIds.length === 0) {
    throw new Error('لم يتم العثور على أجهزة نشطة لهذا المستخدم.');
  }

  const payload = {
    ...sig,
    fromUsername: state.session.username,
    fromName: state.session.name,
    fromAvatar: state.session.avatar || '',
    ts: Date.now()
  };

  await Promise.all(
    deviceIds.map((devId) =>
      push(ref(db, `signals/${targetUsername}/${devId}`), payload)
    )
  );
}

// بث حالة الميكروفون أو الكاميرا لجميع أطراف المكالمة لإظهار تنبيه لطيف لهم
function broadcastLocalCallState() {
  if (!state.callEngine || !state.callEngine.isActive()) return;
  const muted = Boolean(state.callEngine.muted);
  const videoOn = Boolean(state.callEngine.videoEnabled || state.callUI.screenStream);
  for (const peerId of state.callEngine.peers.keys()) {
    sendCallSignalToUser(peerId, {
      type: 'call_peer_state',
      callId: state.callEngine.callId,
      muted,
      videoOn
    }).catch(() => {});
  }
}

function renderPeerStatePill() {
  const pill = $('call-peer-state-pill');
  if (!pill) return;
  const alerts = [];
  for (const [peerId, st] of Object.entries(state.callUI.peerStates)) {
    const pName = st.name || peerId;
    if (st.muted) alerts.push(`كتم ${pName} الميكروفون`);
    else if (st.videoOn === false && state.callEngine?.videoEnabled) alerts.push(`أغلق ${pName} الكاميرا`);
  }
  if (alerts.length > 0) {
    pill.textContent = alerts.join(' • ');
    pill.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
  }
}

// مزامنة وضع الفيديو الكامل (إخفاء بطاقة الصوت من المنتصف وإظهار نافذة PiP القابلة للسحب)
function syncProVideoLayout() {
  const overlay = $('voice-call-overlay');
  const stage = $('call-video-stage');
  const remoteGrid = $('remote-videos-grid');
  const pipWrap = $('local-pip-wrap');
  const localVid = $('local-call-video');
  const fitBtn = $('btn-call-fit-toggle');
  if (!overlay) return;

  const hasLocalVideo = Boolean(state.callEngine?.videoEnabled || state.callUI.screenStream);
  const hasRemoteVideo = Boolean(remoteGrid && remoteGrid.querySelector('video'));
  const isVideoMode = hasLocalVideo || hasRemoteVideo;

  overlay.classList.toggle('video-mode', isVideoMode);
  if (stage) stage.classList.toggle('hidden', !isVideoMode);
  if (pipWrap) pipWrap.classList.toggle('hidden', !hasLocalVideo);
  if (fitBtn) fitBtn.classList.toggle('hidden', !hasRemoteVideo);

  if (localVid) {
    const shouldMirror = Boolean(state.callEngine?.videoEnabled && !state.callUI.screenStream && state.callEngine?.facingMode === 'user');
    localVid.classList.toggle('mirrored', shouldMirror);
    localVid.classList.toggle('hidden', !hasLocalVideo);
  }

  $('btn-pip-flip').classList.toggle('hidden', Boolean(state.callUI.screenStream));

  if (isVideoMode && !state.callUI.minimized && state.callEngine?.isActive()) {
    scheduleAutoHideHud();
  } else {
    clearTimeout(state.callUI.hudTimer);
    overlay.classList.remove('hud-hidden');
  }
}

function scheduleAutoHideHud() {
  clearTimeout(state.callUI.hudTimer);
  const overlay = $('voice-call-overlay');
  if (!overlay || !overlay.classList.contains('video-mode') || state.callUI.minimized || state.incomingCallOffer) {
    return;
  }
  state.callUI.hudTimer = setTimeout(() => {
    if (overlay.classList.contains('video-mode') && !state.callUI.minimized && state.callEngine?.isActive()) {
      overlay.classList.add('hud-hidden');
    }
  }, 4000);
}

function showCallHudTemporarily() {
  const overlay = $('voice-call-overlay');
  if (!overlay) return;
  overlay.classList.remove('hud-hidden');
  scheduleAutoHideHud();
}

function setCallMinimized(minimize) {
  const overlay = $('voice-call-overlay');
  const miniBar = $('call-mini-controls');
  if (!overlay || !miniBar) return;

  state.callUI.minimized = Boolean(minimize);
  overlay.classList.toggle('minimized', state.callUI.minimized);
  miniBar.classList.toggle('hidden', !state.callUI.minimized);

  if (state.callUI.minimized) {
    clearTimeout(state.callUI.hudTimer);
    overlay.classList.remove('hud-hidden');
  } else {
    showCallHudTemporarily();
  }
  refreshIcons();
}

// سحب نافذة كاميرتك (PiP) بإصبعك مع انجذاب مغناطيسي لأقرب زاوية من زوايا الشاشة الأربع
function setupDraggableLocalPip() {
  const pip = $('local-pip-wrap');
  if (!pip) return;

  let dragging = false;
  let offsetX = 0;
  let offsetY = 0;

  const snapToCorner = () => {
    const rect = pip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const marginX = 14;
    const topSafe = 74;
    const bottomSafe = 112;

    const targetLeft = (rect.left + rect.width / 2 < vw / 2)
      ? marginX
      : Math.max(marginX, vw - rect.width - marginX);

    const targetTop = (rect.top + rect.height / 2 < vh / 2)
      ? topSafe
      : Math.max(topSafe, vh - rect.height - bottomSafe);

    pip.classList.add('snapping');
    pip.style.left = `${targetLeft}px`;
    pip.style.top = `${targetTop}px`;
    pip.style.right = 'auto';
    pip.style.bottom = 'auto';
    setTimeout(() => pip.classList.remove('snapping'), 320);
  };

  pip.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    pip.setPointerCapture(e.pointerId);
    const rect = pip.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    pip.classList.remove('snapping');
    pip.classList.add('dragging');
  });

  pip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = pip.offsetWidth;
    const h = pip.offsetHeight;
    const x = Math.min(Math.max(8, e.clientX - offsetX), vw - w - 8);
    const y = Math.min(Math.max(14, e.clientY - offsetY), vh - h - 14);
    pip.style.left = `${x}px`;
    pip.style.top = `${y}px`;
    pip.style.right = 'auto';
    pip.style.bottom = 'auto';
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    pip.classList.remove('dragging');
    snapToCorner();
  };

  pip.addEventListener('pointerup', endDrag);
  pip.addEventListener('pointercancel', endDrag);
}

// مشاركة الشاشة الحية أثناء المكالمة
async function stopScreenShare(restoreCamera = true) {
  const sStream = state.callUI.screenStream;
  if (!sStream) return;

  sStream.getTracks().forEach((t) => {
    t.onended = null;
    t.stop();
  });
  state.callUI.screenStream = null;
  $('btn-call-screen-share').classList.remove('sharing');

  if (!state.callEngine || !state.callEngine.isActive()) {
    syncProVideoLayout();
    return;
  }

  if (restoreCamera && state.callUI.wasCamBeforeShare && state.callEngine.localVideoStream) {
    const camTrack = state.callEngine.localVideoStream.getVideoTracks()[0];
    if (camTrack && camTrack.readyState === 'live') {
      $('local-call-video').srcObject = state.callEngine.localVideoStream;
      for (const entry of state.callEngine.peers.values()) {
        const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
        if (sender) await sender.replaceTrack(camTrack).catch(() => {});
      }
      state.callUI.wasCamBeforeShare = false;
      syncProVideoLayout();
      return;
    }
  }

  state.callUI.wasCamBeforeShare = false;
  if (!state.callEngine.videoEnabled) {
    $('local-call-video').srcObject = null;
    for (const [peerId, entry] of state.callEngine.peers.entries()) {
      entry.pc.getSenders().forEach((sender) => {
        if (sender.track && sender.track.kind === 'video') {
          try { entry.pc.removeTrack(sender); } catch (_) {}
        }
      });
      sendCallSignalToUser(peerId, { type: 'call_video_off', callId: state.callEngine.callId }).catch(() => {});
    }
  }
  broadcastLocalCallState();
  syncProVideoLayout();
}

async function toggleScreenShare() {
  if (!state.callEngine || !state.callEngine.isActive()) return;

  if (state.callUI.screenStream) {
    await stopScreenShare(true);
    toast('تم إيقاف مشاركة الشاشة.', 'info');
    return;
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
    return toast('متصفح هذا الجهاز لا يدعم مشاركة الشاشة حالياً.', 'warning', 4500);
  }

  try {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 24 } },
      audio: false
    });
    const screenTrack = screenStream.getVideoTracks()[0];
    if (!screenTrack) return;

    state.callUI.screenStream = screenStream;
    state.callUI.wasCamBeforeShare = Boolean(state.callEngine.videoEnabled);
    $('btn-call-screen-share').classList.add('sharing');
    $('local-call-video').srcObject = screenStream;
    $('local-call-video').play().catch(() => {});

    for (const [peerId, entry] of state.callEngine.peers.entries()) {
      const existingSender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (existingSender) {
        await existingSender.replaceTrack(screenTrack);
      } else {
        entry.pc.addTrack(screenTrack, screenStream);
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        await sendCallSignalToUser(peerId, {
          type: 'call_renegotiate',
          callId: state.callEngine.callId,
          sdp: offer.sdp
        });
      }
    }

    screenTrack.onended = () => {
      stopScreenShare(true);
    };

    broadcastLocalCallState();
    syncProVideoLayout();
    toast('تم بدء مشاركة الشاشة مع الطرف الآخر.', 'success');
  } catch (err) {
    if (err.name !== 'NotAllowedError') {
      toast('تعذر بدء مشاركة الشاشة.', 'error');
    }
  }
}

function initVoiceCallEngine() {
  state.callEngine = new VoiceCallEngine({
    audioContainer: $('remote-audio-container'),
    videoStageEl: $('call-video-stage'),
    remoteVideosGrid: $('remote-videos-grid'),
    localVideoEl: $('local-call-video'),
    sendSignal: sendCallSignalToUser,
    onStateChange: (callState) => {
      let statusLabel = 'جاري الاتصال...';
      if (callState === 'calling') {
        statusLabel = 'جاري الرنين...';
        SoundKit.startRingtone('outgoing');
      } else if (callState === 'connecting') {
        statusLabel = 'جاري تأمين القناة...';
        SoundKit.stopRingtone();
      } else if (callState === 'connected') {
        SoundKit.stopRingtone();
        const total = state.callEngine.peers.size + 1;
        statusLabel = total === 3 ? 'مكالمة ثلاثية مشفرة' : 'مكالمة مشفرة نشطة';
        $('call-timer-text').classList.remove('hidden');
      }
      $('call-status-text').textContent = statusLabel;
      $('call-hud-sub').textContent = statusLabel;
      updateCallControlsUI();
      syncProVideoLayout();
    },
    onParticipantsChange: (participants) => {
      renderCallParticipants(participants);
      updateCallControlsUI();
      syncProVideoLayout();
    },
    onVideoStateChange: (enabled) => {
      $('btn-call-toggle-video').classList.toggle('active', enabled);
      $('btn-call-toggle-video').innerHTML = enabled ? '<i data-lucide="video"></i>' : '<i data-lucide="video-off"></i>';
      $('btn-call-flip-cam').classList.toggle('hidden', !enabled);
      broadcastLocalCallState();
      syncProVideoLayout();
      refreshIcons();
    },
    onTimerTick: (sec) => {
      const formatted = formatDuration(sec);
      $('call-timer-text').textContent = formatted;
      $('call-hud-sub').textContent = formatted;
      $('call-mini-timer').textContent = formatted;
    },
    onEnded: ({ peerId, duration, direction, reason }) => {
      SoundKit.stopRingtone();
      clearTimeout(state.callUI.hudTimer);
      if (state.callUI.screenStream) stopScreenShare(false);
      state.callUI.peerStates = {};
      renderPeerStatePill();
      setCallMinimized(false);

      const overlay = $('voice-call-overlay');
      overlay.classList.add('hidden');
      overlay.classList.remove('video-mode', 'hud-hidden', 'fit-contain', 'minimized');
      $('local-pip-wrap').classList.add('hidden');
      $('call-timer-text').classList.add('hidden');
      $('call-timer-text').textContent = '00:00';
      $('call-mini-timer').textContent = '00:00';
      closeModal('add-call-peer-modal');
      state.incomingCallOffer = null;

      const peerInfo = state.chats.surface[peerId] || state.chats.vault[peerId];
      recordCallLog({
        peerId,
        name: peerInfo?.alias || peerInfo?.name || peerId,
        avatar: peerInfo?.avatar || '',
        direction: direction || 'out',
        status: duration > 0 ? 'answered' : (reason === 'rejected' ? 'rejected' : 'missed'),
        duration,
        ts: Date.now()
      });

      if (reason === 'rejected') toast('تم رفض المكالمة.', 'info');
      else if (reason === 'no_answer') toast('لم يرد الطرف الآخر على المكالمة.', 'info');
      else if (duration > 0) toast(`انتهت المكالمة (${formatDuration(duration)})`, 'info');
    }
  });

  // مراقبة وصول أو اختفاء فيديو الطرف الآخر لتبديل الشاشة تلقائياً لوضع الفيديو الكامل
  const remoteGrid = $('remote-videos-grid');
  if (remoteGrid && typeof MutationObserver !== 'undefined') {
    const obs = new MutationObserver(() => syncProVideoLayout());
    obs.observe(remoteGrid, { childList: true });
  }

  setupDraggableLocalPip();
}

function updateCallControlsUI() {
  const canAdd = Boolean(state.callEngine && state.callEngine.canAddParticipant());
  $('btn-call-add-third').classList.toggle('hidden', !canAdd);
  const count = state.callEngine ? state.callEngine.peers.size + 1 : 2;
  $('call-mode-label').textContent = count >= 3
    ? 'مكالمة ثلاثية مشفرة (3/3)'
    : 'مكالمة مشفرة — مستمرة في الخلفية';
}

function renderCallParticipants(participants) {
  const row = $('call-participants-row');
  row.innerHTML = '';
  const names = [];

  for (const p of participants) {
    names.push(p.name || p.id);
    const pill = document.createElement('div');
    pill.className = 'call-participant-pill';

    const av = document.createElement('div');
    av.className = 'hero-avatar';
    if (p.avatar) {
      const img = document.createElement('img');
      img.src = p.avatar;
      av.appendChild(img);
    } else {
      av.textContent = (p.name || p.id || 'ب').charAt(0);
    }

    const label = document.createElement('small');
    label.textContent = p.connected ? `${p.name} (متصل)` : `${p.name}...`;
    pill.append(av, label);
    row.appendChild(pill);
  }

  const joinedNames = names.join(' و ') || 'مكالمة';
  $('call-peer-name').textContent = joinedNames;
  $('call-hud-name').textContent = joinedNames;
  $('call-mini-label').textContent = joinedNames;
}

async function startVoiceOrVideoCall(peerUsername, { withVideo = false } = {}) {
  const peerId = normalizeUsername(peerUsername);
  if (!peerId || peerId === state.session.username) return;
  if (state.callEngine.isActive()) return toast('هناك مكالمة جارية بالفعل.', 'warning');

  SoundKit.unlock();
  SoundKit.haptic(25);
  const chat = getCurrentChats()[peerId] || state.chats.surface[peerId] || state.chats.vault[peerId];
  const meta = { name: chat?.alias || chat?.name || peerId, avatar: chat?.avatar || '' };

  showCallOverlay({ participants: [{ id: peerId, ...meta, connected: false }], incoming: false, withVideo });
  const callId = `CALL-${Date.now()}`;

  try {
    await state.callEngine.startOutgoingCall(peerId, callId, meta, { withVideo });
    syncProVideoLayout();
  } catch (err) {
    SoundKit.stopRingtone();
    $('voice-call-overlay').classList.add('hidden');
    toast(err.message || 'تعذر بدء المكالمة — تأكد من السماح بالميكروفون.', 'error', 5000);
  }
}

async function inviteThirdParticipantToCall(rawUsername) {
  const thirdId = normalizeUsername(rawUsername);
  if (!thirdId || thirdId === state.session.username) return toast('أدخل اسم مستخدم صحيحاً.', 'warning');
  if (!state.callEngine.canAddParticipant()) return toast('الحد الأقصى للمكالمة 3 أشخاص فقط.', 'warning');

  try {
    const uSnap = await get(ref(db, `users/${thirdId}/name`));
    if (!uSnap.exists()) return toast('اسم المستخدم غير موجود.', 'error');
    const localChat = state.chats.surface[thirdId] || state.chats.vault[thirdId];
    const meta = { name: localChat?.alias || localChat?.name || uSnap.val() || thirdId, avatar: localChat?.avatar || '' };

    await state.callEngine.addParticipant(thirdId, meta);
    closeModal('add-call-peer-modal');
    toast(`جاري الاتصال بـ ${meta.name} لإضافته للمكالمة...`, 'success');
  } catch (err) {
    toast(err.message || 'تعذر إضافة المشارك الثالث.', 'error');
  }
}

function handleIncomingCallSignal(sig) {
  const fromId = sig.fromUsername;
  if (!fromId || state.blockedIds.includes(fromId)) return;

  // إشعار حالة الميكروفون أو الكاميرا من الطرف الآخر
  if (sig.type === 'call_peer_state') {
    if (state.callEngine?.isActive() && sig.callId === state.callEngine.callId) {
      state.callUI.peerStates[fromId] = {
        name: sig.fromName || fromId,
        muted: Boolean(sig.muted),
        videoOn: sig.videoOn
      };
      renderPeerStatePill();
    }
    return;
  }

  if (sig.type === 'call_offer') {
    if (state.callEngine.isActive() || state.incomingCallOffer) {
      sendCallSignalToUser(fromId, { type: 'call_reject', callId: sig.callId }).catch(() => {});
      return;
    }

    state.incomingCallOffer = {
      peerId: fromId,
      peerName: sig.fromName || fromId,
      peerAvatar: sig.fromAvatar || '',
      callId: sig.callId,
      sdp: sig.sdp,
      withVideo: Boolean(sig.withVideo),
      existingPeers: sig.existingPeers || [],
      iceQueue: []
    };

    const previewPeers = [
      { id: fromId, name: state.incomingCallOffer.peerName, avatar: state.incomingCallOffer.peerAvatar, connected: false },
      ...(state.incomingCallOffer.existingPeers || []).map((p) => ({ ...p, connected: true }))
    ];

    showCallOverlay({ participants: previewPeers, incoming: true, withVideo: Boolean(sig.withVideo) });
    SoundKit.startRingtone('incoming');
    sendExternalNotification(
      sig.withVideo ? 'مكالمة فيديو واردة' : 'مكالمة صوتية واردة',
      `${state.incomingCallOffer.peerName} يتصل بك عبر BarqChat`,
      fromId
    );
    return;
  }

  if ((sig.type === 'call_ice' || sig.type === 'call_ice_batch') && state.incomingCallOffer && !state.callEngine.isActive()) {
    if (sig.callId === state.incomingCallOffer.callId) {
      state.incomingCallOffer.iceQueue.push(sig);
    }
    return;
  }

  if ((sig.type === 'call_hangup' || sig.type === 'call_reject') && state.incomingCallOffer && !state.callEngine.isActive()) {
    SoundKit.stopRingtone();
    $('voice-call-overlay').classList.add('hidden');
    recordCallLog({
      peerId: state.incomingCallOffer.peerId,
      name: state.incomingCallOffer.peerName,
      avatar: state.incomingCallOffer.peerAvatar,
      direction: 'in',
      status: 'missed',
      duration: 0,
      ts: Date.now()
    });
    state.missedCallsCount++;
    updateNavBadges();
    state.incomingCallOffer = null;
    return;
  }

  state.callEngine.handleSignal(sig);
}

function showCallOverlay({ participants, incoming, withVideo = false }) {
  state.callUI.peerStates = {};
  renderPeerStatePill();
  setCallMinimized(false);

  const overlay = $('voice-call-overlay');
  overlay.classList.remove('hud-hidden', 'fit-contain');
  state.callUI.fitContain = false;

  renderCallParticipants(participants);
  const statusText = incoming
    ? (withVideo ? 'مكالمة فيديو واردة...' : 'مكالمة صوتية واردة...')
    : 'جاري الاتصال...';
  $('call-status-text').textContent = statusText;
  $('call-hud-sub').textContent = statusText;
  $('call-timer-text').classList.add('hidden');
  $('call-incoming-actions').classList.toggle('hidden', !incoming);
  $('call-active-actions').classList.toggle('hidden', incoming);
  $('btn-call-mute').classList.remove('active');
  $('btn-call-mute').innerHTML = '<i data-lucide="mic"></i>';
  $('btn-call-speaker').classList.add('active');
  $('btn-call-speaker').innerHTML = '<i data-lucide="volume-2"></i>';
  $('btn-call-screen-share').classList.remove('sharing');
  $('btn-call-toggle-video').classList.toggle('active', withVideo);
  $('btn-call-toggle-video').innerHTML = withVideo ? '<i data-lucide="video"></i>' : '<i data-lucide="video-off"></i>';
  $('btn-call-flip-cam').classList.toggle('hidden', !withVideo);
  updateCallControlsUI();
  overlay.classList.remove('hidden');
  syncProVideoLayout();
  refreshIcons();
}

function recordCallLog(entry) {
  state.callsLog.unshift(entry);
  state.callsLog = state.callsLog.slice(0, 60);
  saveJSON(STORE.CALLS, state.callsLog);
  renderCallsList();
}

function renderCallsList() {
  const list = $('calls-list');
  list.innerHTML = '';

  if (state.callsLog.length === 0) {
    list.innerHTML = `<div class="empty-clean glass-card"><i data-lucide="phone"></i><strong>لا توجد مكالمات بعد</strong><small>اتصل صوتياً أو بالفيديو من أي محادثة أو من تبويب جهات اتصالي</small></div>`;
    refreshIcons();
    return;
  }

  for (const call of state.callsLog) {
    const card = document.createElement('div');
    card.className = 'glass-chat-card';
    card.onclick = () => startVoiceOrVideoCall(call.peerId);

    const av = document.createElement('div');
    av.className = 'avatar-circle';
    if (call.avatar) {
      const img = document.createElement('img');
      img.src = call.avatar;
      av.appendChild(img);
    } else {
      av.textContent = (call.name || 'ب').charAt(0);
    }

    const body = document.createElement('div');
    body.className = 'row-content';
    const top = document.createElement('div');
    top.className = 'row-top';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = call.name;
    const time = document.createElement('span');
    time.className = 'row-time';
    time.textContent = formatTime(call.ts);
    top.append(title, time);

    const sub = document.createElement('div');
    sub.className = 'row-snippet';
    const isMissed = call.status === 'missed' || call.status === 'rejected';
    const label = isMissed ? 'مكالمة فائتة'
      : call.direction === 'in' ? `واردة • ${formatDuration(call.duration)}`
      : `صادرة • ${formatDuration(call.duration)}`;
    sub.innerHTML = `<span class="call-dir-icon ${isMissed ? 'missed' : call.direction}">${label}</span>`;
    body.append(top, sub);

    const callBtn = document.createElement('button');
    callBtn.className = 'btn-icon-sm';
    callBtn.innerHTML = '<i data-lucide="phone"></i>';
    callBtn.onclick = (e) => { e.stopPropagation(); startVoiceOrVideoCall(call.peerId); };

    card.append(av, body, callBtn);
    list.appendChild(card);
  }
  refreshIcons();
}

/* ---------------------------------------------------------
   11. الإرسال الفوري المضغوط (Zero-Fetch Send + deflate-raw)
   --------------------------------------------------------- */
async function sendEncryptedToUser(targetUsername, packet) {
  await ensureFirebaseAuth();
  const deviceEntries = await getTargetDeviceKeysFast(targetUsername, false);
  if (!deviceEntries || deviceEntries.length === 0) {
    throw new Error(`المستخدم @${targetUsername} غير متاح حالياً.`);
  }

  const sealedPacket = { ...packet, fromUsername: state.session.username };
  const envelopeFrom = state.prefs.sealedSender ? 'sealed' : state.session.username;
  const plain = JSON.stringify(sealedPacket);

  const encryptedList = await CryptoKit.encryptPayloadMulti(deviceEntries, plain);
  if (encryptedList.length === 0) throw new Error('تعذر تشفير الرسالة.');

  const now = Date.now();
  await Promise.all(
    encryptedList.map(({ deviceId, enc }) =>
      push(ref(db, `mailbox/${targetUsername}/${deviceId}`), {
        fromBarqId: envelopeFrom,
        enc,
        ts: now
      })
    )
  );
}

async function dispatchPacketWithOutbox(targetUsername, packet) {
  try {
    await sendEncryptedToUser(targetUsername, packet);
    return 'sent';
  } catch (_) {
    state.outbox.push({ target: targetUsername, packet });
    saveJSON(STORE.OUTBOX, state.outbox);
    return 'queued';
  }
}

async function handleIncomingPacket(fromUsername, packet) {
  if (state.blockedIds.includes(fromUsername)) return;

  const mode = packet.vault ? 'vault' : 'surface';
  const chatKey = packet.groupId || packet.squadId || fromUsername;

  if (packet.type === 'receipt') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    let changed = false;
    for (const m of chat.messages) {
      if (m.direction === 'outgoing' && (packet.msgIds || []).includes(m.msgId)) {
        if (packet.status === 'read' || m.status !== 'read') {
          m.status = packet.status;
          changed = true;
        }
      }
    }
    if (changed) {
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages(false);
      if (state.appMode === mode) renderContactsList();
    }
    return;
  }

  if (packet.type === 'react') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    const msg = chat.messages.find((m) => m.msgId === packet.msgId);
    if (msg) {
      msg.reactions = msg.reactions || {};
      if (packet.emoji) msg.reactions[fromUsername] = packet.emoji;
      else delete msg.reactions[fromUsername];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages(false);
    }
    return;
  }

  if (packet.type === 'edit_msg') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    const msg = chat.messages.find((m) => m.msgId === packet.msgId);
    if (msg) {
      msg.text = packet.text;
      msg.edited = true;
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages(false);
      if (state.appMode === mode) renderContactsList();
    }
    return;
  }

  if (packet.type === 'delete_msg') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    const msg = chat.messages.find((m) => m.msgId === packet.msgId);
    if (msg) {
      msg.deleted = true;
      msg.text = '';
      msg.mediaData = null;
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages(false);
      if (state.appMode === mode) renderContactsList();
    }
    return;
  }

  if (packet.type === 'command') {
    handleIncomingCommand(fromUsername, packet.command, packet.payload || {});
    return;
  }

  const isKnown = Boolean(state.chats[mode][chatKey]);
  const isMulti = Boolean(packet.groupId || packet.squadId);
  const chat = ensureChatEntry(mode, chatKey, {
    name: packet.groupName || packet.squadName || packet.senderName || fromUsername,
    avatar: isMulti ? '' : (packet.senderAvatar || ''),
    bio: isMulti ? '' : (packet.senderBio || ''),
    isGroup: Boolean(packet.groupId),
    isSquad: Boolean(packet.squadId),
    members: packet.groupMembers || packet.squadMembers || [],
    admins: packet.groupAdmins || (packet.groupAdmin ? [packet.groupAdmin] : []),
    leader: packet.squadLeader || null,
    pendingApproval: !isKnown && !isMulti
  });

  if (!isMulti && packet.senderAvatar) chat.avatar = packet.senderAvatar;
  if (!isMulti && packet.senderBio !== undefined) chat.bio = packet.senderBio;
  if (!isMulti) subscribeToSinglePeerPresence(fromUsername);
  if (chat.messages.some((m) => m.msgId === packet.msgId)) return;

  const expiresAt = chat.disappearMs ? Date.now() + chat.disappearMs : (packet.expiresAt || null);
  chat.messages.push({
    ...packet,
    fromUsername,
    direction: 'incoming',
    opened: false,
    expiresAt
  });
  chat.lastTs = packet.ts || Date.now();
  chat.hiddenFromChats = false;

  const isOpen = (state.appMode === mode && state.activeChatKey === chatKey && !document.hidden);

  if (!isMulti) {
    sendEncryptedToUser(fromUsername, {
      type: 'receipt',
      status: isOpen ? 'read' : 'delivered',
      msgIds: [packet.msgId],
      vault: mode === 'vault'
    }).catch(() => {});
  }

  if (isOpen) {
    if (!chat.muted) SoundKit.playInChatBubble();
    const scroller = $('messages-container');
    const nearBottom = (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight) < 120;
    renderMessages(nearBottom);
    if (!nearBottom) {
      state.unreadWhileScrolled++;
      updateScrollBottomBtn();
    }
  } else {
    chat.unread = (chat.unread || 0) + 1;
    if (!chat.muted) {
      SoundKit.playIncoming();
      if (mode === 'vault' && state.appMode !== 'vault') {
        toast('لديك تحديث جديد.', 'info');
        sendExternalNotification('BarqChat', 'لديك تحديث جديد');
      } else {
        const preview = packet.kind === 'voice' ? 'رسالة صوتية'
          : packet.kind === 'image' ? 'صورة'
          : packet.kind === 'file' ? `ملف: ${packet.fileName}`
          : packet.text;
        const senderPrefix = isMulti ? `${packet.senderName || fromUsername}: ` : '';
        toast(`${chat.alias || chat.name}: ${senderPrefix}${preview}`, 'info');
        sendExternalNotification(chat.alias || chat.name, `${senderPrefix}${preview}`, chatKey);
      }
    }
  }

  persistChats(mode);
  if (state.appMode === mode) {
    renderContactsList();
    updateNavBadges();
  }
}

function handleIncomingCommand(fromUsername, command, payload) {
  if (command === 'nuke_chat') {
    const mode = payload.vault ? 'vault' : 'surface';
    if (state.chats[mode][fromUsername]) {
      delete state.chats[mode][fromUsername];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === fromUsername) closeFullscreenChat();
      renderContactsList();
      toast('تم تدمير المحادثة ومسحها من الطرفين.', 'warning', 4500);
    }
  } else if (command === 'disband_squad') {
    const squadId = payload.squadId;
    if (state.chats.vault[squadId]) {
      delete state.chats.vault[squadId];
      persistChats('vault');
      if (state.activeChatKey === squadId) closeFullscreenChat();
      renderSquadsList();
      toast('تم فضّ الفرقة لدى جميع الأعضاء.', 'warning', 4500);
    }
  } else if (command === 'squad_invite') {
    const chat = ensureChatEntry('vault', payload.squadId, {
      name: payload.name,
      isSquad: true,
      members: payload.members,
      leader: payload.leader
    });
    chat.messages.push({ type: 'system', text: `تمت إضافتك إلى الفرقة الآمنة "${payload.name}"`, ts: Date.now() });
    persistChats('vault');
    if (state.appMode === 'vault') renderSquadsList();
  } else if (command === 'group_invite' || command === 'group_update') {
    const chat = ensureChatEntry('surface', payload.groupId, {
      name: payload.name,
      desc: payload.desc || '',
      isGroup: true,
      members: payload.members || [],
      admins: payload.admins || [],
      adminsOnly: Boolean(payload.adminsOnly),
      pendingApproval: false
    });
    if (payload.name) chat.name = payload.name;
    if (payload.desc !== undefined) chat.desc = payload.desc;
    if (payload.members) chat.members = payload.members;
    if (payload.admins) chat.admins = payload.admins;
    if (payload.adminsOnly !== undefined) chat.adminsOnly = Boolean(payload.adminsOnly);

    if (payload.members && !payload.members.includes(state.session.username)) {
      delete state.chats.surface[payload.groupId];
      removeContactFromCloud(payload.groupId);
      persistChats('surface');
      if (state.activeChatKey === payload.groupId) closeFullscreenChat();
      renderContactsList();
      toast(`تمت إزالتك من المجموعة "${payload.name}"`, 'info');
      return;
    }

    if (payload.systemNote) {
      chat.messages.push({ type: 'system', text: payload.systemNote, ts: Date.now() });
    }
    persistChats('surface');
    syncContactToCloud(chat);
    if (state.appMode === 'surface') {
      renderContactsList();
      if (state.activeChatKey === payload.groupId) {
        updateGroupComposerLock(chat);
        renderMessages(false);
      }
    }
  } else if (command === 'pin_msg') {
    const mode = payload.vault ? 'vault' : 'surface';
    const key = payload.groupId || payload.squadId || fromUsername;
    const chat = state.chats[mode][key];
    if (chat) {
      chat.pinnedMsg = payload.pinnedMsg || null;
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === key) updatePinnedMsgBar(chat);
    }
  } else if (command === 'set_disappear') {
    const mode = payload.vault ? 'vault' : 'surface';
    const chat = state.chats[mode][fromUsername];
    if (chat) {
      chat.disappearMs = Number(payload.ms || 0);
      chat.messages.push({
        type: 'system',
        text: chat.disappearMs > 0
          ? `فعّل زميلك الاختفاء الذاتي (${chat.disappearMs === 86400000 ? '24 ساعة' : '7 أيام'})`
          : 'أوقف زميلك الاختفاء الذاتي للرسائل',
        ts: Date.now()
      });
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === fromUsername) {
        updateDisappearingBanner(chat);
        renderMessages(false);
      }
    }
  } else if (command === 'username_changed' && payload.newUsername) {
    const newId = normalizeUsername(payload.newUsername);
    delete state.keyCache[fromUsername];
    saveJSON(STORE.KEY_CACHE, state.keyCache);
    for (const mode of ['surface', 'vault']) {
      if (state.chats[mode][fromUsername]) {
        const old = state.chats[mode][fromUsername];
        old.id = newId;
        old.messages.push({
          type: 'system',
          text: `غيّر زميلك اسم المستخدم الخاص به إلى: @${newId}`,
          ts: Date.now()
        });
        state.chats[mode][newId] = old;
        delete state.chats[mode][fromUsername];
        persistChats(mode);
        if (mode === 'surface') {
          removeContactFromCloud(fromUsername);
          syncContactToCloud(old);
          subscribeToSinglePeerPresence(newId);
        }
      }
    }
    renderContactsList();
    renderSavedContactsList();
  }
}

/* ---------------------------------------------------------
   12. التنقل، الخزنة العميقة، الدردشات، وتبويب «جهات اتصالي»
   --------------------------------------------------------- */
function switchMainView(viewName) {
  state.activeTab = viewName;
  document.querySelectorAll('.tab-view').forEach((v) => {
    v.classList.toggle('hidden', v.id !== `view-${viewName}`);
  });
  document.querySelectorAll('.nav-pill-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });

  if (viewName === 'calls') {
    state.missedCallsCount = 0;
    updateNavBadges();
    renderCallsList();
  }
  if (viewName === 'chats') renderContactsList();
  if (viewName === 'contacts') renderSavedContactsList();
  if (viewName === 'squads') renderSquadsList();
  if (viewName === 'settings') renderSettingsDevices();
  refreshIcons();
}

function setAppMode(mode) {
  state.appMode = mode;
  $('app-shell').setAttribute('data-mode', mode);
  document.body.classList.toggle('vault-active', mode === 'vault');

  const isVault = mode === 'vault';
  $('vault-dot').classList.toggle('hidden', !isVault);
  $('nav-tab-squads').classList.toggle('hidden', !isVault);
  $('vault-quick-controls').classList.toggle('hidden', !isVault);

  if (!isVault && state.activeTab === 'squads') switchMainView('chats');
  else {
    renderContactsList();
    updateNavBadges();
  }
  refreshIcons();
}

async function requestOpenVault(prePin = null) {
  if (state.appMode === 'vault') return;

  const pins = loadJSON(STORE.PINS, {});
  if (!pins.vaultPinHash) {
    toast('عيّن رمز الخزنة العميقة من الإعدادات أولاً.', 'info', 4000);
    switchMainView('settings');
    return;
  }

  const entered = prePin || await promptInputModal({
    title: 'فتح الخزنة العميقة',
    desc: 'أدخل رمز الخزنة العميقة للمتابعة:',
    isPassword: true
  });
  if (!entered) return;

  if (pins.duressPinHash && (await CryptoKit.hashSecret(entered, 'duress-pin')) === pins.duressPinHash) {
    state.chats.vault = {};
    localStorage.removeItem(STORE.VAULT_CHATS);
    setAppMode('vault');
    return;
  }

  if ((await CryptoKit.hashSecret(entered, 'vault-pin')) === pins.vaultPinHash) {
    setAppMode('vault');
    toast('تم فتح الخزنة العميقة.', 'success');
  } else {
    toast('الرمز غير صحيح.', 'error');
    if (state.fbReady) {
      push(ref(db, `alerts/${state.session.username}`), {
        type: 'wrong_pin',
        deviceLabel: state.device.label,
        ts: Date.now()
      }).catch(() => {});
    }
  }
}

function executeSelfDestruct(msg) {
  state.unsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  localStorage.clear();
  sessionStorage.clear();
  alert(msg || 'تم تصفير البيانات.');
  location.reload();
}

function getCurrentChats() {
  return state.chats[state.appMode];
}

function ensureChatEntry(mode, key, meta = {}) {
  if (!state.chats[mode][key]) {
    state.chats[mode][key] = {
      id: key,
      name: meta.name || key,
      alias: meta.alias || '',
      avatar: meta.avatar || '',
      bio: meta.bio || '',
      desc: meta.desc || '',
      isGroup: Boolean(meta.isGroup),
      isSquad: Boolean(meta.isSquad),
      members: meta.members || [],
      admins: meta.admins || [],
      adminsOnly: Boolean(meta.adminsOnly),
      leader: meta.leader || null,
      pendingApproval: Boolean(meta.pendingApproval),
      hiddenFromChats: false,
      pinned: false,
      muted: false,
      disappearMs: 0,
      safetyVerified: false,
      pinnedMsg: null,
      draft: '',
      unread: 0,
      lastTs: Date.now(),
      messages: []
    };
  } else {
    const c = state.chats[mode][key];
    if (meta.name && !c.alias && c.name === key) c.name = meta.name;
    if (meta.avatar) c.avatar = meta.avatar;
    if (meta.bio !== undefined) c.bio = meta.bio;
    if (meta.desc !== undefined) c.desc = meta.desc;
    if (meta.members && meta.members.length) c.members = meta.members;
    if (meta.admins && meta.admins.length) c.admins = meta.admins;
  }
  return state.chats[mode][key];
}

function updateNavBadges() {
  const unreadTotal = Object.values(getCurrentChats())
    .filter((c) => !c.isSquad && !c.hiddenFromChats)
    .reduce((sum, c) => sum + (c.unread || 0), 0);

  const uBadge = $('nav-unread-dot');
  uBadge.textContent = String(unreadTotal);
  uBadge.classList.toggle('hidden', unreadTotal === 0);

  const mBadge = $('nav-missed-dot');
  mBadge.textContent = String(state.missedCallsCount);
  mBadge.classList.toggle('hidden', state.missedCallsCount === 0);
}

function renderContactsList() {
  purgeExpiredDisappearingMessages();
  const list = $('contacts-list');
  const hitsBox = $('message-search-hits');
  const directCard = $('search-direct-action');
  list.innerHTML = '';
  hitsBox.innerHTML = '';
  hitsBox.classList.add('hidden');
  directCard.classList.add('hidden');

  const q = state.searchQuery.trim();
  const qLower = q.toLowerCase();
  const candidateUser = normalizeUsername(q);

  if (
    isValidUsername(candidateUser) &&
    candidateUser !== state.session.username &&
    !getCurrentChats()[candidateUser]
  ) {
    $('search-direct-id').textContent = `@${candidateUser}`;
    directCard.classList.remove('hidden');
    directCard.onclick = () => startChatWithUsername(candidateUser);
  }

  let chats = Object.values(getCurrentChats())
    .filter((c) => !c.isSquad && !c.hiddenFromChats)
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.lastTs || 0) - (a.lastTs || 0);
    });

  if (state.searchFilter === 'unread') chats = chats.filter((c) => (c.unread || 0) > 0);
  else if (state.searchFilter === 'groups') chats = chats.filter((c) => Boolean(c.isGroup));
  else if (state.searchFilter === 'online') chats = chats.filter((c) => Boolean(state.onlineMap[c.id]?.online));
  else if (state.searchFilter === 'media') chats = chats.filter((c) => c.messages.some((m) => m.kind === 'image' || m.kind === 'file'));
  else if (state.searchFilter === 'audio') chats = chats.filter((c) => c.messages.some((m) => m.kind === 'voice'));

  if (qLower.length >= 2) {
    const hits = [];
    for (const c of Object.values(getCurrentChats()).filter((x) => !x.isSquad)) {
      for (const m of c.messages) {
        if (!m.deleted && m.text && m.text.toLowerCase().includes(qLower)) {
          hits.push({ chatId: c.id, chatName: c.alias || c.name, text: m.text });
        }
      }
    }
    if (hits.length > 0) {
      hitsBox.classList.remove('hidden');
      hits.slice(-4).reverse().forEach((hit) => {
        const div = document.createElement('div');
        div.className = 'search-hit-item';
        div.onclick = () => openFullscreenChat(hit.chatId);
        const s = document.createElement('strong');
        s.textContent = hit.chatName;
        const t = document.createElement('span');
        t.textContent = hit.text;
        div.append(s, t);
        hitsBox.appendChild(div);
      });
    }
    chats = chats.filter((c) =>
      (c.alias || c.name).toLowerCase().includes(qLower) || c.id.toLowerCase().includes(qLower)
    );
  }

  if (chats.length === 0) {
    list.innerHTML = `<div class="empty-clean glass-card"><i data-lucide="message-circle"></i><strong>${
      q ? 'لا توجد نتائج مطابقة' : 'لا توجد محادثات بعد'
    }</strong><small>${
      q ? 'اكتب اسم مستخدم مثل ahmed لمراسلته مباشرة' : 'اضغط أيقونة القلم في الأعلى لبدء محادثة أو إنشاء مجموعة جديدة'
    }</small></div>`;
    refreshIcons();
    return;
  }

  chats.forEach((chat, idx) => {
    const card = document.createElement('div');
    card.className = 'glass-chat-card';
    card.style.animationDelay = `${Math.min(idx * 22, 160)}ms`;
    card.onclick = () => openFullscreenChat(chat.id);

    const av = document.createElement('div');
    av.className = `avatar-circle ${chat.isGroup ? 'group' : ''}`;
    if (chat.isGroup) {
      av.innerHTML = '<i data-lucide="users"></i>';
    } else if (chat.avatar) {
      const img = document.createElement('img');
      img.src = chat.avatar;
      av.appendChild(img);
    } else {
      av.textContent = (chat.alias || chat.name || 'ب').charAt(0);
    }
    if (!chat.isGroup && state.onlineMap[chat.id]?.online) {
      const dot = document.createElement('span');
      dot.className = 'online-dot';
      av.appendChild(dot);
    }

    const body = document.createElement('div');
    body.className = 'row-content';

    const top = document.createElement('div');
    top.className = 'row-top';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = chat.alias || chat.name;
    const time = document.createElement('span');
    time.className = `row-time ${chat.unread > 0 ? 'unread' : ''}`;
    time.textContent = formatTime(chat.lastTs);
    top.append(title, time);

    const bottom = document.createElement('div');
    bottom.className = 'row-bottom';

    const snippet = document.createElement('span');
    snippet.className = 'row-snippet';
    const last = chat.messages[chat.messages.length - 1];

    if (chat.draft && chat.draft.trim()) {
      snippet.innerHTML = `<span class="draft-tag">مسودة:</span>`;
      snippet.appendChild(document.createTextNode(chat.draft.trim()));
    } else if (chat.pendingApproval) {
      snippet.textContent = 'طلب مراسلة جديد • اضغط للمعاينة';
    } else if (!last) {
      snippet.textContent = chat.isGroup ? `مجموعة • ${chat.members.length} أعضاء` : `@${chat.id}`;
    } else if (last.deleted) {
      snippet.textContent = 'تم حذف هذه الرسالة';
    } else {
      const tick = last.direction === 'outgoing'
        ? (last.status === 'queued' ? '⏳ ' : last.status === 'read' ? '✓✓ ' : '✓ ')
        : '';
      const txt = last.kind === 'voice' ? 'رسالة صوتية'
        : last.kind === 'image' ? 'صورة'
        : last.kind === 'file' ? `ملف: ${last.fileName}`
        : last.text;
      snippet.textContent = tick + txt;
    }

    const badges = document.createElement('div');
    badges.className = 'row-badges';
    if (chat.muted) badges.innerHTML += '<i data-lucide="bell-off"></i>';
    if (chat.pinned) badges.innerHTML += '<i data-lucide="pin"></i>';
    if (chat.unread > 0) {
      const pill = document.createElement('span');
      pill.className = 'unread-pill';
      pill.textContent = String(chat.unread);
      badges.appendChild(pill);
    }

    bottom.append(snippet, badges);
    body.append(top, bottom);
    card.append(av, body);
    list.appendChild(card);
  });
  refreshIcons();
}

function renderSavedContactsList() {
  const list = $('saved-contacts-list');
  if (!list) return;
  list.innerHTML = '';

  const q = state.contactsFilter.trim().toLowerCase();
  const contacts = Object.values(state.chats.surface)
    .filter((c) => !c.isGroup && !c.isSquad && !c.pendingApproval)
    .filter((c) => !q || (c.alias || c.name).toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
    .sort((a, b) => (a.alias || a.name).localeCompare(b.alias || b.name, 'ar'));

  if (contacts.length === 0) {
    list.innerHTML = `<div class="empty-clean glass-card"><i data-lucide="users"></i><strong>لا توجد جهات اتصال محفوظة بعد</strong><small>اضغط «إضافة» بالأعلى لإضافة جهة اتصال، أو «مشاركة حسابي» لإرسال رابطك لأصدقائك</small></div>`;
    refreshIcons();
    return;
  }

  contacts.forEach((c, idx) => {
    const card = document.createElement('div');
    card.className = 'glass-chat-card';
    card.style.animationDelay = `${Math.min(idx * 20, 150)}ms`;
    card.onclick = () => openFullscreenChat(c.id);

    const av = document.createElement('div');
    av.className = 'avatar-circle';
    if (c.avatar) {
      const img = document.createElement('img');
      img.src = c.avatar;
      av.appendChild(img);
    } else {
      av.textContent = (c.alias || c.name || 'ب').charAt(0);
    }
    const pres = state.onlineMap[c.id];
    if (pres?.online) {
      const dot = document.createElement('span');
      dot.className = 'online-dot';
      av.appendChild(dot);
    }

    const body = document.createElement('div');
    body.className = 'row-content';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = c.alias || c.name;

    const sub = document.createElement('span');
    sub.className = 'row-snippet';
    sub.textContent = pres?.online
      ? `متصل الآن • @${c.id}`
      : pres?.lastSeen
      ? `${formatLastSeen(pres.lastSeen)}`
      : (c.bio || `@${c.id}`);
    body.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'contact-quick-btns';

    const chatBtn = document.createElement('button');
    chatBtn.className = 'btn-icon-sm';
    chatBtn.title = 'محادثة';
    chatBtn.innerHTML = '<i data-lucide="message-circle"></i>';
    chatBtn.onclick = (e) => { e.stopPropagation(); openFullscreenChat(c.id); };

    const voiceBtn = document.createElement('button');
    voiceBtn.className = 'btn-icon-sm';
    voiceBtn.title = 'مكالمة صوتية';
    voiceBtn.innerHTML = '<i data-lucide="phone"></i>';
    voiceBtn.onclick = (e) => { e.stopPropagation(); startVoiceOrVideoCall(c.id, { withVideo: false }); };

    const videoBtn = document.createElement('button');
    videoBtn.className = 'btn-icon-sm';
    videoBtn.title = 'مكالمة فيديو';
    videoBtn.innerHTML = '<i data-lucide="video"></i>';
    videoBtn.onclick = (e) => { e.stopPropagation(); startVoiceOrVideoCall(c.id, { withVideo: true }); };

    actions.append(chatBtn, voiceBtn, videoBtn);
    card.append(av, body, actions);
    list.appendChild(card);
  });
  refreshIcons();
}

function renderSquadsList() {
  const list = $('squads-list');
  list.innerHTML = '';
  const squads = Object.values(state.chats.vault)
    .filter((c) => c.isSquad)
    .sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));

  if (squads.length === 0) {
    list.innerHTML = `<div class="empty-clean glass-card"><i data-lucide="shield"></i><strong>لا توجد فرق آمنة نشطة</strong><small>شكّل فرقة عمليات مشفرة محمية بالعلامة المائية وفضّ الجلسة الفوري</small></div>`;
    refreshIcons();
    return;
  }

  for (const sq of squads) {
    const card = document.createElement('div');
    card.className = 'glass-chat-card';
    card.onclick = () => openFullscreenChat(sq.id);

    const av = document.createElement('div');
    av.className = 'avatar-circle squad';
    av.innerHTML = '<i data-lucide="shield"></i>';

    const body = document.createElement('div');
    body.className = 'row-content';
    const top = document.createElement('div');
    top.className = 'row-top';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = sq.name;
    const time = document.createElement('span');
    time.className = 'row-time';
    time.textContent = formatTime(sq.lastTs);
    top.append(title, time);

    const sub = document.createElement('span');
    sub.className = 'row-snippet';
    sub.textContent = `${sq.members.length} أعضاء • فرقة مشفرة`;

    body.append(top, sub);
    card.append(av, body);
    list.appendChild(card);
  }
  refreshIcons();
}

/* ---------------------------------------------------------
   13. شاشة المحادثة الكاملة + ميزات المجموعات المتقدمة
   --------------------------------------------------------- */
function updateDisappearingBanner(chat) {
  const bar = $('disappearing-banner');
  if (chat && chat.disappearMs > 0) {
    $('disappearing-banner-text').textContent = `الرسائل ذاتية الاختفاء مفعّلة (${chat.disappearMs === 86400000 ? '24 ساعة' : '7 أيام'})`;
    bar.classList.remove('hidden');
  } else {
    bar.classList.add('hidden');
  }
}

function updatePinnedMsgBar(chat) {
  const bar = $('pinned-msg-bar');
  if (chat && chat.pinnedMsg && chat.pinnedMsg.text) {
    $('pinned-msg-text').textContent = chat.pinnedMsg.text;
    bar.classList.remove('hidden');
  } else {
    bar.classList.add('hidden');
  }
}

function updateGroupComposerLock(chat) {
  const isGroup = Boolean(chat && chat.isGroup);
  const isAdmin = isGroup && (chat.admins || []).includes(state.session.username);
  const locked = isGroup && chat.adminsOnly && !isAdmin;
  $('group-readonly-bar').classList.toggle('hidden', !locked);
  $('chat-composer-footer').classList.toggle('hidden', locked);
}

function updateScrollBottomBtn() {
  const scroller = $('messages-container');
  const distFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  const show = distFromBottom > 180;
  $('btn-scroll-bottom').classList.toggle('hidden', !show);
  if (!show) state.unreadWhileScrolled = 0;

  const badge = $('scroll-new-badge');
  badge.textContent = String(state.unreadWhileScrolled);
  badge.classList.toggle('hidden', state.unreadWhileScrolled === 0);
}

function updateActiveChatHeaderPresence() {
  if (!state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat || chat.isGroup || chat.isSquad) return;

  const pres = state.onlineMap[chat.id];
  const isOnline = Boolean(pres?.online);
  $('chat-online-indicator').classList.toggle('hidden', !isOnline);
  const st = $('chat-peer-status');
  if (isOnline) {
    st.textContent = 'متصل الآن';
    st.classList.add('online');
  } else if (pres?.lastSeen) {
    st.textContent = formatLastSeen(pres.lastSeen);
    st.classList.remove('online');
  } else {
    st.textContent = `@${chat.id}`;
    st.classList.remove('online');
  }
}

function watchPeerTyping(peerUsername) {
  state.chatUnsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.chatUnsubscribers = [];
  if (!state.fbReady || !peerUsername) return;

  subscribeToSinglePeerPresence(peerUsername);
  getTargetDeviceKeysFast(peerUsername).catch(() => {});

  const uTyp = onValue(ref(db, `presence/${peerUsername}/typing/${state.session.username}`), (snap) => {
    const t = snap.val();
    if (state.activeChatKey !== peerUsername) return;
    const pill = $('typing-indicator');
    if (!t || !t.state || t.state === 'idle' || (Date.now() - t.ts > 6000)) {
      pill.classList.add('hidden');
    } else {
      $('typing-text').textContent = t.state === 'recording' ? 'يسجل صوتاً...' : 'يكتب الآن...';
      pill.classList.remove('hidden');
    }
  });

  state.chatUnsubscribers.push(uTyp);
}

function sendTypingState(typingState) {
  if (!state.fbReady || !state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat || chat.isGroup || chat.isSquad) return;

  const refTyp = ref(db, `presence/${state.session.username}/typing/${chat.id}`);
  if (typingState === 'idle') remove(refTyp).catch(() => {});
  else {
    set(refTyp, { state: typingState, ts: Date.now() }).catch(() => {});
    onDisconnect(refTyp).remove();
  }
}

async function openFullscreenChat(chatKey) {
  const chat = getCurrentChats()[chatKey];
  if (!chat) return;

  purgeExpiredDisappearingMessages();
  chat.hiddenFromChats = false;
  state.activeChatKey = chatKey;
  state.replyTo = null;
  state.editingMsgId = null;
  state.unreadWhileScrolled = 0;
  $('reply-bar').classList.add('hidden');
  $('edit-bar').classList.add('hidden');
  $('msg-input').value = chat.draft || '';

  const unreadIds = chat.messages
    .filter((m) => m.direction === 'incoming' && !m.readAckSent)
    .map((m) => { m.readAckSent = true; return m.msgId; });

  chat.unread = 0;
  persistChats();
  updateNavBadges();

  const isMulti = Boolean(chat.isGroup || chat.isSquad);
  $('chat-peer-name').textContent = chat.alias || chat.name;
  updateAvatarUI($('chat-avatar-img'), $('chat-avatar-fallback'), chat.avatar, chat.isSquad ? 'ف' : (chat.isGroup ? 'م' : (chat.alias || chat.name)));

  if (chat.isSquad) {
    $('chat-peer-status').textContent = `فرقة مشفرة • ${chat.members.length} أعضاء`;
  } else if (chat.isGroup) {
    $('chat-peer-status').textContent = `${chat.members.length} أعضاء • اضغط للتفاصيل`;
  } else {
    updateActiveChatHeaderPresence();
  }

  $('btn-voice-call').classList.toggle('hidden', isMulti);
  $('btn-video-call-header').classList.toggle('hidden', isMulti);
  $('btn-disband-squad').classList.toggle('hidden', !(state.appMode === 'vault' && chat.isSquad && chat.leader === state.session.username));
  $('stranger-bar').classList.toggle('hidden', !chat.pendingApproval);
  updateDisappearingBanner(chat);
  updatePinnedMsgBar(chat);
  updateGroupComposerLock(chat);

  const wm = $('watermark-layer');
  if (chat.isSquad) {
    wm.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('span');
      s.className = 'watermark-stamp';
      s.textContent = `@${state.session.username}`;
      wm.appendChild(s);
    }
    wm.classList.remove('hidden');
  } else {
    wm.classList.add('hidden');
  }

  $('chat-fullscreen').classList.remove('hidden');
  renderMessages(true);
  refreshIcons();

  if (!isMulti) {
    watchPeerTyping(chat.id);
    if (unreadIds.length > 0 && state.fbReady) {
      sendEncryptedToUser(chat.id, {
        type: 'receipt',
        status: 'read',
        msgIds: unreadIds,
        vault: state.appMode === 'vault'
      }).catch(() => {});
    }
  }
}

function closeFullscreenChat() {
  if (state.activeChatKey && getCurrentChats()[state.activeChatKey]) {
    getCurrentChats()[state.activeChatKey].draft = $('msg-input').value.trim();
    persistChats();
  }
  sendTypingState('idle');
  state.chatUnsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.chatUnsubscribers = [];
  state.activeChatKey = null;
  state.replyTo = null;
  state.editingMsgId = null;
  $('chat-fullscreen').classList.add('hidden');
  $('typing-indicator').classList.add('hidden');
  $('btn-scroll-bottom').classList.add('hidden');
  renderContactsList();
  if (state.activeTab === 'contacts') renderSavedContactsList();
  if (state.activeTab === 'squads') renderSquadsList();
}

async function broadcastGroupUpdate(chat, systemNote) {
  if (!chat || !chat.isGroup) return;
  if (systemNote) {
    chat.messages.push({ type: 'system', text: systemNote, ts: Date.now() });
  }
  persistChats('surface');
  syncContactToCloud(chat);

  const payload = {
    groupId: chat.id,
    name: chat.name,
    desc: chat.desc || '',
    members: chat.members,
    admins: chat.admins || [],
    adminsOnly: Boolean(chat.adminsOnly),
    systemNote
  };

  for (const mId of chat.members) {
    if (mId === state.session.username) continue;
    sendEncryptedToUser(mId, { type: 'command', command: 'group_update', payload }).catch(() => {});
  }
}

function renderGroupMembersAdminList(chat) {
  const box = $('peer-group-members-list');
  box.innerHTML = '';
  const isMeAdmin = chat.isGroup && (chat.admins || []).includes(state.session.username);

  $('btn-group-add-member').classList.toggle('hidden', !isMeAdmin);
  $('group-admin-only-row').classList.toggle('hidden', !isMeAdmin);
  $('toggle-group-admins-only').checked = Boolean(chat.adminsOnly);

  (chat.members || []).forEach((mId) => {
    const row = document.createElement('div');
    row.className = 'group-member-row';

    const left = document.createElement('div');
    const isAdmin = (chat.admins || []).includes(mId) || chat.leader === mId;
    const localInfo = state.chats.surface[mId];
    const displayName = mId === state.session.username ? 'أنت' : (localInfo?.alias || localInfo?.name || `@${mId}`);
    left.innerHTML = `<strong>${displayName}</strong> <small style="color:var(--text-muted)">@${mId}</small>`;
    if (isAdmin) {
      const tag = document.createElement('span');
      tag.className = 'member-role-badge';
      tag.textContent = 'مشرف';
      left.appendChild(document.createTextNode(' '));
      left.appendChild(tag);
    }
    row.appendChild(left);

    if (isMeAdmin && mId !== state.session.username) {
      const acts = document.createElement('div');
      acts.className = 'member-mini-actions';

      const toggleAdminBtn = document.createElement('button');
      toggleAdminBtn.className = 'btn-soft-sm';
      toggleAdminBtn.textContent = isAdmin ? 'إزالة الإشراف' : 'ترقية لمشرف';
      toggleAdminBtn.onclick = async () => {
        const ok = await confirmAction({
          title: isAdmin ? 'إزالة صلاحية الإشراف' : 'ترقية العضو إلى مشرف',
          guidance: `تعديل صلاحيات @${mId} داخل مجموعة "${chat.name}".`,
          confirmText: 'تأكيد'
        });
        if (!ok) return;
        chat.admins = chat.admins || [];
        if (isAdmin) chat.admins = chat.admins.filter((x) => x !== mId);
        else chat.admins.push(mId);
        await broadcastGroupUpdate(chat, isAdmin ? `أزال المشرف الإشراف عن @${mId}` : `تمت ترقية @${mId} إلى مشرف`);
        renderGroupMembersAdminList(chat);
      };

      const kickBtn = document.createElement('button');
      kickBtn.className = 'btn-icon-xs';
      kickBtn.title = 'إزالة من المجموعة';
      kickBtn.innerHTML = '<i data-lucide="user-x"></i>';
      kickBtn.onclick = async () => {
        const ok = await confirmAction({
          title: 'إزالة عضو من المجموعة',
          guidance: `سيتم إخراج @${mId} من المجموعة فوراً.`,
          confirmText: 'إزالة'
        });
        if (!ok) return;
        chat.members = chat.members.filter((x) => x !== mId);
        chat.admins = (chat.admins || []).filter((x) => x !== mId);
        sendEncryptedToUser(mId, {
          type: 'command',
          command: 'group_update',
          payload: { groupId: chat.id, name: chat.name, members: chat.members }
        }).catch(() => {});
        await broadcastGroupUpdate(chat, `أخرج المشرف @${mId} من المجموعة`);
        renderGroupMembersAdminList(chat);
      };

      acts.append(toggleAdminBtn, kickBtn);
      row.appendChild(acts);
    }

    box.appendChild(row);
  });
  refreshIcons();
}

async function openPeerProfileModal() {
  if (!state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  const isMulti = Boolean(chat.isGroup || chat.isSquad);
  $('peer-prof-title').textContent = chat.isSquad ? 'معلومات الفرقة الآمنة' : chat.isGroup ? 'معلومات المجموعة' : 'ملف جهة الاتصال';
  $('peer-prof-name').textContent = chat.alias || chat.name;
  $('peer-prof-id').textContent = isMulti ? `${chat.members.length} أعضاء` : `@${chat.id}`;
  updateAvatarUI($('peer-prof-avatar-img'), $('peer-prof-avatar-fallback'), chat.avatar, chat.alias || chat.name);

  const bioEl = $('peer-prof-bio');
  const descOrBio = isMulti ? chat.desc : chat.bio;
  if (descOrBio) {
    bioEl.textContent = descOrBio;
    bioEl.classList.remove('hidden');
  } else {
    bioEl.classList.add('hidden');
  }

  const pres = state.onlineMap[chat.id];
  $('peer-prof-status').textContent = isMulti
    ? (chat.isSquad ? 'تشفير طرف لطرف مع علامة مائية' : 'مجموعة مشفرة بلا تخزين سحابي للرسائل')
    : (pres?.online ? 'متصل الآن' : pres?.lastSeen ? formatLastSeen(pres.lastSeen) : 'حساب بارق موثّق');

  $('peer-alias-wrap').classList.toggle('hidden', isMulti);
  $('peer-alias-input').value = chat.alias || chat.name || '';
  $('btn-peer-call').classList.toggle('hidden', isMulti);
  $('btn-peer-video').classList.toggle('hidden', isMulti);
  $('peer-disappear-box').classList.toggle('hidden', isMulti);
  $('peer-safety-box').classList.toggle('hidden', isMulti);
  $('btn-peer-nuke').classList.toggle('hidden', isMulti);
  $('btn-peer-block').classList.toggle('hidden', isMulti);
  $('btn-peer-report-block').classList.toggle('hidden', isMulti);
  $('btn-peer-report').classList.toggle('hidden', isMulti);
  $('btn-peer-leave-group').classList.toggle('hidden', !chat.isGroup);

  const sharedImgs = (chat.messages || []).filter((m) => m.kind === 'image' && m.mediaData && !m.viewOnce && !m.deleted);
  const mediaBox = $('peer-shared-media-box');
  if (sharedImgs.length > 0) {
    $('peer-shared-media-count').textContent = `الوسائط المشتركة (${sharedImgs.length})`;
    const strip = $('peer-shared-media-strip');
    strip.innerHTML = '';
    sharedImgs.slice(-12).reverse().forEach((imgMsg) => {
      const thumb = document.createElement('img');
      thumb.className = 'shared-media-thumb';
      thumb.src = imgMsg.mediaData;
      thumb.onclick = () => {
        $('lightbox-img').src = imgMsg.mediaData;
        $('btn-lightbox-download').href = imgMsg.mediaData;
        $('lightbox-modal').classList.remove('hidden');
      };
      strip.appendChild(thumb);
    });
    mediaBox.classList.remove('hidden');
  } else {
    mediaBox.classList.add('hidden');
  }

  const groupAdminBox = $('peer-group-admin-box');
  if (isMulti) {
    groupAdminBox.classList.remove('hidden');
    renderGroupMembersAdminList(chat);
  } else {
    groupAdminBox.classList.add('hidden');
  }

  $('peer-pin-label').textContent = chat.pinned ? 'إلغاء التثبيت' : 'تثبيت';
  $('peer-mute-label').textContent = chat.muted ? 'إلغاء الكتم' : 'كتم';
  $('peer-disappear-select').value = String(chat.disappearMs || 0);
  $('peer-verified-badge').classList.toggle('hidden', !chat.safetyVerified);
  $('btn-toggle-verify-safety').textContent = chat.safetyVerified ? 'إلغاء علامة التوثيق' : 'تمييز كجهة اتصال موثّقة';

  const isBlocked = state.blockedIds.includes(chat.id);
  $('peer-block-label').textContent = isBlocked ? 'إلغاء حظر هذا المستخدم' : 'حظر هذا المستخدم';

  openModal('peer-profile-modal');

  if (!isMulti && state.fbReady) {
    const safetyGrid = $('peer-safety-number');
    safetyGrid.innerHTML = '<span style="grid-column:1/-1;font-size:0.75rem;">جاري الحساب...</span>';
    try {
      const [keys, bioSnap] = await Promise.all([
        getTargetDeviceKeysFast(chat.id),
        get(ref(db, `users/${chat.id}/bio`))
      ]);
      if (bioSnap.exists() && bioSnap.val()) {
        chat.bio = bioSnap.val();
        bioEl.textContent = chat.bio;
        bioEl.classList.remove('hidden');
      }
      const peerPk = keys[0]?.publicKey || '';
      const blocks = await CryptoKit.generateSafetyNumber(
        state.session.username, state.device.publicKey, chat.id, peerPk
      );
      safetyGrid.innerHTML = '';
      blocks.forEach((b) => {
        const s = document.createElement('span');
        s.textContent = b;
        safetyGrid.appendChild(s);
      });
    } catch (_) {}
  }
}

/* ---------------------------------------------------------
   14. إرسال الرسائل، التعديل، والوسائط المضغوطة (WebP + Opus 16k)
   --------------------------------------------------------- */
function acceptStrangerAutomatically(chat) {
  if (chat && chat.pendingApproval) {
    chat.pendingApproval = false;
    $('stranger-bar').classList.add('hidden');
    syncContactToCloud(chat);
  }
}

async function sendOrSaveMessage() {
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text || !state.activeChatKey) return;

  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  if (state.editingMsgId) {
    const targetMsg = chat.messages.find((m) => m.msgId === state.editingMsgId);
    const editId = state.editingMsgId;
    state.editingMsgId = null;
    $('edit-bar').classList.add('hidden');
    input.value = '';
    chat.draft = '';

    if (targetMsg) {
      targetMsg.text = text;
      targetMsg.edited = true;
      persistChats();
      renderMessages(true);
      SoundKit.playSend();

      const targets = (chat.isGroup || chat.isSquad)
        ? chat.members.filter((m) => m !== state.session.username)
        : [chat.id];
      for (const tId of targets) {
        sendEncryptedToUser(tId, {
          type: 'edit_msg',
          msgId: editId,
          text,
          vault: state.appMode === 'vault',
          groupId: chat.isGroup ? chat.id : null,
          squadId: chat.isSquad ? chat.id : null
        }).catch(() => {});
      }
    }
    return;
  }

  acceptStrangerAutomatically(chat);
  input.value = '';
  input.style.height = 'auto';
  chat.draft = '';
  sendTypingState('idle');
  SoundKit.playSend();

  const expiresAt = chat.disappearMs ? Date.now() + chat.disappearMs : null;
  const packet = {
    type: 'msg',
    kind: 'text',
    msgId: `M-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    replyTo: state.replyTo,
    expiresAt,
    ts: Date.now(),
    vault: state.appMode === 'vault',
    groupId: chat.isGroup ? chat.id : null,
    groupName: chat.isGroup ? chat.name : null,
    groupMembers: chat.isGroup ? chat.members : null,
    groupAdmins: chat.isGroup ? (chat.admins || []) : null,
    squadId: chat.isSquad ? chat.id : null,
    squadName: chat.isSquad ? chat.name : null,
    squadMembers: chat.isSquad ? chat.members : null,
    squadLeader: chat.isSquad ? chat.leader : null,
    senderName: state.session.name,
    senderAvatar: state.session.avatar || '',
    senderBio: state.session.bio || ''
  };

  state.replyTo = null;
  $('reply-bar').classList.add('hidden');

  const localMsg = { ...packet, direction: 'outgoing', status: 'queued' };
  chat.messages.push(localMsg);
  chat.lastTs = packet.ts;
  persistChats();
  renderMessages(true);

  const targets = (chat.isGroup || chat.isSquad)
    ? chat.members.filter((m) => m !== state.session.username)
    : [chat.id];

  const results = await Promise.all(targets.map((tId) => dispatchPacketWithOutbox(tId, packet)));
  if (results.some((r) => r === 'sent')) {
    localMsg.status = 'sent';
    persistChats();
    if (state.activeChatKey === chat.id) renderMessages(false);
    renderContactsList();
  }
}

async function handleSendAttachment(file, { isVoice = false, viewOnce = false, duration = 0 } = {}) {
  if (!file || !state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  acceptStrangerAutomatically(chat);
  showUploadStatus(true, isVoice ? 'جاري ضغط وتشفير الصوت...' : 'جاري ضغط الصورة/الملف وتشفيره...');

  try {
    let mediaData = '';
    let fileName = file.name || (isVoice ? `voice-${duration}s.webm` : 'ملف');
    let fileSize = file.size;
    let mimeType = file.type || 'application/octet-stream';
    let kind = isVoice ? 'voice' : 'file';

    if (!isVoice && mimeType.startsWith('image/')) {
      kind = 'image';
      const compressed = await MediaKit.compressChatImage(file);
      mediaData = compressed.dataUrl;
      fileName = compressed.fileName;
      fileSize = compressed.size;
      mimeType = compressed.mimeType;
    } else {
      mediaData = await MediaKit.fileToDataUrl(file);
    }

    const expiresAt = chat.disappearMs ? Date.now() + chat.disappearMs : null;
    const packet = {
      type: 'msg',
      kind,
      msgId: `F-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mediaData,
      fileName,
      fileSize,
      mimeType,
      viewOnce,
      duration,
      replyTo: state.replyTo,
      expiresAt,
      ts: Date.now(),
      vault: state.appMode === 'vault',
      groupId: chat.isGroup ? chat.id : null,
      groupName: chat.isGroup ? chat.name : null,
      groupMembers: chat.isGroup ? chat.members : null,
      groupAdmins: chat.isGroup ? (chat.admins || []) : null,
      squadId: chat.isSquad ? chat.id : null,
      squadName: chat.isSquad ? chat.name : null,
      squadMembers: chat.isSquad ? chat.members : null,
      squadLeader: chat.isSquad ? chat.leader : null,
      senderName: state.session.name,
      senderAvatar: state.session.avatar || ''
    };

    state.replyTo = null;
    $('reply-bar').classList.add('hidden');
    SoundKit.playSend();

    const localMsg = { ...packet, direction: 'outgoing', status: 'queued', opened: false };
    chat.messages.push(localMsg);
    chat.lastTs = packet.ts;
    persistChats();
    renderMessages(true);

    const targets = (chat.isGroup || chat.isSquad)
      ? chat.members.filter((m) => m !== state.session.username)
      : [chat.id];
    const results = await Promise.all(targets.map((tId) => dispatchPacketWithOutbox(tId, packet)));
    if (results.some((r) => r === 'sent')) {
      localMsg.status = 'sent';
      persistChats();
      if (state.activeChatKey === chat.id) renderMessages(false);
    }
  } catch (err) {
    toast(err.message || 'تعذر إرسال المرفق.', 'error', 5000);
  } finally {
    showUploadStatus(false);
  }
}

/* ---------------------------------------------------------
   15. رسم الرسائل، الرد الفردي، التفاعلات، والوسائط
   --------------------------------------------------------- */
function openMessageActionSheet(msg) {
  if (msg.deleted) return;
  state.selectedMsg = msg;
  const chat = getCurrentChats()[state.activeChatKey];
  const isMine = msg.direction === 'outgoing';
  const isGroupIncoming = Boolean(chat && (chat.isGroup || chat.isSquad) && !isMine && msg.fromUsername);

  $('act-msg-reply-private').classList.toggle('hidden', !isGroupIncoming);
  $('act-msg-copy').classList.toggle('hidden', msg.kind !== 'text');
  $('act-msg-edit').classList.toggle('hidden', !(isMine && msg.kind === 'text'));
  $('act-msg-del-all').classList.toggle('hidden', !isMine);
  $('act-msg-forward').classList.toggle('hidden', Boolean(msg.viewOnce));
  openModal('msg-action-modal');
}

function renderMessages(scrollToBottom = true) {
  const container = $('messages-container');
  container.innerHTML = '';
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  let lastDayStr = '';
  let prevMsg = null;

  for (const msg of chat.messages) {
    const dayStr = new Date(msg.ts || Date.now()).toDateString();
    if (dayStr !== lastDayStr) {
      lastDayStr = dayStr;
      const divider = document.createElement('div');
      divider.className = 'date-divider';
      divider.textContent = formatDayDivider(msg.ts);
      container.appendChild(divider);
      prevMsg = null;
    }

    const row = document.createElement('div');
    row.dataset.msgId = msg.msgId || '';

    if (msg.type === 'system') {
      row.className = 'msg-row system';
      const pill = document.createElement('span');
      pill.className = 'msg-system-pill';
      pill.textContent = msg.text;
      row.appendChild(pill);
      container.appendChild(row);
      prevMsg = null;
      continue;
    }

    const isGrouped = prevMsg && prevMsg.direction === msg.direction && ((msg.ts - prevMsg.ts) < 180000);
    row.className = `msg-row ${msg.direction} ${isGrouped ? 'grouped' : ''}`;

    if ((chat.isGroup || chat.isSquad) && msg.direction === 'incoming' && !isGrouped) {
      const sender = document.createElement('span');
      sender.className = 'msg-sender';
      sender.textContent = msg.senderName || `@${msg.fromUsername}`;
      row.appendChild(sender);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.onclick = () => openMessageActionSheet(msg);

    if (msg.deleted) {
      bubble.innerHTML = '<span class="msg-deleted-text"><i data-lucide="ban"></i> تم حذف هذه الرسالة</span>';
    } else {
      if (msg.forwarded) {
        const fwd = document.createElement('div');
        fwd.className = 'msg-forwarded-tag';
        fwd.innerHTML = '<i data-lucide="forward"></i><span>رسالة محوّلة</span>';
        bubble.appendChild(fwd);
      }

      if (msg.replyTo) {
        const quote = document.createElement('div');
        quote.className = 'msg-quote';
        const qName = document.createElement('strong');
        qName.textContent = msg.replyTo.senderName || '';
        const qText = document.createElement('span');
        qText.textContent = msg.replyTo.text || '';
        quote.append(qName, qText);
        bubble.appendChild(quote);
      }

      if (msg.kind === 'voice') renderVoiceContent(bubble, msg);
      else if (msg.kind === 'image' || msg.kind === 'file') renderMediaContent(bubble, msg, chat.pendingApproval);
      else {
        const t = document.createElement('div');
        t.textContent = msg.text;
        bubble.appendChild(t);
      }
    }

    const footer = document.createElement('div');
    footer.className = 'msg-footer';
    if (msg.edited && !msg.deleted) {
      const ed = document.createElement('span');
      ed.className = 'msg-edited-tag';
      ed.textContent = 'معدّلة';
      footer.appendChild(ed);
    }
    const time = document.createElement('span');
    time.textContent = formatTime(msg.ts);
    footer.appendChild(time);

    if (msg.direction === 'outgoing' && !msg.deleted) {
      const ticks = document.createElement('span');
      ticks.className = `msg-ticks ${msg.status === 'read' ? 'read' : ''}`;
      ticks.textContent = msg.status === 'queued'
        ? '⏳'
        : (msg.status === 'delivered' || msg.status === 'read') ? '✓✓' : '✓';
      footer.appendChild(ticks);
    }

    bubble.appendChild(footer);
    row.appendChild(bubble);

    const reacts = Object.values(msg.reactions || {}).filter(Boolean);
    if (reacts.length > 0 && !msg.deleted) {
      const rRow = document.createElement('div');
      rRow.className = 'msg-reactions-row';
      rRow.textContent = reacts.join(' ');
      row.appendChild(rRow);
    }

    container.appendChild(row);
    prevMsg = msg;
  }

  refreshIcons();
  if (scrollToBottom) {
    container.scrollTop = container.scrollHeight;
    state.unreadWhileScrolled = 0;
    updateScrollBottomBtn();
  }
}

function renderVoiceContent(bubble, msg) {
  if (msg.viewOnce) {
    const onceCard = document.createElement('div');
    onceCard.className = `once-bubble ${msg.opened || !msg.mediaData ? 'opened' : ''}`;
    onceCard.innerHTML = msg.opened || !msg.mediaData
      ? '<i data-lucide="lock"></i><span>صوت لمرة واحدة — تم المسح</span>'
      : `<i data-lucide="play-circle"></i><span>استماع لمرة واحدة (${formatDuration(msg.duration)})</span>`;

    if (!msg.opened && msg.mediaData) {
      onceCard.onclick = (e) => {
        e.stopPropagation();
        const audio = new Audio(msg.mediaData);
        onceCard.innerHTML = '<i data-lucide="volume-2"></i><span>جاري التشغيل...</span>';
        refreshIcons();
        audio.onended = () => {
          msg.opened = true;
          msg.mediaData = null;
          persistChats();
          renderMessages(false);
        };
        audio.play().catch(() => toast('تعذر تشغيل الصوت.', 'error'));
      };
    }
    bubble.appendChild(onceCard);
    return;
  }

  const player = document.createElement('div');
  player.className = 'voice-player';
  player.onclick = (e) => e.stopPropagation();

  const playBtn = document.createElement('button');
  playBtn.className = 'voice-play-btn';
  playBtn.innerHTML = '<i data-lucide="play"></i>';

  const track = document.createElement('div');
  track.className = 'voice-track';
  const barBg = document.createElement('div');
  barBg.className = 'voice-bar-bg';
  const barFill = document.createElement('div');
  barFill.className = 'voice-bar-fill';
  barBg.appendChild(barFill);

  const sub = document.createElement('div');
  sub.className = 'voice-sub';
  sub.textContent = formatDuration(msg.duration);
  track.append(barBg, sub);

  const speedBtn = document.createElement('button');
  speedBtn.className = 'voice-speed-btn';
  speedBtn.textContent = '1x';

  if (msg.mediaData) {
    const audio = new Audio(msg.mediaData);
    const speeds = [1, 1.5, 2];
    let idx = 0;

    speedBtn.onclick = () => {
      idx = (idx + 1) % speeds.length;
      audio.playbackRate = speeds[idx];
      speedBtn.textContent = `${speeds[idx]}x`;
    };

    playBtn.onclick = () => {
      if (state.activeAudio && state.activeAudio !== audio) state.activeAudio.pause();
      if (audio.paused) {
        state.activeAudio = audio;
        audio.play();
        playBtn.innerHTML = '<i data-lucide="pause"></i>';
        refreshIcons();
      } else {
        audio.pause();
        playBtn.innerHTML = '<i data-lucide="play"></i>';
        refreshIcons();
      }
    };

    audio.ontimeupdate = () => {
      if (audio.duration) {
        barFill.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
        sub.textContent = formatDuration(audio.currentTime);
      }
    };
    audio.onended = () => {
      barFill.style.width = '0%';
      sub.textContent = formatDuration(msg.duration);
      playBtn.innerHTML = '<i data-lucide="play"></i>';
      refreshIcons();
    };
  }

  player.append(playBtn, track, speedBtn);
  bubble.appendChild(player);
}

function renderMediaContent(bubble, msg, isStrangerPending) {
  if (isStrangerPending) {
    const s = document.createElement('span');
    s.textContent = 'مرفق محجوب حتى تقبل طلب المراسلة في الأسفل.';
    bubble.appendChild(s);
    return;
  }

  if (msg.viewOnce) {
    const card = document.createElement('div');
    card.className = `once-bubble ${msg.opened || !msg.mediaData ? 'opened' : ''}`;
    card.innerHTML = msg.opened || !msg.mediaData
      ? '<i data-lucide="lock"></i><span>صورة لمرة واحدة — تم المسح</span>'
      : '<i data-lucide="eye"></i><span>عرض الصورة لمرة واحدة</span>';

    if (!msg.opened && msg.mediaData) {
      card.onclick = (e) => {
        e.stopPropagation();
        $('once-viewer-img').src = msg.mediaData;
        openModal('once-viewer-modal');
        $('btn-close-once-viewer').onclick = () => {
          closeModal('once-viewer-modal');
          $('once-viewer-img').src = '';
          msg.opened = true;
          msg.mediaData = null;
          persistChats();
          renderMessages(false);
        };
      };
    }
    bubble.appendChild(card);
    return;
  }

  const safety = inspectFileSafety(msg.fileName, msg.mimeType);
  const box = document.createElement('div');
  box.className = 'msg-file-box';

  if (msg.kind === 'image' && msg.mediaData) {
    const img = document.createElement('img');
    img.className = 'msg-image';
    img.src = msg.mediaData;
    img.alt = msg.fileName;
    img.onclick = (e) => {
      e.stopPropagation();
      $('lightbox-img').src = msg.mediaData;
      $('btn-lightbox-download').href = msg.mediaData;
      $('btn-lightbox-download').download = msg.fileName || 'barqchat-image.webp';
      $('lightbox-modal').classList.remove('hidden');
      refreshIcons();
    };
    box.appendChild(img);
  } else {
    const meta = document.createElement('div');
    meta.className = 'msg-file-meta';
    meta.innerHTML = `<div class="file-badge-icon"><i data-lucide="${safety.icon}"></i></div>`;
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.style.fontSize = '0.83rem';
    title.style.display = 'block';
    title.textContent = msg.fileName;
    const size = document.createElement('small');
    size.textContent = formatFileSize(msg.fileSize);
    info.append(title, size);
    meta.appendChild(info);
    box.appendChild(meta);

    const tag = document.createElement('div');
    tag.className = `file-safety-tag ${safety.level}`;
    tag.textContent = safety.guidance;
    box.appendChild(tag);

    if (msg.mediaData) {
      const dl = document.createElement('a');
      dl.className = 'btn-file-dl';
      dl.href = msg.mediaData;
      dl.download = msg.fileName || 'file';
      dl.innerHTML = '<i data-lucide="download"></i><span>تحميل الملف</span>';
      dl.onclick = (e) => e.stopPropagation();
      box.appendChild(dl);
    }
  }

  bubble.appendChild(box);
}

/* ---------------------------------------------------------
   16. ماسح QR، مشاركة رابط حسابك، المصادقة، والأجهزة
   --------------------------------------------------------- */
function shareMyAccountLink() {
  if (!state.session) return;
  const link = `${location.origin}${location.pathname}?chat=${encodeURIComponent(state.session.username)}`;
  const shareText = `تواصل معي بأمان عبر BarqChat:\n${link}`;
  if (navigator.share) {
    navigator.share({ title: 'BarqChat', text: shareText, url: link }).catch(() => {});
  } else {
    navigator.clipboard.writeText(link);
    toast('تم نسخ رابط حسابك المباشر — أرسله لصديقك لفتح محادثتك فوراً!', 'success', 4500);
  }
}

function openQRScannerModal() {
  openModal('qr-scanner-modal');
  state.qrScanner.start(
    $('qr-video'),
    $('qr-canvas'),
    (username) => {
      closeModal('qr-scanner-modal');
      toast(`تم التقاط الحساب: @${username}`, 'success');
      startChatWithUsername(username);
    },
    (errMsg) => {
      closeModal('qr-scanner-modal');
      toast(errMsg, 'error', 5000);
    }
  );
}

function closeQRScannerModal() {
  state.qrScanner.stop($('qr-video'));
  closeModal('qr-scanner-modal');
}

function refreshTotpUI() {
  const enabled = Boolean(state.session?.totpEnabled);
  const badge = $('totp-status-badge');
  badge.textContent = enabled ? 'مفعّل ومؤكد' : 'غير مفعّل';
  badge.classList.toggle('active', enabled);
  $('btn-setup-totp').classList.toggle('hidden', enabled);
  $('btn-disable-totp').classList.toggle('hidden', !enabled);
  $('totp-setup-panel').classList.add('hidden');
}

async function renderSettingsDevices() {
  const container = $('devices-list');
  container.innerHTML = '';
  if (!state.fbReady || !state.session) return;

  try {
    const snap = await get(ref(db, `users/${state.session.username}/devices`));
    const devices = snap.val() || {};

    for (const [devId, info] of Object.entries(devices)) {
      if (!info || info.killCommand) continue;
      const isMe = devId === state.device.deviceId;
      const row = document.createElement('div');
      row.className = 'device-item';

      const left = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = `${info.label || devId} ${isMe ? '(هذا الجهاز)' : ''}`;
      const sub = document.createElement('small');
      sub.textContent = `آخر نشاط: ${formatTime(info.lastSeen)}`;
      left.append(title, sub);
      row.appendChild(left);

      if (!isMe) {
        const btn = document.createElement('button');
        btn.className = 'btn-outline-danger';
        btn.textContent = 'إعدام';
        btn.onclick = async () => {
          const ok = await confirmAction({
            title: 'إعدام الجهاز عن بُعد',
            guidance: 'سيُمسح التطبيق ومحادثاتك من ذلك الجهاز فوراً بمجرد اتصاله بالإنترنت.',
            body: `هل تؤكد إعدام الجهاز "${info.label}"؟`,
            confirmText: 'إعدام الآن'
          });
          if (!ok) return;
          await Promise.all([
            update(ref(db, `users/${state.session.username}/devices/${devId}`), { killCommand: true }),
            remove(ref(db, `publicKeys/${state.session.username}/${devId}`)),
            remove(ref(db, `presence/${state.session.username}/${devId}`))
          ]);
          toast('تم إعدام الجهاز عن بُعد.', 'success');
          renderSettingsDevices();
        };
        row.appendChild(btn);
      }

      container.appendChild(row);
    }
  } catch (_) {}
}

async function startChatWithUsername(rawInput, customAlias = '') {
  const peerId = extractUsernameFromText(rawInput) || normalizeUsername(rawInput);
  if (!peerId || peerId === state.session.username) {
    return toast('أدخل اسم مستخدم صحيحاً.', 'warning');
  }

  try {
    await ensureFirebaseAuth();
    let lookupId = peerId;
    let nameSnap = await get(ref(db, `users/${lookupId}/name`));
    if (!nameSnap.exists() && /^\d{6}$/.test(lookupId)) {
      const legacySnap = await get(ref(db, `users/BRQ-${lookupId}/name`));
      if (legacySnap.exists()) { lookupId = `BRQ-${lookupId}`; nameSnap = legacySnap; }
    }

    if (!nameSnap.exists()) {
      return toast(`لم يتم العثور على المستخدم @${peerId}`, 'error');
    }

    const [avatarSnap, bioSnap] = await Promise.all([
      get(ref(db, `users/${lookupId}/avatar`)),
      get(ref(db, `users/${lookupId}/bio`))
    ]);

    const chat = ensureChatEntry(state.appMode, lookupId, {
      name: customAlias || nameSnap.val() || lookupId,
      alias: customAlias || '',
      avatar: avatarSnap.val() || '',
      bio: bioSnap.val() || '',
      pendingApproval: false
    });
    persistChats();
    if (state.appMode === 'surface') {
      syncContactToCloud(chat);
      subscribeToSinglePeerPresence(lookupId);
      getTargetDeviceKeysFast(lookupId).catch(() => {});
    }
    closeModal('new-chat-modal');
    openFullscreenChat(lookupId);
  } catch (_) {
    toast('تعذر البحث عن المستخدم، تحقق من اتصال الإنترنت.', 'error');
  }
}

function populateGroupContactsPicker() {
  const box = $('group-contacts-picker');
  box.innerHTML = '';
  const dms = Object.values(state.chats.surface).filter((c) => !c.isGroup && !c.isSquad && !c.pendingApproval);
  dms.forEach((c) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'picker-chip';
    chip.textContent = `+ ${c.alias || c.name} (@${c.id})`;
    chip.onclick = () => {
      const input = $('group-members-input');
      const existing = input.value.split(/[\s,،]+/).map(normalizeUsername).filter(Boolean);
      if (!existing.includes(c.id)) {
        input.value = existing.length ? `${input.value.trim()}, ${c.id}` : c.id;
        chip.classList.add('selected');
      }
    };
    box.appendChild(chip);
  });
}

/* ---------------------------------------------------------
   17. ربط كافة الأحداث ونوافذ التأكيد الشاملة
   --------------------------------------------------------- */
function bindAllEvents() {
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  $('tab-login').onclick = () => switchAuthTab('login');
  $('tab-register').onclick = () => switchAuthTab('register');
  $('auth-form').onsubmit = handleAuthSubmit;
  $('btn-google-auth').onclick = handleGoogleAuth;
  $('btn-auth-about').onclick = () => openModal('about-modal');
  $('btn-open-about').onclick = () => openModal('about-modal');
  $('btn-duress-guide').onclick = () => openModal('duress-guide-modal');

  $('auth-username').addEventListener('input', () => {
    handleSmartUsernameTyping($('auth-username'), $('username-avail-hint'), $('btn-smart-switch-register'));
  });
  $('btn-smart-switch-register').onclick = () => {
    const typedUser = normalizeUsername($('auth-username').value);
    switchAuthTab('register');
    $('auth-username').value = typedUser;
    $('auth-name').value = typedUser;
    handleSmartUsernameTyping($('auth-username'), $('username-avail-hint'), null);
    $('auth-name').focus();
  };
  $('btn-gen-username').onclick = async () => {
    const gen = await generateAvailableUsername();
    $('auth-username').value = gen;
    handleSmartUsernameTyping($('auth-username'), $('username-avail-hint'), null);
  };
  $('btn-toggle-pass-vis').onclick = () => {
    const passInput = $('auth-password');
    const isHidden = passInput.type === 'password';
    passInput.type = isHidden ? 'text' : 'password';
    $('btn-toggle-pass-vis').innerHTML = isHidden ? '<i data-lucide="eye-off"></i>' : '<i data-lucide="eye"></i>';
    refreshIcons();
  };

  document.querySelectorAll('.nav-pill-btn').forEach((btn) => {
    btn.onclick = () => {
      SoundKit.haptic(12);
      switchMainView(btn.dataset.view);
    };
  });

  let holdTimer = null;
  let heldLong = false;
  const wordmarkBtn = $('brand-logo-trigger');
  const startHold = () => {
    heldLong = false;
    holdTimer = setTimeout(() => { heldLong = true; requestOpenVault(); }, 1200);
  };
  const endHold = () => {
    clearTimeout(holdTimer);
    if (!heldLong && state.appMode === 'vault') {
      setAppMode('surface');
      toast('تم إغلاق الخزنة والعودة للواجهة العادية.', 'info');
    }
  };
  wordmarkBtn.addEventListener('mousedown', startHold);
  wordmarkBtn.addEventListener('touchstart', startHold, { passive: true });
  wordmarkBtn.addEventListener('mouseup', endHold);
  wordmarkBtn.addEventListener('touchend', endHold);
  wordmarkBtn.addEventListener('mouseleave', () => clearTimeout(holdTimer));

  $('smart-search-input').addEventListener('input', async (e) => {
    const val = e.target.value.trim();
    state.searchQuery = val;
    $('btn-clear-search').classList.toggle('hidden', val.length === 0);
    renderContactsList();

    if (val.length >= 4 && state.appMode === 'surface') {
      const pins = loadJSON(STORE.PINS, {});
      if (pins.vaultPinHash && (await CryptoKit.hashSecret(val, 'vault-pin')) === pins.vaultPinHash) {
        e.target.value = ''; state.searchQuery = ''; $('btn-clear-search').classList.add('hidden');
        requestOpenVault(val);
      } else if (pins.duressPinHash && (await CryptoKit.hashSecret(val, 'duress-pin')) === pins.duressPinHash) {
        e.target.value = ''; state.searchQuery = ''; $('btn-clear-search').classList.add('hidden');
        requestOpenVault(val);
      }
    }
  });

  $('btn-clear-search').onclick = () => {
    $('smart-search-input').value = '';
    state.searchQuery = '';
    $('btn-clear-search').classList.add('hidden');
    renderContactsList();
  };

  document.querySelectorAll('.filter-chips .chip').forEach((chip) => {
    chip.onclick = () => {
      document.querySelectorAll('.filter-chips .chip').forEach((c) => c.classList.toggle('active', c === chip));
      state.searchFilter = chip.dataset.filter;
      renderContactsList();
    };
  });

  $('contacts-filter-input').addEventListener('input', (e) => {
    state.contactsFilter = e.target.value;
    renderSavedContactsList();
  });
  $('btn-share-my-link').onclick = shareMyAccountLink;
  $('btn-share-id-settings').onclick = shareMyAccountLink;
  $('btn-add-contact-modal').onclick = () => {
    $('add-contact-username').value = '';
    $('add-contact-alias').value = '';
    openModal('add-contact-modal');
  };
  $('btn-save-new-contact').onclick = async () => {
    const uname = normalizeUsername($('add-contact-username').value);
    const alias = $('add-contact-alias').value.trim();
    if (!isValidUsername(uname) || uname === state.session.username) {
      return toast('أدخل اسم مستخدم صحيحاً.', 'warning');
    }
    const ok = await confirmAction({
      title: 'إضافة جهة اتصال',
      guidance: `سيتم حفظ @${uname} في قائمة جهات اتصالك على Firebase لتظهر في جميع أجهزتك.`,
      confirmText: 'حفظ جهة الاتصال'
    });
    if (!ok) return;

    try {
      await ensureFirebaseAuth();
      const nameSnap = await get(ref(db, `users/${uname}/name`));
      if (!nameSnap.exists()) return toast(`المستخدم @${uname} غير موجود.`, 'error');
      const [avatarSnap, bioSnap] = await Promise.all([
        get(ref(db, `users/${uname}/avatar`)),
        get(ref(db, `users/${uname}/bio`))
      ]);
      const entry = ensureChatEntry('surface', uname, {
        name: alias || nameSnap.val() || uname,
        alias,
        avatar: avatarSnap.val() || '',
        bio: bioSnap.val() || '',
        pendingApproval: false
      });
      persistChats('surface');
      await syncContactToCloud(entry);
      subscribeToSinglePeerPresence(uname);
      getTargetDeviceKeysFast(uname).catch(() => {});
      closeModal('add-contact-modal');
      renderSavedContactsList();
      renderContactsList();
      toast(`تم حفظ ${alias || nameSnap.val() || uname} في جهات اتصالك!`, 'success');
    } catch (_) {
      toast('تعذر حفظ جهة الاتصال، تحقق من الإنترنت.', 'error');
    }
  };

  $('btn-scan-qr-search').onclick = openQRScannerModal;
  $('btn-scan-qr-settings').onclick = openQRScannerModal;
  $('btn-scan-qr-from-new').onclick = () => { closeModal('new-chat-modal'); openQRScannerModal(); };
  $('btn-close-qr-scanner').onclick = closeQRScannerModal;

  $('btn-new-chat-top').onclick = () => {
    $('peer-id-input').value = '';
    $('group-name-input').value = '';
    $('group-desc-input').value = '';
    $('group-members-input').value = '';
    $('new-tab-dm').classList.add('active');
    $('new-tab-group').classList.remove('active');
    $('new-dm-pane').classList.remove('hidden');
    $('new-group-pane').classList.add('hidden');
    populateGroupContactsPicker();
    openModal('new-chat-modal');
  };

  $('new-tab-dm').onclick = () => {
    $('new-tab-dm').classList.add('active');
    $('new-tab-group').classList.remove('active');
    $('new-dm-pane').classList.remove('hidden');
    $('new-group-pane').classList.add('hidden');
  };
  $('new-tab-group').onclick = () => {
    $('new-tab-group').classList.add('active');
    $('new-tab-dm').classList.remove('active');
    $('new-group-pane').classList.remove('hidden');
    $('new-dm-pane').classList.add('hidden');
    populateGroupContactsPicker();
  };

  $('btn-start-chat').onclick = () => startChatWithUsername($('peer-id-input').value);

  $('btn-create-group').onclick = async () => {
    const name = $('group-name-input').value.trim();
    const desc = $('group-desc-input').value.trim();
    const raw = $('group-members-input').value.trim();
    const members = Array.from(new Set([
      state.session.username,
      ...raw.split(/[\s,،]+/).map(normalizeUsername).filter(isValidUsername)
    ]));
    if (!name || members.length < 2) {
      return toast('أدخل اسم المجموعة واسم مستخدم واحد على الأقل للأعضاء.', 'warning');
    }

    const ok = await confirmAction({
      title: 'إنشاء مجموعة جديدة',
      guidance: `سيتم إنشاء المجموعة "${name}" وإضافة ${members.length} أعضاء إليها.`,
      confirmText: 'إنشاء المجموعة'
    });
    if (!ok) return;

    const groupId = `GRP-${Date.now().toString(36).toUpperCase()}`;
    const groupChat = ensureChatEntry('surface', groupId, {
      name,
      desc,
      isGroup: true,
      members,
      admins: [state.session.username],
      adminsOnly: false,
      pendingApproval: false
    });
    groupChat.messages.push({ type: 'system', text: `أنشأتَ المجموعة "${name}"`, ts: Date.now() });
    persistChats('surface');
    syncContactToCloud(groupChat);

    const payload = {
      groupId,
      name,
      desc,
      members,
      admins: [state.session.username],
      adminsOnly: false
    };
    for (const mId of members) {
      if (mId !== state.session.username) {
        sendEncryptedToUser(mId, { type: 'command', command: 'group_invite', payload }).catch(() => {});
      }
    }

    closeModal('new-chat-modal');
    setAppMode('surface');
    openFullscreenChat(groupId);
    toast(`تم إنشاء المجموعة "${name}" بنجاح!`, 'success');
  };

  $('btn-new-call').onclick = async () => {
    const raw = await promptInputModal({
      title: 'مكالمة صوتية جديدة',
      desc: 'أدخل اسم المستخدم الذي تريد الاتصال به الآن:',
      placeholder: 'مثال: ahmed'
    });
    const peerId = normalizeUsername(raw);
    if (peerId && isValidUsername(peerId)) startVoiceOrVideoCall(peerId, { withVideo: false });
    else if (raw) toast('اسم المستخدم غير صحيح.', 'warning');
  };

  $('btn-new-squad').onclick = () => {
    $('squad-name-input').value = '';
    $('squad-members-input').value = '';
    openModal('new-squad-modal');
  };
  $('btn-create-squad').onclick = async () => {
    const name = $('squad-name-input').value.trim();
    const raw = $('squad-members-input').value.trim();
    const members = Array.from(new Set([
      state.session.username,
      ...raw.split(/[\s,،]+/).map(normalizeUsername).filter(isValidUsername)
    ]));
    if (!name || members.length < 2) return toast('أدخل اسم الفرقة وعضواً واحداً على الأقل.', 'warning');

    const ok = await confirmAction({
      title: 'تشكيل فرقة آمنة',
      guidance: `سيتم إنشاء فرقة العمليات "${name}" داخل الخزنة العميقة.`,
      confirmText: 'تشكيل الآن'
    });
    if (!ok) return;

    const squadId = `SQD-${Date.now().toString(36).toUpperCase()}`;
    ensureChatEntry('vault', squadId, { name, isSquad: true, members, leader: state.session.username });
    persistChats('vault');
    set(ref(db, `activeSquads/${squadId}`), { active: true, memberCount: members.length, createdAt: Date.now() }).catch(() => {});

    const payload = { squadId, name, members, leader: state.session.username };
    for (const mId of members) {
      if (mId !== state.session.username) {
        sendEncryptedToUser(mId, { type: 'command', command: 'squad_invite', payload }).catch(() => {});
      }
    }
    closeModal('new-squad-modal');
    renderSquadsList();
    openFullscreenChat(squadId);
  };

  $('btn-chat-back').onclick = closeFullscreenChat;
  $('btn-open-peer-profile').onclick = openPeerProfileModal;
  $('btn-chat-info').onclick = openPeerProfileModal;
  $('btn-voice-call').onclick = () => startVoiceOrVideoCall(state.activeChatKey, { withVideo: false });
  $('btn-video-call-header').onclick = () => startVoiceOrVideoCall(state.activeChatKey, { withVideo: true });

  $('messages-container').addEventListener('scroll', updateScrollBottomBtn);
  $('btn-scroll-bottom').onclick = () => {
    const scroller = $('messages-container');
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
    state.unreadWhileScrolled = 0;
    updateScrollBottomBtn();
  };

  $('pinned-msg-bar').onclick = (e) => {
    if (e.target.closest('#btn-unpin-msg')) return;
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat?.pinnedMsg?.msgId) return;
    const target = document.querySelector(`[data-msg-id="${chat.pinnedMsg.msgId}"]`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  $('btn-unpin-msg').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: 'إلغاء تثبيت الرسالة',
      guidance: 'سيتم إخفاء الرسالة المثبتة من أعلى المحادثة.',
      confirmText: 'إلغاء التثبيت'
    });
    if (!ok) return;
    chat.pinnedMsg = null;
    persistChats();
    updatePinnedMsgBar(chat);
  };

  $('btn-cancel-reply').onclick = () => { state.replyTo = null; $('reply-bar').classList.add('hidden'); };
  $('btn-cancel-edit').onclick = () => {
    state.editingMsgId = null;
    $('edit-bar').classList.add('hidden');
    $('msg-input').value = '';
  };

  $('btn-save-peer-alias').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const alias = $('peer-alias-input').value.trim();
    if (!alias) return toast('اكتب اسماً مناسباً.', 'warning');
    chat.alias = alias;
    chat.name = alias;
    persistChats();
    if (state.appMode === 'surface') syncContactToCloud(chat);
    $('chat-peer-name').textContent = alias;
    $('peer-prof-name').textContent = alias;
    toast('تم حفظ الاسم ومزامنته مع جهات اتصالك.', 'success');
  };

  $('btn-peer-call').onclick = () => { closeModal('peer-profile-modal'); startVoiceOrVideoCall(state.activeChatKey, { withVideo: false }); };
  $('btn-peer-video').onclick = () => { closeModal('peer-profile-modal'); startVoiceOrVideoCall(state.activeChatKey, { withVideo: true }); };

  $('btn-peer-pin').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: chat.pinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة بالأعلى',
      guidance: chat.pinned ? 'ستعود المحادثة لترتيبها الزمني العادي.' : 'ستظهر هذه المحادثة دائماً في قمة قائمة الدردشات.',
      confirmText: chat.pinned ? 'إلغاء التثبيت' : 'تثبيت'
    });
    if (!ok) return;
    chat.pinned = !chat.pinned;
    persistChats();
    if (state.appMode === 'surface') syncContactToCloud(chat);
    $('peer-pin-label').textContent = chat.pinned ? 'إلغاء التثبيت' : 'تثبيت';
  };

  $('btn-peer-mute').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: chat.muted ? 'تفعيل الإشعارات' : 'كتم إشعارات المحادثة',
      guidance: chat.muted ? 'ستصلك تنبيهات الرسائل الجديدة من هذه المحادثة.' : 'لن يصدر صوت أو إشعار لرسائل هذه المحادثة.',
      confirmText: chat.muted ? 'تفعيل' : 'كتم'
    });
    if (!ok) return;
    chat.muted = !chat.muted;
    persistChats();
    if (state.appMode === 'surface') syncContactToCloud(chat);
    $('peer-mute-label').textContent = chat.muted ? 'إلغاء الكتم' : 'كتم';
  };

  $('btn-group-add-member').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat || !chat.isGroup) return;
    const raw = await promptInputModal({
      title: 'إضافة عضو للمجموعة',
      desc: 'أدخل اسم المستخدم للعضو الجديد:',
      placeholder: 'مثال: salem'
    });
    const newMember = normalizeUsername(raw);
    if (!isValidUsername(newMember)) return;
    if (chat.members.includes(newMember)) return toast('هذا العضو موجود بالفعل في المجموعة.', 'info');

    const uSnap = await get(ref(db, `users/${newMember}/createdAt`));
    if (!uSnap.exists()) return toast(`المستخدم @${newMember} غير موجود.`, 'error');

    chat.members.push(newMember);
    await broadcastGroupUpdate(chat, `أضاف المشرف @${newMember} إلى المجموعة`);
    renderGroupMembersAdminList(chat);
    toast(`تمت إضافة @${newMember} للمجموعة.`, 'success');
  };

  $('toggle-group-admins-only').onchange = async (e) => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat || !chat.isGroup) return;
    const val = e.target.checked;
    const ok = await confirmAction({
      title: val ? 'حصر الإرسال على المشرفين' : 'السماح لجميع الأعضاء بالإرسال',
      guidance: val ? 'لن يتمكن الأعضاء العاديون من إرسال رسائل في المجموعة.' : 'سيتمكن جميع أعضاء المجموعة من إرسال الرسائل.',
      confirmText: 'تأكيد'
    });
    if (!ok) { e.target.checked = !val; return; }
    chat.adminsOnly = val;
    await broadcastGroupUpdate(chat, val ? 'قام المشرف بحصر الإرسال على المشرفين فقط' : 'سمح المشرف لجميع الأعضاء بالإرسال');
  };

  $('btn-peer-leave-group').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat || !chat.isGroup) return;
    const ok = await confirmAction({
      title: 'مغادرة المجموعة',
      guidance: `ستخرج من مجموعة "${chat.name}" وتُحذف من قائمتك.`,
      confirmText: 'مغادرة الآن'
    });
    if (!ok) return;
    chat.members = chat.members.filter((m) => m !== state.session.username);
    chat.admins = (chat.admins || []).filter((m) => m !== state.session.username);
    await broadcastGroupUpdate(chat, `غادر @${state.session.username} المجموعة`);
    delete state.chats.surface[chat.id];
    await removeContactFromCloud(chat.id);
    persistChats('surface');
    closeModal('peer-profile-modal');
    closeFullscreenChat();
    toast('غادرت المجموعة بنجاح.', 'info');
  };

  $('peer-disappear-select').onchange = async (e) => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ms = Number(e.target.value || 0);
    const ok = await confirmAction({
      title: 'تغيير مؤقت الاختفاء الذاتي',
      guidance: ms > 0 ? 'ستختفي الرسائل الجديدة تلقائياً بعد المدة المختارة.' : 'ستبقى الرسائل الجديدة محفوظة على جهازك دون حذف تلقائي.',
      confirmText: 'اعتماد'
    });
    if (!ok) { e.target.value = String(chat.disappearMs || 0); return; }
    chat.disappearMs = ms;
    chat.messages.push({
      type: 'system',
      text: ms > 0 ? `تم تفعيل الاختفاء الذاتي (${ms === 86400000 ? '24 ساعة' : '7 أيام'})` : 'تم إيقاف الاختفاء الذاتي للرسائل',
      ts: Date.now()
    });
    persistChats();
    updateDisappearingBanner(chat);
    renderMessages(true);
    sendEncryptedToUser(chat.id, {
      type: 'command',
      command: 'set_disappear',
      payload: { ms, vault: state.appMode === 'vault' }
    }).catch(() => {});
  };

  $('btn-toggle-verify-safety').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: chat.safetyVerified ? 'إلغاء توثيق رقم الأمان' : 'توثيق رقم الأمان',
      guidance: 'يُفضل التأكد من مطابقة الأرقام مع زميلك شخصياً أو عبر مكالمة صوتية.',
      confirmText: 'تأكيد'
    });
    if (!ok) return;
    chat.safetyVerified = !chat.safetyVerified;
    persistChats();
    $('peer-verified-badge').classList.toggle('hidden', !chat.safetyVerified);
    $('btn-toggle-verify-safety').textContent = chat.safetyVerified ? 'إلغاء علامة التوثيق' : 'تمييز كجهة اتصال موثّقة';
  };

  $('btn-peer-nuke').onclick = async () => {
    const targetId = state.activeChatKey;
    if (!targetId) return;
    const ok = await confirmAction({
      title: 'تدمير المحادثة للطرفين',
      guidance: 'إجراء نهائي: سيُمسح سجل المحادثة بالكامل من جهازك ومن جهاز الطرف الآخر فوراً.',
      body: 'هل تؤكد التدمير النهائي؟',
      confirmText: 'تدمير الآن'
    });
    if (!ok) return;
    sendEncryptedToUser(targetId, {
      type: 'command',
      command: 'nuke_chat',
      payload: { vault: state.appMode === 'vault' }
    }).catch(() => {});
    delete getCurrentChats()[targetId];
    persistChats();
    closeModal('peer-profile-modal');
    closeFullscreenChat();
    toast('تم تدمير المحادثة من الطرفين.', 'success');
  };

  $('btn-peer-clear').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: 'مسح محتوى المحادثة فقط',
      guidance: 'ستُحذف جميع الرسائل من جهازك مع بقاء جهة الاتصال محفوظة في تبويب جهات اتصالي.',
      confirmText: 'مسح المحتوى'
    });
    if (!ok) return;
    chat.messages = [];
    chat.pinnedMsg = null;
    persistChats();
    updatePinnedMsgBar(chat);
    closeModal('peer-profile-modal');
    renderMessages(true);
    toast('تم مسح رسائل المحادثة.', 'info');
  };

  $('btn-peer-delete-chat').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: 'حذف المحادثة من قائمة الدردشات',
      guidance: 'ستُحذف المحادثة من تبويب الدردشات مع بقاء الشخص في تبويب «جهات اتصالي».',
      confirmText: 'حذف المحادثة'
    });
    if (!ok) return;
    chat.messages = [];
    chat.pinnedMsg = null;
    chat.hiddenFromChats = true;
    persistChats();
    closeModal('peer-profile-modal');
    closeFullscreenChat();
    toast('تم حذف المحادثة من قائمة الدردشات.', 'info');
  };

  $('btn-peer-remove-contact').onclick = async () => {
    const targetId = state.activeChatKey;
    if (!targetId) return;
    const ok = await confirmAction({
      title: 'حذف جهة الاتصال والمحادثة نهائياً',
      guidance: 'سيتم حذف جهة الاتصال والمحادثة من جهازك ومن قاعدة البيانات السحابية.',
      body: 'هل تؤكد الحذف النهائي؟',
      confirmText: 'حذف نهائي'
    });
    if (!ok) return;
    await removeContactFromCloud(targetId);
    delete getCurrentChats()[targetId];
    persistChats();
    closeModal('peer-profile-modal');
    closeFullscreenChat();
    toast('تم حذف جهة الاتصال والمحادثة نهائياً.', 'info');
  };

  $('btn-peer-block').onclick = async () => {
    const id = state.activeChatKey;
    if (!id) return;
    const isBlocked = state.blockedIds.includes(id);
    const ok = await confirmAction({
      title: isBlocked ? 'إلغاء حظر المستخدم' : 'حظر المستخدم',
      guidance: isBlocked ? 'سيتمكن هذا المستخدم من مراسلتك مجدداً.' : 'لن يتمكن هذا المستخدم من إرسال رسائل أو الاتصال بك.',
      body: `@${id}`,
      confirmText: isBlocked ? 'إلغاء الحظر' : 'حظر الآن'
    });
    if (!ok) return;
    if (isBlocked) {
      state.blockedIds = state.blockedIds.filter((x) => x !== id);
      saveJSON(STORE.BLOCKED, state.blockedIds);
      $('peer-block-label').textContent = 'حظر هذا المستخدم';
      toast('تم إلغاء الحظر.', 'info');
    } else {
      state.blockedIds.push(id);
      saveJSON(STORE.BLOCKED, state.blockedIds);
      closeModal('peer-profile-modal');
      closeFullscreenChat();
      toast('تم حظر المستخدم بنجاح.', 'info');
    }
  };

  $('btn-peer-report-block').onclick = async () => {
    const id = state.activeChatKey;
    if (!id) return;
    const ok = await confirmAction({
      title: 'إبلاغ وحظر معاً',
      guidance: `سيتم حظر @${id} فوراً ورفع بلاغ للإدارة وحذف محادثته من قائمتك.`,
      confirmText: 'إبلاغ وحظر'
    });
    if (!ok) return;
    state.blockedIds.push(id);
    saveJSON(STORE.BLOCKED, state.blockedIds);
    await removeContactFromCloud(id);
    delete getCurrentChats()[id];
    persistChats();
    await push(ref(db, 'reports'), {
      reporterId: state.session.username,
      targetId: id,
      reason: 'إبلاغ وحظر مباشر من المستخدم',
      status: 'open',
      ts: Date.now()
    });
    closeModal('peer-profile-modal');
    closeFullscreenChat();
    toast('تم الإبلاغ عن المستخدم وحظره بنجاح.', 'success');
  };

  $('btn-peer-report').onclick = () => {
    if (!state.activeChatKey) return;
    closeModal('peer-profile-modal');
    $('report-target-id').value = state.activeChatKey;
    $('report-reason').value = '';
    openModal('report-modal');
  };
  $('btn-submit-report').onclick = async () => {
    const targetId = $('report-target-id').value;
    const reason = $('report-reason').value.trim();
    if (reason.length < 4) return toast('اشرح سبب البلاغ بوضوح.', 'warning');
    const ok = await confirmAction({
      title: 'تأكيد إرسال البلاغ',
      guidance: `سيتم رفع البلاغ ضد @${targetId} إلى إدارة BarqChat.`,
      confirmText: 'إرسال البلاغ'
    });
    if (!ok) return;
    await push(ref(db, 'reports'), {
      reporterId: state.session.username,
      targetId,
      reason,
      status: 'open',
      ts: Date.now()
    });
    closeModal('report-modal');
    toast('تم رفع البلاغ للإدارة بنجاح.', 'success');
  };

  $('btn-disband-squad').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat || !chat.isSquad) return;
    const ok = await confirmAction({
      title: 'فضّ الفرقة لدى الجميع',
      guidance: 'ستُمسح الفرقة وسجلاتها من هواتف جميع الأعضاء فوراً.',
      body: `هل تؤكد فضّ "${chat.name}"؟`,
      confirmText: 'فضّ الفرقة'
    });
    if (!ok) return;
    for (const mId of chat.members) {
      if (mId !== state.session.username) {
        sendEncryptedToUser(mId, { type: 'command', command: 'disband_squad', payload: { squadId: chat.id } }).catch(() => {});
      }
    }
    remove(ref(db, `activeSquads/${chat.id}`)).catch(() => {});
    delete state.chats.vault[chat.id];
    persistChats('vault');
    closeFullscreenChat();
    toast('تم فضّ الفرقة بنجاح.', 'success');
  };

  $('btn-accept-stranger').onclick = () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    acceptStrangerAutomatically(chat);
    persistChats();
    renderMessages(false);
    toast('تم قبول جهة الاتصال وحفظها في قائمتك الموثوقة.', 'success');
  };
  $('btn-block-stranger').onclick = async () => {
    const id = state.activeChatKey;
    if (!id) return;
    const ok = await confirmAction({ title: 'حظر المرسل', guidance: `لن تصلك رسائل من @${id} مجدداً.`, confirmText: 'حظر' });
    if (!ok) return;
    state.blockedIds.push(id);
    saveJSON(STORE.BLOCKED, state.blockedIds);
    delete getCurrentChats()[id];
    persistChats();
    closeFullscreenChat();
    toast('تم الحظر.', 'info');
  };
  $('btn-delete-stranger').onclick = async () => {
    const id = state.activeChatKey;
    if (!id) return;
    const ok = await confirmAction({ title: 'حذف طلب المراسلة', guidance: 'سيتم حذف هذه المحادثة من جهازك.', confirmText: 'حذف' });
    if (!ok) return;
    delete getCurrentChats()[id];
    persistChats();
    closeFullscreenChat();
  };

  $('msg-action-modal').onclick = (e) => {
    if (e.target === $('msg-action-modal')) closeModal('msg-action-modal');
  };

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.onclick = () => {
      const msg = state.selectedMsg;
      const chat = getCurrentChats()[state.activeChatKey];
      if (!msg || !chat) return;
      SoundKit.haptic(15);
      const emoji = btn.dataset.emoji;
      msg.reactions = msg.reactions || {};
      const nextEmoji = msg.reactions[state.session.username] === emoji ? null : emoji;
      if (nextEmoji) msg.reactions[state.session.username] = nextEmoji;
      else delete msg.reactions[state.session.username];
      persistChats();
      closeModal('msg-action-modal');
      renderMessages(false);

      const targets = (chat.isGroup || chat.isSquad) ? chat.members.filter((m) => m !== state.session.username) : [chat.id];
      targets.forEach((tId) => {
        sendEncryptedToUser(tId, {
          type: 'react',
          msgId: msg.msgId,
          emoji: nextEmoji,
          vault: state.appMode === 'vault',
          groupId: chat.isGroup ? chat.id : null,
          squadId: chat.isSquad ? chat.id : null
        }).catch(() => {});
      });
    };
  });

  $('act-msg-reply').onclick = () => {
    const msg = state.selectedMsg;
    const chat = getCurrentChats()[state.activeChatKey];
    if (!msg || !chat) return;
    state.editingMsgId = null;
    $('edit-bar').classList.add('hidden');
    state.replyTo = {
      msgId: msg.msgId,
      senderName: msg.direction === 'outgoing' ? 'أنت' : (msg.senderName || chat.alias || chat.name),
      text: msg.kind === 'voice' ? 'رسالة صوتية' : msg.kind === 'image' ? 'صورة' : msg.kind === 'file' ? msg.fileName : msg.text
    };
    $('reply-sender-name').textContent = state.replyTo.senderName;
    $('reply-preview-text').textContent = state.replyTo.text;
    $('reply-bar').classList.remove('hidden');
    closeModal('msg-action-modal');
    $('msg-input').focus();
  };

  $('act-msg-reply-private').onclick = () => {
    const msg = state.selectedMsg;
    const groupChat = getCurrentChats()[state.activeChatKey];
    closeModal('msg-action-modal');
    if (!msg || !msg.fromUsername || !groupChat) return;

    const senderId = msg.fromUsername;
    ensureChatEntry(state.appMode, senderId, {
      name: msg.senderName || senderId,
      avatar: msg.senderAvatar || '',
      pendingApproval: false
    });
    persistChats();
    openFullscreenChat(senderId);

    state.replyTo = {
      msgId: msg.msgId,
      senderName: `${msg.senderName || senderId} (في ${groupChat.name})`,
      text: msg.kind === 'voice' ? 'رسالة صوتية' : msg.kind === 'image' ? 'صورة' : msg.kind === 'file' ? msg.fileName : msg.text
    };
    $('reply-sender-name').textContent = state.replyTo.senderName;
    $('reply-preview-text').textContent = state.replyTo.text;
    $('reply-bar').classList.remove('hidden');
    $('msg-input').focus();
  };

  $('act-msg-pin').onclick = async () => {
    const msg = state.selectedMsg;
    const chat = getCurrentChats()[state.activeChatKey];
    closeModal('msg-action-modal');
    if (!msg || !chat) return;
    const preview = msg.kind === 'voice' ? 'رسالة صوتية' : msg.kind === 'image' ? 'صورة' : msg.kind === 'file' ? msg.fileName : msg.text;
    const ok = await confirmAction({
      title: 'تثبيت الرسالة أعلى المحادثة',
      guidance: 'ستظهر هذه الرسالة في شريط علوي سريع لجميع أطراف المحادثة.',
      body: preview,
      confirmText: 'تثبيت'
    });
    if (!ok) return;
    chat.pinnedMsg = { msgId: msg.msgId, text: preview };
    persistChats();
    updatePinnedMsgBar(chat);

    const targets = (chat.isGroup || chat.isSquad) ? chat.members.filter((m) => m !== state.session.username) : [chat.id];
    targets.forEach((tId) => {
      sendEncryptedToUser(tId, {
        type: 'command',
        command: 'pin_msg',
        payload: {
          pinnedMsg: chat.pinnedMsg,
          vault: state.appMode === 'vault',
          groupId: chat.isGroup ? chat.id : null,
          squadId: chat.isSquad ? chat.id : null
        }
      }).catch(() => {});
    });
    toast('تم تثبيت الرسالة أعلى المحادثة.', 'success');
  };

  $('act-msg-forward').onclick = () => {
    const msg = state.selectedMsg;
    closeModal('msg-action-modal');
    if (!msg) return;
    const list = $('forward-targets-list');
    list.innerHTML = '';
    const targets = Object.values(getCurrentChats()).filter((c) => c.id !== state.activeChatKey);
    if (targets.length === 0) return toast('لا توجد محادثات أخرى للتحويل إليها.', 'info');

    targets.forEach((c) => {
      const btn = document.createElement('button');
      btn.className = 'picker-item';
      btn.innerHTML = `<div class="avatar-circle">${(c.alias || c.name).charAt(0)}</div><strong>${c.alias || c.name}</strong>`;
      btn.onclick = async () => {
        closeModal('forward-modal');
        const ok = await confirmAction({
          title: 'تأكيد تحويل الرسالة',
          guidance: `سيتم تحويل هذه الرسالة إلى "${c.alias || c.name}".`,
          confirmText: 'تحويل الآن'
        });
        if (!ok) return;

        const fwdPacket = {
          type: 'msg',
          kind: msg.kind,
          msgId: `FW-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          text: msg.text || '',
          mediaData: msg.mediaData || null,
          fileName: msg.fileName || null,
          fileSize: msg.fileSize || null,
          mimeType: msg.mimeType || null,
          duration: msg.duration || 0,
          forwarded: true,
          ts: Date.now(),
          vault: state.appMode === 'vault',
          groupId: c.isGroup ? c.id : null,
          groupName: c.isGroup ? c.name : null,
          groupMembers: c.isGroup ? c.members : null,
          squadId: c.isSquad ? c.id : null,
          squadName: c.isSquad ? c.name : null,
          squadMembers: c.isSquad ? c.members : null,
          senderName: state.session.name,
          senderAvatar: state.session.avatar || ''
        };
        c.messages.push({ ...fwdPacket, direction: 'outgoing', status: 'sent' });
        c.lastTs = fwdPacket.ts;
        c.hiddenFromChats = false;
        persistChats();

        const recips = (c.isGroup || c.isSquad) ? c.members.filter((m) => m !== state.session.username) : [c.id];
        for (const rId of recips) dispatchPacketWithOutbox(rId, fwdPacket);
        toast(`تم تحويل الرسالة إلى ${c.alias || c.name}`, 'success');
      };
      list.appendChild(btn);
    });
    openModal('forward-modal');
  };

  $('act-msg-copy').onclick = () => {
    if (state.selectedMsg?.text) {
      navigator.clipboard.writeText(state.selectedMsg.text);
      toast('تم نسخ النص.', 'success');
    }
    closeModal('msg-action-modal');
  };

  $('act-msg-edit').onclick = () => {
    const msg = state.selectedMsg;
    if (!msg) return;
    state.replyTo = null;
    $('reply-bar').classList.add('hidden');
    state.editingMsgId = msg.msgId;
    $('edit-preview-text').textContent = msg.text;
    $('edit-bar').classList.remove('hidden');
    $('msg-input').value = msg.text;
    closeModal('msg-action-modal');
    $('msg-input').focus();
  };

  $('act-msg-del-me').onclick = async () => {
    const msg = state.selectedMsg;
    const chat = getCurrentChats()[state.activeChatKey];
    closeModal('msg-action-modal');
    if (!msg || !chat) return;
    const ok = await confirmAction({
      title: 'حذف الرسالة لديك فقط',
      guidance: 'ستُحذف الرسالة من هذا الجهاز فقط وتبقى لدى الطرف الآخر.',
      confirmText: 'حذف لدي'
    });
    if (!ok) return;
    chat.messages = chat.messages.filter((m) => m.msgId !== msg.msgId);
    persistChats();
    renderMessages(false);
  };

  $('act-msg-del-all').onclick = async () => {
    const msg = state.selectedMsg;
    const chat = getCurrentChats()[state.activeChatKey];
    closeModal('msg-action-modal');
    if (!msg || !chat) return;
    const ok = await confirmAction({
      title: 'حذف الرسالة لدى الجميع',
      guidance: 'ستُمسح هذه الرسالة نهائياً من جهازك ومن أجهزة جميع أطراف المحادثة.',
      confirmText: 'حذف لدى الجميع'
    });
    if (!ok) return;
    msg.deleted = true;
    msg.text = '';
    msg.mediaData = null;
    persistChats();
    renderMessages(false);
    const targets = (chat.isGroup || chat.isSquad) ? chat.members.filter((m) => m !== state.session.username) : [chat.id];
    targets.forEach((tId) => {
      sendEncryptedToUser(tId, {
        type: 'delete_msg',
        msgId: msg.msgId,
        vault: state.appMode === 'vault',
        groupId: chat.isGroup ? chat.id : null,
        squadId: chat.isSquad ? chat.id : null
      }).catch(() => {});
    });
  };

  // أزرار شاشة المكالمات الاحترافية (رد، رفض، كتم، فيديو، قلب، مشاركة شاشة، تصغير، ملاءمة، إخفاء باللمس)
  $('call-video-stage').onclick = () => {
    const overlay = $('voice-call-overlay');
    if (state.callUI.minimized) {
      setCallMinimized(false);
      return;
    }
    if (!overlay.classList.contains('video-mode')) return;
    if (overlay.classList.contains('hud-hidden')) {
      showCallHudTemporarily();
    } else {
      clearTimeout(state.callUI.hudTimer);
      overlay.classList.add('hud-hidden');
    }
  };

  $('call-controls-dock').addEventListener('click', () => {
    if ($('voice-call-overlay').classList.contains('video-mode')) {
      scheduleAutoHideHud();
    }
  });

  $('btn-call-minimize').onclick = () => setCallMinimized(true);
  $('btn-call-expand').onclick = () => setCallMinimized(false);
  $('btn-call-mini-hangup').onclick = () => state.callEngine.endCall(true, 'ended');

  $('btn-call-fit-toggle').onclick = () => {
    state.callUI.fitContain = !state.callUI.fitContain;
    $('voice-call-overlay').classList.toggle('fit-contain', state.callUI.fitContain);
    $('btn-call-fit-toggle').innerHTML = state.callUI.fitContain
      ? '<i data-lucide="shrink"></i>'
      : '<i data-lucide="maximize-2"></i>';
    refreshIcons();
    showCallHudTemporarily();
    toast(state.callUI.fitContain ? 'عرض الإطار الكامل للفيديو' : 'ملء الشاشة بالكامل', 'info', 1800);
  };

  $('btn-call-accept').onclick = async () => {
    const offer = state.incomingCallOffer;
    if (!offer) return;
    SoundKit.unlock();
    SoundKit.stopRingtone();
    $('call-incoming-actions').classList.add('hidden');
    $('call-active-actions').classList.remove('hidden');
    try {
      await state.callEngine.acceptIncomingCall(
        offer.peerId,
        offer.callId,
        offer.sdp,
        { name: offer.peerName, avatar: offer.peerAvatar },
        offer.existingPeers,
        offer.withVideo
      );
      for (const iceSig of offer.iceQueue) {
        await state.callEngine.handleSignal(iceSig);
      }
      state.incomingCallOffer = null;
      syncProVideoLayout();
    } catch (err) {
      toast(err.message || 'تعذر فتح الميكروفون للرد.', 'error');
      $('voice-call-overlay').classList.add('hidden');
      state.incomingCallOffer = null;
    }
  };

  $('btn-call-reject').onclick = () => {
    const offer = state.incomingCallOffer;
    SoundKit.stopRingtone();
    $('voice-call-overlay').classList.add('hidden');
    if (offer) {
      sendCallSignalToUser(offer.peerId, { type: 'call_reject', callId: offer.callId }).catch(() => {});
      recordCallLog({
        peerId: offer.peerId, name: offer.peerName, avatar: offer.peerAvatar,
        direction: 'in', status: 'rejected', duration: 0, ts: Date.now()
      });
      state.incomingCallOffer = null;
    }
  };

  $('btn-call-hangup').onclick = () => state.callEngine.endCall(true, 'ended');
  $('btn-call-mute').onclick = () => {
    const muted = state.callEngine.toggleMute();
    $('btn-call-mute').classList.toggle('active', muted);
    $('btn-call-mute').innerHTML = muted ? '<i data-lucide="mic-off"></i>' : '<i data-lucide="mic"></i>';
    broadcastLocalCallState();
    refreshIcons();
  };
  $('btn-call-speaker').onclick = () => {
    const spk = state.callEngine.toggleSpeaker();
    $('btn-call-speaker').classList.toggle('active', spk);
    $('btn-call-speaker').innerHTML = spk ? '<i data-lucide="volume-2"></i>' : '<i data-lucide="volume-1"></i>';
    refreshIcons();
  };
  $('btn-call-toggle-video').onclick = async () => {
    try {
      if (state.callUI.screenStream) await stopScreenShare(false);
      await state.callEngine.toggleVideo();
      syncProVideoLayout();
    } catch (_) {
      toast('تعذر فتح الكاميرا — تأكد من السماح بصلاحية الكاميرا.', 'error');
    }
  };

  const handleFlipCamera = async () => {
    if (state.callUI.screenStream) return;
    try {
      await state.callEngine.flipCamera();
      syncProVideoLayout();
    } catch (_) {}
  };
  $('btn-call-flip-cam').onclick = handleFlipCamera;
  $('btn-pip-flip').onclick = (e) => {
    e.stopPropagation();
    handleFlipCamera();
  };
  $('btn-call-screen-share').onclick = toggleScreenShare;

  $('btn-call-add-third').onclick = () => {
    if (!state.callEngine.canAddParticipant()) return toast('وصلت للحد الأقصى (3 أشخاص).', 'warning');
    $('call-third-input').value = '';
    const list = $('call-third-contacts');
    list.innerHTML = '';
    const alreadyIn = new Set([state.session.username, ...state.callEngine.peers.keys()]);
    const candidates = Object.values(state.chats.surface).filter((c) => !c.isGroup && !c.isSquad && !alreadyIn.has(c.id));
    candidates.forEach((c) => {
      const btn = document.createElement('button');
      btn.className = 'picker-item';
      btn.innerHTML = `<div class="avatar-circle">${(c.alias || c.name).charAt(0)}</div><div><strong>${c.alias || c.name}</strong><small style="display:block;color:var(--text-muted)">@${c.id}</small></div>`;
      btn.onclick = () => inviteThirdParticipantToCall(c.id);
      list.appendChild(btn);
    });
    openModal('add-call-peer-modal');
  };
  $('btn-invite-third-now').onclick = () => inviteThirdParticipantToCall($('call-third-input').value);

  $('btn-close-lightbox').onclick = () => {
    $('lightbox-modal').classList.add('hidden');
    $('lightbox-img').src = '';
  };

  $('btn-send-msg').onclick = sendOrSaveMessage;
  $('msg-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendOrSaveMessage(); }
  });
  $('msg-input').addEventListener('input', () => {
    const now = Date.now();
    if (now - state.lastTypingSent > 1500) {
      state.lastTypingSent = now;
      sendTypingState('typing');
    }
  });

  $('btn-once-mode').onclick = () => {
    state.viewOnceArmed = !state.viewOnceArmed;
    $('btn-once-mode').classList.toggle('active-once', state.viewOnceArmed);
    toast(state.viewOnceArmed ? 'العرض لمرة واحدة مفعّل للصورة القادمة.' : 'تم إلغاء العرض لمرة واحدة.', 'info');
  };
  $('btn-attach-file').onclick = () => $('file-input').click();
  $('btn-camera-snap').onclick = () => $('camera-capture-input').click();

  const onSelectMediaFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const viewOnce = state.viewOnceArmed && file.type.startsWith('image/');
    state.viewOnceArmed = false;
    $('btn-once-mode').classList.remove('active-once');
    await handleSendAttachment(file, { isVoice: false, viewOnce });
  };
  $('file-input').onchange = onSelectMediaFile;
  $('camera-capture-input').onchange = onSelectMediaFile;

  const resetVoiceComposerUI = () => {
    if (state.pendingVoiceAudio) { state.pendingVoiceAudio.pause(); state.pendingVoiceAudio = null; }
    state.pendingVoiceBlob = null;
    $('voice-recording-bar').classList.add('hidden');
    $('voice-preview-bar').classList.add('hidden');
    $('text-composer-row').classList.remove('hidden');
    sendTypingState('idle');
  };

  $('btn-voice-record').onclick = async () => {
    try {
      state.voiceRecorder = new VoiceRecorder((sec) => { $('voice-timer').textContent = formatDuration(sec); });
      await state.voiceRecorder.start();
      SoundKit.haptic(20);
      $('voice-timer').textContent = '00:00';
      $('text-composer-row').classList.add('hidden');
      $('voice-preview-bar').classList.add('hidden');
      $('voice-recording-bar').classList.remove('hidden');
      sendTypingState('recording');
    } catch (err) {
      toast(err.message || 'تعذر فتح الميكروفون.', 'error');
    }
  };
  $('btn-voice-stop-preview').onclick = async () => {
    if (!state.voiceRecorder) return;
    const res = await state.voiceRecorder.stop();
    sendTypingState('idle');
    if (!res || res.blob.size === 0) return resetVoiceComposerUI();
    state.pendingVoiceBlob = res;
    $('voice-preview-dur').textContent = formatDuration(res.duration);
    $('voice-once-check').checked = false;
    $('voice-recording-bar').classList.add('hidden');
    $('voice-preview-bar').classList.remove('hidden');
    refreshIcons();
  };
  $('btn-voice-preview-play').onclick = () => {
    if (!state.pendingVoiceBlob) return;
    if (!state.pendingVoiceAudio) {
      const url = URL.createObjectURL(state.pendingVoiceBlob.blob);
      state.pendingVoiceAudio = new Audio(url);
      state.pendingVoiceAudio.onended = () => {
        $('btn-voice-preview-play').innerHTML = '<i data-lucide="play"></i>';
        refreshIcons();
      };
    }
    if (state.pendingVoiceAudio.paused) {
      state.pendingVoiceAudio.play();
      $('btn-voice-preview-play').innerHTML = '<i data-lucide="pause"></i>';
    } else {
      state.pendingVoiceAudio.pause();
      $('btn-voice-preview-play').innerHTML = '<i data-lucide="play"></i>';
    }
    refreshIcons();
  };
  $('btn-voice-preview-discard').onclick = resetVoiceComposerUI;
  $('btn-voice-cancel').onclick = () => {
    if (state.voiceRecorder) state.voiceRecorder.cancel();
    resetVoiceComposerUI();
  };
  $('btn-voice-preview-send').onclick = async () => {
    const res = state.pendingVoiceBlob;
    const once = $('voice-once-check').checked;
    resetVoiceComposerUI();
    if (res) await handleSendAttachment(res.blob, { isVoice: true, viewOnce: once, duration: res.duration });
  };
  $('btn-voice-send').onclick = async () => {
    if (!state.voiceRecorder) return;
    const res = await state.voiceRecorder.stop();
    resetVoiceComposerUI();
    if (res && res.blob.size > 0) {
      await handleSendAttachment(res.blob, { isVoice: true, viewOnce: false, duration: res.duration });
    }
  };

  $('btn-change-avatar').onclick = () => $('avatar-file-input').click();
  $('avatar-file-input').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const comp = await MediaKit.compressAvatar(file);
      state.session.avatar = comp.dataUrl;
      saveJSON(STORE.SESSION, state.session);
      await ensureFirebaseAuth();
      await update(ref(db, `users/${state.session.username}`), { avatar: comp.dataUrl });
      updateAvatarUI($('settings-avatar-img'), $('settings-avatar-fallback'), comp.dataUrl, state.session.name);
      toast('تم تحديث صورتك الشخصية المضغوطة بنجاح.', 'success');
    } catch (err) {
      toast(err.message || 'تعذر تحديث الصورة.', 'error');
    }
  };

  $('btn-copy-id').onclick = () => {
    navigator.clipboard.writeText(state.session.username);
    toast(`تم نسخ اسم المستخدم: @${state.session.username}`, 'success');
  };

  $('btn-show-qr').onclick = () => {
    const box = $('qr-visual-box');
    box.innerHTML = '';
    const smartUrl = `${location.origin}${location.pathname}?chat=${encodeURIComponent(state.session.username)}`;
    $('qr-id-text').textContent = `@${state.session.username}`;
    if (window.QRCode) new window.QRCode(box, { text: smartUrl, width: 185, height: 185 });
    openModal('qr-modal');
  };

  $('btn-save-profile').onclick = async () => {
    const newName = $('settings-name-input').value.trim();
    const newBio = $('settings-bio-input').value.trim();
    if (newName.length < 2) return toast('أدخل اسماً ظاهراً مناسباً.', 'warning');
    state.session.name = newName;
    state.session.bio = newBio;
    saveJSON(STORE.SESSION, state.session);
    try {
      await ensureFirebaseAuth();
      await update(ref(db, `users/${state.session.username}`), { name: newName, bio: newBio });
      toast('تم حفظ الاسم والنبذة بنجاح.', 'success');
    } catch (_) {
      toast('تم الحفظ محلياً وسيتم التزامن عند توفر الإنترنت.', 'info');
    }
  };

  $('btn-change-username').onclick = () => {
    $('new-username-input').value = '';
    $('new-username-hint').classList.add('hidden');
    openModal('change-username-modal');
  };
  $('new-username-input').addEventListener('input', () => {
    const prevMode = state.authMode;
    state.authMode = 'register';
    handleSmartUsernameTyping($('new-username-input'), $('new-username-hint'), null);
    state.authMode = prevMode;
  });
  $('btn-gen-new-username').onclick = async () => {
    const gen = await generateAvailableUsername();
    $('new-username-input').value = gen;
    const prevMode = state.authMode;
    state.authMode = 'register';
    handleSmartUsernameTyping($('new-username-input'), $('new-username-hint'), null);
    state.authMode = prevMode;
  };
  $('btn-confirm-change-username').onclick = async () => {
    const newUsername = normalizeUsername($('new-username-input').value);
    if (!isValidUsername(newUsername)) return toast('أدخل اسم مستخدم صحيحاً (3-24 حرفاً إنجليزياً أو أرقاماً).', 'warning');
    if (newUsername === state.session.username) return toast('هذا هو اسم المستخدم الحالي بالفعل.', 'info');

    const ok = await confirmAction({
      title: 'تأكيد تغيير اسم المستخدم',
      guidance: `سيتم نقلك إلى @${newUsername} وحرق @${state.session.username} وإشعار جهات اتصالك تلقائياً.`,
      body: 'هل تؤكد تغيير اسم المستخدم الآن؟',
      confirmText: 'تغيير الآن'
    });
    if (!ok) return;

    const btn = $('btn-confirm-change-username');
    btn.disabled = true;
    btn.textContent = 'جاري تحديث حسابك ونقل جهات الاتصال...';

    try {
      await ensureFirebaseAuth();
      const exists = await get(ref(db, `users/${newUsername}/createdAt`));
      if (exists.exists()) throw new Error(`@${newUsername} مستخدم بالفعل، اختر اسماً آخر.`);

      const oldUsername = state.session.username;
      const oldSnap = await get(ref(db, `users/${oldUsername}`));
      const oldUser = oldSnap.val();
      if (!oldUser) throw new Error('تعذر قراءة بيانات الحساب الحالي.');

      await Promise.all([
        set(ref(db, `users/${newUsername}`), { ...oldUser, burned: false, createdAt: Date.now() }),
        set(ref(db, `publicKeys/${newUsername}/${state.device.deviceId}`), { pk: state.device.publicKey, ts: Date.now() }),
        update(ref(db, `users/${oldUsername}`), { burned: true, devices: null }),
        remove(ref(db, `publicKeys/${oldUsername}`)),
        remove(ref(db, `presence/${oldUsername}`))
      ]);

      if (state.session.googleUidHash) {
        await set(ref(db, `recoveryIndex/${state.session.googleUidHash}`), { username: newUsername });
      }

      const allPeers = new Set([
        ...Object.values(state.chats.surface).filter((c) => !c.isGroup).map((c) => c.id),
        ...Object.values(state.chats.vault).filter((c) => !c.isSquad).map((c) => c.id)
      ]);
      for (const peerId of allPeers) {
        sendEncryptedToUser(peerId, {
          type: 'command',
          command: 'username_changed',
          payload: { newUsername }
        }).catch(() => {});
      }

      state.session.username = newUsername;
      saveJSON(STORE.SESSION, state.session);
      localStorage.setItem(STORE.LAST_USER, newUsername);
      closeModal('change-username-modal');
      toast(`تم تغيير اسم المستخدم إلى @${newUsername}`, 'success', 4500);
      location.reload();
    } catch (err) {
      toast(err.message || 'تعذر تغيير اسم المستخدم.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'اعتماد اسم المستخدم الجديد';
    }
  };

  $('btn-sync-contacts-now').onclick = () => pullTrustedContactsFromCloud(true);

  const toggleCamo = (show) => {
    $('camouflage-overlay').classList.toggle('hidden', !show);
    document.title = show ? 'الحاسبة اليومية' : 'BarqChat';
  };
  $('btn-panic-camo-settings').onclick = () => toggleCamo(true);
  $('btn-exit-camouflage').onclick = () => toggleCamo(false);
  $('btn-exit-vault-settings').onclick = () => { setAppMode('surface'); toast('تم إغلاق الخزنة.', 'info'); };

  let calcExpr = '';
  document.querySelectorAll('.camo-calc-grid button').forEach((btn) => {
    btn.onclick = () => {
      const v = btn.dataset.val;
      if (v === 'C') calcExpr = '';
      else if (v === '=') {
        try { calcExpr = String(Function(`"use strict";return (${calcExpr || 0})`)()); }
        catch (_) { calcExpr = '0'; }
      } else calcExpr += v;
      $('camo-calc-display').value = calcExpr || '0';
    };
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (state.appMode === 'vault' || state.prefs.screenSecurity)) {
      if (state.session && !(state.callEngine && state.callEngine.isActive())) {
        $('privacy-curtain').classList.remove('hidden');
      }
    } else if (!document.hidden && state.session) {
      registerPresenceHeartbeat();
      flushOutboxQueue();
    }
  });
  $('btn-unlock-curtain').onclick = async () => {
    if (state.appMode === 'vault') {
      const pins = loadJSON(STORE.PINS, {});
      if (pins.vaultPinHash) {
        const entered = await promptInputModal({ title: 'فتح الخزنة', desc: 'أدخل رمز الخزنة العميقة:', isPassword: true });
        if (!entered || (await CryptoKit.hashSecret(entered, 'vault-pin')) !== pins.vaultPinHash) {
          return toast('الرمز غير صحيح.', 'error');
        }
      }
    }
    $('privacy-curtain').classList.add('hidden');
  };

  $('btn-save-pins').onclick = async () => {
    const sPin = normalizeArabicDigits($('input-surface-pin').value).trim();
    const vPin = normalizeArabicDigits($('input-vault-pin').value).trim();
    const dPin = normalizeArabicDigits($('input-duress-pin').value).trim();
    if (vPin && dPin && vPin === dPin) return toast('يجب أن يختلف رمز الطوارئ عن رمز الخزنة!', 'error');

    const ok = await confirmAction({
      title: 'حفظ رموز الأقفال',
      guidance: 'احرص على حفظ رموزك جيداً؛ فرمز الطوارئ الصامت يمسح الخزنة فوراً دون استرجاع.',
      confirmText: 'حفظ الرموز'
    });
    if (!ok) return;

    const pins = loadJSON(STORE.PINS, {});
    if (sPin) pins.surfacePinHash = await CryptoKit.hashSecret(sPin, 'surface-pin');
    else delete pins.surfacePinHash;
    if (vPin) pins.vaultPinHash = await CryptoKit.hashSecret(vPin, 'vault-pin');
    if (dPin) pins.duressPinHash = await CryptoKit.hashSecret(dPin, 'duress-pin');
    saveJSON(STORE.PINS, pins);
    $('input-surface-pin').value = '';
    $('input-vault-pin').value = '';
    $('input-duress-pin').value = '';
    toast('تم حفظ إعدادات الأقفال بنجاح.', 'success');
  };

  $('toggle-push-notifications').onchange = async (e) => {
    if (!e.target.checked) {
      state.prefs.pushEnabled = false;
      saveJSON(STORE.PREFS, state.prefs);
      applyPrivacyPrefsToUI();
      return;
    }
    if (!('Notification' in window)) {
      e.target.checked = false;
      return toast('هذا المتصفح لا يدعم إشعارات النظام.', 'warning');
    }
    const perm = await Notification.requestPermission();
    state.prefs.pushEnabled = (perm === 'granted');
    e.target.checked = state.prefs.pushEnabled;
    saveJSON(STORE.PREFS, state.prefs);
    applyPrivacyPrefsToUI();
    if (state.prefs.pushEnabled) {
      toast('تم تفعيل إشعارات النظام خارج المتصفح بنجاح!', 'success');
    } else {
      const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      toast(
        isIOS
          ? 'على آيفون: ثبّت التطبيق على الشاشة الرئيسية أولاً ثم فعّل الإشعارات.'
          : 'تم رفض الإذن — افتح إعدادات الموقع من قفل الرابط بالأعلى واسمح بالإشعارات.',
        'warning',
        6500
      );
    }
  };

  $('toggle-ui-sounds').onchange = (e) => {
    state.prefs.uiSounds = e.target.checked;
    SoundKit.enabled = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
    if (e.target.checked) SoundKit.playSend();
  };
  $('toggle-show-presence').onchange = (e) => {
    state.prefs.showPresence = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
    registerPresenceHeartbeat();
    toast(e.target.checked ? 'تم إظهار حالة اتصالك وآخر ظهور.' : 'تم إخفاء حالة اتصالك وآخر ظهور عن الجميع.', 'info');
  };
  $('toggle-screen-security').onchange = (e) => { state.prefs.screenSecurity = e.target.checked; saveJSON(STORE.PREFS, state.prefs); };
  $('toggle-sealed-sender').onchange = (e) => { state.prefs.sealedSender = e.target.checked; saveJSON(STORE.PREFS, state.prefs); };
  $('toggle-incognito-kb').onchange = (e) => { state.prefs.incognitoKeyboard = e.target.checked; saveJSON(STORE.PREFS, state.prefs); applyPrivacyPrefsToUI(); };
  $('toggle-intrusion-alerts').onchange = (e) => { state.prefs.intrusionAlerts = e.target.checked; saveJSON(STORE.PREFS, state.prefs); };

  $('btn-setup-totp').onclick = () => {
    const secret = CryptoKit.generateTOTPSecret();
    state.pendingTotpSecret = secret;
    const uri = CryptoKit.buildTotpUri(secret, state.session.username);
    $('btn-open-auth-app').href = uri;
    $('totp-secret-code').textContent = secret;
    $('totp-verify-input').value = '';
    const qrBox = $('totp-qr-box');
    qrBox.innerHTML = '';
    if (window.QRCode) new window.QRCode(qrBox, { text: uri, width: 150, height: 150 });
    $('totp-setup-panel').classList.remove('hidden');
    refreshIcons();
  };

  $('btn-copy-totp-secret').onclick = () => {
    if (!state.pendingTotpSecret) return;
    navigator.clipboard.writeText(state.pendingTotpSecret);
    toast('تم نسخ المفتاح السري.', 'success');
  };

  $('btn-verify-enable-totp').onclick = async () => {
    const code = $('totp-verify-input').value.trim();
    if (!state.pendingTotpSecret) return;
    const valid = await CryptoKit.verifyTOTP(state.pendingTotpSecret, code);
    if (!valid) return toast('الرمز السداسي غير صحيح — تأكد من مطابقته لتطبيق المصادقة الآن.', 'error', 5000);

    await ensureFirebaseAuth();
    state.session.totpEnabled = true;
    state.session.totpSecret = state.pendingTotpSecret;
    state.pendingTotpSecret = null;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.username}`), {
      totpEnabled: true,
      totpSecret: state.session.totpSecret
    });
    refreshTotpUI();
    toast('تم تأكيد وتفعيل تطبيق المصادقة بنجاح!', 'success');
  };

  $('btn-disable-totp').onclick = async () => {
    const ok = await confirmAction({
      title: 'إلغاء ربط تطبيق المصادقة',
      guidance: 'سيؤدي هذا لتعطيل التحقق الإلزامي بخطوتين عند تسجيل الدخول.',
      confirmText: 'إلغاء الربط'
    });
    if (!ok) return;
    await ensureFirebaseAuth();
    state.session.totpEnabled = false;
    state.session.totpSecret = null;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.username}`), { totpEnabled: false, totpSecret: null });
    refreshTotpUI();
    toast('تم إلغاء ربط تطبيق المصادقة.', 'info');
  };

  $('btn-link-google').onclick = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const uidHash = await CryptoKit.sha256Hex(`google-link:${res.user.uid}`);
      await signInAnonymously(auth);
      state.fbReady = true;
      await set(ref(db, `recoveryIndex/${uidHash}`), { username: state.session.username });
      await update(ref(db, `users/${state.session.username}`), { googleLinked: true });
      state.session.googleLinked = true;
      state.session.googleUidHash = uidHash;
      saveJSON(STORE.SESSION, state.session);
      $('google-link-status').textContent = 'مرتبط بنجاح للاستعادة';
      toast('تم ربط حساب Google للاستعادة بنجاح.', 'success');
    } catch (err) {
      toast(err.message || 'تعذر الربط بحساب Google.', 'error');
    }
  };

  $('btn-theme-toggle').onclick = () => {
    const curr = document.documentElement.getAttribute('data-theme') || 'light';
    applyTheme(curr === 'light' ? 'dark' : 'light');
  };

  $('btn-close-broadcast').onclick = () => $('admin-broadcast-bar').classList.add('hidden');

  $('btn-logout').onclick = async () => {
    const ok = await confirmAction({
      title: 'تسجيل الخروج',
      guidance: `تأكد من حفظ اسم المستخدم (@${state.session.username}) وكلمة المرور قبل الخروج.`,
      body: 'لن يخرج التطبيق من هذا المتصفح إلا بتأكيدك الآن.',
      confirmText: 'خروج'
    });
    if (!ok) return;
    if (state.fbReady && state.session && state.device) {
      remove(ref(db, `presence/${state.session.username}/${state.device.deviceId}`)).catch(() => {});
    }
    localStorage.removeItem(STORE.SESSION);
    localStorage.removeItem('barq_v4_session');
    localStorage.removeItem('barq_v3_session');
    location.reload();
  };

  const triggerInstall = async () => {
    if (state.deferredPwaPrompt) {
      state.deferredPwaPrompt.prompt();
      const choice = await state.deferredPwaPrompt.userChoice;
      state.deferredPwaPrompt = null;
      $('pwa-install-banner').classList.add('hidden');
      if (choice.outcome === 'accepted') {
        toast('تم تثبيت BarqChat كتطبيق مستقل على هاتفك!', 'success');
      }
    } else {
      const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      const isInApp = /FBAN|FBAV|Instagram|WhatsApp|Telegram|Line/i.test(navigator.userAgent);
      if (isInApp) {
        toast('أنت تفتح الرابط من داخل تطبيق مراسلة — افتحه في Chrome أو Safari لتثبيته كتطبيق.', 'warning', 7000);
      } else if (isIOS) {
        toast('على آيفون: اضغط زر المشاركة (↑) أسفل Safari ثم اختر "إضافة إلى الشاشة الرئيسية".', 'info', 7000);
      } else {
        toast('من قائمة المتصفح (⋮ بالأعلى) اختر "تثبيت التطبيق" أو "الإضافة إلى الشاشة الرئيسية".', 'info', 7000);
      }
    }
  };
  $('btn-pwa-install-banner').onclick = triggerInstall;
  $('btn-pwa-install-settings').onclick = triggerInstall;
  $('btn-pwa-dismiss').onclick = () => {
    $('pwa-install-banner').classList.add('hidden');
    localStorage.setItem(STORE.PWA_DISMISSED, '1');
  };
}

/* ---------------------------------------------------------
   18. نقطة الانطلاق الخاطفة (Boot Screen -> App Shell فوراً)
   --------------------------------------------------------- */
async function bootstrap() {
  applyTheme(localStorage.getItem(STORE.THEME) || 'light');

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'open_chat' && e.data.chatId && state.session) {
        openFullscreenChat(e.data.chatId);
      }
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPwaPrompt = e;
    if (!localStorage.getItem(STORE.PWA_DISMISSED)) {
      $('pwa-install-banner').classList.remove('hidden');
    }
  });

  const params = new URLSearchParams(location.search);
  if (params.get('invite')) {
    switchAuthTab('register');
    $('auth-invite-code').value = params.get('invite').trim().toUpperCase();
  }
  if (params.get('chat')) {
    state.pendingChatParam = extractUsernameFromText(params.get('chat'));
  }

  bindAllEvents();
  refreshIcons();

  const saved = loadPersistedSession();
  if (saved && saved.username) {
    state.session = saved;
    $('boot-status-text').textContent = 'جاري تأمين الاتصال...';
    const unlocked = await openAppShellInstant();
    if (unlocked) connectRealtimeInBackground();
  } else {
    $('boot-screen').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    const lastUser = localStorage.getItem(STORE.LAST_USER);
    if (lastUser) $('auth-username').value = lastUser;
    connectRealtimeInBackground();
  }
}

bootstrap();
