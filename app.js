/* =========================================================
   BarqChat — منطق التطبيق الكامل والربط مع Firebase (app.js)
   ========================================================= */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getDatabase, ref, set, get, push, update, remove,
  onValue, onChildAdded, onDisconnect, runTransaction
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import {
  CryptoKit, BarqP2PEngine, VoiceRecorder, inspectFileSafety, formatFileSize
} from './webrtc-engine.js';

/* ---------------------------------------------------------
   1. إعدادات الربط بمشروع Firebase الخاص بك (barqchat)
   ملاحظة: إذا اخترت خادم europe-west1، استبدل رابط databaseURL
   بالرابط الذي يظهر أعلى صفحة Realtime Database في حسابك.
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

/* ---------------------------------------------------------
   2. الحالة العامة والتخزين المحلي المعزول لكل جهاز
   --------------------------------------------------------- */
const STORAGE_KEYS = {
  SESSION: 'barq_session_v1',
  DEVICE: 'barq_device_v1',
  PINS: 'barq_pins_v1',
  SURFACE_CHATS: 'barq_surface_chats_v1',
  VAULT_CHATS: 'barq_vault_chats_v1',
  THEME: 'barq_theme_v1',
  PWA_DISMISSED: 'barq_pwa_dismissed_v1'
};

const state = {
  authMode: 'login',       // 'login' | 'register'
  appMode: 'surface',      // 'surface' | 'vault'
  session: null,           // { barqId, name, recoveryWords, totpEnabled, totpSecret, deviceApprovalEnabled }
  device: null,            // { deviceId, label, publicKey, privateKey }
  config: {
    inviteOnly: false,
    authorizedDomains: [],
    awarenessText: '',
    broadcast: null
  },
  chats: {
    surface: {},           // { chatKey: { id, name, isSquad, members, leader, unread, messages: [] } }
    vault: {}
  },
  activeChatKey: null,
  viewOnceArmed: false,
  p2p: null,
  voiceRecorder: null,
  deferredPwaPrompt: null,
  typingTimers: {},
  lastTypingSent: 0,
  lastEscTime: 0,
  tempMediaUrls: new Map(), // يُخزن الملفات والوسائط في RAM فقط
  unsubscribers: []
};

const $ = (id) => document.getElementById(id);

/* ---------------------------------------------------------
   3. أدوات الواجهة والإشعارات ونوافذ التأكيد
   --------------------------------------------------------- */
function toast(message, type = 'info', duration = 3800) {
  const box = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 260);
  }, duration);
}

function openModal(id) {
  const el = $(id);
  if (el) el.classList.remove('hidden');
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.add('hidden');
}

function confirmAction({ title, guidance, body, confirmText = 'نعم، نفّذ الإجراء' }) {
  return new Promise((resolve) => {
    $('confirm-title').textContent = title;
    $('confirm-guidance').textContent = guidance || 'تأكد من هذا الإجراء قبل المتابعة.';
    $('confirm-body').textContent = body || '';
    $('btn-confirm-yes').textContent = confirmText;
    openModal('confirm-modal');

    const cleanup = (result) => {
      closeModal('confirm-modal');
      $('btn-confirm-yes').onclick = null;
      $('btn-confirm-no').onclick = null;
      $('btn-confirm-close').onclick = null;
      resolve(result);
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
    setTimeout(() => input.focus(), 80);

    const submit = () => {
      const val = input.value.trim();
      cleanup(val || null);
    };

    const onKey = (e) => {
      if (e.key === 'Enter') submit();
    };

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
  const d = new Date(ts || Date.now());
  return d.toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
}

function detectDeviceLabel() {
  const ua = navigator.userAgent;
  let os = 'جهاز غير معروف';
  if (/Android/i.test(ua)) os = 'هاتف أندرويد';
  else if (/iPhone|iPad/i.test(ua)) os = 'آيفون / آيباد';
  else if (/CrOS/i.test(ua)) os = 'لابتوب ChromeOS';
  else if (/Windows/i.test(ua)) os = 'كمبيوتر Windows';
  else if (/Mac/i.test(ua)) os = 'جهاز Mac';
  else if (/Linux/i.test(ua)) os = 'نظام Linux';

  const browser = /Edg/i.test(ua) ? 'Edge'
    : /Chrome/i.test(ua) ? 'Chrome'
    : /Firefox/i.test(ua) ? 'Firefox'
    : /Safari/i.test(ua) ? 'Safari' : 'متصفح';
  return `${os} (${browser})`;
}

/* ---------------------------------------------------------
   4. إدارة التخزين المحلي (معزول لكل جهاز ولكل طبقة)
   --------------------------------------------------------- */
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('[Storage] تعذر الحفظ المحلي:', err);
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
  let dev = loadJSON(STORAGE_KEYS.DEVICE);
  if (!dev || !dev.deviceId || !dev.privateKey || !dev.publicKey) {
    const keys = await CryptoKit.generateAsymmetricKeys();
    dev = {
      deviceId: CryptoKit.generateDeviceId(),
      label: detectDeviceLabel(),
      publicKey: keys.publicKey,
      privateKey: keys.privateKey
    };
    saveJSON(STORAGE_KEYS.DEVICE, dev);
  }
  state.device = dev;
  return dev;
}

function loadLocalChats() {
  state.chats.surface = loadJSON(STORAGE_KEYS.SURFACE_CHATS, {});
  state.chats.vault = loadJSON(STORAGE_KEYS.VAULT_CHATS, {});
}

function persistChats(mode = state.appMode) {
  const key = mode === 'vault' ? STORAGE_KEYS.VAULT_CHATS : STORAGE_KEYS.SURFACE_CHATS;
  // لا نُخزن ملفات RAM أو الوسائط لمرة واحدة في localStorage
  const sanitized = {};
  for (const [chatKey, chat] of Object.entries(state.chats[mode])) {
    sanitized[chatKey] = {
      ...chat,
      messages: (chat.messages || []).slice(-200).map((m) => ({
        ...m,
        blobUrl: undefined // لا يُحفظ الرابط المؤقت في التخزين الدائم
      }))
    };
  }
  saveJSON(key, sanitized);
}

/* ---------------------------------------------------------
   5. التحقق من النطاق المعتمد وإعدادات الإدارة من Firebase
   --------------------------------------------------------- */
function isDomainAuthorized() {
  const allowed = state.config.authorizedDomains;
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  const currentHost = location.hostname.toLowerCase();
  return allowed.some((d) => String(d).trim().toLowerCase() === currentHost);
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

    // تحديث شارة الدعوة في نموذج التسجيل
    const badge = $('invite-req-badge');
    if (badge) {
      badge.textContent = state.config.inviteOnly ? 'مطلوب حالياً' : 'اختياري';
    }

    // عرض التنبيه الإداري العام إن وُجد
    if (cfg.broadcast && cfg.broadcast.active && cfg.broadcast.text) {
      $('admin-broadcast-text').textContent = cfg.broadcast.text;
      $('admin-broadcast-bar').classList.remove('hidden');
    } else {
      $('admin-broadcast-bar').classList.add('hidden');
    }

    if (!isDomainAuthorized()) {
      toast('هذا النطاق غير معتمد لدى إدارة BarqChat — تم إيقاف الاتصال لحماية المستخدمين.', 'error', 9000);
    }
  });
  state.unsubscribers.push(unsub);
}

/* ---------------------------------------------------------
   6. المصادقة، التسجيل، درع البوتات، ونظام الدعوات الهجين
   --------------------------------------------------------- */
function switchAuthTab(mode) {
  state.authMode = mode;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');

  $('field-barq-id').classList.toggle('hidden', mode === 'register');
  $('field-display-name').classList.toggle('hidden', mode === 'login');
  $('auth-invite-wrap').classList.toggle('hidden', mode === 'login');
  $('btn-auth-submit').textContent = mode === 'login' ? 'دخول آمن' : 'توليد هويتي المشفرة الآن';
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!isDomainAuthorized()) {
    return toast('عذراً، هذا الرابط غير معتمد من إدارة المنصة.', 'error');
  }

  const password = $('auth-password').value.trim();
  if (password.length < 6) {
    return toast('يجب أن تتكون كلمة المرور من 6 أحرف أو أرقام على الأقل.', 'warning');
  }

  $('btn-auth-submit').disabled = true;
  try {
    if (state.authMode === 'register') {
      await registerNewIdentity(password);
    } else {
      await loginExistingIdentity(password);
    }
  } catch (err) {
    console.error(err);
    toast(err.message || 'حدث خطأ أثناء المصادقة، حاول مجدداً.', 'error');
  } finally {
    $('btn-auth-submit').disabled = false;
    $('pow-status').classList.add('hidden');
  }
}

