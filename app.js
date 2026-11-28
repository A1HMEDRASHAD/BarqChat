/* =========================================================
   BarqChat v4 — المحرك الكامل فائق السرعة (app.js)
   Instant Offline-First Boot + Free Usernames + Cloud Contacts
   Regular Groups + 3-Way Voice Calls + Signal Privacy + Confirms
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
  normalizeUsername, isValidUsername, generateRandomUsername, extractUsernameFromText,
  formatFileSize, formatDuration, formatDayDivider, inspectFileSafety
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
  SESSION: 'barq_v4_session',
  DEVICE: 'barq_v4_device',
  PINS: 'barq_v4_pins',
  PREFS: 'barq_v4_prefs',
  SURFACE_CHATS: 'barq_v4_surface_chats',
  VAULT_CHATS: 'barq_v4_vault_chats',
  CALLS: 'barq_v4_calls',
  BLOCKED: 'barq_v4_blocked',
  THEME: 'barq_v4_theme',
  PWA_DISMISSED: 'barq_v4_pwa_dismissed'
};

const state = {
  fbReady: false,
  authMode: 'login',
  appMode: 'surface',      // 'surface' | 'vault'
  activeTab: 'chats',      // 'chats' | 'calls' | 'squads' | 'settings'
  session: null,           // { username, name, bio, avatar, totpEnabled, totpSecret, googleLinked, googleUidHash }
  device: null,            // { deviceId, label, publicKey, privateKey }
  prefs: {
    pushEnabled: false,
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
  callsLog: [],
  missedCallsCount: 0,
  blockedIds: [],
  onlineMap: {},
  activeChatKey: null,
  unreadWhileScrolled: 0,
  searchQuery: '',
  searchFilter: 'all',
  replyTo: null,
  editingMsgId: null,
  selectedMsg: null,
  viewOnceArmed: false,
  pendingTotpSecret: null,
  pendingChatParam: null,
  incomingCallOffer: null,
  callEngine: null,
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
    vibrate: [160, 80, 160],
    tag: chatId ? `barq-${chatId}` : 'barq-general',
    renotify: true,
    data: { url: './index.html', chatId }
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
    $('confirm-guidance').textContent = guidance || 'يرجى مراجعة الإجراء قبل التأكيد.';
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
   4. التخزين المحلي الدائم وإعدادات الخصوصية والمظهر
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

// ترحيل تلقائي لأي جلسة قديمة من الإصدار 3 كي لا يفقد المستخدم تسجيل دخوله
function loadPersistedSession() {
  let saved = loadJSON(STORE.SESSION);
  if (!saved) {
    const legacy = loadJSON('barq_v3_session');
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
  let dev = loadJSON(STORE.DEVICE) || loadJSON('barq_v3_device');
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
  state.chats.surface = loadJSON(STORE.SURFACE_CHATS, null) || loadJSON('barq_v3_surface_chats', {});
  state.chats.vault = loadJSON(STORE.VAULT_CHATS, null) || loadJSON('barq_v3_vault_chats', {});
  state.callsLog = loadJSON(STORE.CALLS, []);
  state.blockedIds = loadJSON(STORE.BLOCKED, []);
  const savedPrefs = loadJSON(STORE.PREFS, {});
  state.prefs = { ...state.prefs, ...savedPrefs };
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
  $('toggle-screen-security').checked = Boolean(state.prefs.screenSecurity);
  $('toggle-sealed-sender').checked = Boolean(state.prefs.sealedSender);
  $('toggle-incognito-kb').checked = Boolean(state.prefs.incognitoKeyboard);
  $('toggle-intrusion-alerts').checked = Boolean(state.prefs.intrusionAlerts);

  const pushLbl = $('push-status-label');
  if (!('Notification' in window)) pushLbl.textContent = 'المتصفح الحالي لا يدعم إشعارات النظام';
  else if (Notification.permission === 'denied') pushLbl.textContent = 'محظورة — اسمح بها من إعدادات المتصفح';
  else if (state.prefs.pushEnabled && Notification.permission === 'granted') pushLbl.textContent = 'مفعّلة — تصل لشريط الهاتف العلوي';
  else pushLbl.textContent = 'تصل الإشعارات لشريط الهاتف العلوي';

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
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#070b14' : '#eef2f8');
  const lbl = $('theme-label');
  if (lbl) lbl.textContent = theme === 'dark' ? 'الوضع الليلي الزجاجي' : 'الوضع النهاري الزجاجي';
}

/* ---------------------------------------------------------
   5. مزامنة جهات الاتصال الموثوقة في Firebase (بدون تخزين رسائل)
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
    members: chat.isGroup ? (chat.members || []) : null,
    admin: chat.isGroup ? (chat.admin || null) : null,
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

async function pullTrustedContactsFromCloud(showToast = false) {
  if (!state.fbReady || !state.session) return;
  try {
    const snap = await get(ref(db, `users/${state.session.username}/contacts`));
    const cloudContacts = snap.val() || {};
    let count = 0;

    for (const [cid, info] of Object.entries(cloudContacts)) {
      if (!info || cid === state.session.username) continue;
      if (state.blockedIds.includes(cid)) continue;

      const entry = ensureChatEntry('surface', cid, {
        name: info.alias || info.name || cid,
        alias: info.alias || '',
        avatar: info.avatar || '',
        bio: info.bio || '',
        isGroup: Boolean(info.isGroup),
        members: info.members || [],
        admin: info.admin || null,
        pendingApproval: false
      });
      entry.pinned = Boolean(info.pinned);
      entry.muted = Boolean(info.muted);
      if (info.alias) entry.alias = info.alias;
      if (info.avatar) entry.avatar = info.avatar;
      if (info.bio) entry.bio = info.bio;
      count++;

      // تحديث بيانات الحساب الحية (الصورة والنبذة والاسم) لجهات الاتصال الفردية
      if (!entry.isGroup) {
        get(ref(db, `users/${cid}`)).then((uSnap) => {
          const u = uSnap.val();
          if (!u) return;
          if (!entry.alias && u.name) entry.name = u.name;
          if (u.avatar !== undefined) entry.avatar = u.avatar || '';
          if (u.bio !== undefined) entry.bio = u.bio || '';
          persistChats('surface');
          if (state.appMode === 'surface') renderContactsList();
        }).catch(() => {});
      }
    }

    persistChats('surface');
    if (state.appMode === 'surface') renderContactsList();
    if (showToast) toast(`تمت مزامنة ${count} جهة اتصال ومجموعة بنجاح.`, 'success');
  } catch (_) {
    if (showToast) toast('تعذر مزامنة جهات الاتصال الآن.', 'warning');
  }
}

/* ---------------------------------------------------------
   6. الإعدادات العامة من Firebase (الدعوات، النطاقات، التنبيهات)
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
   7. المصادقة بأسماء المستخدمين الحرة (@username) + Google + TOTP
   --------------------------------------------------------- */
