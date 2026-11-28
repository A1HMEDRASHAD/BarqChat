/* =========================================================
   BarqChat v2 — المحرك اللحظي والممر المشفر العابر (app.js)
   WhatsApp iOS UX + Ephemeral Encrypted Relay + Smart Search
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
  CryptoKit, MediaKit, VoiceRecorder, SoundKit,
  formatFileSize, formatDuration, inspectFileSafety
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
  SESSION: 'barq_v2_session',
  DEVICE: 'barq_v2_device',
  PINS: 'barq_v2_pins',
  SURFACE_CHATS: 'barq_v2_surface_chats',
  VAULT_CHATS: 'barq_v2_vault_chats',
  BLOCKED: 'barq_v2_blocked',
  THEME: 'barq_v2_theme',
  PWA_DISMISSED: 'barq_v2_pwa_dismissed'
};

const state = {
  authMode: 'login',       // 'login' | 'register'
  appMode: 'surface',      // 'surface' | 'vault'
  activeTab: 'chats',      // 'chats' | 'squads' | 'settings'
  session: null,           // { barqId, name, avatar, totpEnabled, totpSecret, googleLinked }
  device: null,            // { deviceId, label, publicKey, privateKey }
  config: {
    inviteOnly: false,
    authorizedDomains: [],
    broadcast: null
  },
  chats: {
    surface: {},
    vault: {}
  },
  blockedIds: [],
  onlineMap: {},           // { barqId: true/false }
  peerProfiles: {},        // { barqId: { name, avatar } }
  activeChatKey: null,
  searchQuery: '',
  searchFilter: 'all',     // 'all' | 'unread' | 'online' | 'media' | 'audio'
  replyTo: null,           // { msgId, senderName, text }
  viewOnceArmed: false,
  pendingTotpSecret: null,
  voiceRecorder: null,
  activeAudio: null,
  deferredPwaPrompt: null,
  lastTypingSent: 0,
  lastEscTime: 0,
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
   3. الإشعارات، النوافذ المنبثقة، وإشعارات النظام
   --------------------------------------------------------- */
function toast(message, type = 'info', duration = 3400) {
  const box = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 240);
  }, duration);
}

function triggerSystemNotification(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (!document.hidden) return;
  try {
    new Notification(title, { body, icon: './icon.svg', silent: false });
  } catch (_) {}
}

function requestNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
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
    $('confirm-guidance').textContent = guidance || 'يرجى تأكيد هذا الإجراء.';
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
    setTimeout(() => input.focus(), 70);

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
   4. التخزين المحلي المعزول لكل جهاز
   --------------------------------------------------------- */
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('[Storage]', err);
  }
}

function loadJSON(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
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
  state.blockedIds = loadJSON(STORE.BLOCKED, []);
}

function persistChats(mode = state.appMode) {
  const key = mode === 'vault' ? STORE.VAULT_CHATS : STORE.SURFACE_CHATS;
  const slim = {};
  for (const [chatKey, chat] of Object.entries(state.chats[mode])) {
    slim[chatKey] = {
      ...chat,
      // الاحتفاظ بآخر 120 رسالة محلياً مع حذف محتوى الوسائط لمرة واحدة بعد فتحها
      messages: (chat.messages || []).slice(-120).map((m) =>
        m.viewOnce && m.opened ? { ...m, mediaData: null } : m
      )
    };
  }
  saveJSON(key, slim);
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
   6. المصادقة السريعة (هوية 6 أرقام + دخول Google الاختياري)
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

async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!isDomainAuthorized()) {
    return toast('عذراً، هذا الرابط غير معتمد من إدارة المنصة.', 'error');
  }

  const password = $('auth-password').value.trim();
  if (password.length < 6) {
    return toast('أدخل كلمة مرور من 6 أحرف أو أرقام على الأقل.', 'warning');
  }

  $('btn-auth-submit').disabled = true;
  try {
    if (state.authMode === 'register') {
      await registerIdentity(password);
    } else {
      await loginIdentity(password);
    }
  } catch (err) {
    toast(err.message || 'تعذر إتمام العملية، حاول مجدداً.', 'error');
  } finally {
    $('btn-auth-submit').disabled = false;
  }
}

async function registerIdentity(password, googleUidHash = null) {
  const displayName = $('auth-name').value.trim() || 'مستخدم بارق';
  if (displayName.length < 2) {
    throw new Error('أدخل اسماً مستعاراً من حرفين على الأقل.');
  }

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

  if (googleUidHash) {
    await set(ref(db, `recoveryIndex/${googleUidHash}`), { barqId });
  }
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

  toast(`تم إنشاء هويتك بنجاح: ${barqId}`, 'success', 4500);
  await enterApplication();
}

async function loginIdentity(password) {
  let rawId = $('auth-barq-id').value.trim().toUpperCase();
  if (/^\d{6}$/.test(rawId)) rawId = `BRQ-${rawId}`;
  if (!/^BRQ-\d{6}$/.test(rawId) && !rawId.startsWith('BRQ-')) {
    throw new Error('أدخل رقم هوية بارق الصحيح (مثال: BRQ-482910).');
  }

  const snap = await get(ref(db, `users/${rawId}`));
  const user = snap.val();
  if (!user || user.burned) throw new Error('هذه الهوية غير موجودة أو تم حرقها.');
  if (user.banned) throw new Error('تم تجميد هذه الهوية من قبل الإدارة.');

  const passHash = await CryptoKit.hashSecret(password, rawId);
  const dev = await ensureLocalDevice();

  if (passHash !== user.passHash) {
    await push(ref(db, `alerts/${rawId}`), {
      type: 'wrong_password',
      deviceLabel: dev.label,
      ts: Date.now()
    });
    throw new Error('كلمة المرور غير صحيحة.');
  }

  // التحقق من تطبيق المصادقة إن كان مفعّلاً ومؤكداً
  if (user.totpEnabled && user.totpSecret) {
    const otp = await promptPinModal({
      title: 'رمز تطبيق المصادقة',
      desc: 'أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة في هاتفك:',
      placeholder: '000000'
    });
    const ok = await CryptoKit.verifyTOTP(user.totpSecret, otp);
    if (!ok) {
      await push(ref(db, `alerts/${rawId}`), {
        type: 'failed_2fa',
        deviceLabel: dev.label,
        ts: Date.now()
      });
      throw new Error('رمز تطبيق المصادقة غير صحيح.');
    }
  }

  await completeUserLogin(rawId, user, dev);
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

// تسجيل الدخول أو الإنشاء السريع عبر حساب Google (دون حفظ البريد أو الاسم الحقيقي)
async function handleGoogleAuth() {
  if (!isDomainAuthorized()) {
    return toast('هذا النطاق غير معتمد لدى إدارة BarqChat.', 'error');
  }

  $('btn-google-auth').disabled = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const googleUid = result.user.uid;
    // نأخذ تجزئة مجهولة للمعرف فقط ونعيد الجلسة مجهولة لحماية الخصوصية
    const uidHash = await CryptoKit.sha256Hex(`google-link:${googleUid}`);
    await signInAnonymously(auth);

    const idxSnap = await get(ref(db, `recoveryIndex/${uidHash}`));
    if (idxSnap.exists() && idxSnap.val().barqId) {
      const barqId = idxSnap.val().barqId;
      const userSnap = await get(ref(db, `users/${barqId}`));
      const user = userSnap.val();
      if (!user || user.burned || user.banned) {
        throw new Error('الحساب المرتبط غير متاح حالياً.');
      }
      const dev = await ensureLocalDevice();
      await completeUserLogin(barqId, user, dev);
      toast(`تمت استعادة هويتك (${barqId}) بنجاح.`, 'success');
    } else {
      // إنشاء هوية بارق جديدة مرتبطة بهذا الحساب للاستعادة مستقبلاً
      const randomPass = CryptoKit.generateTOTPSecret();
      $('auth-name').value = 'عضو بارق';
      await registerIdentity(randomPass, uidHash);
    }
  } catch (err) {
    console.error('[Google Auth]', err);
    if (err.code === 'auth/operation-not-allowed') {
      toast('يرجى تفعيل خيار Google في Firebase Authentication أولاً.', 'warning', 6000);
    } else if (err.code !== 'auth/popup-closed-by-user') {
      toast(err.message || 'تعذر إتمام الدخول عبر Google.', 'error');
    }
  } finally {
    $('btn-google-auth').disabled = false;
  }
}