async function registerNewIdentity(password) {
  const displayName = $('auth-name').value.trim();
  if (!displayName || displayName.length < 2) {
    throw new Error('يرجى إدخال اسم مستعار مناسب (حرفان على الأقل).');
  }

  const inviteCode = $('auth-invite-code').value.trim().toUpperCase();
  if (state.config.inviteOnly && !inviteCode) {
    throw new Error('التسجيل حالياً مقتصر على رموز الدعوة فقط لحماية المنصة.');
  }

  let validatedInvite = null;
  if (inviteCode) {
    const invSnap = await get(ref(db, `invites/${inviteCode}`));
    const inv = invSnap.val();
    if (!inv || !inv.active) {
      throw new Error('رمز الدعوة غير صالح أو تم إيقافه من الإدارة.');
    }
    if (inv.expiresAt && Date.now() > inv.expiresAt) {
      throw new Error('انتهت صلاحية رمز الدعوة هذا.');
    }
    if ((inv.usedCount || 0) >= (inv.maxUses || 1)) {
      throw new Error('اكتمل الحد الأقصى للمستخدمين المسموح بهم لهذا الرمز.');
    }
    validatedInvite = inviteCode;
  }

  // تفعيل درع إثبات العمل الخفيف ضد هجمات البوتات
  $('pow-status').classList.remove('hidden');
  $('pow-status-text').textContent = 'جاري التحقق التشفيري وتوليد هويتك المحمية ضد البوتات...';
  const seed = `${displayName}:${Date.now()}:${Math.random()}`;
  await CryptoKit.solveProofOfWork(seed, 3);

  const barqId = CryptoKit.generateBarqId();
  const recoveryWords = CryptoKit.generateRecoveryPhrase();
  const recoveryHash = await CryptoKit.sha256Hex(recoveryWords.join(' '));
  const passHash = await CryptoKit.hashSecret(password, barqId);
  const dev = await ensureLocalDevice();

  // استهلاك مقعد من رمز الدعوة إن وُجد
  if (validatedInvite) {
    await runTransaction(ref(db, `invites/${validatedInvite}/usedCount`), (curr) => (curr || 0) + 1);
  }

  const now = Date.now();
  await set(ref(db, `users/${barqId}`), {
    name: displayName,
    passHash,
    recoveryHash,
    publicKey: dev.publicKey,
    createdAt: now,
    banned: false,
    burned: false,
    invitedBy: validatedInvite || null,
    totpEnabled: false,
    totpSecret: null,
    deviceApprovalEnabled: false,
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

  await set(ref(db, `recoveryIndex/${recoveryHash}`), { barqId });
  await set(ref(db, `activity/${barqId}`), { lastActive: now, createdAt: now, name: displayName });

  state.session = {
    barqId,
    name: displayName,
    recoveryWords,
    totpEnabled: false,
    totpSecret: null,
    deviceApprovalEnabled: false
  };
  saveJSON(STORAGE_KEYS.SESSION, state.session);

  toast(`تم إنشاء هويتك بنجاح: ${barqId}`, 'success', 5000);
  await enterApplication();
  showRecoveryWordsModal(recoveryWords);
}

async function loginExistingIdentity(password) {
  const barqId = $('auth-barq-id').value.trim().toUpperCase();
  if (!barqId.startsWith('BRQ-')) {
    throw new Error('صيغة هوية بارق غير صحيحة (يجب أن تبدأ بـ BRQ-).');
  }

  const snap = await get(ref(db, `users/${barqId}`));
  const user = snap.val();
  if (!user || user.burned) {
    throw new Error('هذه الهوية غير موجودة أو تم حرقها نهائياً.');
  }
  if (user.banned) {
    throw new Error('تم تجميد هذه الهوية من قبل إدارة المنصة.');
  }

  const passHash = await CryptoKit.hashSecret(password, barqId);
  const dev = await ensureLocalDevice();

  if (passHash !== user.passHash) {
    // إرسال إنذار اختراق فوري لأجهزة المستخدم الأخرى
    await push(ref(db, `alerts/${barqId}`), {
      type: 'wrong_password',
      deviceLabel: dev.label,
      ts: Date.now()
    });
    throw new Error('كلمة المرور غير صحيحة. تم تسجيل المحاولة وتنبيه الأجهزة المرتبطة.');
  }

  // فحص التحقق بخطوتين (TOTP) إن كان مفعّلاً
  if (user.totpEnabled && user.totpSecret) {
    const otp = await promptPinModal({
      title: 'التحقق بخطوتين (TOTP)',
      desc: 'أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة الخاص بك:',
      placeholder: '000000'
    });
    const ok = await CryptoKit.verifyTOTP(user.totpSecret, otp);
    if (!ok) {
      await push(ref(db, `alerts/${barqId}`), {
        type: 'failed_2fa',
        deviceLabel: dev.label,
        ts: Date.now()
      });
      throw new Error('رمز التحقق بخطوتين غير صحيح.');
    }
  }

  // فحص موافقة الجهاز الأساسي إن كان مفعّلاً وهناك أجهزة أخرى نشطة
  const existingDevices = user.devices || {};
  const isKnownDevice = Boolean(existingDevices[dev.deviceId] && !existingDevices[dev.deviceId].killCommand);
  const otherDevices = Object.keys(existingDevices).filter((id) => id !== dev.deviceId && !existingDevices[id].killCommand);

  if (user.deviceApprovalEnabled && !isKnownDevice && otherDevices.length > 0) {
    const reqRef = push(ref(db, `loginRequests/${barqId}`));
    await set(reqRef, {
      deviceId: dev.deviceId,
      label: dev.label,
      status: 'pending',
      ts: Date.now()
    });
    toast('بانتظار موافقة جهازك الأساسي على هذا الدخول (حتى 45 ثانية)...', 'warning', 6000);

    const approved = await new Promise((resolve) => {
      const timer = setTimeout(() => { unsub(); resolve(false); }, 45000);
      const unsub = onValue(reqRef, (s) => {
        const val = s.val();
        if (val && val.status === 'approved') {
          clearTimeout(timer); unsub(); resolve(true);
        } else if (val && val.status === 'rejected') {
          clearTimeout(timer); unsub(); resolve(false);
        }
      });
    });

    await remove(reqRef);
    if (!approved) {
      throw new Error('تم رفض طلب الدخول من جهازك الأساسي أو انتهت المهلة.');
    }
  }

  // تسجيل هذا الجهاز وتنبيه الأجهزة الأخرى بحدوث دخول جديد
  const now = Date.now();
  await set(ref(db, `users/${barqId}/devices/${dev.deviceId}`), {
    label: dev.label,
    publicKey: dev.publicKey,
    addedAt: existingDevices[dev.deviceId]?.addedAt || now,
    lastSeen: now,
    killCommand: false
  });

  if (!isKnownDevice && otherDevices.length > 0) {
    await push(ref(db, `alerts/${barqId}`), {
      type: 'new_device_login',
      deviceId: dev.deviceId,
      deviceLabel: dev.label,
      ts: now
    });
  }

  state.session = {
    barqId,
    name: user.name,
    recoveryWords: loadJSON(STORAGE_KEYS.SESSION)?.barqId === barqId
      ? loadJSON(STORAGE_KEYS.SESSION).recoveryWords : null,
    totpEnabled: Boolean(user.totpEnabled),
    totpSecret: user.totpSecret || null,
    deviceApprovalEnabled: Boolean(user.deviceApprovalEnabled)
  };
  saveJSON(STORAGE_KEYS.SESSION, state.session);

  toast('مرحباً بعودتك إلى BarqChat', 'success');
  await enterApplication();
}

/* ---------------------------------------------------------
   7. تشغيل بيئة التطبيق والاتصال المباشر (P2P + Mailbox)
   --------------------------------------------------------- */
async function enterApplication() {
  const { barqId, name } = state.session;
  const dev = await ensureLocalDevice();

  // فحص هل صدر أمر إعدام مسبق لهذا الجهاز قبل فتح أي واجهة
  const devSnap = await get(ref(db, `users/${barqId}/devices/${dev.deviceId}`));
  if (devSnap.exists() && devSnap.val().killCommand) {
    return executeSelfDestruct('تم إعدام هذا الجهاز عن بُعد من جهازك الآخر.');
  }

  // فحص قفل الواجهة العادية إن كان المستخدم قد فعّله
  const pins = loadJSON(STORAGE_KEYS.PINS, {});
  if (pins.surfacePinHash) {
    const entered = await promptPinModal({
      title: 'قفل BarqChat',
      desc: 'أدخل رمز قفل الواجهة العادية للمتابعة:'
    });
    const enteredHash = entered ? await CryptoKit.hashSecret(entered, 'surface-pin') : '';
    if (enteredHash !== pins.surfacePinHash) {
      toast('الرمز غير صحيح.', 'error');
      return;
    }
  }

  loadLocalChats();

  $('auth-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');
  $('sidebar-my-id').textContent = barqId;
  $('my-barq-id-display').textContent = barqId;
  $('settings-display-name').value = name;
  $('toggle-2fa-totp').checked = Boolean(state.session.totpEnabled);
  $('toggle-2fa-device').checked = Boolean(state.session.deviceApprovalEnabled);
  if (state.session.totpEnabled && state.session.totpSecret) {
    $('totp-setup-box').classList.remove('hidden');
    $('totp-secret-display').textContent = state.session.totpSecret;
  }

  setAppMode('surface');
  initP2PEngine();
  setupPresenceAndListeners();
  renderContactsList();
  renderSettingsDevices();
}

function initP2PEngine() {
  if (state.p2p) state.p2p.closeAll();

  state.p2p = new BarqP2PEngine({
    myBarqId: state.session.barqId,
    myDeviceId: state.device.deviceId,
    sendSignal: async (peerBarqId, peerDeviceId, signal) => {
      await push(ref(db, `signals/${peerBarqId}/${peerDeviceId}`), {
        ...signal,
        ts: Date.now()
      });
    },
    onConnectionState: (peerBarqId, connState) => {
      if (state.activeChatKey === peerBarqId) {
        updateP2PBadge(connState);
      }
    },
    onTyping: (fromBarqId, typingState, squadId) => {
      const targetKey = squadId || fromBarqId;
      if (state.activeChatKey !== targetKey) return;
      const bar = $('typing-indicator');
      if (typingState === 'idle') {
        bar.classList.add('hidden');
      } else {
        $('typing-text').textContent = typingState === 'recording'
          ? 'يسجل رسالة صوتية الآن...'
          : 'يكتب الآن...';
        bar.classList.remove('hidden');
        clearTimeout(state.typingTimers[targetKey]);
        state.typingTimers[targetKey] = setTimeout(() => bar.classList.add('hidden'), 4500);
      }
    },
    onMessage: (fromBarqId, packet) => {
      handleIncomingChatMessage(fromBarqId, packet);
    },
    onFileProgress: (fromBarqId, transferId, pct, meta) => {
      const targetKey = meta.squadId || fromBarqId;
      if (state.activeChatKey === targetKey && pct < 100) {
        $('typing-text').textContent = `جاري استلام ${meta.isVoice ? 'تسجيل صوتي' : 'ملف'} مباشر (${pct}%)...`;
        $('typing-indicator').classList.remove('hidden');
      } else if (pct >= 100) {
        $('typing-indicator').classList.add('hidden');
      }
    },
    onFileReceived: (fromBarqId, filePacket) => {
      $('typing-indicator').classList.add('hidden');
      handleIncomingFilePacket(fromBarqId, filePacket);
    },
    onCommand: (fromBarqId, command, payload) => {
      handleIncomingCommand(fromBarqId, command, payload);
    }
  });
}

function setupPresenceAndListeners() {
  const { barqId, name } = state.session;
  const { deviceId, label, publicKey } = state.device;

  // 1. تسجيل التواجد اللحظي وإزالته تلقائياً عند قطع الاتصال
  const presRef = ref(db, `presence/${barqId}/${deviceId}`);
  set(presRef, { online: true, lastSeen: Date.now(), publicKey, label });
  onDisconnect(presRef).remove();
  update(ref(db, `activity/${barqId}`), { lastActive: Date.now(), name });

  // 2. مراقبة أوامر القتل عن بُعد والحظر الإداري
  const u1 = onValue(ref(db, `users/${barqId}/devices/${deviceId}/killCommand`), (snap) => {
    if (snap.val() === true) {
      executeSelfDestruct('صدر أمر إعدام لهذا الجهاز عن بُعد — تم تصفير البيانات فوراً.');
    }
  });
  const u2 = onValue(ref(db, `users/${barqId}/banned`), (snap) => {
    if (snap.val() === true) {
      executeSelfDestruct('تم إيقاف هذا الحساب من قبل إدارة BarqChat.');
    }
  });

  // 3. مستمع إشارات الربط اللحظية WebRTC (تحذف فور القراءة)
  const u3 = onChildAdded(ref(db, `signals/${barqId}/${deviceId}`), async (snap) => {
    const val = snap.val();
    await remove(snap.ref);
    if (val && state.p2p) {
      state.p2p.handleIncomingSignal(val);
    }
  });

  // 4. مستمع صندوق البريد الأعمى المشفر (للرسائل الواردة أثناء غياب الجهاز — تحذف فور الفك)
  const u4 = onChildAdded(ref(db, `mailbox/${barqId}/${deviceId}`), async (snap) => {
    const item = snap.val();
    await remove(snap.ref);
    if (!item || !item.enc) return;
    try {
      const plainJson = await CryptoKit.decryptWithPrivateKey(state.device.privateKey, item.enc);
      const packet = JSON.parse(plainJson);
      if (packet.type === 'command') {
        handleIncomingCommand(item.fromBarqId, packet.command, packet.payload || {});
      } else {
        handleIncomingChatMessage(item.fromBarqId, packet);
      }
    } catch (err) {
      console.warn('[Mailbox] تعذر فك رسالة مشفرة قديمة:', err);
    }
  });

  // 5. مستمع التنبيهات الأمنية (محاولات الاختراق ودخول الأجهزة الجديدة)
  const u5 = onChildAdded(ref(db, `alerts/${barqId}`), async (snap) => {
    const alert = snap.val();
    await remove(snap.ref);
    if (!alert) return;
    if (!$('toggle-intrusion-alerts').checked) return;

    if (alert.type === 'wrong_password' || alert.type === 'failed_2fa') {
      toast(`⚠️ إنذار أمني: محاولة دخول فاشلة بهويتك من (${alert.deviceLabel})!`, 'error', 9000);
    } else if (alert.type === 'new_device_login') {
      toast(`📱 تنبيه: تم تسجيل الدخول بهويتك من جهاز جديد (${alert.deviceLabel}). راجع إدارة الأجهزة لطرده إن لم يكن أنت.`, 'warning', 9000);
      renderSettingsDevices();
    } else if (alert.type === 'wrong_pin') {
      toast(`🚨 تنبيه: إدخال رمز سري خاطئ على أحد أجهزتك (${alert.deviceLabel})!`, 'error', 8000);
    }
  });

  // 6. مستمع طلبات موافقة الجهاز الأساسي للتحقق بخطوتين
  const u6 = onChildAdded(ref(db, `loginRequests/${barqId}`), async (snap) => {
    const req = snap.val();
    if (!req || req.status !== 'pending' || req.deviceId === deviceId) return;
    const allow = await confirmAction({
      title: 'طلب دخول من جهاز جديد',
      guidance: 'نظام التحقق بخطوتين عبر الجهاز الأساسي مفعّل لديك.',
      body: `يحاول الجهاز (${req.label}) تسجيل الدخول باستخدام هويتك. هل أنت من يقوم بذلك الآن؟`,
      confirmText: 'سماح بالدخول'
    });
    await update(snap.ref, { status: allow ? 'approved' : 'rejected' });
  });

  // 7. مستمع الإشعارات الإدارية الخاصة الموجهة لهذا المستخدم فقط
  const u7 = onChildAdded(ref(db, `userNotices/${barqId}`), async (snap) => {
    const notice = snap.val();
    await remove(snap.ref);
    if (!notice || !notice.text) return;
    $('admin-broadcast-text').textContent = `إشعار خاص لك: ${notice.text}`;
    $('admin-broadcast-bar').classList.remove('hidden');
    toast(`إشعار من الإدارة: ${notice.text}`, 'warning', 7000);
  });

  state.unsubscribers.push(u1, u2, u3, u4, u5, u6, u7);
}

/* ---------------------------------------------------------
   8. الوضع المزدوج (الواجهة الظاهرية + الخزنة العميقة + رمز الطوارئ)
   --------------------------------------------------------- */
function setAppMode(mode) {
  state.appMode = mode;
  state.activeChatKey = null;
  $('app-shell').setAttribute('data-mode', mode);

  const isVault = mode === 'vault';
  $('vault-badge').classList.toggle('hidden', !isVault);
  $('btn-exit-vault').classList.toggle('hidden', !isVault);
  $('btn-panic-camo').classList.toggle('hidden', !isVault);
  document.querySelectorAll('.vault-only').forEach((el) => el.classList.toggle('hidden', !isVault));

  $('mode-status-label').textContent = isVault ? 'الخزنة العميقة نشطة' : 'متصل';
  $('chat-active-view').classList.add('hidden');
  $('chat-empty-state').classList.remove('hidden');
  document.querySelector('.workspace').classList.remove('mobile-chat-open');

  renderContactsList();
}

async function requestOpenVault(preEnteredPin = null) {
  if (state.appMode === 'vault') return;

  const pins = loadJSON(STORAGE_KEYS.PINS, {});
  if (!pins.vaultPinHash) {
    toast('قم أولاً بتعيين رمز الخزنة العميقة من الإعدادات ← الخزنة والأقفال.', 'info', 4500);
    openModal('settings-modal');
    return;
  }

  const entered = preEnteredPin || await promptPinModal({
    title: '🔐 فتح الخزنة العميقة (Barq Vault)',
    desc: 'أدخل رمز الخزنة العميقة للوصول إلى محادثاتك الحساسة والفرق الآمنة:'
  });
  if (!entered) return;

  // فحص رمز الطوارئ الصامت (Duress PIN) أولاً
  if (pins.duressPinHash) {
    const duressCheck = await CryptoKit.hashSecret(entered, 'duress-pin');
    if (duressCheck === pins.duressPinHash) {
      // تصفير الخزنة بصمت تام في أجزاء من الثانية دون أي تنبيه أو خطأ
      state.chats.vault = {};
      localStorage.removeItem(STORAGE_KEYS.VAULT_CHATS);
      for (const [k, url] of state.tempMediaUrls.entries()) {
        if (k.startsWith('vault:')) {
          URL.revokeObjectURL(url);
          state.tempMediaUrls.delete(k);
        }
      }
      setAppMode('vault');
      return;
    }
  }

  const vaultCheck = await CryptoKit.hashSecret(entered, 'vault-pin');
  if (vaultCheck === pins.vaultPinHash) {
    setAppMode('vault');
    toast('تم فتح الخزنة العميقة بنجاح', 'success');
  } else {
    toast('الرمز غير صحيح.', 'error');
    await push(ref(db, `alerts/${state.session.barqId}`), {
      type: 'wrong_pin',
      deviceLabel: state.device.label,
      ts: Date.now()
    });
  }
}

function executeSelfDestruct(reasonMsg) {
  if (state.p2p) state.p2p.closeAll();
  state.unsubscribers.forEach((u) => { try { u(); } catch (_) {} });
  localStorage.clear();
  sessionStorage.clear();
  alert(reasonMsg || 'تم تصفير الجهاز بنجاح.');
  location.reload();
}

/* ---------------------------------------------------------
   9. المحادثات، الفرق الآمنة (Squads)، وإرسال الرسائل/الصوت/الملفات
   --------------------------------------------------------- */
function getCurrentChats() {
  return state.chats[state.appMode];
}

function ensureChatEntry(mode, key, meta = {}) {
  if (!state.chats[mode][key]) {
    state.chats[mode][key] = {
      id: key,
      name: meta.name || key,
      isSquad: Boolean(meta.isSquad),
      members: meta.members || [],
      leader: meta.leader || null,
      unread: 0,
      lastTs: Date.now(),
      messages: []
    };
  } else if (meta.name && state.chats[mode][key].name === key) {
    state.chats[mode][key].name = meta.name;
  }
  return state.chats[mode][key];
}

async function connectToPeerDevices(peerBarqId) {
  const snap = await get(ref(db, `presence/${peerBarqId}`));
  const devices = snap.val();
  if (!devices) return false;
  let found = false;
  for (const devId of Object.keys(devices)) {
    if (peerBarqId === state.session.barqId && devId === state.device.deviceId) continue;
    found = true;
    state.p2p.connectToPeer(peerBarqId, devId);
  }
  return found;
}

async function openChat(chatKey) {
  const chats = getCurrentChats();
  const chat = chats[chatKey];
  if (!chat) return;

  state.activeChatKey = chatKey;
  chat.unread = 0;
  persistChats();

  $('chat-empty-state').classList.add('hidden');
  $('chat-active-view').classList.remove('hidden');
  document.querySelector('.workspace').classList.add('mobile-chat-open');

  $('chat-peer-name').textContent = chat.name;
  $('chat-avatar').textContent = chat.isSquad ? '🛡️' : (chat.name.charAt(0) || 'ب');
  $('chat-avatar').classList.toggle('squad-av', chat.isSquad);
  $('chat-peer-status').textContent = chat.isSquad
    ? `فرقة مشفرة • ${chat.members.length} أعضاء`
    : chat.id;

  // إظهار أزرار الخزنة والفرق حسب السياق
  const isVault = state.appMode === 'vault';
  $('btn-nuke-chat').classList.toggle('hidden', !isVault || chat.isSquad);
  $('btn-disband-squad').classList.toggle('hidden', !(isVault && chat.isSquad && chat.leader === state.session.barqId));
  $('btn-report-peer').classList.toggle('hidden', chat.isSquad);

  // العلامة المائية المضادة للتسريب داخل الفرق الآمنة
  const wm = $('watermark-layer');
  if (chat.isSquad) {
    wm.innerHTML = '';
    for (let i = 0; i < 18; i++) {
      const span = document.createElement('span');
      span.className = 'watermark-stamp';
      span.textContent = state.session.barqId;
      wm.appendChild(span);
    }
    wm.classList.remove('hidden');
  } else {
    wm.classList.add('hidden');
  }

  // رموز التحقق البصري (4 إيموجي) داخل الخزنة العميقة
  const emojiBadge = $('emoji-verify-badge');
  if (isVault && !chat.isSquad) {
    const peerSnap = await get(ref(db, `users/${chat.id}/publicKey`));
    const emojis = await CryptoKit.deriveEmojiVerification(
      state.session.barqId, chat.id, state.device.publicKey, peerSnap.val() || ''
    );
    emojiBadge.textContent = emojis;
    emojiBadge.classList.remove('hidden');
  } else {
    emojiBadge.classList.add('hidden');
  }

  // تأسيس نفق الاتصال المباشر مع الطرف أو أعضاء الفرقة
  if (chat.isSquad) {
    updateP2PBadge('direct');
    for (const memberId of chat.members) {
      if (memberId !== state.session.barqId) connectToPeerDevices(memberId);
    }
  } else {
    updateP2PBadge(state.p2p.isConnected(chat.id) ? 'direct' : 'connecting');
    const online = await connectToPeerDevices(chat.id);
    if (!online && !state.p2p.isConnected(chat.id)) {
      updateP2PBadge('relay');
    }
  }

  renderContactsList();
  renderMessages();
}

function updateP2PBadge(status) {
  const el = $('p2p-link-badge');
  el.className = 'p2p-badge';
  if (status === 'direct' || status === 'connected') {
    el.classList.add('direct');
    el.textContent = '⚡ نفق مباشر P2P';
  } else if (status === 'relay' || status === 'disconnected') {
    el.classList.add('relay');
    el.textContent = '🔒 صندوق أعمى مشفر';
  } else {
    el.textContent = 'جاري الربط...';
  }
}

async function sendTextMessage() {
  const input = $('msg-input');
  const text = input.value.trim();
  if (!text || !state.activeChatKey) return;

  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  input.value = '';
  input.style.height = 'auto';

  const packet = {
    type: 'chat_text',
    msgId: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    ts: Date.now(),
    vault: state.appMode === 'vault',
    squadId: chat.isSquad ? chat.id : null,
    squadName: chat.isSquad ? chat.name : null,
    squadMembers: chat.isSquad ? chat.members : null,
    squadLeader: chat.isSquad ? chat.leader : null,
    senderName: state.session.name
  };

  // حفظ الرسالة محلياً وعرضها لحظياً
  chat.messages.push({ ...packet, direction: 'outgoing', delivery: 'direct' });
  chat.lastTs = packet.ts;
  persistChats();
  renderMessages();
  renderContactsList();

  const targets = chat.isSquad
    ? chat.members.filter((m) => m !== state.session.barqId)
    : [chat.id];

  for (const targetId of targets) {
    state.p2p.sendTyping(targetId, 'idle', packet.squadId);
    const sentDirect = state.p2p.sendPacket(targetId, packet);
    if (!sentDirect) {
      // المستلم غير متصل حالياً -> إرسال عبر صندوق الانتظار الأعمى المشفر بمفتاحه العام
      await sendViaBlindMailbox(targetId, packet);
    }
  }
}

async function sendViaBlindMailbox(targetBarqId, packet) {
  const devSnap = await get(ref(db, `users/${targetBarqId}/devices`));
  const devices = devSnap.val();
  if (!devices) return;

  const plain = JSON.stringify(packet);
  for (const [devId, devInfo] of Object.entries(devices)) {
    if (devInfo.killCommand || !devInfo.publicKey) continue;
    try {
      const enc = await CryptoKit.encryptForPublicKey(devInfo.publicKey, plain);
      await push(ref(db, `mailbox/${targetBarqId}/${devId}`), {
        fromBarqId: state.session.barqId,
        enc,
        ts: Date.now()
      });
    } catch (err) {
      console.warn('[Mailbox] تعذر التشفير للجهاز:', devId, err);
    }
  }
}

function handleIncomingChatMessage(fromBarqId, packet) {
  const mode = packet.vault ? 'vault' : 'surface';
  const chatKey = packet.squadId || fromBarqId;

  const chat = ensureChatEntry(mode, chatKey, {
    name: packet.squadName || packet.senderName || fromBarqId,
    isSquad: Boolean(packet.squadId),
    members: packet.squadMembers || [],
    leader: packet.squadLeader || null
  });

  // منع تكرار الرسالة نفسها
  if (chat.messages.some((m) => m.msgId === packet.msgId)) return;

  chat.messages.push({
    ...packet,
    fromBarqId,
    direction: 'incoming'
  });
  chat.lastTs = packet.ts || Date.now();

  if (state.appMode === mode && state.activeChatKey === chatKey) {
    renderMessages();
  } else {
    chat.unread = (chat.unread || 0) + 1;
    // إشعار لطيف دون كشف محتوى رسائل الخزنة العميقة
    if (mode === 'vault' && state.appMode !== 'vault') {
      toast('لديك تحديث جديد بالنظام.', 'info');
    } else {
      toast(`رسالة جديدة من ${chat.name}`, 'info');
    }
  }
  persistChats(mode);
  if (state.appMode === mode) renderContactsList();
}

async function handleSendFile(file, { isVoice = false, viewOnce = false, duration = 0 } = {}) {
  if (!state.activeChatKey || !file) return;
  const chat = getCurrentChats()[state.activeChatKey];
  if (!chat) return;

  const targets = chat.isSquad
    ? chat.members.filter((m) => m !== state.session.barqId)
    : [chat.id];

  const connectedTargets = targets.filter((t) => state.p2p.isConnected(t));
  if (connectedTargets.length === 0) {
    return toast('لنقل الملفات والتسجيلات الصوتية دون تخزينها في السحابة، يجب أن يكون الطرف الآخر متصلاً الآن.', 'warning', 5500);
  }

  const msgId = `FILE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const blobUrl = URL.createObjectURL(file);
  state.tempMediaUrls.set(`${state.appMode}:${msgId}`, blobUrl);

  const meta = {
    msgId,
    fileName: file.name || (isVoice ? `تسجيل-صوتي-${duration}ث.webm` : 'ملف'),
    fileSize: file.size,
    mimeType: file.type || 'application/octet-stream',
    viewOnce,
    isVoice,
    duration,
    squadId: chat.isSquad ? chat.id : null,
    vault: state.appMode === 'vault',
    senderName: state.session.name,
    ts: Date.now()
  };

  chat.messages.push({
    ...meta,
    type: 'file',
    direction: 'outgoing',
    blobUrl,
    opened: false
  });
  chat.lastTs = meta.ts;
  persistChats();
  renderMessages();

  try {
    for (const targetId of connectedTargets) {
      await state.p2p.sendFileDirect(targetId, file, meta, (pct) => {
        if (pct < 100) {
          $('typing-text').textContent = `جاري الإرسال المباشر (${pct}%)...`;
          $('typing-indicator').classList.remove('hidden');
        } else {
          $('typing-indicator').classList.add('hidden');
        }
      });
    }
    toast('تم إرسال الملف مباشرة إلى جهاز المستلم دون أي سحابة.', 'success');
  } catch (err) {
    $('typing-indicator').classList.add('hidden');
    toast(err.message || 'تعذر إرسال الملف.', 'error');
  }
}

function handleIncomingFilePacket(fromBarqId, filePacket) {
  const mode = filePacket.vault ? 'vault' : 'surface';
  const chatKey = filePacket.squadId || fromBarqId;
  const chat = ensureChatEntry(mode, chatKey, {
    name: filePacket.senderName || fromBarqId,
    isSquad: Boolean(filePacket.squadId)
  });

  const blobUrl = URL.createObjectURL(filePacket.blob);
  state.tempMediaUrls.set(`${mode}:${filePacket.msgId}`, blobUrl);

  chat.messages.push({
    ...filePacket,
    blob: undefined,
    type: 'file',
    direction: 'incoming',
    blobUrl,
    opened: false
  });
  chat.lastTs = filePacket.ts || Date.now();

  if (state.appMode === mode && state.activeChatKey === chatKey) {
    renderMessages();
  } else {
    chat.unread = (chat.unread || 0) + 1;
    toast(mode === 'vault' && state.appMode !== 'vault' ? 'لديك تحديث جديد.' : `ملف مباشر جديد من ${chat.name}`, 'info');
  }
  persistChats(mode);
  if (state.appMode === mode) renderContactsList();
}

function handleIncomingCommand(fromBarqId, command, payload) {
  if (command === 'nuke_chat') {
    const mode = payload.vault ? 'vault' : 'surface';
    if (state.chats[mode][fromBarqId]) {
      delete state.chats[mode][fromBarqId];
      persistChats(mode);
      if (state.appMode === mode && state.activeChatKey === fromBarqId) {
        state.activeChatKey = null;
        $('chat-active-view').classList.add('hidden');
        $('chat-empty-state').classList.remove('hidden');
      }
      renderContactsList();
      toast('💥 تم تدمير المحادثة ومسحها من الطرفين.', 'warning', 5000);
    }
  } else if (command === 'disband_squad') {
    const squadId = payload.squadId;
    if (state.chats.vault[squadId]) {
      delete state.chats.vault[squadId];
      persistChats('vault');
      if (state.activeChatKey === squadId) {
        state.activeChatKey = null;
        $('chat-active-view').classList.add('hidden');
        $('chat-empty-state').classList.remove('hidden');
      }
      renderContactsList();
      toast('🛑 تم فضّ الفرقة ومسح سجلها لدى جميع الأعضاء.', 'warning', 5000);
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
    if (state.appMode === 'vault') renderContactsList();
  } else if (command === 'id_rotated' && payload.newBarqId) {
    for (const mode of ['surface', 'vault']) {
      if (state.chats[mode][fromBarqId]) {
        const oldChat = state.chats[mode][fromBarqId];
        oldChat.id = payload.newBarqId;
        oldChat.messages.push({
          type: 'system',
          text: `قام زميلك بتدوير هويته أمنياً إلى: ${payload.newBarqId}`,
          ts: Date.now()
        });
        state.chats[mode][payload.newBarqId] = oldChat;
        delete state.chats[mode][fromBarqId];
        persistChats(mode);
      }
    }
    renderContactsList();
  }
}

/* ---------------------------------------------------------
   10. رسم قائمة المحادثات وفقاعات الرسائل بأمان ضد XSS
   --------------------------------------------------------- */
function renderContactsList(filterText = '') {
  const list = $('contacts-list');
  list.innerHTML = '';
  const chats = Object.values(getCurrentChats())
    .filter((c) => !filterText || c.name.includes(filterText) || c.id.includes(filterText))
    .sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));

  if (chats.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'small-note text-center mt-2';
    empty.textContent = state.appMode === 'vault'
      ? 'خزنتك العميقة فارغة. ابدأ محادثة أو شكّل فرقة آمنة.'
      : 'لا توجد محادثات بعد. اضغط "+ محادثة" وأدخل Barq ID لزميلك.';
    list.appendChild(empty);
    return;
  }

  for (const chat of chats) {
    const item = document.createElement('div');
    item.className = `contact-item ${state.activeChatKey === chat.id ? 'active' : ''}`;
    item.onclick = () => openChat(chat.id);

    const av = document.createElement('div');
    av.className = `contact-avatar ${chat.isSquad ? 'squad-av' : ''}`;
    av.textContent = chat.isSquad ? '🛡️' : (chat.name.charAt(0) || 'ب');

    const meta = document.createElement('div');
    meta.className = 'contact-meta';

    const topRow = document.createElement('div');
    topRow.className = 'contact-top-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'contact-name';
    nameEl.textContent = chat.name;

    const timeEl = document.createElement('span');
    timeEl.className = 'contact-time';
    timeEl.textContent = formatTime(chat.lastTs);

    topRow.append(nameEl, timeEl);

    const lastMsg = chat.messages[chat.messages.length - 1];
    const preview = document.createElement('div');
    preview.className = 'contact-preview';
    preview.textContent = !lastMsg ? chat.id
      : lastMsg.type === 'file' ? (lastMsg.isVoice ? '🎙️ رسالة صوتية' : `📎 ${lastMsg.fileName}`)
      : lastMsg.text;

    meta.append(topRow, preview);
    item.append(av, meta);

    if (chat.unread > 0) {
      const pill = document.createElement('span');
      pill.className = 'unread-pill';
      pill.textContent = String(chat.unread);
      item.appendChild(pill);
    }

    list.appendChild(item);
  }
}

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
      sender.className = 'msg-sender-label';
      sender.textContent = msg.senderName || msg.fromBarqId;
      row.appendChild(sender);
    }

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    if (msg.type === 'file') {
      const url = state.tempMediaUrls.get(`${state.appMode}:${msg.msgId}`);
      renderFileBubble(bubble, msg, url);
    } else {
      bubble.textContent = msg.text;
    }

    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.textContent = formatTime(msg.ts);

    row.append(bubble, meta);
    container.appendChild(row);
  }

  container.scrollTop = container.scrollHeight;
}

function renderFileBubble(bubble, msg, blobUrl) {
  // 1. حالة الوسائط لمرة واحدة (صورة أو تسجيل صوتي)
  if (msg.viewOnce) {
    const card = document.createElement('div');
    card.className = `msg-once-card ${msg.opened || !blobUrl ? 'opened' : ''}`;
    card.textContent = msg.opened || !blobUrl
      ? `🔒 ${msg.isVoice ? 'تسجيل صوتي' : 'صورة'} لمرة واحدة — تم الفتح والمسح من الذاكرة`
      : `1️⃣ اضغط ${msg.isVoice ? 'للاستماع' : 'للمشاهدة'} لمرة واحدة فقط (${formatFileSize(msg.fileSize)})`;

    if (!msg.opened && blobUrl) {
      card.onclick = () => {
        if (msg.isVoice) {
          const audio = new Audio(blobUrl);
          card.textContent = '🔊 جاري التشغيل لمرة واحدة...';
          audio.onended = () => {
            msg.opened = true;
            URL.revokeObjectURL(blobUrl);
            state.tempMediaUrls.delete(`${state.appMode}:${msg.msgId}`);
            persistChats();
            renderMessages();
          };
          audio.play().catch(() => toast('تعذر تشغيل الصوت.', 'error'));
        } else {
          $('once-viewer-img').src = blobUrl;
          openModal('once-viewer-modal');
          $('btn-close-once-viewer').onclick = () => {
            closeModal('once-viewer-modal');
            $('once-viewer-img').src = '';
            msg.opened = true;
            URL.revokeObjectURL(blobUrl);
            state.tempMediaUrls.delete(`${state.appMode}:${msg.msgId}`);
            persistChats();
            renderMessages();
          };
        }
      };
    }
    bubble.appendChild(card);
    return;
  }

  // 2. تسجيل صوتي قياسي
  if (msg.isVoice) {
    const wrap = document.createElement('div');
    wrap.className = 'msg-voice-wrap';
    if (blobUrl) {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.src = blobUrl;
      wrap.appendChild(audio);

      const dl = document.createElement('a');
      dl.className = 'btn-download-file';
      dl.href = blobUrl;
      dl.download = msg.fileName || 'voice.webm';
      dl.textContent = `⬇️ حفظ التسجيل (${msg.duration || 1} ث)`;
      wrap.appendChild(dl);
    } else {
      wrap.textContent = '🎙️ تسجيل صوتي مؤقت (تم تفريغه من الذاكرة بعد إغلاق الجلسة).';
    }
    bubble.appendChild(wrap);
    return;
  }

  // 3. كافة أنواع الملفات (صور، فيديو، PDF، مضغوط، إلخ) مع درع الفحص والتحميل
  const safety = inspectFileSafety(msg.fileName, msg.mimeType);
  const card = document.createElement('div');
  card.className = 'msg-file-card';

  if (safety.kind === 'image' && blobUrl) {
    const img = document.createElement('img');
    img.className = 'msg-image';
    img.src = blobUrl;
    img.alt = msg.fileName;
    card.appendChild(img);
  }

  const top = document.createElement('div');
  top.className = 'msg-file-top';

  const icon = document.createElement('div');
  icon.className = 'msg-file-icon';
  icon.textContent = safety.icon;

  const details = document.createElement('div');
  details.className = 'msg-file-details';

  const fname = document.createElement('span');
  fname.className = 'msg-file-name';
  fname.textContent = msg.fileName;

  const fsize = document.createElement('span');
  fsize.className = 'msg-file-size';
  fsize.textContent = formatFileSize(msg.fileSize);

  details.append(fname, fsize);
  top.append(icon, details);
  card.appendChild(top);

  const note = document.createElement('div');
  note.className = `file-safety-note ${safety.level}`;
  note.textContent = safety.guidance;
  card.appendChild(note);

  if (blobUrl) {
    const dl = document.createElement('a');
    dl.className = 'btn-download-file';
    dl.href = blobUrl;
    dl.download = msg.fileName;
    dl.textContent = '⬇️ تحميل الملف على جهازك';
    card.appendChild(dl);
  } else {
    const exp = document.createElement('span');
    exp.className = 'small-note';
    exp.textContent = 'انتهت صلاحية هذا الملف من الذاكرة المؤقتة (لم يُخزن في أي سحابة).';
    card.appendChild(exp);
  }

  bubble.appendChild(card);
}

/* ---------------------------------------------------------
   11. إدارة الأجهزة، القتل عن بُعد، وتدوير الهوية (Burn & Rotate)
   --------------------------------------------------------- */
async function renderSettingsDevices() {
  const container = $('devices-list');
  container.innerHTML = '';
  if (!state.session) return;

  const snap = await get(ref(db, `users/${state.session.barqId}/devices`));
  const devices = snap.val() || {};

  for (const [devId, info] of Object.entries(devices)) {
    if (info.killCommand) continue;
    const isMe = devId === state.device.deviceId;
    const row = document.createElement('div');
    row.className = 'device-card';

    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${info.label || devId} ${isMe ? '(هذا الجهاز)' : ''}`;
    const sub = document.createElement('small');
    sub.textContent = `معرّف: ${devId} • آخر ظهور: ${formatTime(info.lastSeen)}`;
    left.append(title, sub);
    row.appendChild(left);

    if (!isMe) {
      const killBtn = document.createElement('button');
      killBtn.className = 'btn-danger-sm';
      killBtn.textContent = 'إعدام عن بُعد';
      killBtn.onclick = async () => {
        const ok = await confirmAction({
          title: 'إعدام الجهاز المسروق عن بُعد',
          guidance: 'بمجرد أن يتصل هذا الجهاز بالإنترنت ولو لثانية واحدة، سيتم مسح كافة محادثاته وهويتك منه تلقائياً قبل فتح الواجهة.',
          body: `هل تؤكد إعدام الجهاز "${info.label}" وفصله نهائياً؟`,
          confirmText: 'نعم، أعدم الجهاز الآن'
        });
        if (!ok) return;
        await update(ref(db, `users/${state.session.barqId}/devices/${devId}`), { killCommand: true });
        await remove(ref(db, `presence/${state.session.barqId}/${devId}`));
        toast('تم إصدار أمر الإعدام الفوري للجهاز بنجاح.', 'success');
        renderSettingsDevices();
      };
      row.appendChild(killBtn);
    }

    container.appendChild(row);
  }
}

async function rotateAndBurnIdentity() {
  const ok = await confirmAction({
    title: 'تدوير الهوية وحرق القديمة (Burn & Rotate)',
    guidance: 'ستحصل على Barq ID جديد كلياً، وستُحرق الهوية القديمة نهائياً بحيث لا يستطيع أحد الوصول إليك عبرها مجدداً.',
    body: 'هل تريد المتابعة وإصدار هوية جديدة الآن؟',
    confirmText: 'نعم، احرق القديمة وأصدر جديدة'
  });
  if (!ok) return;

  const notifyPeers = await confirmAction({
    title: 'إبلاغ جهات اتصالك الموثوقة؟',
    guidance: 'يمكنك الاختفاء التام أو إرسال هويتك الجديدة بصمت لجهات اتصالك الحالية.',
    body: 'هل تريد إرسال تحديث صامت بهويتك الجديدة لجهات اتصالك الحالية؟ (اختر "تراجع" للاختفاء التام)',
    confirmText: 'نعم، أبلغهم بصمت'
  });

  const oldId = state.session.barqId;
  const newId = CryptoKit.generateBarqId();
  const oldUserSnap = await get(ref(db, `users/${oldId}`));
  const oldUser = oldUserSnap.val();
  if (!oldUser) return;

  // نسخ سجل المستخدم للهوية الجديدة مع كلمة مرور جديدة مرتبطة بالهوية الجديدة
  const currentPass = await promptPinModal({
    title: 'تأكيد كلمة المرور لتدوير الهوية',
    desc: 'أدخل كلمة مرور حسابك الحالية لإعادة ربطها بهويتك الجديدة:'
  });
  if (!currentPass) return;

  const checkOld = await CryptoKit.hashSecret(currentPass, oldId);
  if (checkOld !== oldUser.passHash) {
    return toast('كلمة المرور غير صحيحة — تم إلغاء التدوير.', 'error');
  }

  const newPassHash = await CryptoKit.hashSecret(currentPass, newId);
  await set(ref(db, `users/${newId}`), {
    ...oldUser,
    passHash: newPassHash,
    burned: false,
    rotatedFrom: 'burned',
    createdAt: Date.now()
  });

  if (oldUser.recoveryHash) {
    await set(ref(db, `recoveryIndex/${oldUser.recoveryHash}`), { barqId: newId });
  }

  // حرق الهوية القديمة نهائياً
  await update(ref(db, `users/${oldId}`), { burned: true, devices: null });
  await remove(ref(db, `presence/${oldId}`));

  if (notifyPeers) {
    const allPeerIds = new Set([
      ...Object.keys(state.chats.surface),
      ...Object.keys(state.chats.vault)
    ]);
    for (const pid of allPeerIds) {
      if (pid.startsWith('BRQ-')) {
        state.p2p.sendCommand(pid, 'id_rotated', { newBarqId: newId });
        await sendViaBlindMailbox(pid, { type: 'command', command: 'id_rotated', payload: { newBarqId: newId } });
      }
    }
  }

  state.session.barqId = newId;
  saveJSON(STORAGE_KEYS.SESSION, state.session);
  toast(`تم حرق الهوية القديمة! هويتك الجديدة: ${newId}`, 'success', 6000);
  location.reload();
}

function showRecoveryWordsModal(words) {
  $('recovery-modal-title').textContent = 'عبارة الاسترداد السرية (12 كلمة)';
  $('recovery-restore-view').classList.add('hidden');
  $('recovery-display-view').classList.remove('hidden');

  const box = $('recovery-words-box');
  box.innerHTML = '';
  (words || []).forEach((w, idx) => {
    const chip = document.createElement('div');
    chip.className = 'recovery-word-chip';
    chip.textContent = `${idx + 1}. ${w}`;
    box.appendChild(chip);
  });
  openModal('recovery-modal');
}

/* ---------------------------------------------------------
   12. ربط كافة أحداث الواجهة و PWA والتشغيل الأولي
   --------------------------------------------------------- */
function bindUIEvents() {
  // إغلاق أي نافذة منبثقة عبر زر X
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  // تبديل تبويب الدخول والتسجيل
  $('tab-login').onclick = () => switchAuthTab('login');
  $('tab-register').onclick = () => switchAuthTab('register');
  $('auth-form').onsubmit = handleAuthSubmit;
  $('btn-auth-about').onclick = () => openModal('about-modal');
  $('btn-open-about').onclick = () => openModal('about-modal');

  // استعادة الحساب بـ 12 كلمة
  $('btn-open-recovery').onclick = () => {
    $('recovery-modal-title').textContent = 'استعادة هويتك عبر عبارة الاسترداد';
    $('recovery-display-view').classList.add('hidden');
    $('recovery-restore-view').classList.remove('hidden');
    openModal('recovery-modal');
  };

  $('btn-execute-recovery').onclick = async () => {
    const words = $('recovery-input').value.trim().replace(/\s+/g, ' ');
    const newPass = $('recovery-new-pass').value.trim();
    if (words.split(' ').length !== 12 || newPass.length < 6) {
      return toast('أدخل الكلمات الـ 12 بدقة وكلمة مرور جديدة (6 أحرف على الأقل).', 'warning');
    }
    const hash = await CryptoKit.sha256Hex(words);
    const snap = await get(ref(db, `recoveryIndex/${hash}`));
    if (!snap.exists()) return toast('عبارة الاسترداد غير صحيحة.', 'error');

    const { barqId } = snap.val();
    const newPassHash = await CryptoKit.hashSecret(newPass, barqId);
    await update(ref(db, `users/${barqId}`), { passHash: newPassHash });
    closeModal('recovery-modal');
    $('auth-barq-id').value = barqId;
    toast(`تمت استعادة هويتك (${barqId}) وتحديث كلمة المرور! سجل دخولك الآن.`, 'success', 6000);
  };

  $('btn-copy-recovery').onclick = () => {
    if (!state.session?.recoveryWords) return;
    navigator.clipboard.writeText(state.session.recoveryWords.join(' '));
    toast('تم نسخ كلمات الاسترداد — احفظها في مكان آمن.', 'success');
  };

  // تبديل الوضع الليلي والنهاري
  $('btn-theme-toggle').onclick = () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(STORAGE_KEYS.THEME, next);
  };

  // فتح الإعدادات
  $('btn-open-settings').onclick = () => {
    renderSettingsDevices();
    openModal('settings-modal');
  };

  // الضغط المطوّل على شعار BarqChat لفتح الخزنة العميقة سراً
  let holdTimer = null;
  const startHold = () => {
    holdTimer = setTimeout(() => requestOpenVault(), 1400);
  };
  const cancelHold = () => clearTimeout(holdTimer);
  const logoBtn = $('brand-logo-trigger');
  logoBtn.addEventListener('mousedown', startHold);
  logoBtn.addEventListener('touchstart', startHold, { passive: true });
  ['mouseup', 'mouseleave', 'touchend', 'touchcancel'].forEach((ev) => logoBtn.addEventListener(ev, cancelHold));

  // البحث السري + فلترة المحادثات (كتابة رمز الخزنة أو الطوارئ في مربع البحث يفتحها فوراً)
  $('search-contacts').addEventListener('input', async (e) => {
    const val = e.target.value.trim();
    renderContactsList(val);
    if (val.length >= 4 && state.appMode === 'surface') {
      const pins = loadJSON(STORAGE_KEYS.PINS, {});
      if (pins.vaultPinHash && (await CryptoKit.hashSecret(val, 'vault-pin')) === pins.vaultPinHash) {
        e.target.value = '';
        requestOpenVault(val);
      } else if (pins.duressPinHash && (await CryptoKit.hashSecret(val, 'duress-pin')) === pins.duressPinHash) {
        e.target.value = '';
        requestOpenVault(val);
      }
    }
  });

  // إغلاق الخزنة والعودة للواجهة الظاهرية
  $('btn-exit-vault').onclick = () => {
    setAppMode('surface');
    toast('تم إغلاق الخزنة والعودة للواجهة العادية.', 'info');
  };

  // ستار الخصوصية التلقائي عند مغادرة التبويب أثناء فتح الخزنة
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.appMode === 'vault') {
      $('privacy-curtain').classList.remove('hidden');
    }
  });
  $('btn-unlock-curtain').onclick = async () => {
    const pins = loadJSON(STORAGE_KEYS.PINS, {});
    if (!pins.vaultPinHash) return $('privacy-curtain').classList.add('hidden');
    const entered = await promptPinModal({
      title: 'فتح ستار الخصوصية',
      desc: 'أدخل رمز الخزنة العميقة للمتابعة:'
    });
    if (entered && (await CryptoKit.hashSecret(entered, 'vault-pin')) === pins.vaultPinHash) {
      $('privacy-curtain').classList.add('hidden');
    } else if (entered) {
      toast('الرمز غير صحيح.', 'error');
    }
  };

  // التمويه السريع للتبويب (آلة حاسبة ومؤشر أخبار)
  const toggleCamo = (show) => {
    $('camouflage-overlay').classList.toggle('hidden', !show);
    document.title = show ? 'المؤشر الاقتصادي والحاسبة' : 'BarqChat';
  };
  $('btn-panic-camo').onclick = () => toggleCamo(true);
  $('btn-exit-camouflage').onclick = () => toggleCamo(false);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.appMode === 'vault') {
      const now = Date.now();
      if (now - state.lastEscTime < 450) toggleCamo($('camouflage-overlay').classList.contains('hidden'));
      state.lastEscTime = now;
    }
  });

  // منطق الآلة الحاسبة التمويهية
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

  // نسخ الهوية وعرض QR
  const copyMyId = () => {
    if (!state.session) return;
    navigator.clipboard.writeText(state.session.barqId);
    toast('تم نسخ هوية بارق الخاصة بك.', 'success');
  };
  $('btn-copy-id').onclick = copyMyId;
  $('btn-quick-copy-id').onclick = copyMyId;
  $('btn-show-qr').onclick = () => {
    const box = $('qr-visual-box');
    box.innerHTML = '';
    $('qr-id-text').textContent = state.session.barqId;
    if (window.QRCode) {
      new window.QRCode(box, { text: state.session.barqId, width: 180, height: 180 });
    }
    openModal('qr-modal');
  };

  // حفظ الاسم المستعار
  $('btn-save-name').onclick = async () => {
    const newName = $('settings-display-name').value.trim();
    if (newName.length < 2) return toast('أدخل اسماً مناسباً.', 'warning');
    state.session.name = newName;
    saveJSON(STORAGE_KEYS.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), { name: newName });
    toast('تم تحديث اسمك المستعار.', 'success');
  };

  // تدوير الهوية وحرق القديمة
  $('btn-rotate-id').onclick = rotateAndBurnIdentity;

  // حفظ الرموز الثلاثية (العادية + الخزنة + الطوارئ الصامت)
  $('btn-save-pins').onclick = async () => {
    const sPin = $('input-surface-pin').value.trim();
    const vPin = $('input-vault-pin').value.trim();
    const dPin = $('input-duress-pin').value.trim();

    if (vPin && dPin && vPin === dPin) {
      return toast('خطأ أمني: يجب أن يختلف رمز الطوارئ الصامت تماماً عن رمز الخزنة العميقة!', 'error', 5000);
    }

    const pins = loadJSON(STORAGE_KEYS.PINS, {});
    if (sPin) pins.surfacePinHash = await CryptoKit.hashSecret(sPin, 'surface-pin');
    else delete pins.surfacePinHash;

    if (vPin) pins.vaultPinHash = await CryptoKit.hashSecret(vPin, 'vault-pin');
    if (dPin) pins.duressPinHash = await CryptoKit.hashSecret(dPin, 'duress-pin');

    saveJSON(STORAGE_KEYS.PINS, pins);
    $('input-surface-pin').value = '';
    $('input-vault-pin').value = '';
    $('input-duress-pin').value = '';
    toast('تم حفظ إعدادات الأقفال والرموز بنجاح.', 'success');
  };

  // تفعيل / تعطيل التحقق بخطوتين (TOTP + الجهاز الأساسي)
  $('toggle-2fa-totp').onchange = async (e) => {
    const enabled = e.target.checked;
    let secret = state.session.totpSecret;
    if (enabled && !secret) secret = CryptoKit.generateTOTPSecret();

    state.session.totpEnabled = enabled;
    state.session.totpSecret = enabled ? secret : null;
    saveJSON(STORAGE_KEYS.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), {
      totpEnabled: enabled,
      totpSecret: enabled ? secret : null
    });

    $('totp-setup-box').classList.toggle('hidden', !enabled);
    if (enabled) $('totp-secret-display').textContent = secret;
    toast(enabled ? 'تم تفعيل التحقق بخطوتين (TOTP) بنجاح.' : 'تم تعطيل التحقق بخطوتين.', 'success');
  };

  $('toggle-2fa-device').onchange = async (e) => {
    const enabled = e.target.checked;
    state.session.deviceApprovalEnabled = enabled;
    saveJSON(STORAGE_KEYS.SESSION, state.session);
    await update(ref(db, `users/${state.session.barqId}`), { deviceApprovalEnabled: enabled });
    toast(enabled ? 'تم تفعيل موافقة الجهاز الأساسي عند الدخول الجديد.' : 'تم تعطيل موافقة الجهاز الأساسي.', 'info');
  };

  // بدء محادثة جديدة
  $('btn-new-chat').onclick = () => {
    $('peer-id-input').value = '';
    openModal('new-chat-modal');
  };
  $('btn-start-chat').onclick = async () => {
    const peerId = $('peer-id-input').value.trim().toUpperCase();
    if (!peerId.startsWith('BRQ-') || peerId === state.session.barqId) {
      return toast('أدخل هوية بارق صحيحة تختلف عن هويتك.', 'warning');
    }
    const snap = await get(ref(db, `users/${peerId}`));
    if (!snap.exists() || snap.val().burned) {
      return toast('لم يتم العثور على هذه الهوية في الشبكة.', 'error');
    }
    ensureChatEntry(state.appMode, peerId, { name: snap.val().name || peerId });
    persistChats();
    closeModal('new-chat-modal');
    openChat(peerId);
  };

  // إنشاء فرقة آمنة (Squad) داخل الخزنة العميقة
  $('btn-new-squad').onclick = () => {
    $('squad-name-input').value = '';
    $('squad-members-input').value = '';
    openModal('new-squad-modal');
  };
  $('btn-create-squad').onclick = async () => {
    const name = $('squad-name-input').value.trim();
    const rawMembers = $('squad-members-input').value.trim();
    const list = rawMembers.split(/[\s,،]+/).map((s) => s.trim().toUpperCase()).filter((s) => s.startsWith('BRQ-'));
    const members = Array.from(new Set([state.session.barqId, ...list]));
    if (!name || members.length < 2) {
      return toast('أدخل اسم الفرقة وهوية عضو واحد على الأقل.', 'warning');
    }
    const squadId = `SQD-${Date.now().toString(36).toUpperCase()}`;
    ensureChatEntry('vault', squadId, { name, isSquad: true, members, leader: state.session.barqId });
    persistChats('vault');

    // تسجيل عداد نشاط رمزي فقط للوحة التحكم دون أسماء أو محتوى
    await set(ref(db, `activeSquads/${squadId}`), { active: true, memberCount: members.length, createdAt: Date.now() });

    const invitePayload = { squadId, name, members, leader: state.session.barqId };
    for (const mId of members) {
      if (mId === state.session.barqId) continue;
      if (!state.p2p.sendCommand(mId, 'squad_invite', invitePayload)) {
        await sendViaBlindMailbox(mId, { type: 'command', command: 'squad_invite', payload: invitePayload });
      }
    }

    closeModal('new-squad-modal');
    openChat(squadId);
    toast(`تم تشكيل الفرقة الآمنة "${name}" بنجاح.`, 'success');
  };

  // زر تدمير المحادثة للطرفين + زر فضّ الفرقة
  $('btn-nuke-chat').onclick = async () => {
    if (!state.activeChatKey) return;
    const ok = await confirmAction({
      title: '💥 تدمير المحادثة للطرفين',
      guidance: 'سيُرسل أمر فوري لجهاز الطرف الآخر لمسح المحادثة كاملة من جهازه ومن جهازك في اللحظة نفسها.',
      body: 'لا يمكن استرجاع الرسائل بعد التدمير. هل تريد المتابعة؟',
      confirmText: 'تدمير المحادثة الآن'
    });
    if (!ok) return;
    const targetId = state.activeChatKey;
    const payload = { vault: state.appMode === 'vault' };
    if (!state.p2p.sendCommand(targetId, 'nuke_chat', payload)) {
      await sendViaBlindMailbox(targetId, { type: 'command', command: 'nuke_chat', payload });
    }
    delete getCurrentChats()[targetId];
    state.activeChatKey = null;
    persistChats();
    $('chat-active-view').classList.add('hidden');
    $('chat-empty-state').classList.remove('hidden');
    renderContactsList();
    toast('تم تدمير المحادثة بنجاح.', 'success');
  };

  $('btn-disband-squad').onclick = async () => {
    const chat = getCurrentChats()[state.activeChatKey];
    if (!chat || !chat.isSquad) return;
    const ok = await confirmAction({
      title: '🛑 فضّ الفرقة ومسح السجل لدى الجميع',
      guidance: 'بصفتك قائد الفرقة، سيؤدي هذا الأمر لإنهاء الجلسة ومسح سجل الفرقة من هواتف جميع الأعضاء فوراً.',
      body: `هل تؤكد فضّ فرقة "${chat.name}" نهائياً؟`,
      confirmText: 'فضّ الفرقة الآن'
    });
    if (!ok) return;
    for (const mId of chat.members) {
      if (mId === state.session.barqId) continue;
      if (!state.p2p.sendCommand(mId, 'disband_squad', { squadId: chat.id })) {
        await sendViaBlindMailbox(mId, { type: 'command', command: 'disband_squad', payload: { squadId: chat.id } });
      }
    }
    await remove(ref(db, `activeSquads/${chat.id}`));
    delete state.chats.vault[chat.id];
    state.activeChatKey = null;
    persistChats('vault');
    $('chat-active-view').classList.add('hidden');
    $('chat-empty-state').classList.remove('hidden');
    renderContactsList();
    toast('تم فضّ الفرقة ومسحها لدى جميع الأعضاء.', 'success');
  };

  // الإبلاغ عن حساب لإدارة BarqChat
  $('btn-report-peer').onclick = () => {
    if (!state.activeChatKey) return;
    $('report-target-id').value = state.activeChatKey;
    $('report-reason').value = '';
    openModal('report-modal');
  };
  $('btn-submit-report').onclick = async () => {
    const targetId = $('report-target-id').value;
    const reason = $('report-reason').value.trim();
    if (reason.length < 5) return toast('اكتب سبب البلاغ بوضوح.', 'warning');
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

  // إرسال النص + مؤشر الكتابة اللحظي
  $('btn-send-msg').onclick = sendTextMessage;
  $('msg-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendTextMessage();
    }
  });
  $('msg-input').addEventListener('input', () => {
    if (!state.activeChatKey || !state.p2p) return;
    const now = Date.now();
    if (now - state.lastTypingSent < 1200) return;
    state.lastTypingSent = now;
    const chat = getCurrentChats()[state.activeChatKey];
    const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
    targets.forEach((t) => state.p2p.sendTyping(t, 'typing', chat.isSquad ? chat.id : null));
  });

  // وضع العرض لمرة واحدة للصور + إرفاق كافة أنواع الملفات
  $('btn-once-mode').onclick = () => {
    state.viewOnceArmed = !state.viewOnceArmed;
    $('btn-once-mode').classList.toggle('active-once', state.viewOnceArmed);
    toast(state.viewOnceArmed ? 'وضع "عرض الصورة لمرة واحدة" مفعّل للصورة القادمة.' : 'تم إلغاء وضع العرض لمرة واحدة.', 'info');
  };
  $('btn-attach-file').onclick = () => $('file-input').click();
  $('file-input').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const isImage = file.type.startsWith('image/');
    const viewOnce = state.viewOnceArmed && isImage;
    state.viewOnceArmed = false;
    $('btn-once-mode').classList.remove('active-once');
    await handleSendFile(file, { isVoice: false, viewOnce });
  };

  // التسجيل الصوتي المباشر (مع خيار الاستماع لمرة واحدة)
  $('btn-voice-record').onclick = async () => {
    if (!state.activeChatKey) return;
    try {
      state.voiceRecorder = new VoiceRecorder((sec) => {
        const m = String(Math.floor(sec / 60)).padStart(2, '0');
        const s = String(sec % 60).padStart(2, '0');
        $('voice-timer').textContent = `${m}:${s}`;
      });
      await state.voiceRecorder.start();
      $('voice-timer').textContent = '00:00';
      $('voice-once-check').checked = false;
      $('text-composer-row').classList.add('hidden');
      $('voice-recording-bar').classList.remove('hidden');

      const chat = getCurrentChats()[state.activeChatKey];
      const targets = chat.isSquad ? chat.members.filter((m) => m !== state.session.barqId) : [chat.id];
      targets.forEach((t) => state.p2p.sendTyping(t, 'recording', chat.isSquad ? chat.id : null));
    } catch (err) {
      toast(err.message || 'تعذر الوصول إلى الميكروفون.', 'error');
    }
  };
  $('btn-voice-cancel').onclick = () => {
    if (state.voiceRecorder) state.voiceRecorder.cancel();
    $('voice-recording-bar').classList.add('hidden');
    $('text-composer-row').classList.remove('hidden');
  };
  $('btn-voice-send').onclick = async () => {
    if (!state.voiceRecorder) return;
    const once = $('voice-once-check').checked;
    const result = await state.voiceRecorder.stop();
    $('voice-recording-bar').classList.add('hidden');
    $('text-composer-row').classList.remove('hidden');
    if (result && result.blob.size > 0) {
      await handleSendFile(result.blob, {
        isVoice: true,
        viewOnce: once,
        duration: result.duration
      });
    }
  };

  // أزرار الموبايل والتنبيهات وعبارة الاسترداد وتسجيل الخروج
  $('btn-mobile-back').onclick = () => document.querySelector('.workspace').classList.remove('mobile-chat-open');
  $('btn-close-broadcast').onclick = () => $('admin-broadcast-bar').classList.add('hidden');
  $('btn-show-recovery-words').onclick = () => {
    if (!state.session?.recoveryWords) {
      return toast('عبارة الاسترداد تظهر مرة واحدة على الجهاز الذي أنشأ الحساب فقط.', 'warning');
    }
    showRecoveryWordsModal(state.session.recoveryWords);
  };
  $('btn-logout').onclick = async () => {
    const ok = await confirmAction({
      title: 'تسجيل الخروج من هذا الجهاز',
      guidance: 'سيتم إغلاق جلستك الحالية. تأكد من حفظ Barq ID وكلمة المرور وعبارة الاسترداد قبل الخروج.',
      body: 'هل تريد تسجيل الخروج الآن؟',
      confirmText: 'تسجيل الخروج'
    });
    if (!ok) return;
    if (state.session && state.device) {
      await remove(ref(db, `presence/${state.session.barqId}/${state.device.deviceId}`));
    }
    localStorage.removeItem(STORAGE_KEYS.SESSION);
    location.reload();
  };

  // تثبيت التطبيق كتطبيق ويب (PWA) من الإشعار أو من الإعدادات
  const triggerInstall = async () => {
    if (state.deferredPwaPrompt) {
      state.deferredPwaPrompt.prompt();
      const choice = await state.deferredPwaPrompt.userChoice;
      state.deferredPwaPrompt = null;
      $('pwa-install-banner').classList.add('hidden');
      if (choice.outcome === 'accepted') toast('تم تثبيت BarqChat كتطبيق مستقل بنجاح!', 'success');
    } else {
      toast('لتثبيته على آيفون اضغط زر المشاركة ثم "إضافة إلى الشاشة الرئيسية"، أو من قائمة المتصفح اختر "تثبيت التطبيق".', 'info', 6500);
    }
  };
  $('btn-pwa-install-banner').onclick = triggerInstall;
  $('btn-pwa-install-settings').onclick = triggerInstall;
  $('btn-pwa-dismiss').onclick = () => {
    $('pwa-install-banner').classList.add('hidden');
    localStorage.setItem(STORAGE_KEYS.PWA_DISMISSED, '1');
  };
}