function switchAuthTab(mode) {
  state.authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');

  $('field-display-name').classList.toggle('hidden', mode === 'login');
  $('auth-invite-wrap').classList.toggle('hidden', mode === 'login');
  $('btn-gen-username').classList.toggle('hidden', mode === 'login');
  $('username-avail-hint').classList.add('hidden');

  $('btn-auth-submit').innerHTML = mode === 'login'
    ? '<span>دخول آمن</span><i data-lucide="arrow-left"></i>'
    : '<span>إنشاء حسابي الآن</span><i data-lucide="sparkles"></i>';
  refreshIcons();
}

let availTimer = null;
function scheduleUsernameCheck(inputEl, hintEl) {
  clearTimeout(availTimer);
  const raw = normalizeUsername(inputEl.value);
  if (!raw) {
    hintEl.classList.add('hidden');
    return;
  }
  if (!isValidUsername(raw)) {
    hintEl.textContent = 'استخدم 3 إلى 24 حرفاً إنجليزياً أو أرقاماً أو _ فقط.';
    hintEl.className = 'field-hint err';
    hintEl.classList.remove('hidden');
    return;
  }
  hintEl.textContent = 'جاري التحقق من التوفر...';
  hintEl.className = 'field-hint';
  hintEl.classList.remove('hidden');

  availTimer = setTimeout(async () => {
    try {
      await ensureFirebaseAuth();
      const snap = await get(ref(db, `users/${raw}/createdAt`));
      if (snap.exists()) {
        hintEl.textContent = `@${raw} مستخدم مسبقاً — جرّب اسماً آخر`;
        hintEl.className = 'field-hint err';
      } else {
        hintEl.textContent = `@${raw} متاح للاستخدام ✓`;
        hintEl.className = 'field-hint ok';
      }
    } catch (_) {
      hintEl.classList.add('hidden');
    }
  }, 350);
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

  const password = $('auth-password').value.trim();
  if (password.length < 6) return toast('أدخل كلمة مرور من 6 أحرف أو أرقام على الأقل.', 'warning');

  $('btn-auth-submit').disabled = true;
  try {
    await ensureFirebaseAuth();
    if (state.authMode === 'register') await registerIdentity(password);
    else await loginIdentity(password);
  } catch (err) {
    toast(err.message || 'تعذر إتمام العملية، تحقق من الاتصال.', 'error');
  } finally {
    $('btn-auth-submit').disabled = false;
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
  const inviteCode = $('auth-invite-code').value.trim().toUpperCase();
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

  await set(ref(db, `users/${username}`), {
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
  });

  if (googleUidHash) await set(ref(db, `recoveryIndex/${googleUidHash}`), { username });
  await set(ref(db, `activity/${username}`), { lastActive: now, createdAt: now, name: displayName });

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
  toast(`أهلاً بك @${username}!`, 'success', 4000);
  await openAppShellInstant();
  connectRealtimeInBackground();
}

async function loginIdentity(password) {
  const rawInput = $('auth-username').value.trim();
  let username = normalizeUsername(rawInput);

  // دعم تسجيل الدخول السريع بالأرقام القديمة (6 أرقام أو BRQ-XXXXXX) أيضاً
  let snap = await get(ref(db, `users/${username}`));
  if (!snap.exists() && /^\d{6}$/.test(username)) {
    const legacyId = `BRQ-${username}`;
    const legacySnap = await get(ref(db, `users/${legacyId}`));
    if (legacySnap.exists()) {
      username = legacyId;
      snap = legacySnap;
    }
  } else if (!snap.exists() && /^brq-\d{6}$/.test(username)) {
    const legacyUpper = username.toUpperCase();
    const legacySnap = await get(ref(db, `users/${legacyUpper}`));
    if (legacySnap.exists()) {
      username = legacyUpper;
      snap = legacySnap;
    }
  }

  const user = snap.val();
  if (!user || user.burned) throw new Error('اسم المستخدم غير موجود أو تم تغييره.');
  if (user.banned) throw new Error('تم تجميد هذا الحساب من الإدارة.');

  const dev = await ensureLocalDevice();
  const h4 = await CryptoKit.hashSecret(password, username);
  const hLegacy = await CryptoKit.sha256Hex(`${username}::${password}`);
  if (h4 !== user.passHash && hLegacy !== user.passHash) {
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

  await set(ref(db, `users/${username}/devices/${dev.deviceId}`), {
    label: dev.label,
    publicKey: dev.publicKey,
    addedAt: existingDevices[dev.deviceId]?.addedAt || now,
    lastSeen: now,
    killCommand: false
  });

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
   8. الفتح الفوري من ذاكرة المتصفح (Instant Boot < 10ms)
      + المزامنة الصامتة في الخلفية
   --------------------------------------------------------- */
async function openAppShellInstant() {
  await ensureLocalDevice();

  // فحص قفل التطبيق المحلي فوراً بدون انتظار الإنترنت
  const pins = loadJSON(STORE.PINS, {});
  if (pins.surfacePinHash) {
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
  renderCallsList();
  refreshIcons();
  return true;
}

async function ensureFirebaseAuth() {
  if (state.fbReady && auth.currentUser) return;
  await signInAnonymously(auth);
  state.fbReady = true;
}

async function connectRealtimeInBackground() {
  try {
    await ensureFirebaseAuth();
    subscribeGlobalConfig();

    if (!state.session) return;
    const { username } = state.session;
    const dev = await ensureLocalDevice();

    // التحقق الصامت في الخلفية من حالة الجهاز والحساب
    const [devSnap, userSnap] = await Promise.all([
      get(ref(db, `users/${username}/devices/${dev.deviceId}`)),
      get(ref(db, `users/${username}`))
    ]);

    if (devSnap.exists() && devSnap.val().killCommand) {
      return executeSelfDestruct('تم إعدام هذا الجهاز عن بُعد.');
    }
    const uData = userSnap.val();
    if (uData) {
      if (uData.banned) return executeSelfDestruct('تم إيقاف هذا الحساب من الإدارة.');
      // تحديث بيانات الجلسة بصمت
      state.session.name = uData.name || state.session.name;
      state.session.bio = uData.bio || '';
      state.session.avatar = uData.avatar || state.session.avatar || '';
      state.session.totpEnabled = Boolean(uData.totpEnabled);
      state.session.totpSecret = uData.totpSecret || null;
      state.session.googleLinked = Boolean(uData.googleLinked);
      saveJSON(STORE.SESSION, state.session);
      refreshTotpUI();
    }

    // تحديث بصمة الجهاز ونبض التواجد
    await set(ref(db, `users/${username}/devices/${dev.deviceId}`), {
      label: dev.label,
      publicKey: dev.publicKey,
      addedAt: devSnap.val()?.addedAt || Date.now(),
      lastSeen: Date.now(),
      killCommand: false
    });

    startRealtimeListeners();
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

  const { username, name } = state.session;
  const { deviceId, label, publicKey } = state.device;

  // 1. تسجيل التواجد اللحظي
  const presRef = ref(db, `presence/${username}/${deviceId}`);
  set(presRef, { online: true, lastSeen: Date.now(), publicKey, label });
  onDisconnect(presRef).remove();
  update(ref(db, `activity/${username}`), { lastActive: Date.now(), name });

  // 2. مراقبة أوامر القتل والحظر
  const u1 = onValue(ref(db, `users/${username}/devices/${deviceId}/killCommand`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم تصفير هذا الجهاز عن بُعد.');
  });
  const u2 = onValue(ref(db, `users/${username}/banned`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم إيقاف هذا الحساب من الإدارة.');
  });

  // 3. الممر المشفر العابر (الرسائل والوسائط تُحذف من السحابة فور الوصول)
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

  // 4. إشارات المكالمات الصوتية الفردية والثلاثية
  const u4 = onChildAdded(ref(db, `signals/${username}/${deviceId}`), async (snap) => {
    const sig = snap.val();
    await remove(snap.ref);
    if (!sig) return;
    // تجاهل إشارات المكالمات القديمة (أكثر من 45 ثانية)
    if (sig.type === 'call_offer' && sig.ts && (Date.now() - sig.ts > 45000)) return;
    handleIncomingCallSignal(sig);
  });

  // 5. تنبيهات الاختراق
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

  // 6. إشعارات الإدارة الخاصة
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
   9. محرك المكالمات الصوتية الفردية والثلاثية (بلا قيد "متصل")
   --------------------------------------------------------- */
async function sendCallSignalToUser(targetUsername, sig) {
  await ensureFirebaseAuth();
  const [userDevSnap, presSnap] = await Promise.all([
    get(ref(db, `users/${targetUsername}/devices`)),
    get(ref(db, `presence/${targetUsername}`))
  ]);

  const deviceIds = new Set();
  const userDevs = userDevSnap.val() || {};
  for (const [dId, info] of Object.entries(userDevs)) {
    if (info && !info.killCommand) deviceIds.add(dId);
  }
  const presDevs = presSnap.val() || {};
  for (const dId of Object.keys(presDevs)) {
    if (dId !== 'typing') deviceIds.add(dId);
  }

  if (deviceIds.size === 0) {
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
    Array.from(deviceIds).map((devId) =>
      push(ref(db, `signals/${targetUsername}/${devId}`), payload)
    )
  );
}

function initVoiceCallEngine() {
  state.callEngine = new VoiceCallEngine({
    audioContainer: $('remote-audio-container'),
    sendSignal: sendCallSignalToUser,
    onStateChange: (callState) => {
      if (callState === 'calling') {
        $('call-status-text').textContent = 'جاري الرنين...';
        SoundKit.startRingtone('outgoing');
      } else if (callState === 'connecting') {
        $('call-status-text').textContent = 'جاري تأمين القناة الصوتية...';
        SoundKit.stopRingtone();
      } else if (callState === 'connected') {
        SoundKit.stopRingtone();
        const total = state.callEngine.peers.size + 1;
        $('call-status-text').textContent = total === 3 ? 'مكالمة ثلاثية مشفرة نشطة' : 'مكالمة مشفرة نشطة';
        $('call-timer-text').classList.remove('hidden');
      }
      updateCallAddThirdVisibility();
    },
    onParticipantsChange: (participants) => {
      renderCallParticipants(participants);
      updateCallAddThirdVisibility();
    },
    onTimerTick: (sec) => {
      $('call-timer-text').textContent = formatDuration(sec);
    },
    onEnded: ({ peerId, duration, direction, reason }) => {
      SoundKit.stopRingtone();
      $('voice-call-overlay').classList.add('hidden');
      $('call-timer-text').classList.add('hidden');
      $('call-timer-text').textContent = '00:00';
      closeModal('add-call-peer-modal');
      state.incomingCallOffer = null;

      const peerInfo = state.chats.surface[peerId] || state.chats.vault[peerId];
      recordCallLog({
        peerId,
        name: peerInfo?.name || peerId,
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
}

function updateCallAddThirdVisibility() {
  const canAdd = Boolean(state.callEngine && state.callEngine.canAddParticipant());
  $('btn-call-add-third').classList.toggle('hidden', !canAdd);
  const count = state.callEngine ? state.callEngine.peers.size + 1 : 2;
  $('call-mode-label').textContent = count >= 3
    ? 'مكالمة ثلاثية مشفرة (3/3)'
    : 'مكالمة صوتية مشفرة';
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

  $('call-peer-name').textContent = names.join(' و ') || 'مكالمة';
}

async function startVoiceCall(peerUsername) {
  const peerId = normalizeUsername(peerUsername);
  if (!peerId || peerId === state.session.username) return;
  if (state.callEngine.isActive()) return toast('هناك مكالمة جارية بالفعل.', 'warning');

  SoundKit.unlock();
  const chat = getCurrentChats()[peerId] || state.chats.surface[peerId] || state.chats.vault[peerId];
  const meta = { name: chat?.name || peerId, avatar: chat?.avatar || '' };

  showCallOverlay({ participants: [{ id: peerId, ...meta, connected: false }], incoming: false });
  const callId = `CALL-${Date.now()}`;

  try {
    await state.callEngine.startOutgoingCall(peerId, callId, meta);
  } catch (err) {
    SoundKit.stopRingtone();
    $('voice-call-overlay').classList.add('hidden');
    toast(err.message || 'تعذر بدء المكالمة — تأكد من السماح بالميكروفون.', 'error', 5000);
  }
}

async function inviteThirdParticipantToCall(rawUsername) {
  const thirdId = normalizeUsername(rawUsername);
  if (!thirdId || thirdId === state.session.username) {
    return toast('أدخل اسم مستخدم صحيحاً.', 'warning');
  }
  if (!state.callEngine.canAddParticipant()) {
    return toast('الحد الأقصى للمكالمة هو 3 أشخاص فقط.', 'warning');
  }

  try {
    const uSnap = await get(ref(db, `users/${thirdId}`));
    if (!uSnap.exists() || uSnap.val().burned) {
      return toast('اسم المستخدم غير موجود.', 'error');
    }
    const u = uSnap.val();
    const localChat = state.chats.surface[thirdId] || state.chats.vault[thirdId];
    const meta = { name: localChat?.name || u.name || thirdId, avatar: u.avatar || '' };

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
      existingPeers: sig.existingPeers || [],
      iceQueue: []
    };

    const previewPeers = [
      { id: fromId, name: state.incomingCallOffer.peerName, avatar: state.incomingCallOffer.peerAvatar, connected: false },
      ...(state.incomingCallOffer.existingPeers || []).map((p) => ({ ...p, connected: true }))
    ];

    showCallOverlay({ participants: previewPeers, incoming: true });
    SoundKit.startRingtone('incoming');
    sendExternalNotification('مكالمة صوتية واردة', `${state.incomingCallOffer.peerName} يتصل بك عبر BarqChat`, fromId);
    return;
  }

  if (sig.type === 'call_ice' && state.incomingCallOffer && !state.callEngine.isActive()) {
    if (sig.callId === state.incomingCallOffer.callId && sig.candidate) {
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

function showCallOverlay({ participants, incoming }) {
  renderCallParticipants(participants);
  $('call-status-text').textContent = incoming
    ? (participants.length > 1 ? 'مكالمة ثلاثية واردة...' : 'مكالمة صوتية واردة...')
    : 'جاري الاتصال...';
  $('call-timer-text').classList.add('hidden');
  $('call-incoming-actions').classList.toggle('hidden', !incoming);
  $('call-active-actions').classList.toggle('hidden', incoming);
  $('btn-call-mute').classList.remove('active');
  $('btn-call-speaker').classList.add('active');
  updateCallAddThirdVisibility();
  $('voice-call-overlay').classList.remove('hidden');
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
    list.innerHTML = `<div class="empty-clean glass-card"><i data-lucide="phone"></i><strong>لا توجد مكالمات بعد</strong><small>اضغط زر اتصال أو اتصل من أي محادثة؛ ويمكنك إضافة شخص ثالث أثناء المكالمة</small></div>`;
    refreshIcons();
    return;
  }

  for (const call of state.callsLog) {
    const card = document.createElement('div');
    card.className = 'glass-chat-card';
    card.onclick = () => startVoiceCall(call.peerId);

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
    callBtn.onclick = (e) => { e.stopPropagation(); startVoiceCall(call.peerId); };

    card.append(av, body, callBtn);
    list.appendChild(card);
  }
  refreshIcons();
}

/* ---------------------------------------------------------
   10. إرسال واستقبال الحزم المشفرة (المحادثات + المجموعات + الفرق)
   --------------------------------------------------------- */
async function sendEncryptedToUser(targetUsername, packet) {
  await ensureFirebaseAuth();
  const userSnap = await get(ref(db, `users/${targetUsername}`));
  const user = userSnap.val();
  if (!user || user.burned || user.banned) throw new Error(`المستخدم @${targetUsername} غير متاح.`);

  const sealedPacket = { ...packet, fromUsername: state.session.username };
  const envelopeFrom = state.prefs.sealedSender ? 'sealed' : state.session.username;
  const plain = JSON.stringify(sealedPacket);
  const devices = user.devices || {};
  let sentCount = 0;

  for (const [devId, devInfo] of Object.entries(devices)) {
    if (!devInfo || devInfo.killCommand || !devInfo.publicKey) continue;
    const enc = await CryptoKit.encryptPayload(devInfo.publicKey, plain);
    await push(ref(db, `mailbox/${targetUsername}/${devId}`), {
      fromBarqId: envelopeFrom,
      enc,
      ts: Date.now()
    });
    sentCount++;
  }

  if (sentCount === 0 && user.publicKey) {
    const enc = await CryptoKit.encryptPayload(user.publicKey, plain);
    await push(ref(db, `mailbox/${targetUsername}/default`), {
      fromBarqId: envelopeFrom,
      enc,
      ts: Date.now()
    });
  }
}

async function handleIncomingPacket(fromUsername, packet) {
  if (state.blockedIds.includes(fromUsername)) return;

  const mode = packet.vault ? 'vault' : 'surface';
  const chatKey = packet.groupId || packet.squadId || fromUsername;

  // 1. إيصالات القراءة والاستلام (✓✓)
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
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages();
      if (state.appMode === mode) renderContactsList();
    }
    return;
  }

  // 2. التفاعل على رسالة
  if (packet.type === 'react') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    const msg = chat.messages.find((m) => m.msgId === packet.msgId);
    if (msg) {
      msg.reactions = msg.reactions || {};
      if (packet.emoji) msg.reactions[fromUsername] = packet.emoji;
      else delete msg.reactions[fromUsername];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages();
    }
    return;
  }

  // 3. تعديل أو حذف رسالة لدى الجميع
  if (packet.type === 'edit_msg') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    const msg = chat.messages.find((m) => m.msgId === packet.msgId);
    if (msg) {
      msg.text = packet.text;
      msg.edited = true;
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages();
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
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages();
      if (state.appMode === mode) renderContactsList();
    }
    return;
  }

  // 4. الأوامر الفورية (تدمير، مجموعات، فرق، تثبيت رسالة، تغيير اسم مستخدم)
  if (packet.type === 'command') {
    handleIncomingCommand(fromUsername, packet.command, packet.payload || {});
    return;
  }

  // 5. رسالة جديدة
  const isKnown = Boolean(state.chats[mode][chatKey]);
  const isMulti = Boolean(packet.groupId || packet.squadId);
  const chat = ensureChatEntry(mode, chatKey, {
    name: packet.groupName || packet.squadName || packet.senderName || fromUsername,
    avatar: isMulti ? '' : (packet.senderAvatar || ''),
    bio: isMulti ? '' : (packet.senderBio || ''),
    isGroup: Boolean(packet.groupId),
    isSquad: Boolean(packet.squadId),
    members: packet.groupMembers || packet.squadMembers || [],
    admin: packet.groupAdmin || null,
    leader: packet.squadLeader || null,
    pendingApproval: !isKnown && !isMulti
  });

  if (!isMulti && packet.senderAvatar) chat.avatar = packet.senderAvatar;
  if (!isMulti && packet.senderBio !== undefined) chat.bio = packet.senderBio;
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
        toast(`${chat.name}: ${senderPrefix}${preview}`, 'info');
        sendExternalNotification(chat.name, `${senderPrefix}${preview}`, chatKey);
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
  } else if (command === 'group_invite') {
    const chat = ensureChatEntry('surface', payload.groupId, {
      name: payload.name,
      isGroup: true,
      members: payload.members,
      admin: payload.admin,
      pendingApproval: false
    });
    chat.messages.push({ type: 'system', text: `تمت إضافتك إلى المجموعة "${payload.name}"`, ts: Date.now() });
    persistChats('surface');
    syncContactToCloud(chat);
    if (state.appMode === 'surface') renderContactsList();
    toast(`تمت إضافتك إلى مجموعة: ${payload.name}`, 'info');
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
        renderMessages();
      }
    }
  } else if (command === 'username_changed' && payload.newUsername) {
    const newId = normalizeUsername(payload.newUsername);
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
        }
      }
    }
    renderContactsList();
  }
}

/* ---------------------------------------------------------
   11. التنقل، الخزنة العميقة، وقائمة البطاقات الزجاجية المنحنية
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
      isGroup: Boolean(meta.isGroup),
      isSquad: Boolean(meta.isSquad),
      members: meta.members || [],
      admin: meta.admin || null,
      leader: meta.leader || null,
      pendingApproval: Boolean(meta.pendingApproval),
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
    if (meta.members && meta.members.length) c.members = meta.members;
  }
  return state.chats[mode][key];
}

function updateNavBadges() {
  const unreadTotal = Object.values(getCurrentChats())
    .filter((c) => !c.isSquad)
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
    .filter((c) => !c.isSquad)
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.lastTs || 0) - (a.lastTs || 0);
    });

  if (state.searchFilter === 'unread') chats = chats.filter((c) => (c.unread || 0) > 0);
  else if (state.searchFilter === 'groups') chats = chats.filter((c) => Boolean(c.isGroup));
  else if (state.searchFilter === 'online') chats = chats.filter((c) => Boolean(state.onlineMap[c.id]));
  else if (state.searchFilter === 'media') chats = chats.filter((c) => c.messages.some((m) => m.kind === 'image' || m.kind === 'file'));
  else if (state.searchFilter === 'audio') chats = chats.filter((c) => c.messages.some((m) => m.kind === 'voice'));

  if (qLower.length >= 2) {
    const hits = [];
    for (const c of Object.values(getCurrentChats()).filter((x) => !x.isSquad)) {
      for (const m of c.messages) {
        if (!m.deleted && m.text && m.text.toLowerCase().includes(qLower)) {
          hits.push({ chatId: c.id, chatName: c.name, text: m.text });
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
    chats = chats.filter((c) => c.name.toLowerCase().includes(qLower) || c.id.toLowerCase().includes(qLower));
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
    card.style.animationDelay = `${Math.min(idx * 25, 180)}ms`;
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
      av.textContent = (chat.name || 'ب').charAt(0);
    }
    if (!chat.isGroup && state.onlineMap[chat.id]) {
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
      const tick = last.direction === 'outgoing' ? (last.status === 'read' ? '✓✓ ' : '✓ ') : '';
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
   12. شاشة المحادثة الكاملة + الرسالة المثبتة + ملف الشخص/المجموعة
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

function watchPeerPresence(peerUsername) {
  state.chatUnsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.chatUnsubscribers = [];
  if (!state.fbReady || !peerUsername) return;

  const uPres = onValue(ref(db, `presence/${peerUsername}`), (snap) => {
    const val = snap.val() || {};
    const isOnline = Object.keys(val).some((k) => k !== 'typing');
    state.onlineMap[peerUsername] = isOnline;
    if (state.activeChatKey === peerUsername) {
      $('chat-online-indicator').classList.toggle('hidden', !isOnline);
      const st = $('chat-peer-status');
      st.textContent = isOnline ? 'متصل الآن' : `@${peerUsername}`;
      st.classList.toggle('online', isOnline);
    }
  });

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

  state.chatUnsubscribers.push(uPres, uTyp);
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
  updateAvatarUI($('chat-avatar-img'), $('chat-avatar-fallback'), chat.avatar, chat.isSquad ? 'ف' : (chat.isGroup ? 'م' : chat.name));
  $('chat-peer-status').textContent = chat.isSquad
    ? `فرقة مشفرة • ${chat.members.length} أعضاء`
    : chat.isGroup
    ? `مجموعة • ${chat.members.length} أعضاء`
    : `@${chat.id}`;
  $('chat-peer-status').classList.remove('online');
  $('chat-online-indicator').classList.add('hidden');

  $('btn-voice-call').classList.toggle('hidden', isMulti);
  $('btn-disband-squad').classList.toggle('hidden', !(state.appMode === 'vault' && chat.isSquad && chat.leader === state.session.username));
  $('stranger-bar').classList.toggle('hidden', !chat.pendingApproval);
  updateDisappearingBanner(chat);
  updatePinnedMsgBar(chat);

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
    watchPeerPresence(chat.id);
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
  if (state.activeTab === 'squads') renderSquadsList();
}

async function openPeerProfileModal() {
  if (!state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  const isMulti = Boolean(chat.isGroup || chat.isSquad);
  $('peer-prof-title').textContent = chat.isSquad ? 'معلومات الفرقة الآمنة' : chat.isGroup ? 'معلومات المجموعة' : 'معلومات جهة الاتصال';
  $('peer-prof-name').textContent = chat.alias || chat.name;
  $('peer-prof-id').textContent = isMulti ? `${chat.members.length} أعضاء` : `@${chat.id}`;
  updateAvatarUI($('peer-prof-avatar-img'), $('peer-prof-avatar-fallback'), chat.avatar, chat.name);

  const bioEl = $('peer-prof-bio');
  if (!isMulti && chat.bio) {
    bioEl.textContent = chat.bio;
    bioEl.classList.remove('hidden');
  } else {
    bioEl.classList.add('hidden');
  }

  $('peer-prof-status').textContent = isMulti
    ? (chat.isSquad ? 'تشفير طرف لطرف مع علامة مائية' : 'مجموعة مشفرة بلا تخزين سحابي للرسائل')
    : (state.onlineMap[chat.id] ? 'متصل الآن' : 'حالة آخر ظهور محمية للخصوصية');

  $('peer-alias-wrap').classList.toggle('hidden', isMulti);
  $('peer-alias-input').value = chat.alias || chat.name || '';
  $('btn-peer-call').classList.toggle('hidden', isMulti);
  $('peer-disappear-box').classList.toggle('hidden', isMulti);
  $('peer-safety-box').classList.toggle('hidden', isMulti);
  $('btn-peer-nuke').classList.toggle('hidden', isMulti);
  $('btn-peer-block').classList.toggle('hidden', isMulti);
  $('btn-peer-report').classList.toggle('hidden', isMulti);

  const membersBox = $('peer-group-members-box');
  if (isMulti) {
    const mList = $('peer-group-members-list');
    mList.innerHTML = '';
    (chat.members || []).forEach((m) => {
      const chip = document.createElement('span');
      chip.className = 'member-chip';
      chip.textContent = m === state.session.username ? `@${m} (أنت)` : `@${m}`;
      mList.appendChild(chip);
    });
    membersBox.classList.remove('hidden');
  } else {
    membersBox.classList.add('hidden');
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
      const uSnap = await get(ref(db, `users/${chat.id}`));
      const u = uSnap.val() || {};
      if (u.bio) {
        chat.bio = u.bio;
        bioEl.textContent = u.bio;
        bioEl.classList.remove('hidden');
      }
      const blocks = await CryptoKit.generateSafetyNumber(
        state.session.username, state.device.publicKey, chat.id, u.publicKey || ''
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
   13. إرسال الرسائل، التعديل، التحويل، والوسائط بمؤشر رفع حي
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
    groupAdmin: chat.isGroup ? chat.admin : null,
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

  chat.messages.push({ ...packet, direction: 'outgoing', status: 'sent' });
  chat.lastTs = packet.ts;
  persistChats();
  renderMessages(true);

  const targets = (chat.isGroup || chat.isSquad)
    ? chat.members.filter((m) => m !== state.session.username)
    : [chat.id];
  try {
    for (const tId of targets) await sendEncryptedToUser(tId, packet);
  } catch (err) {
    toast(err.message || 'تعذر الإرسال، تحقق من الإنترنت.', 'error');
  }
}

async function handleSendAttachment(file, { isVoice = false, viewOnce = false, duration = 0 } = {}) {
  if (!file || !state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  acceptStrangerAutomatically(chat);
  showUploadStatus(true, isVoice ? 'جاري تشفير وإرسال الرسالة الصوتية...' : 'جاري ضغط وتشفير المرفق وإرساله...');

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
      groupAdmin: chat.isGroup ? chat.admin : null,
      squadId: chat.isSquad ? chat.id : null,
      squadName: chat.isSquad ? chat.name : null,
      squadMembers: chat.isSquad ? chat.members : null,
      squadLeader: chat.isSquad ? chat.leader : null,
      senderName: state.session.name,
      senderAvatar: state.session.avatar || ''
    };

    state.replyTo = null;
    $('reply-bar').classList.add('hidden');

    chat.messages.push({ ...packet, direction: 'outgoing', status: 'sent', opened: false });
    chat.lastTs = packet.ts;
    persistChats();
    renderMessages(true);

    const targets = (chat.isGroup || chat.isSquad)
      ? chat.members.filter((m) => m !== state.session.username)
      : [chat.id];
    for (const tId of targets) await sendEncryptedToUser(tId, packet);
  } catch (err) {
    toast(err.message || 'تعذر إرسال المرفق.', 'error', 5000);
  } finally {
    showUploadStatus(false);
  }
}

/* ---------------------------------------------------------
   14. رسم الرسائل، التفاعلات، التثبيت، التحويل، والوسائط
   --------------------------------------------------------- */
function openMessageActionSheet(msg) {
  if (msg.deleted) return;
  state.selectedMsg = msg;
  const isMine = msg.direction === 'outgoing';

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
      ticks.textContent = (msg.status === 'delivered' || msg.status === 'read') ? '✓✓' : '✓';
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
      $('btn-lightbox-download').download = msg.fileName || 'barqchat-image.jpg';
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
   15. ماسح QR، تغيير اسم المستخدم، المصادقة، والأجهزة
   --------------------------------------------------------- */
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
          await update(ref(db, `users/${state.session.username}/devices/${devId}`), { killCommand: true });
          await remove(ref(db, `presence/${state.session.username}/${devId}`));
          toast('تم إعدام الجهاز عن بُعد.', 'success');
          renderSettingsDevices();
        };
        row.appendChild(btn);
      }

      container.appendChild(row);
    }
  } catch (_) {}
}