/* ---------------------------------------------------------
   7. تشغيل واجهة WhatsApp iOS والممر المشفر العابر
   --------------------------------------------------------- */
async function enterApplication() {
  const { barqId, name, avatar } = state.session;
  const dev = await ensureLocalDevice();

  // فحص هل صدر أمر إعدام مسبق لهذا الجهاز
  const devSnap = await get(ref(db, `users/${barqId}/devices/${dev.deviceId}`));
  if (devSnap.exists() && devSnap.val().killCommand) {
    return executeSelfDestruct('تم إعدام هذا الجهاز عن بُعد.');
  }

  // فحص قفل الواجهة العادية إن كان مفعّلاً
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
  requestNotificationPermission();

  $('auth-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');

  // تحديث بيانات الملف الشخصي في الإعدادات
  $('my-barq-id-display').textContent = barqId;
  $('settings-name-input').value = name;
  updateAvatarUI($('settings-avatar-img'), $('settings-avatar-fallback'), avatar, name);
  refreshTotpUI();
  $('google-link-status').textContent = state.session.googleLinked
    ? 'مرتبط بنجاح للاستعادة السريعة'
    : 'غير مرتبط (اختياري)';

  setAppMode('surface');
  switchMainView('chats');
  startRealtimeRelay();
  renderContactsList();
  renderSettingsDevices();
  refreshIcons();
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

function startRealtimeRelay() {
  state.unsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.unsubscribers = [];

  const { barqId, name } = state.session;
  const { deviceId, label, publicKey } = state.device;

  // 1. تسجيل التواجد اللحظي وإزالته تلقائياً عند الإغلاق
  const presRef = ref(db, `presence/${barqId}/${deviceId}`);
  set(presRef, { online: true, lastSeen: Date.now(), publicKey, label });
  onDisconnect(presRef).remove();
  update(ref(db, `activity/${barqId}`), { lastActive: Date.now(), name });

  // 2. مراقبة أوامر القتل عن بُعد والحظر الإداري
  const u1 = onValue(ref(db, `users/${barqId}/devices/${deviceId}/killCommand`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم تصفير هذا الجهاز عن بُعد.');
  });
  const u2 = onValue(ref(db, `users/${barqId}/banned`), (s) => {
    if (s.val() === true) executeSelfDestruct('تم إيقاف هذا الحساب من قبل الإدارة.');
  });

  // 3. الممر المشفر العابر: استقبال الرسائل والصور والصوتيات والإيصالات وحذفها فوراً من الخادم
  const u3 = onChildAdded(ref(db, `mailbox/${barqId}/${deviceId}`), async (snap) => {
    const envelope = snap.val();
    // حذف الرسالة من Firebase في اللحظة نفسها (صفر تخزين سحابي)
    await remove(snap.ref);
    if (!envelope || !envelope.enc) return;

    try {
      const rawJson = await CryptoKit.decryptPayload(state.device.privateKey, envelope.enc);
      const packet = JSON.parse(rawJson);
      await handleIncomingPacket(envelope.fromBarqId, packet);
    } catch (err) {
      console.warn('[Relay Decrypt]', err);
    }
  });

  // 4. مستمع التنبيهات الأمنية اللحظية
  const u4 = onChildAdded(ref(db, `alerts/${barqId}`), async (snap) => {
    const alert = snap.val();
    await remove(snap.ref);
    if (!alert || !$('toggle-intrusion-alerts').checked) return;

    if (alert.type === 'wrong_password' || alert.type === 'failed_2fa') {
      toast(`تنبيه أمني: محاولة دخول فاشلة بهويتك من (${alert.deviceLabel})`, 'error', 8000);
    } else if (alert.type === 'new_device_login') {
      toast(`تنبيه: دخول جديد بهويتك من (${alert.deviceLabel})`, 'warning', 8000);
      renderSettingsDevices();
    } else if (alert.type === 'wrong_pin') {
      toast(`تنبيه: إدخال رمز سري خاطئ على (${alert.deviceLabel})`, 'error', 7000);
    }
  });

  // 5. مستمع الإشعارات الإدارية الخاصة
  const u5 = onChildAdded(ref(db, `userNotices/${barqId}`), async (snap) => {
    const notice = snap.val();
    await remove(snap.ref);
    if (!notice || !notice.text) return;
    $('admin-broadcast-text').textContent = `إشعار خاص: ${notice.text}`;
    $('admin-broadcast-bar').classList.remove('hidden');
    toast(`إشعار من الإدارة: ${notice.text}`, 'warning', 7000);
  });

  state.unsubscribers.push(u1, u2, u3, u4, u5);
}

/* ---------------------------------------------------------
   8. إرسال واستقبال الحزم المشفرة + علامات القراءة (✓ / ✓✓)
   --------------------------------------------------------- */
async function sendEncryptedToUser(targetBarqId, packet) {
  const userSnap = await get(ref(db, `users/${targetBarqId}`));
  const user = userSnap.val();
  if (!user || user.burned || user.banned) {
    throw new Error('تعذر الإرسال: الهوية غير متاحة.');
  }

  const devices = user.devices || {};
  const plain = JSON.stringify(packet);
  let sentCount = 0;

  for (const [devId, devInfo] of Object.entries(devices)) {
    if (!devInfo || devInfo.killCommand || !devInfo.publicKey) continue;
    const enc = await CryptoKit.encryptPayload(devInfo.publicKey, plain);
    await push(ref(db, `mailbox/${targetBarqId}/${devId}`), {
      fromBarqId: state.session.barqId,
      enc,
      ts: Date.now()
    });
    sentCount++;
  }

  if (sentCount === 0 && user.publicKey) {
    // احتياطي في حال لم تُسجل أجهزة فرعية
    const enc = await CryptoKit.encryptPayload(user.publicKey, plain);
    await push(ref(db, `mailbox/${targetBarqId}/default`), {
      fromBarqId: state.session.barqId,
      enc,
      ts: Date.now()
    });
  }
}

async function handleIncomingPacket(fromBarqId, packet) {
  if (state.blockedIds.includes(fromBarqId)) return;

  // 1. إيصال الاستلام أو القراءة (✓✓)
  if (packet.type === 'receipt') {
    const mode = packet.vault ? 'vault' : 'surface';
    const chatKey = packet.squadId || fromBarqId;
    const chat = state.chats[mode][chatKey];
    if (!chat) return;
    let changed = false;
    for (const m of chat.messages) {
      if (m.direction === 'outgoing' && packet.msgIds.includes(m.msgId)) {
        if (packet.status === 'read' || m.status !== 'read') {
          m.status = packet.status; // 'delivered' | 'read'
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

  // 2. الأوامر الفورية (تدمير محادثة، فض فرقة، دعوة فرقة، تدوير هوية)
  if (packet.type === 'command') {
    handleIncomingCommand(fromBarqId, packet.command, packet.payload || {});
    return;
  }

  // 3. رسالة نصية أو صورة أو ملف أو تسجيل صوتي
  const mode = packet.vault ? 'vault' : 'surface';
  const chatKey = packet.squadId || fromBarqId;
  const isKnownChat = Boolean(state.chats[mode][chatKey]);

  // تحديث بيانات المرسل (الاسم والصورة الشخصية المضغوطة)
  if (packet.senderName || packet.senderAvatar) {
    state.peerProfiles[fromBarqId] = {
      name: packet.senderName || fromBarqId,
      avatar: packet.senderAvatar || ''
    };
  }

  const chat = ensureChatEntry(mode, chatKey, {
    name: packet.squadName || packet.senderName || fromBarqId,
    avatar: packet.squadId ? '' : (packet.senderAvatar || ''),
    isSquad: Boolean(packet.squadId),
    members: packet.squadMembers || [],
    leader: packet.squadLeader || null,
    // حماية سيجنال للمراسلين الجدد غير المضافين في القائمة
    pendingApproval: !isKnownChat && !packet.squadId
  });

  if (packet.senderAvatar && !chat.isSquad) {
    chat.avatar = packet.senderAvatar;
  }

  // منع التكرار
  if (chat.messages.some((m) => m.msgId === packet.msgId)) return;

  chat.messages.push({
    ...packet,
    fromBarqId,
    direction: 'incoming',
    opened: false
  });
  chat.lastTs = packet.ts || Date.now();

  const isCurrentlyOpen = (state.appMode === mode && state.activeChatKey === chatKey && !document.hidden);

  // إرسال إيصال "تم الاستلام" أو "تمت القراءة" فوراً للمرسل
  if (!packet.squadId) {
    sendEncryptedToUser(fromBarqId, {
      type: 'receipt',
      status: isCurrentlyOpen ? 'read' : 'delivered',
      msgIds: [packet.msgId],
      vault: mode === 'vault'
    }).catch(() => {});
  }

  if (isCurrentlyOpen) {
    renderMessages();
  } else {
    chat.unread = (chat.unread || 0) + 1;
    SoundKit.playIncoming();
    if (mode === 'vault' && state.appMode !== 'vault') {
      toast('لديك إشعار جديد.', 'info');
      triggerSystemNotification('BarqChat', 'لديك تحديث جديد');
    } else {
      const preview = packet.kind === 'voice' ? 'رسالة صوتية'
        : packet.kind === 'image' ? 'صورة'
        : packet.kind === 'file' ? `ملف: ${packet.fileName}`
        : packet.text;
      toast(`${chat.name}: ${preview}`, 'info');
      triggerSystemNotification(chat.name, preview);
    }
  }

  persistChats(mode);
  if (state.appMode === mode) {
    renderContactsList();
    updateUnreadBadge();
  }
}

function handleIncomingCommand(fromBarqId, command, payload) {
  if (command === 'nuke_chat') {
    const mode = payload.vault ? 'vault' : 'surface';
    if (state.chats[mode][fromBarqId]) {
      delete state.chats[mode][fromBarqId];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === fromBarqId) {
        closeFullscreenChat();
      }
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
      toast('تم فضّ الفرقة ومسح سجلها لدى جميع الأعضاء.', 'warning', 4500);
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
  } else if (command === 'id_rotated' && payload.newBarqId) {
    for (const mode of ['surface', 'vault']) {
      if (state.chats[mode][fromBarqId]) {
        const old = state.chats[mode][fromBarqId];
        old.id = payload.newBarqId;
        old.messages.push({
          type: 'system',
          text: `قام زميلك بتحديث هويته أمنياً إلى: ${payload.newBarqId}`,
          ts: Date.now()
        });
        state.chats[mode][payload.newBarqId] = old;
        delete state.chats[mode][fromBarqId];
        persistChats(mode);
      }
    }
    renderContactsList();
  }
}

/* ---------------------------------------------------------
   9. التنقل، الوضع المزدوج (الواجهة العادية + الخزنة العميقة)
   --------------------------------------------------------- */
function switchMainView(viewName) {
  state.activeTab = viewName;
  document.querySelectorAll('.tab-view').forEach((v) => {
    v.classList.toggle('hidden', v.id !== `view-${viewName}`);
  });
  document.querySelectorAll('.nav-pill-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });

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
  $('vault-pill').classList.toggle('hidden', !isVault);
  $('btn-exit-vault').classList.toggle('hidden', !isVault);
  $('btn-panic-camo').classList.toggle('hidden', !isVault);
  $('nav-tab-squads').classList.toggle('hidden', !isVault);

  if (!isVault && state.activeTab === 'squads') {
    switchMainView('chats');
  } else {
    renderContactsList();
    updateUnreadBadge();
  }
  refreshIcons();
}

async function requestOpenVault(prePin = null) {
  if (state.appMode === 'vault') return;

  const pins = loadJSON(STORE.PINS, {});
  if (!pins.vaultPinHash) {
    toast('قم بتعيين رمز الخزنة العميقة من الإعدادات أولاً.', 'info', 4000);
    switchMainView('settings');
    return;
  }

  const entered = prePin || await promptPinModal({
    title: 'فتح الخزنة العميقة',
    desc: 'أدخل رمز الخزنة للوصول إلى محادثاتك الحساسة والفرق:'
  });
  if (!entered) return;

  // فحص رمز الطوارئ الصامت (Duress PIN) أولاً
  if (pins.duressPinHash) {
    const duressHash = await CryptoKit.hashSecret(entered, 'duress-pin');
    if (duressHash === pins.duressPinHash) {
      state.chats.vault = {};
      localStorage.removeItem(STORE.VAULT_CHATS);
      setAppMode('vault');
      return;
    }
  }

  const vaultHash = await CryptoKit.hashSecret(entered, 'vault-pin');
  if (vaultHash === pins.vaultPinHash) {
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
  alert(msg || 'تم تصفير البيانات بنجاح.');
  location.reload();
}

/* ---------------------------------------------------------
   10. المحادثات، البحث الذكي، وشاشة المحادثة الكاملة 100%
   --------------------------------------------------------- */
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
      unread: 0,
      lastTs: Date.now(),
      messages: []
    };
  } else {
    if (meta.name && state.chats[mode][key].name === key) {
      state.chats[mode][key].name = meta.name;
    }
    if (meta.avatar) state.chats[mode][key].avatar = meta.avatar;
  }
  return state.chats[mode][key];
}

function updateUnreadBadge() {
  const total = Object.values(getCurrentChats())
    .filter((c) => !c.isSquad)
    .reduce((sum, c) => sum + (c.unread || 0), 0);
  const badge = $('nav-unread-dot');
  badge.textContent = String(total);
  badge.classList.toggle('hidden', total === 0);
}

// مراقبة حالة الاتصال والكتابة لجهة معينة لحظياً
function watchPeerPresence(peerBarqId) {
  state.chatUnsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.chatUnsubscribers = [];

  if (!peerBarqId || !peerBarqId.startsWith('BRQ-')) return;

  const uPres = onValue(ref(db, `presence/${peerBarqId}`), (snap) => {
    const val = snap.val() || {};
    const devices = Object.entries(val).filter(([k]) => k !== 'typing');
    const isOnline = devices.length > 0;
    state.onlineMap[peerBarqId] = isOnline;

    if (state.activeChatKey === peerBarqId) {
      $('chat-online-indicator').classList.toggle('hidden', !isOnline);
      const statusEl = $('chat-peer-status');
      statusEl.textContent = isOnline ? 'متصل الآن' : peerBarqId;
      statusEl.classList.toggle('online', isOnline);
    }
  });

  // مراقبة مؤشر الكتابة والتسجيل الصوتي اللحظي
  const uTyp = onValue(ref(db, `presence/${peerBarqId}/typing/${state.session.barqId}`), (snap) => {
    const t = snap.val();
    if (state.activeChatKey !== peerBarqId) return;
    const pill = $('typing-indicator');
    if (!t || !t.state || t.state === 'idle' || (Date.now() - t.ts > 6000)) {
      pill.classList.add('hidden');
    } else {
      $('typing-text').textContent = t.state === 'recording'
        ? 'يسجل رسالة صوتية...'
        : 'يكتب الآن...';
      pill.classList.remove('hidden');
    }
  });

  state.chatUnsubscribers.push(uPres, uTyp);
}

function sendTypingState(typingState) {
  if (!state.activeChatKey) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat || chat.isSquad) return;

  const myTypingRef = ref(db, `presence/${state.session.barqId}/typing/${chat.id}`);
  if (typingState === 'idle') {
    remove(myTypingRef).catch(() => {});
  } else {
    set(myTypingRef, { state: typingState, ts: Date.now() }).catch(() => {});
    onDisconnect(myTypingRef).remove();
  }
}

async function openFullscreenChat(chatKey) {
  const chat = getCurrentChats()[chatKey];
  if (!chat) return;

  state.activeChatKey = chatKey;
  state.replyTo = null;
  $('reply-bar').classList.add('hidden');

  // جمع الرسائل غير المقروءة لإرسال إيصال القراءة الأزرق (✓✓)
  const unreadIncomingIds = chat.messages
    .filter((m) => m.direction === 'incoming' && !m.readAckSent)
    .map((m) => {
      m.readAckSent = true;
      return m.msgId;
    });

  chat.unread = 0;
  persistChats();
  updateUnreadBadge();
  renderContactsList();

  // إعداد رأس المحادثة الكاملة
  $('chat-peer-name').textContent = chat.name;
  updateAvatarUI(
    $('chat-avatar-img'),
    $('chat-avatar-fallback'),
    chat.avatar,
    chat.isSquad ? 'ف' : chat.name
  );
  $('chat-peer-status').textContent = chat.isSquad
    ? `فرقة مشفرة • ${chat.members.length} أعضاء`
    : chat.id;
  $('chat-peer-status').classList.remove('online');
  $('chat-online-indicator').classList.add('hidden');

  const isVault = state.appMode === 'vault';
  $('chat-verify-badge').classList.toggle('hidden', !isVault);
  $('btn-nuke-chat').classList.toggle('hidden', !isVault || chat.isSquad);
  $('btn-disband-squad').classList.toggle('hidden', !(isVault && chat.isSquad && chat.leader === state.session.barqId));
  $('btn-report-peer').classList.toggle('hidden', chat.isSquad);

  // شريط حماية سيجنال للمراسلين الجدد غير المضافين
  $('stranger-bar').classList.toggle('hidden', !chat.pendingApproval);

  // العلامة المائية المضادة للتسريب داخل الفرق
  const wm = $('watermark-layer');
  if (chat.isSquad) {
    wm.innerHTML = '';
    for (let i = 0; i < 16; i++) {
      const span = document.createElement('span');
      span.className = 'watermark-stamp';
      span.textContent = state.session.barqId;
      wm.appendChild(span);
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
    if (unreadIncomingIds.length > 0) {
      sendEncryptedToUser(chat.id, {
        type: 'receipt',
        status: 'read',
        msgIds: unreadIncomingIds,
        vault: isVault
      }).catch(() => {});
    }
  }
}

function closeFullscreenChat() {
  sendTypingState('idle');
  state.chatUnsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  state.chatUnsubscribers = [];
  state.activeChatKey = null;
  state.replyTo = null;
  $('chat-fullscreen').classList.add('hidden');
  $('typing-indicator').classList.add('hidden');
  renderContactsList();
  if (state.activeTab === 'squads') renderSquadsList();
}

/* ---------------------------------------------------------
   11. المحرك الذكي للبحث والفلترة
   --------------------------------------------------------- */
function renderContactsList() {
  const list = $('contacts-list');
  const hitsBox = $('message-search-hits');
  const directCard = $('search-direct-action');
  list.innerHTML = '';
  hitsBox.innerHTML = '';
  hitsBox.classList.add('hidden');
  directCard.classList.add('hidden');

  const q = state.searchQuery.trim();
  const qUpper = q.toUpperCase();
  const qLower = q.toLowerCase();

  // إذا كتب المستخدم رقم BRQ-XXXXXX غير موجود في قائمته -> يظهر زر مراسلته فوراً
  const normalizedId = /^\d{6}$/.test(qUpper) ? `BRQ-${qUpper}` : qUpper;
  if (/^BRQ-\d{6}$/.test(normalizedId) && normalizedId !== state.session.barqId && !getCurrentChats()[normalizedId]) {
    $('search-direct-id').textContent = normalizedId;
    directCard.classList.remove('hidden');
    directCard.onclick = () => startChatWithId(normalizedId);
  }

  let chats = Object.values(getCurrentChats())
    .filter((c) => !c.isSquad)
    .sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));

  // تطبيق الفلاتر الذكية
  if (state.searchFilter === 'unread') {
    chats = chats.filter((c) => (c.unread || 0) > 0);
  } else if (state.searchFilter === 'online') {
    chats = chats.filter((c) => Boolean(state.onlineMap[c.id]));
  } else if (state.searchFilter === 'media') {
    chats = chats.filter((c) => c.messages.some((m) => m.kind === 'image' || m.kind === 'file'));
  } else if (state.searchFilter === 'audio') {
    chats = chats.filter((c) => c.messages.some((m) => m.kind === 'voice'));
  }

  // البحث داخل محتوى الرسائل عند كتابة كلمة بحث
  if (qLower.length >= 2) {
    const msgHits = [];
    for (const c of Object.values(getCurrentChats()).filter((x) => !x.isSquad)) {
      for (const m of c.messages) {
        if (m.text && m.text.toLowerCase().includes(qLower)) {
          msgHits.push({ chatId: c.id, chatName: c.name, text: m.text });
        }
      }
    }
    if (msgHits.length > 0) {
      hitsBox.classList.remove('hidden');
      msgHits.slice(-4).reverse().forEach((hit) => {
        const item = document.createElement('div');
        item.className = 'search-hit-item';
        item.onclick = () => openFullscreenChat(hit.chatId);
        const strong = document.createElement('strong');
        strong.textContent = `رسالة في محادثة: ${hit.chatName}`;
        const span = document.createElement('span');
        span.textContent = hit.text;
        item.append(strong, span);
        hitsBox.appendChild(item);
      });
    }

    chats = chats.filter((c) =>
      c.name.toLowerCase().includes(qLower) || c.id.toLowerCase().includes(qLower)
    );
  }

  if (chats.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state-card glass-card';
    empty.innerHTML = `<i data-lucide="message-square-plus"></i><strong>${
      q ? 'لا توجد نتائج مطابقة' : 'لا توجد محادثات بعد'
    }</strong><small>${
      q ? 'جرّب كتابة رقم هوية مثل BRQ-482910 لمراسلتها مباشرة' : 'اضغط على أيقونة القلم في الأعلى وأدخل رقم هوية بارق لزميلك'
    }</small>`;
    list.appendChild(empty);
    refreshIcons();
    return;
  }

  for (const chat of chats) {
    const card = document.createElement('div');
    card.className = 'contact-card';
    card.onclick = () => openFullscreenChat(chat.id);

    const av = document.createElement('div');
    av.className = 'avatar-circle';
    if (chat.avatar) {
      const img = document.createElement('img');
      img.src = chat.avatar;
      img.alt = chat.name;
      av.appendChild(img);
    } else {
      av.textContent = (chat.name || 'ب').charAt(0);
    }
    if (state.onlineMap[chat.id]) {
      const dot = document.createElement('span');
      dot.className = 'online-badge-dot';
      av.appendChild(dot);
    }

    const body = document.createElement('div');
    body.className = 'contact-body';

    const top = document.createElement('div');
    top.className = 'contact-row-top';

    const title = document.createElement('span');
    title.className = 'contact-title';
    title.textContent = chat.name;

    const time = document.createElement('span');
    time.className = `contact-time ${chat.unread > 0 ? 'unread' : ''}`;
    time.textContent = formatTime(chat.lastTs);

    top.append(title, time);

    const bottom = document.createElement('div');
    bottom.className = 'contact-row-bottom';

    const snippet = document.createElement('span');
    snippet.className = 'contact-snippet';
    const last = chat.messages[chat.messages.length - 1];
    if (chat.pendingApproval) {
      snippet.textContent = 'طلب مراسلة جديد • بانتظار القبول';
    } else if (!last) {
      snippet.textContent = chat.id;
    } else {
      const prefix = last.direction === 'outgoing' ? (last.status === 'read' ? '✓✓ ' : '✓ ') : '';
      const label = last.kind === 'voice' ? 'رسالة صوتية'
        : last.kind === 'image' ? 'صورة'
        : last.kind === 'file' ? `ملف: ${last.fileName}`
        : last.text;
      snippet.textContent = prefix + label;
    }

    bottom.appendChild(snippet);

    if (chat.unread > 0) {
      const badge = document.createElement('span');
      badge.className = 'unread-counter';
      badge.textContent = String(chat.unread);
      bottom.appendChild(badge);
    }

    body.append(top, bottom);
    card.append(av, body);
    list.appendChild(card);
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
    const empty = document.createElement('div');
    empty.className = 'empty-state-card glass-card';
    empty.innerHTML = `<i data-lucide="shield"></i><strong>لا توجد فرق آمنة نشطة</strong><small>أنشئ فرقة عمليات محمية بالعلامة المائية وفضّ الجلسة الفوري</small>`;
    list.appendChild(empty);
    refreshIcons();
    return;
  }

  for (const sq of squads) {
    const card = document.createElement('div');
    card.className = 'contact-card';
    card.onclick = () => openFullscreenChat(sq.id);

    const av = document.createElement('div');
    av.className = 'avatar-circle squad';
    av.innerHTML = '<i data-lucide="shield"></i>';

    const body = document.createElement('div');
    body.className = 'contact-body';

    const top = document.createElement('div');
    top.className = 'contact-row-top';
    const title = document.createElement('span');
    title.className = 'contact-title';
    title.textContent = sq.name;
    const time = document.createElement('span');
    time.className = 'contact-time';
    time.textContent = formatTime(sq.lastTs);
    top.append(title, time);

    const sub = document.createElement('span');
    sub.className = 'contact-snippet';
    sub.textContent = `${sq.members.length} أعضاء • فرقة مشفرة`;

    body.append(top, sub);
    card.append(av, body);
    list.appendChild(card);
  }
  refreshIcons();
}

/* ---------------------------------------------------------
   12. إرسال الرسائل، الصور المضغوطة، الملفات، والصوتيات
   --------------------------------------------------------- */
async function sendTextMessage() {
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text || !state.activeChatKey) return;

  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  if (chat.pendingApproval) {
    chat.pendingApproval = false;
    $('stranger-bar').classList.add('hidden');
  }

  input.value = '';
  input.style.height = 'auto';
  sendTypingState('idle');

  const packet = {
    type: 'msg',
    kind: 'text',
    msgId: `M-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    replyTo: state.replyTo,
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

  const targets = chat.isSquad
    ? chat.members.filter((m) => m !== state.session.barqId)
    : [chat.id];

  try {
    for (const targetId of targets) {
      await sendEncryptedToUser(targetId, packet);
    }
  } catch (err) {
    toast(err.message || 'تعذر إيصال الرسالة.', 'error');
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

    // ضغط الصور تلقائياً لدعم الاتصال الضعيف بسرعة البرق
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

    const targets = chat.isSquad
      ? chat.members.filter((m) => m !== state.session.barqId)
      : [chat.id];

    for (const targetId of targets) {
      await sendEncryptedToUser(targetId, packet);
    }
  } catch (err) {
    toast(err.message || 'تعذر إرسال الملف.', 'error', 5000);
  }
}

/* ---------------------------------------------------------
   13. رسم الرسائل، الاقتباس، ومشغّل الصوت الحديث
   --------------------------------------------------------- */
function renderMessages() {
  const container = $('messages-container');
  container.innerHTML = '';
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  for (const msg of chat.messages) {
    const row = document.createElement('div');
    if (msg.type === 'system') {
      row.className = 'msg-row system';
      const pill = document.createElement('span');
      pill.className = 'msg-system-pill';
      pill.textContent = msg.text;
      row.appendChild(pill);
      container.appendChild(row);
      continue;
    }

    row.className = `msg-row ${msg.direction}`;

    if (chat.isSquad && msg.direction === 'incoming') {
      const sender = document.createElement('span');
      sender.className = 'msg-sender';
      sender.textContent = msg.senderName || msg.fromBarqId;
      row.appendChild(sender);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    // عرض الاقتباس إن وُجد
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

    // محتوى الرسالة حسب نوعها
    if (msg.kind === 'voice') {
      renderVoiceContent(bubble, msg);
    } else if (msg.kind === 'image' || msg.kind === 'file') {
      renderMediaOrFileContent(bubble, msg, chat.pendingApproval);
    } else {
      const textNode = document.createElement('div');
      textNode.textContent = msg.text;
      bubble.appendChild(textNode);
    }

    // ذيل الفقاعة: زر الرد + التوقيت + علامات الصح (✓ / ✓✓ زرقاء)
    const footer = document.createElement('div');
    footer.className = 'msg-footer';

    const replyBtn = document.createElement('button');
    replyBtn.className = 'msg-reply-btn';
    replyBtn.title = 'رد';
    replyBtn.innerHTML = '<i data-lucide="corner-up-left"></i>';
    replyBtn.onclick = () => {
      state.replyTo = {
        msgId: msg.msgId,
        senderName: msg.direction === 'outgoing' ? 'أنت' : (msg.senderName || chat.name),
        text: msg.kind === 'voice' ? 'رسالة صوتية'
          : msg.kind === 'image' ? 'صورة'
          : msg.kind === 'file' ? msg.fileName
          : msg.text
      };
      $('reply-sender-name').textContent = state.replyTo.senderName;
      $('reply-preview-text').textContent = state.replyTo.text;
      $('reply-bar').classList.remove('hidden');
      $('msg-input').focus();
    };

    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatTime(msg.ts);

    footer.append(replyBtn, timeSpan);

    if (msg.direction === 'outgoing') {
      const ticks = document.createElement('span');
      ticks.className = `msg-ticks ${msg.status === 'read' ? 'read' : ''}`;
      ticks.textContent = (msg.status === 'delivered' || msg.status === 'read') ? '✓✓' : '✓';
      footer.appendChild(ticks);
    }

    bubble.appendChild(footer);
    row.appendChild(bubble);
    container.appendChild(row);
  }

  refreshIcons();
  container.scrollTop = container.scrollHeight;
}

function renderVoiceContent(bubble, msg) {
  if (msg.viewOnce) {
    const onceCard = document.createElement('div');
    onceCard.className = `once-bubble ${msg.opened || !msg.mediaData ? 'opened' : ''}`;
    onceCard.innerHTML = msg.opened || !msg.mediaData
      ? '<i data-lucide="lock"></i><span>تسجيل صوتي لمرة واحدة — تم الاستماع والحذف</span>'
      : `<i data-lucide="play-circle"></i><span>استماع لمرة واحدة (${formatDuration(msg.duration)})</span>`;

    if (!msg.opened && msg.mediaData) {
      onceCard.onclick = () => {
        const audio = new Audio(msg.mediaData);
        onceCard.innerHTML = '<i data-lucide="volume-2"></i><span>جاري التشغيل لمرة واحدة...</span>';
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

  // مشغّل صوتي عصري بأسلوب WhatsApp iOS مع زر السرعة (1x / 1.5x / 2x)
  const player = document.createElement('div');
  player.className = 'voice-player';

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
  const durSpan = document.createElement('span');
  durSpan.textContent = formatDuration(msg.duration);
  sub.appendChild(durSpan);

  track.append(barBg, sub);

  const speedBtn = document.createElement('button');
  speedBtn.className = 'voice-speed-btn';
  speedBtn.textContent = '1x';

  if (msg.mediaData) {
    const audio = new Audio(msg.mediaData);
    const speeds = [1, 1.5, 2];
    let speedIdx = 0;

    speedBtn.onclick = () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      audio.playbackRate = speeds[speedIdx];
      speedBtn.textContent = `${speeds[speedIdx]}x`;
    };

    playBtn.onclick = () => {
      if (state.activeAudio && state.activeAudio !== audio) {
        state.activeAudio.pause();
      }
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
        durSpan.textContent = formatDuration(audio.currentTime);
      }
    };

    audio.onended = () => {
      barFill.style.width = '0%';
      durSpan.textContent = formatDuration(msg.duration);
      playBtn.innerHTML = '<i data-lucide="play"></i>';
      refreshIcons();
    };
  }

  player.append(playBtn, track, speedBtn);
  bubble.appendChild(player);
}

function renderMediaOrFileContent(bubble, msg, isStrangerPending) {
  if (isStrangerPending) {
    const notice = document.createElement('span');
    notice.textContent = 'مرفق محجوب حتى تقبل طلب المراسلة في الأسفل.';
    bubble.appendChild(notice);
    return;
  }

  if (msg.viewOnce) {
    const onceCard = document.createElement('div');
    onceCard.className = `once-bubble ${msg.opened || !msg.mediaData ? 'opened' : ''}`;
    onceCard.innerHTML = msg.opened || !msg.mediaData
      ? '<i data-lucide="lock"></i><span>صورة لمرة واحدة — تم الفتح والحذف</span>'
      : '<i data-lucide="eye"></i><span>عرض الصورة لمرة واحدة فقط</span>';

    if (!msg.opened && msg.mediaData) {
      onceCard.onclick = () => {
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
    bubble.appendChild(onceCard);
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
  }

  const tag = document.createElement('div');
  tag.className = `file-safety-tag ${safety.level}`;
  tag.textContent = safety.guidance;
  box.appendChild(tag);

  if (msg.mediaData) {
    const dl = document.createElement('a');
    dl.className = 'btn-file-dl';
    dl.href = msg.mediaData;
    dl.download = msg.fileName || 'file';
    dl.innerHTML = '<i data-lucide="download"></i><span>حفظ على الجهاز</span>';
    box.appendChild(dl);
  }

  bubble.appendChild(box);
}

/* ---------------------------------------------------------
   14. تطبيق المصادقة (TOTP المؤكد)، الصورة الشخصية، والأجهزة
   --------------------------------------------------------- */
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
      btn.textContent = 'إعدام عن بُعد';
      btn.onclick = async () => {
        const ok = await confirmAction({
          title: 'إعدام الجهاز عن بُعد',
          guidance: 'سيُمسح التطبيق ومحادثاتك من ذلك الجهاز فوراً بمجرد اتصاله بالإنترنت.',
          body: `هل تؤكد إعدام الجهاز "${info.label}"؟`,
          confirmText: 'إعدام الآن'
        });
        if (!ok) return;
        await update(ref(db, `users/${state.session.barqId}/devices/${devId}`), { killCommand: true });
        await remove(ref(db, `presence/${state.session.barqId}/${devId}`));
        toast('تم إعدام الجهاز عن بُعد بنجاح.', 'success');
        renderSettingsDevices();
      };
      row.appendChild(btn);
    }

    container.appendChild(row);
  }
}

async function startChatWithId(rawId) {
  let peerId = String(rawId || '').trim().toUpperCase();
  if (/^\d{6}$/.test(peerId)) peerId = `BRQ-${peerId}`;
  if (!/^BRQ-\d{6}$/.test(peerId) || peerId === state.session.barqId) {
    return toast('أدخل رقم هوية بارق صحيح (مثال: BRQ-482910).', 'warning');
  }

  const snap = await get(ref(db, `users/${peerId}`));
  if (!snap.exists() || snap.val().burned) {
    return toast('لم يتم العثور على هذا الرقم في الشبكة.', 'error');
  }

  const user = snap.val();
  ensureChatEntry(state.appMode, peerId, {
    name: user.name || peerId,
    avatar: user.avatar || ''
  });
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

  // البحث الذكي والفلاتر
  $('smart-search-input').addEventListener('input', async (e) => {
    const val = e.target.value.trim();
    state.searchQuery = val;
    $('btn-clear-search').classList.toggle('hidden', val.length === 0);
    renderContactsList();

    // فتح الخزنة العميقة أو رمز الطوارئ سراً من خانة البحث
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

  // الضغط المطول على شعار BarqChat لفتح الخزنة العميقة
  let holdTimer = null;
  const logoBtn = $('brand-logo-trigger');
  const startHold = () => { holdTimer = setTimeout(() => requestOpenVault(), 1300); };
  const cancelHold = () => clearTimeout(holdTimer);
  logoBtn.addEventListener('mousedown', startHold);
  logoBtn.addEventListener('touchstart', startHold, { passive: true });
  ['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach((ev) => logoBtn.addEventListener(ev, cancelHold));

  $('btn-exit-vault').onclick = () => {
    setAppMode('surface');
    toast('تم إغلاق الخزنة والعودة للواجهة العادية.', 'info');
  };

  // ستار الخصوصية والتمويه السريع
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.appMode === 'vault') {
      $('privacy-curtain').classList.remove('hidden');
    }
  });
  $('btn-unlock-curtain').onclick = async () => {
    const pins = loadJSON(STORE.PINS, {});
    if (!pins.vaultPinHash) return $('privacy-curtain').classList.add('hidden');
    const entered = await promptPinModal({ title: 'فتح الشاشة', desc: 'أدخل رمز الخزنة العميقة:' });
    if (entered && (await CryptoKit.hashSecret(entered, 'vault-pin')) === pins.vaultPinHash) {
      $('privacy-curtain').classList.add('hidden');
    } else if (entered) {
      toast('الرمز غير صحيح.', 'error');
    }
  };

  const toggleCamo = (show) => {
    $('camouflage-overlay').classList.toggle('hidden', !show);
    document.title = show ? 'الحاسبة والمؤشر اليومي' : 'BarqChat';
  };
  $('btn-panic-camo').onclick = () => toggleCamo(true);
  $('btn-exit-camouflage').onclick = () => toggleCamo(false);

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

  // محادثة جديدة وفرقة جديدة
  $('btn-new-chat-top').onclick = () => {
    $('peer-id-input').value = '';
    openModal('new-chat-modal');
  };
  $('btn-start-chat').onclick = () => startChatWithId($('peer-id-input').value);

  $('btn-new-squad').onclick = () => {
    $('squad-name-input').value = '';
    $('squad-members-input').value = '';
    openModal('new-squad-modal');
  };
  $('btn-create-squad').onclick = async () => {
    const name = $('squad-name-input').value.trim();
    const raw = $('squad-members-input').value.trim();
    const parsed = raw.split(/[\s,،]+/)
      .map((s) => s.trim().toUpperCase())
      .map((s) => (/^\d{6}$/.test(s) ? `BRQ-${s}` : s))
      .filter((s) => /^BRQ-\d{6}$/.test(s));
    const members = Array.from(new Set([state.session.barqId, ...parsed]));
    if (!name || members.length < 2) {
      return toast('أدخل اسم الفرقة ورقم عضو واحد على الأقل.', 'warning');
    }

    const squadId = `SQD-${Date.now().toString(36).toUpperCase()}`;
    ensureChatEntry('vault', squadId, { name, isSquad: true, members, leader: state.session.barqId });
    persistChats('vault');
    await set(ref(db, `activeSquads/${squadId}`), { active: true, memberCount: members.length, createdAt: Date.now() });

    const payload = { squadId, name, members, leader: state.session.barqId };
    for (const mId of members) {
      if (mId === state.session.barqId) continue;
      sendEncryptedToUser(mId, { type: 'command', command: 'squad_invite', payload }).catch(() => {});
    }

    closeModal('new-squad-modal');
    renderSquadsList();
    openFullscreenChat(squadId);
  };

  // أزرار شاشة المحادثة الكاملة
  $('btn-chat-back').onclick = closeFullscreenChat;
  $('btn-cancel-reply').onclick = () => {
    state.replyTo = null;
    $('reply-bar').classList.add('hidden');
  };

  // شريط المراسلين الجدد (قبول / حظر / حذف)
  $('btn-accept-stranger').onclick = () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat) return;
    chat.pendingApproval = false;
    $('stranger-bar').classList.add('hidden');
    persistChats();
    renderMessages();
    toast('تم قبول المراسلة وإضافتها لقائمتك.', 'success');
  };
  $('btn-block-stranger').onclick = () => {
    const id = state.activeChatKey;
    if (!id) return;
    state.blockedIds.push(id);
    saveJSON(STORE.BLOCKED, state.blockedIds);
    delete getCurrentChats()[id];
    persistChats();
    closeFullscreenChat();
    toast('تم حظر الرقم وإزالة المحادثة.', 'info');
  };
  $('btn-delete-stranger').onclick = () => {
    const id = state.activeChatKey;
    if (!id) return;
    delete getCurrentChats()[id];
    persistChats();
    closeFullscreenChat();
  };

  // تدمير المحادثة للطرفين + فض الفرقة
  $('btn-nuke-chat').onclick = async () => {
    if (!state.activeChatKey) return;
    const ok = await confirmAction({
      title: 'تدمير المحادثة للطرفين',
      guidance: 'سيتم حذف المحادثة بالكامل من جهازك ومن جهاز الطرف الآخر فوراً.',
      body: 'هل تؤكد التدمير النهائي؟',
      confirmText: 'تدمير الآن'
    });
    if (!ok) return;
    const targetId = state.activeChatKey;
    sendEncryptedToUser(targetId, {
      type: 'command',
      command: 'nuke_chat',
      payload: { vault: state.appMode === 'vault' }
    }).catch(() => {});
    delete getCurrentChats()[targetId];
    persistChats();
    closeFullscreenChat();
    toast('تم تدمير المحادثة بنجاح.', 'success');
  };

  $('btn-disband-squad').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat || !chat.isSquad) return;
    const ok = await confirmAction({
      title: 'فضّ الفرقة لدى جميع الأعضاء',
      guidance: 'ستُنهى الفرقة وتُمسح سجلاتها من هواتف جميع الأعضاء فوراً.',
      body: `هل تؤكد فضّ "${chat.name}"؟`,
      confirmText: 'فضّ الفرقة'
    });
    if (!ok) return;
    for (const mId of chat.members) {
      if (mId === state.session.barqId) continue;
      sendEncryptedToUser(mId, {
        type: 'command',
        command: 'disband_squad',
        payload: { squadId: chat.id }
      }).catch(() => {});
    }
    await remove(ref(db, `activeSquads/${chat.id}`));
    delete state.chats.vault[chat.id];
    persistChats('vault');
    closeFullscreenChat();
    toast('تم فضّ الفرقة بنجاح.', 'success');
  };

  // الإبلاغ عن حساب
  $('btn-report-peer').onclick = () => {
    if (!state.activeChatKey) return;
    $('report-target-id').value = state.activeChatKey;
    $('report-reason').value = '';
    openModal('report-modal');
  };
  $('btn-submit-report').onclick = async () => {
    const targetId = $('report-target-id').value;
    const reason = $('report-reason').value.trim();
    if (reason.length < 4) return toast('اكتب سبب البلاغ بوضوح.', 'warning');
    await push(ref(db, 'reports'), {
      reporterId: state.session.barqId,
      targetId,
      reason,
      status: 'open',
      ts: Date.now()
    });
    closeModal('report-modal');
    toast('تم رفع البلاغ للإدارة.', 'success');
  };

  // إرسال الرسائل ومؤشر الكتابة اللحظي
  $('btn-send-msg').onclick = sendTextMessage;
  $('msg-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendTextMessage();
    }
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
    toast(state.viewOnceArmed ? 'تم تفعيل العرض لمرة واحدة للصورة القادمة.' : 'تم إلغاء العرض لمرة واحدة.', 'info');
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

  // التسجيل الصوتي الفوري
  $('btn-voice-record').onclick = async () => {
    try {
      state.voiceRecorder = new VoiceRecorder((sec) => {
        $('voice-timer').textContent = formatDuration(sec);
      });
      await state.voiceRecorder.start();
      $('voice-timer').textContent = '00:00';
      $('voice-once-check').checked = false;
      $('text-composer-row').classList.add('hidden');
      $('voice-recording-bar').classList.remove('hidden');
      sendTypingState('recording');
    } catch (err) {
      toast(err.message || 'تعذر الوصول للميكروفون.', 'error');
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

  // إعدادات الملف الشخصي: الصورة الشخصية، الاسم، النسخ، QR، وتدوير الهوية
  $('btn-change-avatar').onclick = () => $('avatar-file-input').click();
  $('avatar-file-input').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await MediaKit.compressAvatar(file);
      state.session.avatar = compressed.dataUrl;
      saveJSON(STORE.SESSION, state.session);
      await update(ref(db, `users/${state.session.barqId}`), { avatar: compressed.dataUrl });
      updateAvatarUI($('settings-avatar-img'), $('settings-avatar-fallback'), compressed.dataUrl, state.session.name);
      toast('تم تحديث صورتك الشخصية بنجاح.', 'success');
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
    $('qr-id-text').textContent = state.session.barqId;
    if (window.QRCode) new window.QRCode(box, { text: state.session.barqId, width: 175, height: 175 });
    openModal('qr-modal');
  };

  $('btn-save-name').onclick = async () => {
    const newName = $('settings-name-input').value.trim();
    if (newName.length < 2) return toast('أدخل اسماً مناسباً.', 'warning');
    state.session.name = newName;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), { name: newName });
    toast('تم حفظ الاسم المستعار.', 'success');
  };

  $('btn-rotate-id').onclick = async () => {
    const ok = await confirmAction({
      title: 'تدوير الهوية وحرق الرقم القديم',
      guidance: 'سيُحرق رقمك الحالي نهائياً وتُصدر لك هوية جديدة من 6 أرقام.',
      body: 'هل تريد إصدار هوية جديدة الآن؟',
      confirmText: 'حرق وإصدار جديد'
    });
    if (!ok) return;

    const oldId = state.session.barqId;
    const newId = await generateUniqueBarqId();
    const oldSnap = await get(ref(db, `users/${oldId}`));
    const oldUser = oldSnap.val();
    if (!oldUser) return;

    await set(ref(db, `users/${newId}`), {
      ...oldUser,
      burned: false,
      createdAt: Date.now()
    });
    await update(ref(db, `users/${oldId}`), { burned: true, devices: null });
    await remove(ref(db, `presence/${oldId}`));

    state.session.barqId = newId;
    saveJSON(STORE.SESSION, state.session);
    toast(`هويتك الجديدة: ${newId}`, 'success', 5000);
    location.reload();
  };

  // حفظ الرموز الثلاثية
  $('btn-save-pins').onclick = async () => {
    const sPin = $('input-surface-pin').value.trim();
    const vPin = $('input-vault-pin').value.trim();
    const dPin = $('input-duress-pin').value.trim();

    if (vPin && dPin && vPin === dPin) {
      return toast('يجب أن يختلف رمز الطوارئ عن رمز الخزنة العميقة!', 'error', 4500);
    }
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

  // معالج ربط تطبيق المصادقة المؤكد (Authenticator TOTP)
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
    toast('تم نسخ المفتاح السري — الصقه في تطبيق المصادقة.', 'success');
  };

  $('btn-verify-enable-totp').onclick = async () => {
    const code = $('totp-verify-input').value.trim();
    if (!state.pendingTotpSecret) return;
    const valid = await CryptoKit.verifyTOTP(state.pendingTotpSecret, code);
    if (!valid) {
      return toast('الرمز السداسي غير صحيح — تأكد من مطابقة الرمز الظاهر في تطبيق المصادقة الآن.', 'error', 5000);
    }

    state.session.totpEnabled = true;
    state.session.totpSecret = state.pendingTotpSecret;
    state.pendingTotpSecret = null;
    saveJSON(STORE.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), {
      totpEnabled: true,
      totpSecret: state.session.totpSecret
    });

    refreshTotpUI();
    toast('تم تأكيد الربط وتفعيل تطبيق المصادقة بنجاح!', 'success');
  };

  $('btn-disable-totp').onclick = async () => {
    const ok = await confirmAction({
      title: 'إلغاء ربط تطبيق المصادقة',
      guidance: 'سيؤدي هذا لتعطيل التحقق بخطوتين عند تسجيل الدخول.',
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

  // ربط حساب Google من الإعدادات للاستعادة
  $('btn-link-google').onclick = async () => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const uidHash = await CryptoKit.sha256Hex(`google-link:${res.user.uid}`);
      await signInAnonymously(auth);
      await set(ref(db, `recoveryIndex/${uidHash}`), { barqId: state.session.barqId });
      await update(ref(db, `users/${state.session.barqId}`), { googleLinked: true });
      state.session.googleLinked = true;
      saveJSON(STORE.SESSION, state.session);
      $('google-link-status').textContent = 'مرتبط بنجاح للاستعادة السريعة';
      toast('تم ربط حساب Google للاستعادة السريعة بنجاح.', 'success');
    } catch (err) {
      toast(err.message || 'تعذر الربط بحساب Google.', 'error');
    }
  };

  // المظهر، التثبيت، والخروج
  $('btn-theme-toggle').onclick = () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORE.THEME, next);
    $('theme-label').textContent = next === 'dark' ? 'الوضع الليلي الزجاجي' : 'الوضع النهاري الزجاجي';
  };

  $('btn-close-broadcast').onclick = () => $('admin-broadcast-bar').classList.add('hidden');

  $('btn-logout').onclick = async () => {
    const ok = await confirmAction({
      title: 'تسجيل الخروج',
      guidance: 'تأكد من حفظ رقم هويتك (BRQ-XXXXXX) وكلمة المرور قبل الخروج.',
      body: 'هل تريد تسجيل الخروج من هذا الجهاز؟',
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
      toast('لتثبيته على آيفون اضغط مشاركة ثم "إضافة إلى الشاشة الرئيسية"، أو من قائمة المتصفح اختر "تثبيت التطبيق".', 'info', 6000);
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
   16. نقطة الانطلاق الرئيسية
   --------------------------------------------------------- */
async function bootstrap() {
  const savedTheme = localStorage.getItem(STORE.THEME) || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  $('theme-label').textContent = savedTheme === 'dark' ? 'الوضع الليلي الزجاجي' : 'الوضع النهاري الزجاجي';

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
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
