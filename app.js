/* =========================================================
   BarqChat v3 — المحرك الكامل (app.js)
   WhatsApp iOS + Signal Privacy + Live Voice Calls + QR Scanner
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
  formatFileSize, formatDuration, formatDayDivider, extractBarqIdFromText, inspectFileSafety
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
   2. مفاتيح التخزين المحلي المعزول والحالة العامة
   --------------------------------------------------------- */
const STORE = {
  SESSION: 'barq_v3_session',
  DEVICE: 'barq_v3_device',
  PINS: 'barq_v3_pins',
  PREFS: 'barq_v3_prefs',
  SURFACE_CHATS: 'barq_v3_surface_chats',
  VAULT_CHATS: 'barq_v3_vault_chats',
  CALLS: 'barq_v3_calls',
  BLOCKED: 'barq_v3_blocked',
  THEME: 'barq_v3_theme',
  PWA_DISMISSED: 'barq_v3_pwa_dismissed'
};

const state = {
  authMode: 'login',
  appMode: 'surface',      // 'surface' | 'vault'
  activeTab: 'chats',      // 'chats' | 'calls' | 'squads' | 'settings'
  session: null,           // { barqId, name, avatar, totpEnabled, totpSecret, googleLinked }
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
  searchQuery: '',
  searchFilter: 'all',
  replyTo: null,
  editingMsgId: null,
  selectedMsg: null,
  viewOnceArmed: false,
  pendingTotpSecret: null,
  pendingChatParam: null,
  incomingCallOffer: null, // { peerId, peerName, peerAvatar, callId, sdp, iceQueue: [] }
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
   3. الإشعارات، إشعارات النظام الخارجية، والنوافذ المنبثقة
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
    vibrate: [140, 70, 140],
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

function promptPinModal({ title, desc, placeholder = '••••' }) {
  return new Promise((resolve) => {
    $('pin-modal-title').textContent = title;
    $('pin-modal-desc').textContent = desc;
    const input = $('pin-input-field');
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

/* ---------------------------------------------------------
   4. التخزين المحلي المعزول وإعدادات الخصوصية (سيجنال)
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

async function ensureLocalDevice() {
  let dev = loadJSON(STORE.DEVICE);
  if (!dev || !dev.deviceId || !dev.privateKey || !dev.publicKey) {
    const keys = await CryptoKit.generateAsymmetricKeys();
    dev = {
      deviceId: CryptoKit.generateDeviceId(),
      label: detectDeviceLabel(),
      publicKey: keys.publicKey,
      privateKey: keys.privateKey
    };
    saveJSON(STORE.DEVICE, dev);
  }
  state.device = dev;
  return dev;
}

function loadLocalData() {
  state.chats.surface = loadJSON(STORE.SURFACE_CHATS, {});
  state.chats.vault = loadJSON(STORE.VAULT_CHATS, {});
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
  if (!('Notification' in window)) {
    pushLbl.textContent = 'المتصفح الحالي لا يدعم إشعارات النظام';
  } else if (Notification.permission === 'denied') {
    pushLbl.textContent = 'محظورة من إعدادات المتصفح — اسمح بها من إعدادات الموقع';
  } else if (state.prefs.pushEnabled && Notification.permission === 'granted') {
    pushLbl.textContent = 'مفعّلة — تصل لشريط إشعارات الهاتف';
  } else {
    pushLbl.textContent = 'تصل الإشعارات لشريط الهاتف العلوي';
  }

  // تطبيق لوحة المفاتيح المتخفية (ميزة سيجنال)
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
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#080c14' : '#f4f6fb');
  const lbl = $('theme-label');
  if (lbl) lbl.textContent = theme === 'dark' ? 'الوضع الليلي' : 'الوضع النهاري الفاتح';
}

/* ---------------------------------------------------------
   5. الإعدادات العامة من Firebase (الدعوات، النطاقات، التنبيهات)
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
   6. المصادقة (هوية 6 أرقام + Google + إلزامية تطبيق المصادقة)
   --------------------------------------------------------- */
function switchAuthTab(mode) {
  state.authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');

  $('field-barq-id').classList.toggle('hidden', mode === 'register');
  $('field-display-name').classList.toggle('hidden', mode === 'login');
  $('auth-invite-wrap').classList.toggle('hidden', mode === 'login');

  $('btn-auth-submit').innerHTML = mode === 'login'
    ? '<span>دخول آمن</span><i data-lucide="arrow-left"></i>'
    : '<span>إنشاء هويتي الآن</span><i data-lucide="sparkles"></i>';
  refreshIcons();
}

async function generateUniqueBarqId() {
  for (let i = 0; i < 8; i++) {
    const candidate = CryptoKit.generateBarqId();
    const snap = await get(ref(db, `users/${candidate}/createdAt`));
    if (!snap.exists()) return candidate;
  }
  return CryptoKit.generateBarqId();
}

// بوابة إلزامية لتطبيق المصادقة — تُطبَّق على الدخول العادي والدخول عبر Google معاً
async function enforceMandatoryTOTP(barqId, user, deviceLabel) {
  if (!user.totpEnabled || !user.totpSecret) return true;
  const otp = await promptPinModal({
    title: 'التحقق الإلزامي — تطبيق المصادقة',
    desc: 'تطبيق المصادقة مفعّل على هذا الحساب. أدخل الرمز السداسي للمتابعة:',
    placeholder: '000000'
  });
  const ok = await CryptoKit.verifyTOTP(user.totpSecret, otp);
  if (!ok) {
    await push(ref(db, `alerts/${barqId}`), {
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
    if (state.authMode === 'register') await registerIdentity(password);
    else await loginIdentity(password);
  } catch (err) {
    toast(err.message || 'تعذر إتمام العملية.', 'error');
  } finally {
    $('btn-auth-submit').disabled = false;
  }
}

async function registerIdentity(password, googleUidHash = null) {
  const displayName = $('auth-name').value.trim() || 'مستخدم بارق';
  if (displayName.length < 2) throw new Error('أدخل اسماً مستعاراً من حرفين على الأقل.');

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

  const barqId = await generateUniqueBarqId();
  const passHash = await CryptoKit.hashSecret(password, barqId);
  const dev = await ensureLocalDevice();
  const now = Date.now();

  if (validatedInvite) {
    await runTransaction(ref(db, `invites/${validatedInvite}/usedCount`), (c) => (c || 0) + 1);
  }

  await set(ref(db, `users/${barqId}`), {
    name: displayName,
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

  if (googleUidHash) await set(ref(db, `recoveryIndex/${googleUidHash}`), { barqId });
  await set(ref(db, `activity/${barqId}`), { lastActive: now, createdAt: now, name: displayName });

  state.session = {
    barqId,
    name: displayName,
    avatar: '',
    totpEnabled: false,
    totpSecret: null,
    googleLinked: Boolean(googleUidHash)
  };
  saveJSON(STORE.SESSION, state.session);
  toast(`هويتك الجديدة: ${barqId}`, 'success', 4500);
  await enterApplication();
}

async function loginIdentity(password) {
  const barqId = extractBarqIdFromText($('auth-barq-id').value);
  if (!barqId) throw new Error('أدخل رقم هوية بارق الصحيح (6 أرقام مثل BRQ-482910).');

  const snap = await get(ref(db, `users/${barqId}`));
  const user = snap.val();
  if (!user || user.burned) throw new Error('هذه الهوية غير موجودة أو تم حرقها.');
  if (user.banned) throw new Error('تم تجميد هذه الهوية من الإدارة.');

  const dev = await ensureLocalDevice();
  // دعم تجزئة الإصدار السابق والحالي لضمان عدم فقدان الحسابات
  const h3 = await CryptoKit.hashSecret(password, barqId);
  const h2 = await CryptoKit.sha256Hex(`${barqId}::${password}`);
  if (h3 !== user.passHash && h2 !== user.passHash) {
    await push(ref(db, `alerts/${barqId}`), {
      type: 'wrong_password',
      deviceLabel: dev.label,
      ts: Date.now()
    });
    throw new Error('كلمة المرور غير صحيحة.');
  }

  await enforceMandatoryTOTP(barqId, user, dev.label);
  await completeUserLogin(barqId, user, dev);
}

async function completeUserLogin(barqId, user, dev) {
  const existingDevices = user.devices || {};
  const isKnown = Boolean(existingDevices[dev.deviceId] && !existingDevices[dev.deviceId].killCommand);
  const now = Date.now();

  await set(ref(db, `users/${barqId}/devices/${dev.deviceId}`), {
    label: dev.label,
    publicKey: dev.publicKey,
    addedAt: existingDevices[dev.deviceId]?.addedAt || now,
    lastSeen: now,
    killCommand: false
  });

  if (!isKnown && Object.keys(existingDevices).length > 0) {
    await push(ref(db, `alerts/${barqId}`), {
      type: 'new_device_login',
      deviceLabel: dev.label,
      ts: now
    });
  }

  state.session = {
    barqId,
    name: user.name,
    avatar: user.avatar || '',
    totpEnabled: Boolean(user.totpEnabled),
    totpSecret: user.totpSecret || null,
    googleLinked: Boolean(user.googleLinked)
  };
  saveJSON(STORE.SESSION, state.session);
  await enterApplication();
}

// الدخول عبر Google — يُلزم بإدخال رمز تطبيق المصادقة إذا كان مفعّلاً على الحساب
async function handleGoogleAuth() {
  if (!isDomainAuthorized()) return toast('هذا النطاق غير معتمد.', 'error');

  $('btn-google-auth').disabled = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const uidHash = await CryptoKit.sha256Hex(`google-link:${result.user.uid}`);
    await signInAnonymously(auth);

    const idxSnap = await get(ref(db, `recoveryIndex/${uidHash}`));
    if (idxSnap.exists() && idxSnap.val().barqId) {
      const barqId = idxSnap.val().barqId;
      const userSnap = await get(ref(db, `users/${barqId}`));
      const user = userSnap.val();
      if (!user || user.burned || user.banned) throw new Error('الحساب المرتبط غير متاح حالياً.');

      const dev = await ensureLocalDevice();
      // فرض تطبيق المصادقة حتى عند الدخول عبر Google لضمان الأمان المطلق
      await enforceMandatoryTOTP(barqId, user, dev.label);
      await completeUserLogin(barqId, user, dev);
      toast(`مرحباً بعودتك (${barqId})`, 'success');
    } else {
      const randomPass = CryptoKit.generateTOTPSecret();
      $('auth-name').value = 'عضو بارق';
      await registerIdentity(randomPass, uidHash);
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
   7. تشغيل التطبيق، الممر المشفر، ومحرك المكالمات الصوتية
   --------------------------------------------------------- */
async function enterApplication() {
  const { barqId, name, avatar } = state.session;
  const dev = await ensureLocalDevice();

  const devSnap = await get(ref(db, `users/${barqId}/devices/${dev.deviceId}`));
  if (devSnap.exists() && devSnap.val().killCommand) {
    return executeSelfDestruct('تم إعدام هذا الجهاز عن بُعد.');
  }

  const pins = loadJSON(STORE.PINS, {});
  if (pins.surfacePinHash) {
    const entered = await promptPinModal({
      title: 'قفل BarqChat',
      desc: 'أدخل رمز القفل للمتابعة:'
    });
    const hash = entered ? await CryptoKit.hashSecret(entered, 'surface-pin') : '';
    if (hash !== pins.surfacePinHash) {
      toast('الرمز غير صحيح.', 'error');
      return;
    }
  }

  loadLocalData();
  applyPrivacyPrefsToUI();

  $('auth-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');

  $('my-barq-id-display').textContent = barqId;
  $('settings-name-input').value = name;
  updateAvatarUI($('settings-avatar-img'), $('settings-avatar-fallback'), avatar, name);
  refreshTotpUI();
  $('google-link-status').textContent = state.session.googleLinked
    ? 'مرتبط بنجاح للاستعادة'
    : 'غير مرتبط (اختياري)';

  initVoiceCallEngine();
  setAppMode('surface');
  switchMainView('chats');
  startRealtimeListeners();
  renderContactsList();
  renderCallsList();
  renderSettingsDevices();
  refreshIcons();

  // فتح المحادثة تلقائياً إذا جاء المستخدم من مسح رمز QR عبر كاميرا الهاتف
  if (state.pendingChatParam) {
    const target = state.pendingChatParam;
    state.pendingChatParam = null;
    startChatWithId(target);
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

  const { barqId, name } = state.session;
  const { deviceId, label, publicKey } = state.device;

  // 1. التواجد اللحظي
  const presRef = ref(db, `presence/${barqId}/${deviceId}`);
  set(presRef, { online: true, lastSeen: Date.now(), publicKey, label });
  onDisconnect(presRef).remove();
  update(ref(db, `activity/${barqId}`), { lastActive: Date.now(), name });

  // 2. القتل عن بُعد والحظر
  const u1 = onValue(ref(db, `users/${barqId}/devices/${deviceId}/killCommand`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم تصفير هذا الجهاز عن بُعد.');
  });
  const u2 = onValue(ref(db, `users/${barqId}/banned`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم إيقاف هذا الحساب من قبل الإدارة.');
  });

  // 3. الممر المشفر العابر (مع دعم المرسل المختوم Sealed Sender والحذف الفوري)
  const u3 = onChildAdded(ref(db, `mailbox/${barqId}/${deviceId}`), async (snap) => {
    const envelope = snap.val();
    await remove(snap.ref);
    if (!envelope || !envelope.enc) return;

    try {
      const plainJson = await CryptoKit.decryptPayload(state.device.privateKey, envelope.enc);
      const packet = JSON.parse(plainJson);
      const senderId = packet.fromBarqId || (envelope.fromBarqId !== 'sealed' ? envelope.fromBarqId : null);
      if (senderId) await handleIncomingPacket(senderId, packet);
    } catch (err) {
      console.warn('[Relay]', err);
    }
  });

  // 4. مستمع إشارات المكالمات الصوتية الحية (تُحذف فور القراءة)
  const u4 = onChildAdded(ref(db, `signals/${barqId}/${deviceId}`), async (snap) => {
    const sig = snap.val();
    await remove(snap.ref);
    if (!sig) return;
    handleIncomingCallSignal(sig);
  });

  // 5. التنبيهات الأمنية
  const u5 = onChildAdded(ref(db, `alerts/${barqId}`), async (snap) => {
    const alert = snap.val();
    await remove(snap.ref);
    if (!alert || !state.prefs.intrusionAlerts) return;
    if (alert.type === 'wrong_password' || alert.type === 'failed_2fa') {
      toast(`إنذار أمني: محاولة دخول فاشلة من (${alert.deviceLabel})`, 'error', 8000);
    } else if (alert.type === 'new_device_login') {
      toast(`دخول جديد بهويتك من (${alert.deviceLabel})`, 'warning', 8000);
      renderSettingsDevices();
    } else if (alert.type === 'wrong_pin') {
      toast(`إدخال رمز سري خاطئ على (${alert.deviceLabel})`, 'error', 7000);
    }
  });

  // 6. الإشعارات الإدارية الخاصة
  const u6 = onChildAdded(ref(db, `userNotices/${barqId}`), async (snap) => {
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
   8. محرك المكالمات الصوتية المشفرة وسجل المكالمات
   --------------------------------------------------------- */
function initVoiceCallEngine() {
  state.callEngine = new VoiceCallEngine({
    audioEl: $('remote-call-audio'),
    sendSignal: async (targetBarqId, sig) => {
      const presSnap = await get(ref(db, `presence/${targetBarqId}`));
      const devs = presSnap.val() || {};
      const payload = {
        ...sig,
        fromBarqId: state.session.barqId,
        fromName: state.session.name,
        fromAvatar: state.session.avatar || '',
        ts: Date.now()
      };
      for (const devId of Object.keys(devs)) {
        if (devId === 'typing') continue;
        await push(ref(db, `signals/${targetBarqId}/${devId}`), payload);
      }
    },
    onStateChange: (callState) => {
      if (callState === 'calling') {
        $('call-status-text').textContent = 'جاري الرنين...';
        SoundKit.startRingtone('outgoing');
      } else if (callState === 'connecting') {
        $('call-status-text').textContent = 'جاري تأمين القناة الصوتية...';
        SoundKit.stopRingtone();
      } else if (callState === 'connected') {
        SoundKit.stopRingtone();
        $('call-status-text').textContent = 'مكالمة مشفرة نشطة';
        $('call-timer-text').classList.remove('hidden');
      }
    },
    onTimerTick: (sec) => {
      $('call-timer-text').textContent = formatDuration(sec);
    },
    onEnded: ({ peerId, duration, direction, reason }) => {
      SoundKit.stopRingtone();
      $('voice-call-overlay').classList.add('hidden');
      $('call-timer-text').classList.add('hidden');
      $('call-timer-text').textContent = '00:00';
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
      else if (duration > 0) toast(`انتهت المكالمة (${formatDuration(duration)})`, 'info');
    }
  });
}

async function startVoiceCall(peerId) {
  if (!peerId || !peerId.startsWith('BRQ-')) return;
  if (state.callEngine.isActive()) return toast('هناك مكالمة جارية بالفعل.', 'warning');

  const presSnap = await get(ref(db, `presence/${peerId}`));
  const devs = Object.keys(presSnap.val() || {}).filter((k) => k !== 'typing');
  if (devs.length === 0) {
    return toast('الطرف الآخر غير متصل الآن لإجراء مكالمة صوتية.', 'warning', 4500);
  }

  const chat = getCurrentChats()[peerId] || state.chats.surface[peerId] || state.chats.vault[peerId];
  const name = chat?.name || peerId;
  const avatar = chat?.avatar || '';

  showCallOverlay({ name, avatar, incoming: false });
  const callId = `CALL-${Date.now()}`;

  try {
    await state.callEngine.startOutgoingCall(peerId, callId);
  } catch (err) {
    SoundKit.stopRingtone();
    $('voice-call-overlay').classList.add('hidden');
    toast(err.message || 'تعذر بدء المكالمة — تأكد من صلاحية الميكروفون.', 'error', 5000);
  }
}

function handleIncomingCallSignal(sig) {
  if (state.blockedIds.includes(sig.fromBarqId)) return;

  if (sig.type === 'call_offer') {
    if (state.callEngine.isActive() || state.incomingCallOffer) {
      // مشغول بمكالمة أخرى
      state.callEngine.sendSignal(sig.fromBarqId, { type: 'call_reject', callId: sig.callId }).catch(() => {});
      return;
    }

    state.incomingCallOffer = {
      peerId: sig.fromBarqId,
      peerName: sig.fromName || sig.fromBarqId,
      peerAvatar: sig.fromAvatar || '',
      callId: sig.callId,
      sdp: sig.sdp,
      iceQueue: []
    };

    showCallOverlay({
      name: state.incomingCallOffer.peerName,
      avatar: state.incomingCallOffer.peerAvatar,
      incoming: true
    });
    SoundKit.startRingtone('incoming');
    sendExternalNotification('مكالمة صوتية واردة', `${state.incomingCallOffer.peerName} يتصل بك عبر BarqChat`, sig.fromBarqId);
    return;
  }

  if (sig.type === 'call_ice' && state.incomingCallOffer && !state.callEngine.isActive()) {
    if (sig.callId === state.incomingCallOffer.callId && sig.candidate) {
      state.incomingCallOffer.iceQueue.push(sig.candidate);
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

function showCallOverlay({ name, avatar, incoming }) {
  $('call-peer-name').textContent = name;
  updateAvatarUI($('call-avatar-img'), $('call-avatar-fallback'), avatar, name);
  $('call-status-text').textContent = incoming ? 'مكالمة صوتية واردة...' : 'جاري الاتصال...';
  $('call-timer-text').classList.add('hidden');
  $('call-incoming-actions').classList.toggle('hidden', !incoming);
  $('call-active-actions').classList.toggle('hidden', incoming);
  $('btn-call-mute').classList.remove('active');
  $('btn-call-speaker').classList.add('active');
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
    list.innerHTML = `<div class="empty-clean"><i data-lucide="phone"></i><strong>لا توجد مكالمات بعد</strong><small>اضغط على زر اتصال في الأعلى أو من داخل أي محادثة لبدء مكالمة صوتية مشفرة</small></div>`;
    refreshIcons();
    return;
  }

  for (const call of state.callsLog) {
    const row = document.createElement('div');
    row.className = 'ios-row';
    row.onclick = () => startVoiceCall(call.peerId);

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

    const callIcon = document.createElement('button');
    callIcon.className = 'btn-icon-sm';
    callIcon.innerHTML = '<i data-lucide="phone"></i>';
    callIcon.onclick = (e) => { e.stopPropagation(); startVoiceCall(call.peerId); };

    row.append(av, body, callIcon);
    list.appendChild(row);
  }
  refreshIcons();
}

/* ---------------------------------------------------------
   9. إرسال واستقبال الحزم (المرسل المختوم، التفاعلات، التعديل، الحذف)
   --------------------------------------------------------- */
async function sendEncryptedToUser(targetBarqId, packet) {
  const userSnap = await get(ref(db, `users/${targetBarqId}`));
  const user = userSnap.val();
  if (!user || user.burned || user.banned) throw new Error('هذه الهوية غير متاحة.');

  // إدراج هوية المرسل داخل الحزمة المشفرة دائماً (مبدأ المرسل المختوم لسيجنال)
  const sealedPacket = { ...packet, fromBarqId: state.session.barqId };
  const envelopeFrom = state.prefs.sealedSender ? 'sealed' : state.session.barqId;
  const plain = JSON.stringify(sealedPacket);
  const devices = user.devices || {};
  let sentCount = 0;

  for (const [devId, devInfo] of Object.entries(devices)) {
    if (!devInfo || devInfo.killCommand || !devInfo.publicKey) continue;
    const enc = await CryptoKit.encryptPayload(devInfo.publicKey, plain);
    await push(ref(db, `mailbox/${targetBarqId}/${devId}`), {
      fromBarqId: envelopeFrom,
      enc,
      ts: Date.now()
    });
    sentCount++;
  }

  if (sentCount === 0 && user.publicKey) {
    const enc = await CryptoKit.encryptPayload(user.publicKey, plain);
    await push(ref(db, `mailbox/${targetBarqId}/default`), {
      fromBarqId: envelopeFrom,
      enc,
      ts: Date.now()
    });
  }
}

async function handleIncomingPacket(fromBarqId, packet) {
  if (state.blockedIds.includes(fromBarqId)) return;

  const mode = packet.vault ? 'vault' : 'surface';
  const chatKey = packet.squadId || fromBarqId;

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

  // 2. التفاعل على رسالة (Emoji Reaction)
  if (packet.type === 'react') {
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    const msg = chat.messages.find((m) => m.msgId === packet.msgId);
    if (msg) {
      msg.reactions = msg.reactions || {};
      if (packet.emoji) msg.reactions[fromBarqId] = packet.emoji;
      else delete msg.reactions[fromBarqId];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === chatKey) renderMessages();
    }
    return;
  }

  // 3. تعديل رسالة أو حذفها لدى الجميع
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

  // 4. الأوامر الفورية (تدمير محادثة، فض فرقة، مؤقت الاختفاء الذاتي)
  if (packet.type === 'command') {
    handleIncomingCommand(fromBarqId, packet.command, packet.payload || {});
    return;
  }

  // 5. رسالة جديدة (نص / صورة / ملف / تسجيل صوتي)
  const isKnown = Boolean(state.chats[mode][chatKey]);
  const chat = ensureChatEntry(mode, chatKey, {
    name: packet.squadName || packet.senderName || fromBarqId,
    avatar: packet.squadId ? '' : (packet.senderAvatar || ''),
    isSquad: Boolean(packet.squadId),
    members: packet.squadMembers || [],
    leader: packet.squadLeader || null,
    pendingApproval: !isKnown && !packet.squadId
  });

  if (packet.senderAvatar && !chat.isSquad) chat.avatar = packet.senderAvatar;
  if (chat.messages.some((m) => m.msgId === packet.msgId)) return;

  const expiresAt = chat.disappearMs ? Date.now() + chat.disappearMs : (packet.expiresAt || null);
  chat.messages.push({
    ...packet,
    fromBarqId,
    direction: 'incoming',
    opened: false,
    expiresAt
  });
  chat.lastTs = packet.ts || Date.now();

  const isOpen = (state.appMode === mode && state.activeChatKey === chatKey && !document.hidden);

  if (!packet.squadId) {
    sendEncryptedToUser(fromBarqId, {
      type: 'receipt',
      status: isOpen ? 'read' : 'delivered',
      msgIds: [packet.msgId],
      vault: mode === 'vault'
    }).catch(() => {});
  }

  if (isOpen) {
    renderMessages();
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
        toast(`${chat.name}: ${preview}`, 'info');
        sendExternalNotification(chat.name, preview, chatKey);
      }
    }
  }

  persistChats(mode);
  if (state.appMode === mode) {
    renderContactsList();
    updateNavBadges();
  }
}

function handleIncomingCommand(fromBarqId, command, payload) {
  if (command === 'nuke_chat') {
    const mode = payload.vault ? 'vault' : 'surface';
    if (state.chats[mode][fromBarqId]) {
      delete state.chats[mode][fromBarqId];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === fromBarqId) closeFullscreenChat();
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
      toast('تم فضّ الفرقة ومسح سجلها لدى الجميع.', 'warning', 4500);
    }
  } else if (command === 'squad_invite') {
    const chat = ensureChatEntry('vault', payload.squadId, {
      name: payload.name,
      isSquad: true,
      members: payload.members,
      leader: payload.leader
    });
    chat.messages.push({
      type: 'system',
      text: `تمت إضافتك إلى الفرقة الآمنة "${payload.name}"`,
      ts: Date.now()
    });
    persistChats('vault');
    if (state.appMode === 'vault') renderSquadsList();
  } else if (command === 'set_disappear') {
    const mode = payload.vault ? 'vault' : 'surface';
    const chat = state.chats[mode][fromBarqId];
    if (chat) {
      chat.disappearMs = Number(payload.ms || 0);
      chat.messages.push({
        type: 'system',
        text: chat.disappearMs > 0
          ? `فعّل زميلك الاختفاء الذاتي للرسائل (${chat.disappearMs === 86400000 ? '24 ساعة' : '7 أيام'})`
          : 'أوقف زميلك الاختفاء الذاتي للرسائل',
        ts: Date.now()
      });
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === fromBarqId) {
        updateDisappearingBanner(chat);
        renderMessages();
      }
    }
  }
}

/* ---------------------------------------------------------
   10. التنقل، الخزنة العميقة، وقائمة المحادثات النظيفة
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

  const entered = prePin || await promptPinModal({
    title: 'فتح الخزنة العميقة',
    desc: 'أدخل رمز الخزنة العميقة للمتابعة:'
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
    await push(ref(db, `alerts/${state.session.barqId}`), {
      type: 'wrong_pin',
      deviceLabel: state.device.label,
      ts: Date.now()
    });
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
      avatar: meta.avatar || '',
      isSquad: Boolean(meta.isSquad),
      members: meta.members || [],
      leader: meta.leader || null,
      pendingApproval: Boolean(meta.pendingApproval),
      pinned: false,
      muted: false,
      disappearMs: 0,
      safetyVerified: false,
      draft: '',
      unread: 0,
      lastTs: Date.now(),
      messages: []
    };
  } else {
    if (meta.name && state.chats[mode][key].name === key) state.chats[mode][key].name = meta.name;
    if (meta.avatar) state.chats[mode][key].avatar = meta.avatar;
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
  const directRow = $('search-direct-action');
  list.innerHTML = '';
  hitsBox.innerHTML = '';
  hitsBox.classList.add('hidden');
  directRow.classList.add('hidden');

  const q = state.searchQuery.trim();
  const qLower = q.toLowerCase();
  const parsedId = extractBarqIdFromText(q);

  if (parsedId && parsedId !== state.session.barqId && !getCurrentChats()[parsedId]) {
    $('search-direct-id').textContent = parsedId;
    directRow.classList.remove('hidden');
    directRow.onclick = () => startChatWithId(parsedId);
  }

  let chats = Object.values(getCurrentChats())
    .filter((c) => !c.isSquad)
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.lastTs || 0) - (a.lastTs || 0);
    });

  if (state.searchFilter === 'unread') chats = chats.filter((c) => (c.unread || 0) > 0);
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
    list.innerHTML = `<div class="empty-clean"><i data-lucide="message-circle"></i><strong>${
      q ? 'لا توجد نتائج مطابقة' : 'لا توجد محادثات بعد'
    }</strong><small>${
      q ? 'جرّب كتابة رقم هوية (6 أرقام) لمراسلته مباشرة' : 'اضغط أيقونة القلم في الأعلى أو امسح رمز QR لبدء محادثة مشفرة'
    }</small></div>`;
    refreshIcons();
    return;
  }

  for (const chat of chats) {
    const row = document.createElement('div');
    row.className = 'ios-row';
    row.onclick = () => openFullscreenChat(chat.id);

    const av = document.createElement('div');
    av.className = 'avatar-circle';
    if (chat.avatar) {
      const img = document.createElement('img');
      img.src = chat.avatar;
      av.appendChild(img);
    } else {
      av.textContent = (chat.name || 'ب').charAt(0);
    }
    if (state.onlineMap[chat.id]) {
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
    title.textContent = chat.name;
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
      snippet.textContent = 'طلب مراسلة جديد';
    } else if (!last) {
      snippet.textContent = chat.id;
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
    row.append(av, body);
    list.appendChild(row);
  }
  refreshIcons();
}

function renderSquadsList() {
  const list = $('squads-list');
  list.innerHTML = '';
  const squads = Object.values(state.chats.vault)
    .filter((c) => c.isSquad)
    .sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));

  if (squads.length === 0) {
    list.innerHTML = `<div class="empty-clean"><i data-lucide="shield"></i><strong>لا توجد فرق آمنة نشطة</strong><small>شكّل فرقة عمليات مشفرة محمية بالعلامة المائية وفضّ الجلسة الفوري</small></div>`;
    refreshIcons();
    return;
  }

  for (const sq of squads) {
    const row = document.createElement('div');
    row.className = 'ios-row';
    row.onclick = () => openFullscreenChat(sq.id);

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
    row.append(av, body);
    list.appendChild(row);
  }
  refreshIcons();
}

/* ---------------------------------------------------------
   11. شاشة المحادثة الكاملة 100% + ملف الشخص المقابل والإجراءات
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

function watchPeerPresence(peerBarqId) {
  state.chatUnsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.chatUnsubscribers = [];
  if (!peerBarqId || !peerBarqId.startsWith('BRQ-')) return;

  const uPres = onValue(ref(db, `presence/${peerBarqId}`), (snap) => {
    const val = snap.val() || {};
    const isOnline = Object.keys(val).some((k) => k !== 'typing');
    state.onlineMap[peerBarqId] = isOnline;
    if (state.activeChatKey === peerBarqId) {
      $('chat-online-indicator').classList.toggle('hidden', !isOnline);
      const st = $('chat-peer-status');
      st.textContent = isOnline ? 'متصل الآن' : peerBarqId;
      st.classList.toggle('online', isOnline);
    }
  });

  const uTyp = onValue(ref(db, `presence/${peerBarqId}/typing/${state.session.barqId}`), (snap) => {
    const t = snap.val();
    if (state.activeChatKey !== peerBarqId) return;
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
  if (!state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat || chat.isSquad) return;

  const refTyp = ref(db, `presence/${state.session.barqId}/typing/${chat.id}`);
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
  $('reply-bar').classList.add('hidden');
  $('edit-bar').classList.add('hidden');

  // استعادة المسودة المحفوظة لهذه المحادثة تلقائياً
  $('msg-input').value = chat.draft || '';

  const unreadIds = chat.messages
    .filter((m) => m.direction === 'incoming' && !m.readAckSent)
    .map((m) => { m.readAckSent = true; return m.msgId; });

  chat.unread = 0;
  persistChats();
  updateNavBadges();

  $('chat-peer-name').textContent = chat.name;
  updateAvatarUI($('chat-avatar-img'), $('chat-avatar-fallback'), chat.avatar, chat.isSquad ? 'ف' : chat.name);
  $('chat-peer-status').textContent = chat.isSquad ? `فرقة مشفرة • ${chat.members.length} أعضاء` : chat.id;
  $('chat-peer-status').classList.remove('online');
  $('chat-online-indicator').classList.add('hidden');

  $('btn-voice-call').classList.toggle('hidden', chat.isSquad);
  $('btn-chat-info').classList.toggle('hidden', chat.isSquad);
  $('btn-disband-squad').classList.toggle('hidden', !(state.appMode === 'vault' && chat.isSquad && chat.leader === state.session.barqId));
  $('stranger-bar').classList.toggle('hidden', !chat.pendingApproval);
  updateDisappearingBanner(chat);

  const wm = $('watermark-layer');
  if (chat.isSquad) {
    wm.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const s = document.createElement('span');
      s.className = 'watermark-stamp';
      s.textContent = state.session.barqId;
      wm.appendChild(s);
    }
    wm.classList.remove('hidden');
  } else {
    wm.classList.add('hidden');
  }

  $('chat-fullscreen').classList.remove('hidden');
  renderMessages();
  refreshIcons();

  if (!chat.isSquad) {
    watchPeerPresence(chat.id);
    if (unreadIds.length > 0) {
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
  renderContactsList();
  if (state.activeTab === 'squads') renderSquadsList();
}

// فتح ملف الشخص المقابل والإجراءات (حظر، بلاغ، كتم، تثبيت، رقم الأمان، الاختفاء الذاتي، تدمير)
async function openPeerProfileModal() {
  if (!state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat || chat.isSquad) return;

  $('peer-prof-name').textContent = chat.name;
  $('peer-prof-id').textContent = chat.id;
  $('peer-prof-status').textContent = state.onlineMap[chat.id] ? 'متصل الآن' : 'آخر ظهور مخفي للخصوصية';
  updateAvatarUI($('peer-prof-avatar-img'), $('peer-prof-avatar-fallback'), chat.avatar, chat.name);

  $('peer-pin-label').textContent = chat.pinned ? 'إلغاء التثبيت' : 'تثبيت';
  $('peer-mute-label').textContent = chat.muted ? 'إلغاء الكتم' : 'كتم';
  $('peer-disappear-select').value = String(chat.disappearMs || 0);
  $('peer-verified-badge').classList.toggle('hidden', !chat.safetyVerified);
  $('btn-toggle-verify-safety').textContent = chat.safetyVerified ? 'إلغاء علامة التوثيق' : 'تمييز كجهة اتصال موثّقة';

  const isBlocked = state.blockedIds.includes(chat.id);
  $('peer-block-label').textContent = isBlocked ? 'إلغاء حظر هذا الرقم' : 'حظر هذا الرقم';

  // توليد وعرض رقم الأمان السداسي العشري (60 رقماً بأسلوب سيجنال)
  const safetyGrid = $('peer-safety-number');
  safetyGrid.innerHTML = '<span style="grid-column:1/-1;font-size:0.75rem;">جاري الحساب...</span>';
  openModal('peer-profile-modal');

  const peerPubSnap = await get(ref(db, `users/${chat.id}/publicKey`));
  const blocks = await CryptoKit.generateSafetyNumber(
    state.session.barqId, state.device.publicKey, chat.id, peerPubSnap.val() || ''
  );
  safetyGrid.innerHTML = '';
  blocks.forEach((b) => {
    const span = document.createElement('span');
    span.textContent = b;
    safetyGrid.appendChild(span);
  });
}

/* ---------------------------------------------------------
   12. إرسال الرسائل، التعديل، والوسائط المضغوطة
   --------------------------------------------------------- */
async function sendOrSaveMessage() {
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text || !state.activeChatKey) return;

  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  // حالة تعديل رسالة موجودة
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
      renderMessages();

      const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
      for (const tId of targets) {
        sendEncryptedToUser(tId, {
          type: 'edit_msg',
          msgId: editId,
          text,
          vault: state.appMode === 'vault',
          squadId: chat.isSquad ? chat.id : null
        }).catch(() => {});
      }
    }
    return;
  }

  if (chat.pendingApproval) {
    chat.pendingApproval = false;
    $('stranger-bar').classList.add('hidden');
  }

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
    squadId: chat.isSquad ? chat.id : null,
    squadName: chat.isSquad ? chat.name : null,
    squadMembers: chat.isSquad ? chat.members : null,
    squadLeader: chat.isSquad ? chat.leader : null,
    senderName: state.session.name,
    senderAvatar: state.session.avatar || ''
  };

  state.replyTo = null;
  $('reply-bar').classList.add('hidden');

  chat.messages.push({ ...packet, direction: 'outgoing', status: 'sent' });
  chat.lastTs = packet.ts;
  persistChats();
  renderMessages();

  const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
  try {
    for (const tId of targets) await sendEncryptedToUser(tId, packet);
  } catch (err) {
    toast(err.message || 'تعذر الإرسال.', 'error');
  }
}

async function handleSendAttachment(file, { isVoice = false, viewOnce = false, duration = 0 } = {}) {
  if (!file || !state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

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
    renderMessages();

    const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
    for (const tId of targets) await sendEncryptedToUser(tId, packet);
  } catch (err) {
    toast(err.message || 'تعذر إرسال المرفق.', 'error', 5000);
  }
}

/* ---------------------------------------------------------
   13. رسم الرسائل، فواصل الأيام، التفاعلات، وعارض الصور
   --------------------------------------------------------- */
function openMessageActionSheet(msg, chat) {
  if (msg.deleted) return;
  state.selectedMsg = msg;
  const isMine = msg.direction === 'outgoing';

  $('act-msg-copy').classList.toggle('hidden', msg.kind !== 'text');
  $('act-msg-edit').classList.toggle('hidden', !(isMine && msg.kind === 'text'));
  $('act-msg-del-all').classList.toggle('hidden', !isMine);
  openModal('msg-action-modal');
}

function renderMessages() {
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

    if (chat.isSquad && msg.direction === 'incoming' && !isGrouped) {
      const sender = document.createElement('span');
      sender.className = 'msg-sender';
      sender.textContent = msg.senderName || msg.fromBarqId;
      row.appendChild(sender);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    bubble.onclick = () => openMessageActionSheet(msg, chat);

    if (msg.deleted) {
      bubble.innerHTML = '<span class="msg-deleted-text"><i data-lucide="ban"></i> تم حذف هذه الرسالة</span>';
    } else {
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

    // عرض شريط التفاعلات أسفل الفقاعة إن وُجدت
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
  container.scrollTop = container.scrollHeight;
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
          renderMessages();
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
          renderMessages();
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
    // فتح الصورة بملء الشاشة (Lightbox) مع زر التحميل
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
   14. ماسح الكاميرا لرمز QR، المصادقة المؤكدة، والأجهزة
   --------------------------------------------------------- */
function openQRScannerModal() {
  openModal('qr-scanner-modal');
  state.qrScanner.start(
    $('qr-video'),
    $('qr-canvas'),
    (barqId) => {
      closeModal('qr-scanner-modal');
      toast(`تم التقاط الهوية: ${barqId}`, 'success');
      startChatWithId(barqId);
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
  if (!state.session) return;

  const snap = await get(ref(db, `users/${state.session.barqId}/devices`));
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
          guidance: 'سيتم مسح التطبيق ومحادثاتك من ذلك الجهاز فوراً بمجرد اتصاله بالإنترنت.',
          body: `هل تؤكد إعدام الجهاز "${info.label}"؟`,
          confirmText: 'إعدام الآن'
        });
        if (!ok) return;
        await update(ref(db, `users/${state.session.barqId}/devices/${devId}`), { killCommand: true });
        await remove(ref(db, `presence/${state.session.barqId}/${devId}`));
        toast('تم إصدار أمر الإعدام بنجاح.', 'success');
        renderSettingsDevices();
      };
      row.appendChild(btn);
    }

    container.appendChild(row);
  }
}

async function startChatWithId(rawId) {
  const peerId = extractBarqIdFromText(rawId);
  if (!peerId || peerId === state.session.barqId) {
    return toast('أدخل رقم هوية بارق صحيح (6 أرقام مثل BRQ-482910).', 'warning');
  }

  const snap = await get(ref(db, `users/${peerId}`));
  if (!snap.exists() || snap.val().burned) {
    return toast('لم يتم العثور على هذا الرقم في الشبكة.', 'error');
  }

  const user = snap.val();
  ensureChatEntry(state.appMode, peerId, { name: user.name || peerId, avatar: user.avatar || '' });
  persistChats();
  closeModal('new-chat-modal');
  openFullscreenChat(peerId);
}

/* ---------------------------------------------------------
   15. ربط كافة الأحداث ونقطة الانطلاق
   --------------------------------------------------------- */
function bindAllEvents() {
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  // الدخول والتسجيل
  $('tab-login').onclick = () => switchAuthTab('login');
  $('tab-register').onclick = () => switchAuthTab('register');
  $('auth-form').onsubmit = handleAuthSubmit;
  $('btn-google-auth').onclick = handleGoogleAuth;
  $('btn-auth-about').onclick = () => openModal('about-modal');
  $('btn-open-about').onclick = () => openModal('about-modal');
  $('btn-duress-guide').onclick = () => openModal('duress-guide-modal');

  // التنقل السفلي العائم
  document.querySelectorAll('.nav-pill-btn').forEach((btn) => {
    btn.onclick = () => switchMainView(btn.dataset.view);
  });

  // الشريط العلوي النظيف: الضغط المطوّل يفتح الخزنة، والضغط العادي يغلقها عند فتحها
  let holdTimer = null;
  let heldLong = false;
  const wordmarkBtn = $('brand-logo-trigger');
  const startHold = () => {
    heldLong = false;
    holdTimer = setTimeout(() => {
      heldLong = true;
      requestOpenVault();
    }, 1200);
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
        e.target.value = '';
        state.searchQuery = '';
        $('btn-clear-search').classList.add('hidden');
        requestOpenVault(val);
      } else if (pins.duressPinHash && (await CryptoKit.hashSecret(val, 'duress-pin')) === pins.duressPinHash) {
        e.target.value = '';
        state.searchQuery = '';
        $('btn-clear-search').classList.add('hidden');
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

  // أزرار ماسح الكاميرا لرمز QR
  $('btn-scan-qr-search').onclick = openQRScannerModal;
  $('btn-scan-qr-settings').onclick = openQRScannerModal;
  $('btn-scan-qr-from-new').onclick = () => { closeModal('new-chat-modal'); openQRScannerModal(); };
  $('btn-close-qr-scanner').onclick = closeQRScannerModal;

  // محادثة جديدة، مكالمة جديدة، فرقة جديدة
  $('btn-new-chat-top').onclick = () => { $('peer-id-input').value = ''; openModal('new-chat-modal'); };
  $('btn-start-chat').onclick = () => startChatWithId($('peer-id-input').value);

  $('btn-new-call').onclick = async () => {
    const raw = await promptPinModal({
      title: 'مكالمة صوتية جديدة',
      desc: 'أدخل رقم هوية بارق (6 أرقام) للاتصال به الآن:',
      placeholder: 'BRQ-482910'
    });
    const peerId = extractBarqIdFromText(raw);
    if (peerId) startVoiceCall(peerId);
    else if (raw) toast('رقم الهوية غير صحيح.', 'warning');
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
      state.session.barqId,
      ...raw.split(/[\s,،]+/).map(extractBarqIdFromText).filter(Boolean)
    ]));
    if (!name || members.length < 2) return toast('أدخل اسم الفرقة ورقم عضو واحد على الأقل.', 'warning');

    const squadId = `SQD-${Date.now().toString(36).toUpperCase()}`;
    ensureChatEntry('vault', squadId, { name, isSquad: true, members, leader: state.session.barqId });
    persistChats('vault');
    await set(ref(db, `activeSquads/${squadId}`), { active: true, memberCount: members.length, createdAt: Date.now() });

    const payload = { squadId, name, members, leader: state.session.barqId };
    for (const mId of members) {
      if (mId !== state.session.barqId) {
        sendEncryptedToUser(mId, { type: 'command', command: 'squad_invite', payload }).catch(() => {});
      }
    }
    closeModal('new-squad-modal');
    renderSquadsList();
    openFullscreenChat(squadId);
  };

  // أزرار شاشة المحادثة وملف الشخص المقابل
  $('btn-chat-back').onclick = closeFullscreenChat;
  $('btn-open-peer-profile').onclick = openPeerProfileModal;
  $('btn-chat-info').onclick = openPeerProfileModal;
  $('btn-voice-call').onclick = () => startVoiceCall(state.activeChatKey);

  $('btn-cancel-reply').onclick = () => { state.replyTo = null; $('reply-bar').classList.add('hidden'); };
  $('btn-cancel-edit').onclick = () => {
    state.editingMsgId = null;
    $('edit-bar').classList.add('hidden');
    $('msg-input').value = '';
  };

  // أزرار ملف الشخص المقابل والإجراءات (Peer Profile Modal)
  $('btn-peer-call').onclick = () => { closeModal('peer-profile-modal'); startVoiceCall(state.activeChatKey); };

  $('btn-peer-pin').onclick = () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    chat.pinned = !chat.pinned;
    persistChats();
    $('peer-pin-label').textContent = chat.pinned ? 'إلغاء التثبيت' : 'تثبيت';
    toast(chat.pinned ? 'تم تثبيت المحادثة في الأعلى.' : 'تم إلغاء التثبيت.', 'info');
  };

  $('btn-peer-mute').onclick = () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    chat.muted = !chat.muted;
    persistChats();
    $('peer-mute-label').textContent = chat.muted ? 'إلغاء الكتم' : 'كتم';
    toast(chat.muted ? 'تم كتم إشعارات هذه المحادثة.' : 'تم تفعيل الإشعارات.', 'info');
  };

  $('peer-disappear-select').onchange = (e) => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    const ms = Number(e.target.value || 0);
    chat.disappearMs = ms;
    chat.messages.push({
      type: 'system',
      text: ms > 0 ? `تم تفعيل الاختفاء الذاتي للرسائل الجديدة (${ms === 86400000 ? '24 ساعة' : '7 أيام'})` : 'تم إيقاف الاختفاء الذاتي للرسائل',
      ts: Date.now()
    });
    persistChats();
    updateDisappearingBanner(chat);
    renderMessages();
    sendEncryptedToUser(chat.id, {
      type: 'command',
      command: 'set_disappear',
      payload: { ms, vault: state.appMode === 'vault' }
    }).catch(() => {});
  };

  $('btn-toggle-verify-safety').onclick = () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    chat.safetyVerified = !chat.safetyVerified;
    persistChats();
    $('peer-verified-badge').classList.toggle('hidden', !chat.safetyVerified);
    $('btn-toggle-verify-safety').textContent = chat.safetyVerified ? 'إلغاء علامة التوثيق' : 'تمييز كجهة اتصال موثّقة';
    toast(chat.safetyVerified ? 'تم توثيق رقم الأمان لهذه الجهة.' : 'تم إلغاء التوثيق.', 'success');
  };

  $('btn-peer-nuke').onclick = async () => {
    const targetId = state.activeChatKey;
    if (!targetId) return;
    const ok = await confirmAction({
      title: 'تدمير المحادثة للطرفين',
      guidance: 'سيُمسح سجل المحادثة بالكامل من جهازك ومن جهاز الطرف المقابل فوراً.',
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
    const targetId = state.activeChatKey;
    if (!targetId) return;
    const ok = await confirmAction({
      title: 'حذف المحادثة من جهازك',
      guidance: 'سيتم حذف المحادثة محلياً من هذا الجهاز فقط.',
      body: 'هل تريد المتابعة؟',
      confirmText: 'حذف'
    });
    if (!ok) return;
    delete getCurrentChats()[targetId];
    persistChats();
    closeModal('peer-profile-modal');
    closeFullscreenChat();
  };

  $('btn-peer-block').onclick = async () => {
    const id = state.activeChatKey;
    if (!id) return;
    const isBlocked = state.blockedIds.includes(id);
    if (isBlocked) {
      state.blockedIds = state.blockedIds.filter((x) => x !== id);
      saveJSON(STORE.BLOCKED, state.blockedIds);
      $('peer-block-label').textContent = 'حظر هذا الرقم';
      toast('تم إلغاء الحظر.', 'info');
    } else {
      const ok = await confirmAction({
        title: 'حظر الرقم',
        guidance: 'لن يتمكن هذا الرقم من مراسلتك أو الاتصال بك مجدداً.',
        body: `هل تؤكد حظر ${id}؟`,
        confirmText: 'حظر الآن'
      });
      if (!ok) return;
      state.blockedIds.push(id);
      saveJSON(STORE.BLOCKED, state.blockedIds);
      closeModal('peer-profile-modal');
      closeFullscreenChat();
      toast('تم حظر الرقم بنجاح.', 'info');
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
    await push(ref(db, 'reports'), {
      reporterId: state.session.barqId,
      targetId,
      reason,
      status: 'open',
      ts: Date.now()
    });
    closeModal('report-modal');
    toast('تم رفع البلاغ إلى إدارة BarqChat بنجاح.', 'success');
  };

  // فض الفرقة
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
      if (mId !== state.session.barqId) {
        sendEncryptedToUser(mId, { type: 'command', command: 'disband_squad', payload: { squadId: chat.id } }).catch(() => {});
      }
    }
    await remove(ref(db, `activeSquads/${chat.id}`));
    delete state.chats.vault[chat.id];
    persistChats('vault');
    closeFullscreenChat();
    toast('تم فضّ الفرقة بنجاح.', 'success');
  };

  // أزرار شريط المراسلين الجدد (سيجنال)
  $('btn-accept-stranger').onclick = () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    chat.pendingApproval = false;
    $('stranger-bar').classList.add('hidden');
    persistChats();
    renderMessages();
    toast('تم قبول المراسلة.', 'success');
  };
  $('btn-block-stranger').onclick = () => {
    const id = state.activeChatKey;
    if (!id) return;
    state.blockedIds.push(id);
    saveJSON(STORE.BLOCKED, state.blockedIds);
    delete getCurrentChats()[id];
    persistChats();
    closeFullscreenChat();
    toast('تم حظر الرقم.', 'info');
  };
  $('btn-delete-stranger').onclick = () => {
    const id = state.activeChatKey;
    if (!id) return;
    delete getCurrentChats()[id];
    persistChats();
    closeFullscreenChat();
  };

  // أزرار شريط إجراءات الرسالة (تفاعلات، رد، نسخ، تعديل، حذف)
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
      const nextEmoji = msg.reactions[state.session.barqId] === emoji ? null : emoji;
      if (nextEmoji) msg.reactions[state.session.barqId] = nextEmoji;
      else delete msg.reactions[state.session.barqId];
      persistChats();
      closeModal('msg-action-modal');
      renderMessages();

      const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
      targets.forEach((tId) => {
        sendEncryptedToUser(tId, {
          type: 'react',
          msgId: msg.msgId,
          emoji: nextEmoji,
          vault: state.appMode === 'vault',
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

  $('act-msg-del-me').onclick = () => {
    const msg = state.selectedMsg;
    const chat = getCurrentChats()[state.activeChatKey];
    if (!msg || !chat) return;
    chat.messages = chat.messages.filter((m) => m.msgId !== msg.msgId);
    persistChats();
    closeModal('msg-action-modal');
    renderMessages();
  };

  $('act-msg-del-all').onclick = () => {
    const msg = state.selectedMsg;
    const chat = getCurrentChats()[state.activeChatKey];
    if (!msg || !chat) return;
    msg.deleted = true;
    msg.text = '';
    msg.mediaData = null;
    persistChats();
    closeModal('msg-action-modal');
    renderMessages();
    const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
    targets.forEach((tId) => {
      sendEncryptedToUser(tId, {
        type: 'delete_msg',
        msgId: msg.msgId,
        vault: state.appMode === 'vault',
        squadId: chat.isSquad ? chat.id : null
      }).catch(() => {});
    });
  };

  // أزرار المكالمة الصوتية الحية
  $('btn-call-accept').onclick = async () => {
    const offer = state.incomingCallOffer;
    if (!offer) return;
    SoundKit.stopRingtone();
    $('call-incoming-actions').classList.add('hidden');
    $('call-active-actions').classList.remove('hidden');
    try {
      await state.callEngine.acceptIncomingCall(offer.peerId, offer.callId, offer.sdp);
      for (const cand of offer.iceQueue) {
        await state.callEngine.handleSignal({ type: 'call_ice', callId: offer.callId, candidate: cand });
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
      state.callEngine.sendSignal(offer.peerId, { type: 'call_reject', callId: offer.callId }).catch(() => {});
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

  // إرفاق الملفات والصور لمرة واحدة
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

  // إعدادات الملف الشخصي والرمز الذكي QR
  $('btn-change-avatar').onclick = () => $('avatar-file-input').click();
  $('avatar-file-input').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const comp = await MediaKit.compressAvatar(file);
      state.session.avatar = comp.dataUrl;
      saveJSON(STORE.SESSION, state.session);
      await update(ref(db, `users/${state.session.barqId}`), { avatar: comp.dataUrl });
      updateAvatarUI($('settings-avatar-img'), $('settings-avatar-fallback'), comp.dataUrl, state.session.name);
      toast('تم تحديث الصورة الشخصية.', 'success');
    } catch (err) {
      toast(err.message || 'تعذر تحديث الصورة.', 'error');
    }
  };

  $('btn-copy-id').onclick = () => {
    navigator.clipboard.writeText(state.session.barqId);
    toast('تم نسخ رقم هويتك.', 'success');
  };

  $('btn-show-qr').onclick = () => {
    const box = $('qr-visual-box');
    box.innerHTML = '';
    // رابط ذكي تتعرف عليه كاميرا آيفون وأندرويد العادية وماسح BarqChat معاً
    const smartUrl = `${location.origin}${location.pathname}?chat=${encodeURIComponent(state.session.barqId)}`;
    $('qr-id-text').textContent = state.session.barqId;
    if (window.QRCode) new window.QRCode(box, { text: smartUrl, width: 185, height: 185 });
    openModal('qr-modal');
  };

  $('btn-save-name').onclick = async () => {
    const newName = $('settings-name-input').value.trim();
    if (newName.length < 2) return toast('أدخل اسماً مناسباً.', 'warning');
    state.session.name = newName;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), { name: newName });
    toast('تم حفظ الاسم.', 'success');
  };

  $('btn-rotate-id').onclick = async () => {
    const ok = await confirmAction({
      title: 'تدوير الهوية وحرق الرقم القديم',
      guidance: 'سيُحرق رقمك الحالي نهائياً وتُصدر لك هوية جديدة من 6 أرقام.',
      body: 'هل تريد المتابعة؟',
      confirmText: 'حرق وإصدار جديد'
    });
    if (!ok) return;
    const oldId = state.session.barqId;
    const newId = await generateUniqueBarqId();
    const oldSnap = await get(ref(db, `users/${oldId}`));
    const oldUser = oldSnap.val();
    if (!oldUser) return;

    await set(ref(db, `users/${newId}`), { ...oldUser, burned: false, createdAt: Date.now() });
    await update(ref(db, `users/${oldId}`), { burned: true, devices: null });
    await remove(ref(db, `presence/${oldId}`));

    state.session.barqId = newId;
    saveJSON(STORE.SESSION, state.session);
    toast(`هويتك الجديدة: ${newId}`, 'success', 5000);
    location.reload();
  };

  // أدوات الخزنة والتمويه وأمان الشاشة
  const toggleCamo = (show) => {
    $('camouflage-overlay').classList.toggle('hidden', !show);
    document.title = show ? 'الحاسبة اليومية' : 'BarqChat';
  };
  $('btn-panic-camo-settings').onclick = () => toggleCamo(true);
  $('btn-exit-camouflage').onclick = () => toggleCamo(false);
  $('btn-exit-vault-settings').onclick = () => {
    setAppMode('surface');
    toast('تم إغلاق الخزنة.', 'info');
  };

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

  // أمان الشاشة (Screen Security - ميزة سيجنال)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (state.appMode === 'vault' || state.prefs.screenSecurity)) {
      if (state.session) $('privacy-curtain').classList.remove('hidden');
    }
  });
  $('btn-unlock-curtain').onclick = async () => {
    if (state.appMode === 'vault') {
      const pins = loadJSON(STORE.PINS, {});
      if (pins.vaultPinHash) {
        const entered = await promptPinModal({ title: 'فتح الخزنة', desc: 'أدخل رمز الخزنة العميقة:' });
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

    const pins = loadJSON(STORE.PINS, {});
    if (sPin) pins.surfacePinHash = await CryptoKit.hashSecret(sPin, 'surface-pin');
    else delete pins.surfacePinHash;
    if (vPin) pins.vaultPinHash = await CryptoKit.hashSecret(vPin, 'vault-pin');
    if (dPin) pins.duressPinHash = await CryptoKit.hashSecret(dPin, 'duress-pin');
    saveJSON(STORE.PINS, pins);
    $('input-surface-pin').value = '';
    $('input-vault-pin').value = '';
    $('input-duress-pin').value = '';
    toast('تم حفظ الرموز بنجاح.', 'success');
  };

  // مفاتيح خصوصية سيجنال وإشعارات النظام الخارجية
  $('toggle-push-notifications').onchange = async (e) => {
    if (!e.target.checked) {
      state.prefs.pushEnabled = false;
      saveJSON(STORE.PREFS, state.prefs);
      applyPrivacyPrefsToUI();
      return toast('تم إيقاف إشعارات النظام.', 'info');
    }
    if (!('Notification' in window)) {
      e.target.checked = false;
      return toast('هذا المتصفح لا يدعم إشعارات النظام.', 'warning');
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      state.prefs.pushEnabled = true;
      saveJSON(STORE.PREFS, state.prefs);
      applyPrivacyPrefsToUI();
      toast('تم تفعيل إشعارات النظام خارج المتصفح بنجاح!', 'success');
    } else {
      e.target.checked = false;
      state.prefs.pushEnabled = false;
      saveJSON(STORE.PREFS, state.prefs);
      applyPrivacyPrefsToUI();
      toast('لم يتم منح إذن الإشعارات — اسمح بها من إعدادات المتصفح.', 'warning', 5000);
    }
  };

  $('toggle-screen-security').onchange = (e) => {
    state.prefs.screenSecurity = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
  };
  $('toggle-sealed-sender').onchange = (e) => {
    state.prefs.sealedSender = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
  };
  $('toggle-incognito-kb').onchange = (e) => {
    state.prefs.incognitoKeyboard = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
    applyPrivacyPrefsToUI();
  };
  $('toggle-intrusion-alerts').onchange = (e) => {
    state.prefs.intrusionAlerts = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
  };

  // ربط تطبيق المصادقة المؤكد (TOTP)
  $('btn-setup-totp').onclick = () => {
    const secret = CryptoKit.generateTOTPSecret();
    state.pendingTotpSecret = secret;
    const uri = CryptoKit.buildTotpUri(secret, state.session.barqId);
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
    if (!valid) return toast('الرمز السداسي غير صحيح — تأكد من الرمز الظاهر الآن في تطبيق المصادقة.', 'error', 5000);

    state.session.totpEnabled = true;
    state.session.totpSecret = state.pendingTotpSecret;
    state.pendingTotpSecret = null;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), {
      totpEnabled: true,
      totpSecret: state.session.totpSecret
    });
    refreshTotpUI();
    toast('تم تأكيد وتفعيل تطبيق المصادقة بنجاح!', 'success');
  };

  $('btn-disable-totp').onclick = async () => {
    const ok = await confirmAction({
      title: 'إلغاء ربط تطبيق المصادقة',
      guidance: 'سيتم إيقاف التحقق الإلزامي بخطوتين عند تسجيل الدخول.',
      body: 'هل تريد إلغاء الربط؟',
      confirmText: 'إلغاء الربط'
    });
    if (!ok) return;
    state.session.totpEnabled = false;
    state.session.totpSecret = null;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), { totpEnabled: false, totpSecret: null });
    refreshTotpUI();
    toast('تم إلغاء ربط تطبيق المصادقة.', 'info');
  };

  // ربط حساب Google
  $('btn-link-google').onclick = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const uidHash = await CryptoKit.sha256Hex(`google-link:${res.user.uid}`);
      await signInAnonymously(auth);
      await set(ref(db, `recoveryIndex/${uidHash}`), { barqId: state.session.barqId });
      await update(ref(db, `users/${state.session.barqId}`), { googleLinked: true });
      state.session.googleLinked = true;
      saveJSON(STORE.SESSION, state.session);
      $('google-link-status').textContent = 'مرتبط بنجاح للاستعادة';
      toast('تم ربط حساب Google بنجاح.', 'success');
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
      guidance: 'تأكد من حفظ رقم هويتك (BRQ-XXXXXX) وكلمة المرور قبل الخروج.',
      body: 'هل تريد تسجيل الخروج؟',
      confirmText: 'خروج'
    });
    if (!ok) return;
    if (state.session && state.device) {
      await remove(ref(db, `presence/${state.session.barqId}/${state.device.deviceId}`));
    }
    localStorage.removeItem(STORE.SESSION);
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
          ? 'على آيفون: اضغط زر المشاركة أسفل Safari ثم اختر "إضافة إلى الشاشة الرئيسية".'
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
   16. نقطة الانطلاق الرئيسية (Bootstrap)
   --------------------------------------------------------- */
async function bootstrap() {
  // الوضع النهاري الفاتح هو الافتراضي ما لم يختر المستخدم الوضع الليلي
  const savedTheme = localStorage.getItem(STORE.THEME) || 'light';
  applyTheme(savedTheme);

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

  // قراءة معاملات الرابط الذكي (?invite=CODE أو ?chat=BRQ-XXXXXX من مسح QR)
  const params = new URLSearchParams(location.search);
  if (params.get('invite')) {
    switchAuthTab('register');
    $('auth-invite-code').value = params.get('invite').trim().toUpperCase();
  }
  if (params.get('chat')) {
    state.pendingChatParam = extractBarqIdFromText(params.get('chat'));
  }

  bindAllEvents();
  refreshIcons();

  try {
    await signInAnonymously(auth);
    subscribeGlobalConfig();
    await ensureLocalDevice();

    const saved = loadJSON(STORE.SESSION);
    if (saved && saved.barqId) {
      state.session = saved;
      await enterApplication();
    }
  } catch (err) {
    console.error('[Bootstrap]', err);
    toast('تعذر الاتصال بالخادم، تحقق من اتصال الإنترنت.', 'error', 6000);
  }
}

bootstrap();