/* ---------------------------------------------------------
   13. نقطة الانطلاق الرئيسية (Bootstrap)
   --------------------------------------------------------- */
async function bootstrap() {
  // تطبيق الثيم المحفوظ
  const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);

  // تسجيل Service Worker لـ PWA
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // التقاط حدث التثبيت الذكي لـ PWA
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPwaPrompt = e;
    if (!localStorage.getItem(STORAGE_KEYS.PWA_DISMISSED)) {
      $('pwa-install-banner').classList.remove('hidden');
    }
  });

  // قراءة رمز الدعوة التلقائي من الرابط الذكي (?invite=CODE)
  const params = new URLSearchParams(location.search);
  if (params.get('invite')) {
    switchAuthTab('register');
    $('auth-invite-code').value = params.get('invite').trim().toUpperCase();
  }

  bindUIEvents();

  try {
    await signInAnonymously(auth);
    subscribeGlobalConfig();
    await ensureLocalDevice();

    const savedSession = loadJSON(STORAGE_KEYS.SESSION);
    if (savedSession && savedSession.barqId) {
      state.session = savedSession;
      await enterApplication();
    }
  } catch (err) {
    console.error('[Bootstrap Error]', err);
    toast('تعذر الاتصال بخادم الإشارات. تأكد من تفعيل Anonymous Auth و Realtime Database في Firebase.', 'error', 7000);
  }
}

bootstrap();