async function startChatWithUsername(rawInput) {
  const peerId = extractUsernameFromText(rawInput) || normalizeUsername(rawInput);
  if (!peerId || peerId === state.session.username) {
    return toast('أدخل اسم مستخدم صحيحاً.', 'warning');
  }

  try {
    await ensureFirebaseAuth();
    let lookupId = peerId;
    let snap = await get(ref(db, `users/${lookupId}`));
    if (!snap.exists() && /^\d{6}$/.test(lookupId)) {
      const legacySnap = await get(ref(db, `users/BRQ-${lookupId}`));
      if (legacySnap.exists()) { lookupId = `BRQ-${lookupId}`; snap = legacySnap; }
    }

    if (!snap.exists() || snap.val().burned) {
      return toast(`لم يتم العثور على المستخدم @${peerId}`, 'error');
    }

    const user = snap.val();
    const chat = ensureChatEntry(state.appMode, lookupId, {
      name: user.name || lookupId,
      avatar: user.avatar || '',
      bio: user.bio || '',
      pendingApproval: false
    });
    persistChats();
    if (state.appMode === 'surface') syncContactToCloud(chat);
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
   16. ربط كافة الأحداث ونوافذ التأكيد الشاملة
   --------------------------------------------------------- */
function bindAllEvents() {
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  // تسجيل الدخول وإنشاء اسم مستخدم حر
  $('tab-login').onclick = () => switchAuthTab('login');
  $('tab-register').onclick = () => switchAuthTab('register');
  $('auth-form').onsubmit = handleAuthSubmit;
  $('btn-google-auth').onclick = handleGoogleAuth;
  $('btn-auth-about').onclick = () => openModal('about-modal');
  $('btn-open-about').onclick = () => openModal('about-modal');
  $('btn-duress-guide').onclick = () => openModal('duress-guide-modal');

  $('auth-username').addEventListener('input', () => {
    if (state.authMode === 'register') {
      scheduleUsernameCheck($('auth-username'), $('username-avail-hint'));
    }
  });
  $('btn-gen-username').onclick = async () => {
    const gen = await generateAvailableUsername();
    $('auth-username').value = gen;
    scheduleUsernameCheck($('auth-username'), $('username-avail-hint'));
  };

  // التنقل السفلي العائم
  document.querySelectorAll('.nav-pill-btn').forEach((btn) => {
    btn.onclick = () => switchMainView(btn.dataset.view);
  });

  // الشريط العلوي النظيف (الضغط المطول يفتح الخزنة، والضغط العادي يغلقها)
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

  // البحث الذكي والفلاتر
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

  // ماسح QR
  $('btn-scan-qr-search').onclick = openQRScannerModal;
  $('btn-scan-qr-settings').onclick = openQRScannerModal;
  $('btn-scan-qr-from-new').onclick = () => { closeModal('new-chat-modal'); openQRScannerModal(); };
  $('btn-close-qr-scanner').onclick = closeQRScannerModal;

  // نافذة محادثة فردية / مجموعة عادية جديدة
  $('btn-new-chat-top').onclick = () => {
    $('peer-id-input').value = '';
    $('group-name-input').value = '';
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
      guidance: `سيتم إنشاء المجموعة "${name}" وإضافة ${members.length} أعضاء إليها فوراً.`,
      body: 'هل تؤكد إنشاء المجموعة؟',
      confirmText: 'إنشاء المجموعة'
    });
    if (!ok) return;

    const groupId = `GRP-${Date.now().toString(36).toUpperCase()}`;
    const groupChat = ensureChatEntry('surface', groupId, {
      name,
      isGroup: true,
      members,
      admin: state.session.username,
      pendingApproval: false
    });
    groupChat.messages.push({ type: 'system', text: `أنشأتَ المجموعة "${name}"`, ts: Date.now() });
    persistChats('surface');
    syncContactToCloud(groupChat);

    const payload = { groupId, name, members, admin: state.session.username };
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

  // مكالمة جديدة من تبويب المكالمات
  $('btn-new-call').onclick = async () => {
    const raw = await promptInputModal({
      title: 'مكالمة صوتية جديدة',
      desc: 'أدخل اسم المستخدم الذي تريد الاتصال به الآن:',
      placeholder: 'مثال: ahmed'
    });
    const peerId = normalizeUsername(raw);
    if (peerId && isValidUsername(peerId)) startVoiceCall(peerId);
    else if (raw) toast('اسم المستخدم غير صحيح.', 'warning');
  };

  // فرقة آمنة جديدة داخل الخزنة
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
      body: 'هل تؤكد التشكيل؟',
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

  // شاشة المحادثة وزر النزول السريع والرسالة المثبتة
  $('btn-chat-back').onclick = closeFullscreenChat;
  $('btn-open-peer-profile').onclick = openPeerProfileModal;
  $('btn-chat-info').onclick = openPeerProfileModal;
  $('btn-voice-call').onclick = () => startVoiceCall(state.activeChatKey);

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

  // أزرار ملف الشخص/المجموعة (جميعها محمية بنافذة تأكيد واضحة)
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

  $('btn-peer-call').onclick = () => { closeModal('peer-profile-modal'); startVoiceCall(state.activeChatKey); };

  $('btn-peer-pin').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ok = await confirmAction({
      title: chat.pinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة بالأعلى',
      guidance: chat.pinned ? 'ستعود المحادثة لترتيبها الزمني العادي.' : 'ستظهر هذه المحادثة دائماً في قمة قائمة الدردشات.',
      confirmText: chat.pinned ? 'إلغاء التثبيت' : 'تثبيت الآن'
    });
    if (!ok) return;
    chat.pinned = !chat.pinned;
    persistChats();
    if (state.appMode === 'surface') syncContactToCloud(chat);
    $('peer-pin-label').textContent = chat.pinned ? 'إلغاء التثبيت' : 'تثبيت';
    toast(chat.pinned ? 'تم تثبيت المحادثة.' : 'تم إلغاء التثبيت.', 'info');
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

  $('peer-disappear-select').onchange = async (e) => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ms = Number(e.target.value || 0);
    const ok = await confirmAction({
      title: 'تغيير مؤقت الاختفاء الذاتي',
      guidance: ms > 0 ? 'ستختفي الرسائل الجديدة تلقائياً بعد المدة المختارة.' : 'ستبقى الرسائل الجديدة محفوظة على جهازك دون حذف تلقائي.',
      confirmText: 'اعتماد'
    });
    if (!ok) {
      e.target.value = String(chat.disappearMs || 0);
      return;
    }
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
      title: 'مسح الرسائل من جهازك',
      guidance: 'ستُحذف جميع الرسائل من جهازك مع بقاء جهة الاتصال في قائمتك.',
      confirmText: 'مسح الرسائل'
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

  $('btn-peer-remove-contact').onclick = async () => {
    const targetId = state.activeChatKey;
    if (!targetId) return;
    const ok = await confirmAction({
      title: 'حذف جهة الاتصال نهائياً',
      guidance: 'سيتم حذف جهة الاتصال والمحادثة من جهازك ومن قائمة جهات الاتصال المحفوظة في Firebase.',
      body: 'هل تؤكد الحذف النهائي؟',
      confirmText: 'حذف نهائي'
    });
    if (!ok) return;
    await removeContactFromCloud(targetId);
    delete getCurrentChats()[targetId];
    persistChats();
    closeModal('peer-profile-modal');
    closeFullscreenChat();
    toast('تم حذف جهة الاتصال من الجهاز والسحابة.', 'info');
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
      guidance: `سيتم رفع البلاغ ضد @${targetId} إلى لوحة إدارة BarqChat.`,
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

  // شريط المراسلين الجدد (سيجنال)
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

  // شريط إجراءات الرسالة (تفاعل، رد، تثبيت، تحويل، نسخ، تعديل، حذف)
  $('msg-action-modal').onclick = (e) => {
    if (e.target === $('msg-action-modal')) closeModal('msg-action-modal');
  };

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.onclick = () => {
      const msg = state.selectedMsg;
      const chat = getCurrentChats()[state.activeChatKey];
      if (!msg || !chat) return;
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
      senderName: msg.direction === 'outgoing' ? 'أنت' : (msg.senderName || chat.name),
      text: msg.kind === 'voice' ? 'رسالة صوتية' : msg.kind === 'image' ? 'صورة' : msg.kind === 'file' ? msg.fileName : msg.text
    };
    $('reply-sender-name').textContent = state.replyTo.senderName;
    $('reply-preview-text').textContent = state.replyTo.text;
    $('reply-bar').classList.remove('hidden');
    closeModal('msg-action-modal');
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
        persistChats();

        const recips = (c.isGroup || c.isSquad) ? c.members.filter((m) => m !== state.session.username) : [c.id];
        for (const rId of recips) sendEncryptedToUser(rId, fwdPacket).catch(() => {});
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

  // أزرار المكالمة الصوتية وإضافة الشخص الثالث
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
        offer.existingPeers
      );
      for (const iceSig of offer.iceQueue) {
        await state.callEngine.handleSignal(iceSig);
      }
      state.incomingCallOffer = null;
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
    refreshIcons();
  };
  $('btn-call-speaker').onclick = () => {
    const spk = state.callEngine.toggleSpeaker();
    $('btn-call-speaker').classList.toggle('active', spk);
    $('btn-call-speaker').innerHTML = spk ? '<i data-lucide="volume-2"></i>' : '<i data-lucide="volume-1"></i>';
    refreshIcons();
  };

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

  // عارض الصور بملء الشاشة
  $('btn-close-lightbox').onclick = () => {
    $('lightbox-modal').classList.add('hidden');
    $('lightbox-img').src = '';
  };

  // إرسال النص ومؤشر الكتابة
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

  // المرفقات والصور لمرة واحدة
  $('btn-once-mode').onclick = () => {
    state.viewOnceArmed = !state.viewOnceArmed;
    $('btn-once-mode').classList.toggle('active-once', state.viewOnceArmed);
    toast(state.viewOnceArmed ? 'العرض لمرة واحدة مفعّل للصورة القادمة.' : 'تم إلغاء العرض لمرة واحدة.', 'info');
  };
  $('btn-attach-file').onclick = () => $('file-input').click();
  $('file-input').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const viewOnce = state.viewOnceArmed && file.type.startsWith('image/');
    state.viewOnceArmed = false;
    $('btn-once-mode').classList.remove('active-once');
    await handleSendAttachment(file, { isVoice: false, viewOnce });
  };

  // التسجيل الصوتي
  $('btn-voice-record').onclick = async () => {
    try {
      state.voiceRecorder = new VoiceRecorder((sec) => { $('voice-timer').textContent = formatDuration(sec); });
      await state.voiceRecorder.start();
      $('voice-timer').textContent = '00:00';
      $('voice-once-check').checked = false;
      $('text-composer-row').classList.add('hidden');
      $('voice-recording-bar').classList.remove('hidden');
      sendTypingState('recording');
    } catch (err) {
      toast(err.message || 'تعذر فتح الميكروفون.', 'error');
    }
  };
  $('btn-voice-cancel').onclick = () => {
    if (state.voiceRecorder) state.voiceRecorder.cancel();
    $('voice-recording-bar').classList.add('hidden');
    $('text-composer-row').classList.remove('hidden');
    sendTypingState('idle');
  };
  $('btn-voice-send').onclick = async () => {
    if (!state.voiceRecorder) return;
    const once = $('voice-once-check').checked;
    const res = await state.voiceRecorder.stop();
    $('voice-recording-bar').classList.add('hidden');
    $('text-composer-row').classList.remove('hidden');
    sendTypingState('idle');
    if (res && res.blob.size > 0) {
      await handleSendAttachment(res.blob, { isVoice: true, viewOnce: once, duration: res.duration });
    }
  };

  // إعدادات الملف الشخصي، النبذة، QR، وتغيير اسم المستخدم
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
      toast('تم تحديث صورتك الشخصية بنجاح.', 'success');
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

  // نافذة تغيير اسم المستخدم (يدوياً أو تلقائياً)
  $('btn-change-username').onclick = () => {
    $('new-username-input').value = '';
    $('new-username-hint').classList.add('hidden');
    openModal('change-username-modal');
  };
  $('new-username-input').addEventListener('input', () => {
    scheduleUsernameCheck($('new-username-input'), $('new-username-hint'));
  });
  $('btn-gen-new-username').onclick = async () => {
    const gen = await generateAvailableUsername();
    $('new-username-input').value = gen;
    scheduleUsernameCheck($('new-username-input'), $('new-username-hint'));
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

    try {
      await ensureFirebaseAuth();
      const exists = await get(ref(db, `users/${newUsername}/createdAt`));
      if (exists.exists()) return toast(`@${newUsername} مستخدم بالفعل، اختر اسماً آخر.`, 'error');

      const oldUsername = state.session.username;
      const oldSnap = await get(ref(db, `users/${oldUsername}`));
      const oldUser = oldSnap.val();
      if (!oldUser) return;

      await set(ref(db, `users/${newUsername}`), { ...oldUser, burned: false, createdAt: Date.now() });
      await update(ref(db, `users/${oldUsername}`), { burned: true, devices: null });
      await remove(ref(db, `presence/${oldUsername}`));

      if (state.session.googleUidHash) {
        await set(ref(db, `recoveryIndex/${state.session.googleUidHash}`), { username: newUsername });
      }

      // إشعار جهات الاتصال بالتحديث الجديد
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
      closeModal('change-username-modal');
      toast(`تم تغيير اسم المستخدم إلى @${newUsername}`, 'success', 4500);
      location.reload();
    } catch (err) {
      toast(err.message || 'تعذر تغيير اسم المستخدم.', 'error');
    }
  };

  $('btn-sync-contacts-now').onclick = () => pullTrustedContactsFromCloud(true);

  // التمويه وأمان الشاشة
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
      if (state.session) $('privacy-curtain').classList.remove('hidden');
    } else if (!document.hidden && state.session) {
      // عند العودة من تطبيق آخر نجدد التواجد بصمت في الخلفية دون إغلاق الجلسة
      if (state.fbReady && state.device) {
        set(ref(db, `presence/${state.session.username}/${state.device.deviceId}`), {
          online: true, lastSeen: Date.now(), publicKey: state.device.publicKey, label: state.device.label
        }).catch(() => {});
      }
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

  // حفظ الرموز الثلاثية
  $('btn-save-pins').onclick = async () => {
    const sPin = $('input-surface-pin').value.trim();
    const vPin = $('input-vault-pin').value.trim();
    const dPin = $('input-duress-pin').value.trim();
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

  // مفاتيح الخصوصية والإشعارات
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
    toast(state.prefs.pushEnabled ? 'تم تفعيل إشعارات النظام بنجاح!' : 'لم يتم منح إذن الإشعارات.', state.prefs.pushEnabled ? 'success' : 'warning');
  };

  $('toggle-screen-security').onchange = (e) => { state.prefs.screenSecurity = e.target.checked; saveJSON(STORE.PREFS, state.prefs); };
  $('toggle-sealed-sender').onchange = (e) => { state.prefs.sealedSender = e.target.checked; saveJSON(STORE.PREFS, state.prefs); };
  $('toggle-incognito-kb').onchange = (e) => { state.prefs.incognitoKeyboard = e.target.checked; saveJSON(STORE.PREFS, state.prefs); applyPrivacyPrefsToUI(); };
  $('toggle-intrusion-alerts').onchange = (e) => { state.prefs.intrusionAlerts = e.target.checked; saveJSON(STORE.PREFS, state.prefs); };

  // تطبيق المصادقة المؤكد (TOTP)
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

  // ربط حساب Google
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

  // المظهر، التثبيت، والخروج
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
    localStorage.removeItem('barq_v3_session');
    location.reload();
  };

  const triggerInstall = async () => {
    if (state.deferredPwaPrompt) {
      state.deferredPwaPrompt.prompt();
      const choice = await state.deferredPwaPrompt.userChoice;
      state.deferredPwaPrompt = null;
      $('pwa-install-banner').classList.add('hidden');
      if (choice.outcome === 'accepted') toast('تم تثبيت BarqChat كتطبيق مستقل!', 'success');
    } else {
      const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      toast(
        isIOS
          ? 'على آيفون: اضغط زر المشاركة أسفل Safari ثم "إضافة إلى الشاشة الرئيسية".'
          : 'من قائمة المتصفح (⋮ بالأعلى) اختر "تثبيت التطبيق" أو "الإضافة إلى الشاشة الرئيسية".',
        'info',
        6500
      );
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
   17. نقطة الانطلاق الفورية (Instant Offline-First Bootstrap)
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

  // الفتح الفوري خلال أجزاء من الثانية إذا كانت الجلسة محفوظة في المتصفح (بدون انتظار الإنترنت!)
  const saved = loadPersistedSession();
  if (saved && saved.username) {
    state.session = saved;
    const unlocked = await openAppShellInstant();
    if (unlocked) connectRealtimeInBackground();
  } else {
    // تجهيز اتصال Firebase في الخلفية لسرعة التسجيل والدخول
    connectRealtimeInBackground();
  }
}

bootstrap();
