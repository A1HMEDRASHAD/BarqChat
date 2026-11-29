/* =========================================================
   BarqChat v7 — المحرك التفاعلي الكامل (app.js)
   Zero-Login P2P Calls & Direct File Transfer
   Cosmic Orbit Seats + Pro Video HUD + Single-Use Links
   Waiting Room + Post-Call Ratings + Hidden Ad Gate + Auto Domain Meta
   ========================================================= */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getDatabase, ref, set, get, push, update, remove,
  onValue, onChildAdded, onDisconnect, runTransaction
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import {
  AVATAR_CATALOG, getAvatarSvg,
  generateRoomCode, generatePeerId, generateToken, sha256Hex,
  formatDuration, formatFileSize, formatSpeed, compressImageWebP,
  SoundKit, BarqMeshEngine
} from './engine.js';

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

/* ---------------------------------------------------------
   2. مفاتيح التخزين المحلي وحالة التطبيق العامة
   --------------------------------------------------------- */
const STORE = {
  PROFILE: 'barq_v7_profile',
  PREFS: 'barq_v7_prefs',
  THEME: 'barq_v7_theme'
};

const state = {
  fbReady: false,
  profile: {
    name: '',
    avatarId: 'm1'
  },
  prefs: {
    screenBlur: false,
    lowBw: true,
    sounds: true
  },
  config: {
    broadcast: null,
    mirrorDomains: [],
    ads: {
      enabled: false,
      bannerEnabled: false,
      bannerHtml: '',
      gateCallEnabled: false,
      gateTransferEnabled: false,
      gateHtml: '',
      gateDurationSec: 5
    }
  },
  // إعدادات إنشاء المكالمة
  setup: {
    maxSeats: 4,
    entryMode: 'auto'
  },
  // حالة الجلسة النشطة (مكالمة أو نقل ملفات)
  session: {
    active: false,
    mode: null,       // 'call' | 'transfer'
    roomId: null,
    myPeerId: null,
    isHost: false,
    roomMeta: null,
    startedAt: 0,
    maxPeersSeen: 1,
    lastQuality: 'ذكي P2P',
    pinnedPeerId: null,
    unreadInCall: 0,
    minimized: false,
    fitContain: false,
    hudTimer: null,
    timerInterval: null,
    knockQueue: [],
    unsubs: []
  },
  // حالة شاشة ما قبل الانضمام للضيف
  prejoin: {
    roomId: null,
    token: null,
    roomMeta: null,
    withVideo: false,
    knockRef: null,
    knockUnsub: null
  },
  // حالة التقييم بعد المكالمة
  rating: {
    stars: 5,
    tags: new Set(),
    meta: null
  },
  avatarGenderTab: 'male',
  deferredPwaPrompt: null,
  engine: null
};

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

/* ---------------------------------------------------------
   3. الأدوات المساعدة (إشعارات، نوافذ، تخزين، ومظهر)
   --------------------------------------------------------- */
function toast(message, duration = 3400) {
  const box = $('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 220);
  }, duration);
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

function saveJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}

function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem(STORE.THEME, t);
  const meta = $('meta-theme-color');
  if (meta) meta.setAttribute('content', t === 'light' ? '#f4f4f5' : '#09090b');
  const iconBtn = $('btn-theme-toggle');
  if (iconBtn) {
    iconBtn.innerHTML = t === 'light'
      ? '<i data-lucide="moon" id="theme-icon"></i>'
      : '<i data-lucide="sun" id="theme-icon"></i>';
    refreshIcons();
  }
}

function loadLocalProfileAndPrefs() {
  const savedProf = loadJSON(STORE.PROFILE, null);
  if (savedProf) {
    state.profile.name = savedProf.name || '';
    state.profile.avatarId = savedProf.avatarId || 'm1';
  }
  const savedPrefs = loadJSON(STORE.PREFS, null);
  if (savedPrefs) {
    state.prefs = { ...state.prefs, ...savedPrefs };
  }
  SoundKit.enabled = Boolean(state.prefs.sounds);

  $('home-name-input').value = state.profile.name;
  $('prejoin-name-input').value = state.profile.name;
  $('pref-screen-blur').checked = Boolean(state.prefs.screenBlur);
  $('pref-low-bw').checked = Boolean(state.prefs.lowBw);
  $('pref-sounds').checked = Boolean(state.prefs.sounds);
  syncAvatarPreviews();
}

function saveProfile() {
  saveJSON(STORE.PROFILE, state.profile);
}

function syncAvatarPreviews() {
  const svg = getAvatarSvg(state.profile.avatarId);
  $('home-avatar-preview').innerHTML = svg;
  $('prejoin-avatar-preview').innerHTML = svg;
}

function getEffectiveName() {
  const typed = state.profile.name.trim();
  if (typed) return typed;
  return state.profile.avatarId.startsWith('f') ? 'ضيفة بارق' : 'ضيف بارق';
}

/* ---------------------------------------------------------
   4. الاتصال الصامت بـ Firebase + تسجيل الدومين التلقائي + الإعلانات المخفية
   --------------------------------------------------------- */
async function ensureFirebase() {
  if (state.fbReady && auth.currentUser) return;
  await signInAnonymously(auth);
  state.fbReady = true;
}

async function initBackendServices() {
  try {
    await ensureFirebase();

    // 1. تسجيل الدومين الحالي تلقائياً للوحة التحكم لتوليد خريطة جوجل sitemap.xml بضغطة زر
    if (location.protocol.startsWith('http')) {
      const cleanPath = location.pathname.replace(/index\.html$/i, '');
      const baseUrl = `${location.origin}${cleanPath.endsWith('/') ? cleanPath : cleanPath + '/'}`;
      const domainKey = location.host.replace(/[^a-zA-Z0-9_-]/g, '_');
      update(ref(db, 'siteMeta'), {
        currentUrl: baseUrl,
        currentHost: location.host,
        lastPing: Date.now()
      }).catch(() => {});
      set(ref(db, `siteMeta/knownHosts/${domainKey}`), {
        host: location.host,
        url: baseUrl,
        lastSeen: Date.now()
      }).catch(() => {});
    }

    // 2. مراقبة الإعدادات العامة (التنبيهات، النطاقات البديلة، الإعلانات المخفية افتراضياً)
    onValue(ref(db, 'config'), (snap) => {
      const cfg = snap.val() || {};

      // تنبيه إداري عام
      if (cfg.broadcast && cfg.broadcast.active && cfg.broadcast.text) {
        $('admin-broadcast-text').textContent = cfg.broadcast.text;
        $('admin-broadcast-bar').classList.remove('hidden');
      } else {
        $('admin-broadcast-bar').classList.add('hidden');
      }

      // النطاقات البديلة لمقاومة الحجب
      const mirrors = Array.isArray(cfg.mirrorDomains)
        ? cfg.mirrorDomains
        : Object.values(cfg.mirrorDomains || {});
      state.config.mirrorDomains = mirrors.filter((m) => typeof m === 'string' && m.trim());
      renderMirrorDomains();

      // البنية التحتية للإعلانات (مغلقة افتراضياً ما لم تُفعّل من لوحة التحكم)
      const ads = cfg.ads || {};
      state.config.ads = {
        enabled: Boolean(ads.enabled),
        bannerEnabled: Boolean(ads.enabled && ads.bannerEnabled),
        bannerHtml: String(ads.bannerHtml || ''),
        gateCallEnabled: Boolean(ads.enabled && ads.gateCallEnabled),
        gateTransferEnabled: Boolean(ads.enabled && ads.gateTransferEnabled),
        gateHtml: String(ads.gateHtml || ''),
        gateDurationSec: Math.max(2, Math.min(15, Number(ads.gateDurationSec || 5)))
      };
      applyAdBannerUI();
    });
  } catch (err) {
    console.warn('[BarqChat Init]', err);
  }
}

function renderMirrorDomains() {
  const box = $('mirror-domains-box');
  const list = $('mirror-domains-list');
  if (!state.config.mirrorDomains.length) {
    box.classList.add('hidden');
    return;
  }
  list.innerHTML = '';
  state.config.mirrorDomains.forEach((raw) => {
    const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const a = document.createElement('a');
    a.className = 'mirror-link';
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = raw.replace(/^https?:\/\//i, '');
    list.appendChild(a);
  });
  box.classList.remove('hidden');
}

function applyAdBannerUI() {
  const slot = $('ad-banner-slot');
  const content = $('ad-banner-content');
  if (state.config.ads.bannerEnabled && state.config.ads.bannerHtml.trim()) {
    content.innerHTML = state.config.ads.bannerHtml;
    slot.classList.remove('hidden');
  } else {
    content.innerHTML = '';
    slot.classList.add('hidden');
  }
}

// بوابة الإعلان الاختيارية قبل إنشاء مكالمة أو نقل ملفات (تتجاوزها فوراً إذا كانت مغلقة في لوحة التحكم)
function passAdGateIfEnabled(actionType) {
  const ads = state.config.ads;
  const shouldShow = ads.enabled && (
    (actionType === 'call' && ads.gateCallEnabled) ||
    (actionType === 'transfer' && ads.gateTransferEnabled)
  );
  if (!shouldShow) return Promise.resolve(true);

  return new Promise((resolve) => {
    $('ad-gate-title').textContent = actionType === 'call'
      ? 'شاهد إعلاناً قصيراً لإنشاء المكالمة'
      : 'شاهد إعلاناً قصيراً لفتح قناة النقل';
    $('ad-gate-slot').innerHTML = ads.gateHtml.trim() || '<span>مساحة إعلانية داعمة لاستمرارية BarqChat مجاناً</span>';

    const btn = $('btn-ad-continue');
    const lbl = $('ad-gate-timer');
    btn.disabled = true;
    let left = ads.gateDurationSec;
    lbl.textContent = `المتابعة خلال ${left} ثوانٍ...`;
    openModal('ad-gate-modal');

    const iv = setInterval(() => {
      left--;
      if (left <= 0) {
        clearInterval(iv);
        btn.disabled = false;
        lbl.textContent = 'متابعة الآن';
      } else {
        lbl.textContent = `المتابعة خلال ${left} ثوانٍ...`;
      }
    }, 1000);

    btn.onclick = () => {
      clearInterval(iv);
      closeModal('ad-gate-modal');
      resolve(true);
    };
  });
}

/* ---------------------------------------------------------
   5. منتقي الشخصيات الرمزية (ذكور / إناث)
   --------------------------------------------------------- */
function renderAvatarPicker(gender = 'male') {
  state.avatarGenderTab = gender;
  $('av-tab-male').classList.toggle('active', gender === 'male');
  $('av-tab-female').classList.toggle('active', gender === 'female');

  const grid = $('avatar-grid');
  grid.innerHTML = '';
  const items = AVATAR_CATALOG[gender] || AVATAR_CATALOG.male;

  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `avatar-choice ${state.profile.avatarId === item.id ? 'selected' : ''}`;
    btn.innerHTML = `<div class="avatar-svg-box">${item.svg}</div><span>${item.label}</span>`;
    btn.onclick = () => {
      state.profile.avatarId = item.id;
      saveProfile();
      syncAvatarPreviews();
      SoundKit.haptic(12);
      closeModal('avatar-modal');
    };
    grid.appendChild(btn);
  });
}

/* ---------------------------------------------------------
   6. التنقل بين الشاشات والروابط الذكية (?room=...&token=...)
   --------------------------------------------------------- */
function showView(viewName) {
  const isHome = viewName === 'home';
  $('main-header').classList.toggle('hidden', !isHome);
  $('view-home').classList.toggle('hidden', !isHome);
  $('view-prejoin').classList.toggle('hidden', viewName !== 'prejoin');
  $('view-call').classList.toggle('hidden', viewName !== 'call');
  $('view-transfer').classList.toggle('hidden', viewName !== 'transfer');
  document.body.classList.toggle('lock-scroll', viewName === 'call' || viewName === 'transfer');
  refreshIcons();
}

function buildRoomShareUrl(roomId, singleUseToken = null) {
  const base = `${location.origin}${location.pathname}`;
  const params = new URLSearchParams();
  params.set('room', roomId);
  if (singleUseToken) params.set('token', singleUseToken);
  return `${base}?${params.toString()}`;
}

function parseRoomInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    if (/^https?:\/\//i.test(text)) {
      const u = new URL(text);
      const room = u.searchParams.get('room');
      const token = u.searchParams.get('token');
      if (room) return { roomId: room.trim().toUpperCase(), token: token ? token.trim() : null };
    }
  } catch (_) {}

  const cleaned = text.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  return cleaned.length >= 4 ? { roomId: cleaned, token: null } : null;
}

/* ---------------------------------------------------------
   7. إنشاء جلسة جديدة (مكالمة أو قناة نقل مباشر P2P)
   --------------------------------------------------------- */
async function createNewRoom(mode) {
  const passed = await passAdGateIfEnabled(mode);
  if (!passed) return;

  try {
    await ensureFirebase();
    const roomId = generateRoomCode();
    const myPeerId = generatePeerId();
    const now = Date.now();

    const isCall = mode === 'call';
    const maxSeats = isCall ? state.setup.maxSeats : 4;
    const entryMode = isCall ? state.setup.entryMode : 'auto';
    const singleUse = isCall ? Boolean($('setup-single-use').checked) : false;
    const startVideo = isCall ? Boolean($('setup-start-video').checked) : false;
    const rawPass = isCall ? $('setup-passcode').value.trim() : '';
    const passcodeHash = rawPass ? await sha256Hex(`${roomId}::${rawPass}`) : '';

    const initialTokens = {};
    if (singleUse) {
      const firstTok = generateToken();
      initialTokens[firstTok] = { used: false, createdAt: now };
    }

    const roomData = {
      type: mode,
      hostPeerId: myPeerId,
      hostName: getEffectiveName(),
      maxSeats,
      entryMode,
      singleUse,
      locked: false,
      allowScreen: true,
      hasPasscode: Boolean(passcodeHash),
      passcodeHash,
      burned: false,
      createdAt: now,
      tokens: singleUse ? initialTokens : null
    };

    await set(ref(db, `rooms/${roomId}`), roomData);
    closeModal('create-call-modal');

    await enterActiveRoom({
      mode,
      roomId,
      myPeerId,
      isHost: true,
      roomMeta: roomData,
      withVideo: startVideo
    });

    // فتح نافذة مشاركة الرابط فوراً للمضيف لنسخه وإرساله بضغطة واحدة
    openInviteHostModal();
  } catch (err) {
    toast(err.message || 'تعذر إنشاء الجلسة — تحقق من اتصال الإنترنت.');
  }
}

/* ---------------------------------------------------------
   8. انضمام الضيف (Pre-Join + التحقق من الرابط لمرة واحدة + غرفة الانتظار)
   --------------------------------------------------------- */
async function inspectAndOpenPrejoin(roomId, token = null) {
  try {
    await ensureFirebase();
    const snap = await get(ref(db, `rooms/${roomId}`));
    const room = snap.val();

    if (!room || room.burned) {
      toast('هذه الجلسة انتهت أو تم حرق الرابط الخاص بها.');
      history.replaceState({}, '', location.pathname);
      return;
    }

    if (room.locked) {
      toast('قام المضيف بقفل هذه الغرفة — لا يمكن دخول مشاركين جدد.');
      return;
    }

    const currentPeers = Object.keys(room.peers || {}).length;
    if (currentPeers >= (room.maxSeats || 4)) {
      toast(`اكتمل عدد المقاعد (${room.maxSeats || 4}) في هذه الجلسة.`);
      return;
    }

    if (room.singleUse) {
      if (!token) {
        toast('هذه الغرفة تتطلب رابط دعوة خاصاً لمرة واحدة من المضيف.');
        return;
      }
      const tokSnap = await get(ref(db, `rooms/${roomId}/tokens/${token}`));
      if (!tokSnap.exists() || tokSnap.val().used) {
        toast('هذا الرابط المخصص لمرة واحدة استُخدم مسبقاً وانتهت صلاحيته.');
        history.replaceState({}, '', location.pathname);
        return;
      }
    }

    state.prejoin = {
      roomId,
      token,
      roomMeta: room,
      withVideo: false,
      knockRef: null,
      knockUnsub: null
    };

    const isCall = room.type === 'call';
    $('prejoin-type-badge').textContent = isCall ? 'دعوة مكالمة مباشرة' : 'قناة نقل ملفات مباشرة P2P';
    $('prejoin-room-code').textContent = roomId;
    $('prejoin-title').textContent = isCall
      ? `دعوة من ${room.hostName || 'المضيف'}`
      : `قناة نقل مباشرة مع ${room.hostName || 'المضيف'}`;
    $('prejoin-sub').textContent = room.entryMode === 'approval'
      ? 'الغرفة بنظام غرفة الانتظار — سيوافق المضيف على دخولك فوراً.'
      : 'اختر اسمك وشخصيتك الرمزية للانضمام المباشر بلا تسجيل.';

    $('prejoin-name-input').value = state.profile.name;
    syncAvatarPreviews();

    $('prejoin-av-toggle-wrap').classList.toggle('hidden', !isCall);
    $('prejoin-mode-audio').classList.add('active');
    $('prejoin-mode-video').classList.remove('active');

    $('prejoin-passcode-wrap').classList.toggle('hidden', !room.hasPasscode);
    $('prejoin-passcode-input').value = '';
    $('prejoin-waiting-box').classList.add('hidden');
    $('prejoin-actions').classList.remove('hidden');
    $('btn-confirm-join').disabled = false;

    showView('prejoin');
  } catch (err) {
    toast(err.message || 'تعذر قراءة بيانات الغرفة.');
  }
}

async function consumeSingleUseTokenAtomically(roomId, token, guestName) {
  if (!token) return true;
  const tokRef = ref(db, `rooms/${roomId}/tokens/${token}`);
  const result = await runTransaction(tokRef, (curr) => {
    if (!curr || curr.used) return; // إلغاء المعاملة إذا استُخدم الرابط
    return { ...curr, used: true, usedAt: Date.now(), usedBy: guestName };
  });
  return Boolean(result.committed);
}

async function confirmGuestJoin() {
  const { roomId, token, roomMeta, withVideo } = state.prejoin;
  if (!roomId || !roomMeta) return;

  const typedName = $('prejoin-name-input').value.trim();
  if (typedName) {
    state.profile.name = typedName;
    $('home-name-input').value = typedName;
    saveProfile();
  }

  // التحقق من الرمز السري الاختياري
  if (roomMeta.hasPasscode) {
    const enteredPass = $('prejoin-passcode-input').value.trim();
    const enteredHash = await sha256Hex(`${roomId}::${enteredPass}`);
    if (enteredHash !== roomMeta.passcodeHash) {
      return toast('الرمز السري للغرفة غير صحيح.');
    }
  }

  $('btn-confirm-join').disabled = true;

  try {
    // إعادة فحص سريع لحالة الغرفة قبل الدخول
    const freshSnap = await get(ref(db, `rooms/${roomId}`));
    const fresh = freshSnap.val();
    if (!fresh || fresh.burned) throw new Error('انتهت هذه الجلسة.');
    if (fresh.locked) throw new Error('أقفل المضيف هذه الغرفة.');
    if (Object.keys(fresh.peers || {}).length >= (fresh.maxSeats || 4)) {
      throw new Error('اكتملت جميع المقاعد في الغرفة.');
    }

    // استهلاك وحرق الرابط المخصص لمرة واحدة ذرياً
    if (fresh.singleUse) {
      const ok = await consumeSingleUseTokenAtomically(roomId, token, getEffectiveName());
      if (!ok) throw new Error('تم استخدام هذا الرابط مسبقاً وانتهت صلاحيته.');
    }

    const myPeerId = generatePeerId();

    // إذا كانت الغرفة بنظام غرفة الانتظار
    if (fresh.entryMode === 'approval') {
      $('prejoin-waiting-box').classList.remove('hidden');
      $('prejoin-actions').classList.add('hidden');

      const knockRef = ref(db, `rooms/${roomId}/knocks/${myPeerId}`);
      state.prejoin.knockRef = knockRef;
      await set(knockRef, {
        peerId: myPeerId,
        name: getEffectiveName(),
        avatarId: state.profile.avatarId,
        status: 'waiting',
        ts: Date.now()
      });
      onDisconnect(knockRef).remove();

      state.prejoin.knockUnsub = onValue(knockRef, async (s) => {
        const val = s.val();
        if (!val) return;
        if (val.status === 'approved') {
          cleanupPrejoinKnock();
          remove(knockRef).catch(() => {});
          await enterActiveRoom({
            mode: fresh.type,
            roomId,
            myPeerId,
            isHost: false,
            roomMeta: fresh,
            withVideo
          });
        } else if (val.status === 'denied') {
          cleanupPrejoinKnock();
          remove(knockRef).catch(() => {});
          toast('لم يوافق المضيف على طلب الدخول.');
          showView('home');
        }
      });
      return;
    }

    await enterActiveRoom({
      mode: fresh.type,
      roomId,
      myPeerId,
      isHost: false,
      roomMeta: fresh,
      withVideo
    });
  } catch (err) {
    toast(err.message || 'تعذر الانضمام للغرفة.');
    $('btn-confirm-join').disabled = false;
  }
}

function cleanupPrejoinKnock() {
  if (state.prejoin.knockUnsub) {
    try { state.prejoin.knockUnsub(); } catch (_) {}
    state.prejoin.knockUnsub = null;
  }
  if (state.prejoin.knockRef) {
    remove(state.prejoin.knockRef).catch(() => {});
    state.prejoin.knockRef = null;
  }
}

/* ---------------------------------------------------------
   9. تشغيل الجلسة النشطة (مكالمة فضائية أو قناة نقل مباشر)
   --------------------------------------------------------- */
async function enterActiveRoom({ mode, roomId, myPeerId, isHost, roomMeta, withVideo = false }) {
  cleanupActiveSession(false);

  state.session = {
    active: true,
    mode,
    roomId,
    myPeerId,
    isHost,
    roomMeta: { ...roomMeta },
    startedAt: Date.now(),
    maxPeersSeen: 1,
    lastQuality: 'ذكي P2P',
    pinnedPeerId: null,
    unreadInCall: 0,
    minimized: false,
    fitContain: false,
    hudTimer: null,
    timerInterval: null,
    knockQueue: [],
    unsubs: []
  };

  // تحديث شريط العنوان بدون كشف التوكن المحترق
  history.replaceState({}, '', `${location.pathname}?room=${encodeURIComponent(roomId)}`);

  const myProfile = {
    name: getEffectiveName(),
    avatarId: state.profile.avatarId,
    isHost
  };

  state.engine = new BarqMeshEngine({
    mode,
    myPeerId,
    myProfile,
    lowBandwidth: state.prefs.lowBw,
    audioContainer: $('remote-audio-container'),
    sendSignal: async (targetPeerId, sig) => {
      await push(ref(db, `signals/${roomId}/${targetPeerId}`), {
        ...sig,
        fromPeerId: myPeerId,
        ts: Date.now()
      });
    },
    onPeersChange: (peers) => handlePeersChanged(peers),
    onSpeakingChange: (peerId, speaking) => handleSpeakingChanged(peerId, speaking),
    onVideoModeChange: (hasAnyVideo, localStream) => handleVideoModeChanged(hasAnyVideo, localStream),
    onDataMessage: (msg) => handleIncomingP2PChat(msg),
    onFileProgress: (info) => upsertTransferItemCard(info),
    onFileReceived: (info) => {
      SoundKit.playDone();
      toast(`تم استلام الملف: ${info.name}`);
    },
    onQualityUpdate: (label) => {
      state.session.lastQuality = label;
      $('call-net-quality-pill').textContent = label;
    },
    onModerationCommand: (cmd) => handleModerationReceived(cmd)
  });

  if (mode === 'call') {
    await state.engine.initLocalMedia({ withAudio: true, withVideo });
    setupCallViewUI(roomId, roomMeta, withVideo);
    showView('call');
  } else {
    await state.engine.initLocalMedia({ withAudio: false, withVideo: false });
    setupTransferViewUI(roomId);
    showView('transfer');
  }

  // قراءة الأعضاء الموجودين حالياً قبل تسجيل أنفسنا للربط بهم (Mesh)
  const existingPeersSnap = await get(ref(db, `rooms/${roomId}/peers`));
  const existingPeers = existingPeersSnap.val() || {};

  // تسجيل حضورنا في الغرفة مع حذف تلقائي عند انقطاع التبويب
  const myPeerRef = ref(db, `rooms/${roomId}/peers/${myPeerId}`);
  await set(myPeerRef, {
    ...myProfile,
    joinedAt: Date.now()
  });
  onDisconnect(myPeerRef).remove();

  // الاستماع لإشارات الربط WebRTC
  const sigRef = ref(db, `signals/${roomId}/${myPeerId}`);
  onDisconnect(sigRef).remove();
  const uSig = onChildAdded(sigRef, async (snap) => {
    const sig = snap.val();
    await remove(snap.ref);
    if (sig && sig.fromPeerId && state.engine) {
      state.engine.handleSignal(sig.fromPeerId, sig).catch((err) => console.warn('[Signal]', err));
    }
  });
  state.session.unsubs.push(uSig);

  // ربط WebRTC مع جميع المشاركين السابقين في الغرفة
  for (const [peerId, meta] of Object.entries(existingPeers)) {
    if (peerId !== myPeerId) {
      state.engine.connectToPeer(peerId, meta).catch(() => {});
    }
  }

  // مراقبة تغيرات الغرفة الحية (القفل، الحرق، الصلاحيات، الروابط لمرة واحدة)
  const uRoom = onValue(ref(db, `rooms/${roomId}`), (snap) => {
    const r = snap.val();
    if (!r || r.burned) {
      if (state.session.active) {
        toast('انتهت الجلسة وتم حرق الرابط للجميع.');
        leaveActiveRoom(false);
      }
      return;
    }
    state.session.roomMeta = r;
    $('call-lock-badge').classList.toggle('hidden', !r.locked);
    $('toggle-lock-room').checked = Boolean(r.locked);
    $('toggle-approval-mode').checked = r.entryMode === 'approval';
    $('toggle-allow-screen').checked = r.allowScreen !== false;

    // تعطيل زر مشاركة الشاشة للضيوف إذا منعها المضيف
    const screenAllowed = state.session.isHost || r.allowScreen !== false;
    $('btn-call-screen').classList.toggle('hidden', !screenAllowed);
    if (!screenAllowed && state.engine?.screenStream) {
      state.engine.stopScreenShare(true);
      toast('أوقف المضيف صلاحية مشاركة الشاشة للضيوف.');
    }

    if (r.singleUse && state.session.isHost) {
      renderSingleUseTokensList(r.tokens || {});
    }
  });
  state.session.unsubs.push(uRoom);

  // مراقبة خروج المشاركين من قاعدة البيانات
  const uPeers = onValue(ref(db, `rooms/${roomId}/peers`), (snap) => {
    const liveIds = new Set(Object.keys(snap.val() || {}));
    if (!state.engine) return;
    for (const pid of Array.from(state.engine.peers.keys())) {
      if (!liveIds.has(pid)) {
        state.engine.removePeer(pid);
        SoundKit.playLeave();
      }
    }
  });
  state.session.unsubs.push(uPeers);

  // إذا كنت المضيف: راقب غرفة الانتظار (Knocks)
  if (isHost) {
    const uKnocks = onValue(ref(db, `rooms/${roomId}/knocks`), (snap) => {
      const knocks = Object.values(snap.val() || {}).filter((k) => k && k.status === 'waiting');
      const prevLen = state.session.knockQueue.length;
      state.session.knockQueue = knocks;
      if (knocks.length > prevLen) SoundKit.playKnock();
      renderNextKnockBanner();
    });
    state.session.unsubs.push(uKnocks);
  }

  SoundKit.playJoin();
  handlePeersChanged(state.engine.getPeersSnapshot());
}

/* ---------------------------------------------------------
   10. واجهة المكالمة الفضائية الدوارة + مسرح الفيديو الاحترافي
   --------------------------------------------------------- */
function setupCallViewUI(roomId, roomMeta, withVideo) {
  $('call-room-title').textContent = roomId;
  $('call-timer').textContent = '00:00';
  $('call-mini-timer').textContent = '00:00';
  $('call-mini-label').textContent = `BarqChat • ${roomId}`;
  $('call-lock-badge').classList.toggle('hidden', !roomMeta.locked);
  $('incall-messages').innerHTML = '';
  $('incall-chat-drawer').classList.add('hidden');
  $('incall-chat-dot').classList.add('hidden');

  $('btn-call-mute').classList.remove('active');
  $('btn-call-mute').innerHTML = '<i data-lucide="mic"></i>';
  $('btn-call-video').classList.toggle('active', withVideo);
  $('btn-call-video').innerHTML = withVideo ? '<i data-lucide="video"></i>' : '<i data-lucide="video-off"></i>';
  $('btn-call-flip').classList.toggle('hidden', !withVideo);
  $('btn-call-screen').classList.remove('sharing');
  $('btn-call-speaker').classList.add('active');
  $('btn-call-speaker').innerHTML = '<i data-lucide="volume-2"></i>';

  clearInterval(state.session.timerInterval);
  state.session.timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - state.session.startedAt) / 1000);
    const str = formatDuration(elapsed);
    $('call-timer').textContent = str;
    $('call-mini-timer').textContent = str;
  }, 1000);
}

function handlePeersChanged(peers) {
  if (!state.session.active) return;

  if (peers.length > state.session.maxPeersSeen) {
    if (state.session.maxPeersSeen >= 1 && peers.length > 1) SoundKit.playJoin();
    state.session.maxPeersSeen = peers.length;
  }

  if (state.session.mode === 'call') {
    const maxSeats = state.session.roomMeta?.maxSeats || 4;
    $('orbit-seat-counter').textContent = `${peers.length} / ${maxSeats} مقاعد`;
    renderOrbitSeats(peers);
    if (state.engine?.hasAnyVideo()) {
      renderVideoGrid(peers);
    }
    renderPeerStatePill(peers);
    if (state.session.isHost) renderHostParticipantsList(peers);
  } else {
    renderTransferPeersStrip(peers);
  }
}

// تحديث توهج المقعد وإطار الفيديو عند الكلام دون إعادة رسم DOM (سلاسة 60fps بلا تقطع)
function handleSpeakingChanged(peerId, speaking) {
  const seatCard = document.querySelector(`[data-seat-id="${peerId}"]`);
  if (seatCard) seatCard.classList.toggle('speaking', speaking);
  const videoTile = document.querySelector(`[data-tile-id="${peerId}"]`);
  if (videoTile) videoTile.classList.toggle('speaking', speaking);
}

// رسم المقاعد الفضائية العائمة الدوارة حول المدار مع دوران عكسي متزامن للأسماء
function renderOrbitSeats(peers) {
  const ring = $('orbit-ring');
  const count = peers.length;
  ring.classList.toggle('solo', count <= 1);
  ring.innerHTML = '';

  peers.forEach((p, idx) => {
    const angle = count <= 1 ? 0 : Math.round((360 / count) * idx - 90);
    const dist = count <= 1 ? '0px' : 'var(--orbit-radius)';

    const node = document.createElement('div');
    node.className = 'orbit-seat-node';
    node.style.setProperty('--seat-angle', `${angle}deg`);
    node.style.setProperty('--seat-dist', dist);

    const upright = document.createElement('div');
    upright.className = 'orbit-seat-upright';

    const card = document.createElement('div');
    card.className = `orbit-seat-card ${p.speaking ? 'speaking' : ''}`;
    card.dataset.seatId = p.id;
    card.style.setProperty('--bob-delay', `${idx * -1.1}s`);

    const avWrap = document.createElement('div');
    avWrap.className = 'seat-avatar-wrap';
    avWrap.innerHTML = `
      <span class="seat-speaking-ring"></span>
      <div class="avatar-svg-box">${getAvatarSvg(p.avatarId)}</div>
      ${p.muted ? '<span class="seat-muted-chip"><i data-lucide="mic-off"></i></span>' : ''}
    `;

    const nameEl = document.createElement('span');
    nameEl.className = 'seat-name';
    nameEl.textContent = p.name;

    const tagEl = document.createElement('span');
    tagEl.className = 'seat-sub-tag';
    tagEl.textContent = p.isMe ? (p.isHost ? 'أنت • المضيف' : 'أنت') : (p.isHost ? 'المضيف' : (p.connected ? 'متصل' : 'يربط...'));

    const wave = document.createElement('div');
    wave.className = 'seat-wave';
    wave.innerHTML = '<i></i><i></i><i></i><i></i>';

    card.append(avWrap, nameEl, tagEl, wave);
    upright.appendChild(card);
    node.appendChild(upright);
    ring.appendChild(node);
  });

  refreshIcons();
}

// التبديل التلقائي بين المدار الفضائي (صوت) ومسرح الفيديو الثابت (عند فتح أي كاميرا)
function handleVideoModeChanged(hasAnyVideo, localStream) {
  if (state.session.mode !== 'call') return;

  const screen = $('view-call');
  const orbitStage = $('orbit-stage');
  const orbitRing = $('orbit-ring');
  const videoStage = $('video-stage');
  const pipWrap = $('local-pip-wrap');
  const localVid = $('local-call-video');
  const fitBtn = $('btn-call-fit-toggle');

  const peers = state.engine ? state.engine.getPeersSnapshot() : [];
  const hasRemotePeers = peers.length > 1;

  screen.classList.toggle('video-mode', hasAnyVideo);
  orbitStage.classList.toggle('hidden', hasAnyVideo);
  orbitRing.classList.toggle('paused', hasAnyVideo);
  videoStage.classList.toggle('hidden', !hasAnyVideo);
  fitBtn.classList.toggle('hidden', !hasAnyVideo);

  // نافذة كاميرتك العائمة القابلة للسحب تظهر متى ما كان هناك مشاركون آخرون وكاميرتك تعمل
  const showLocalPip = Boolean(localStream && hasRemotePeers);
  pipWrap.classList.toggle('hidden', !showLocalPip);
  if (showLocalPip) {
    if (localVid.srcObject !== localStream) {
      localVid.srcObject = localStream;
      localVid.play().catch(() => {});
    }
    const isMirrored = Boolean(state.engine?.videoEnabled && !state.engine?.screenStream && state.engine?.facingMode === 'user');
    localVid.classList.toggle('mirrored', isMirrored);
    $('btn-pip-flip').classList.toggle('hidden', Boolean(state.engine?.screenStream));
  } else {
    localVid.srcObject = null;
  }

  $('btn-call-video').classList.toggle('active', Boolean(state.engine?.videoEnabled));
  $('btn-call-video').innerHTML = state.engine?.videoEnabled ? '<i data-lucide="video"></i>' : '<i data-lucide="video-off"></i>';
  $('btn-call-flip').classList.toggle('hidden', !state.engine?.videoEnabled || Boolean(state.engine?.screenStream));
  $('btn-call-screen').classList.toggle('sharing', Boolean(state.engine?.screenStream));

  if (hasAnyVideo) {
    renderVideoGrid(peers);
    scheduleAutoHideHud();
  } else {
    clearTimeout(state.session.hudTimer);
    screen.classList.remove('hud-hidden');
  }
  refreshIcons();
}

function renderVideoGrid(peers) {
  const grid = $('video-grid');
  // إذا كان هناك مشاركون آخرون وكاميرتك في نافذة PiP العائمة، نعرض المشاركين فقط في الشبكة بملء الشاشة
  const displayPeers = peers.length > 1
    ? peers.filter((p) => !p.isMe)
    : peers;

  grid.className = `video-grid count-${Math.min(4, Math.max(1, displayPeers.length))}`;
  grid.innerHTML = '';

  displayPeers.forEach((p) => {
    const tile = document.createElement('div');
    tile.className = `video-tile ${p.speaking ? 'speaking' : ''} ${state.session.pinnedPeerId === p.id ? 'pinned' : ''}`;
    tile.dataset.tileId = p.id;

    if (p.videoStream) {
      const vid = document.createElement('video');
      vid.autoplay = true;
      vid.playsInline = true;
      if (p.isMe) {
        vid.muted = true;
        if (!state.engine?.screenStream && state.engine?.facingMode === 'user') {
          vid.style.transform = 'scaleX(-1)';
        }
      }
      vid.srcObject = p.videoStream;
      vid.play().catch(() => {});
      tile.appendChild(vid);
    } else {
      const ph = document.createElement('div');
      ph.className = 'video-audio-placeholder';
      ph.innerHTML = `<div class="avatar-svg-box">${getAvatarSvg(p.avatarId)}</div><span class="seat-sub-tag">${p.name}</span>`;
      tile.appendChild(ph);
    }

    const overlay = document.createElement('div');
    overlay.className = 'video-tile-overlay';

    const nameTag = document.createElement('span');
    nameTag.className = 'video-tile-name';
    nameTag.innerHTML = `${p.muted ? '<i data-lucide="mic-off" style="width:13px;height:13px"></i>' : ''}<span>${p.name}</span>`;

    overlay.appendChild(nameTag);

    if (displayPeers.length > 1) {
      const pinBtn = document.createElement('button');
      pinBtn.className = 'video-tile-pin-btn';
      pinBtn.title = 'تثبيت في الواجهة';
      pinBtn.innerHTML = '<i data-lucide="pin"></i>';
      pinBtn.onclick = (e) => {
        e.stopPropagation();
        state.session.pinnedPeerId = state.session.pinnedPeerId === p.id ? null : p.id;
        renderVideoGrid(state.engine.getPeersSnapshot());
      };
      overlay.appendChild(pinBtn);
    }

    tile.appendChild(overlay);
    grid.appendChild(tile);
  });
  refreshIcons();
}

function renderPeerStatePill(peers) {
  const pill = $('call-peer-state-pill');
  const mutedOthers = peers.filter((p) => !p.isMe && p.muted).map((p) => `كتم ${p.name} الصوت`);
  if (mutedOthers.length > 0) {
    pill.textContent = mutedOthers.join(' • ');
    pill.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
  }
}

function scheduleAutoHideHud() {
  clearTimeout(state.session.hudTimer);
  const screen = $('view-call');
  if (!screen.classList.contains('video-mode') || state.session.minimized) return;
  state.session.hudTimer = setTimeout(() => {
    if (screen.classList.contains('video-mode') && !state.session.minimized && $('incall-chat-drawer').classList.contains('hidden')) {
      screen.classList.add('hud-hidden');
    }
  }, 4000);
}

function setupDraggableLocalPip() {
  const pip = $('local-pip-wrap');
  if (!pip) return;
  let dragging = false;
  let ox = 0;
  let oy = 0;

  const snap = () => {
    const r = pip.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = (r.left + r.width / 2 < vw / 2) ? 14 : Math.max(14, vw - r.width - 14);
    const top = (r.top + r.height / 2 < vh / 2) ? 76 : Math.max(76, vh - r.height - 110);
    pip.classList.add('snapping');
    pip.style.left = `${left}px`;
    pip.style.top = `${top}px`;
    setTimeout(() => pip.classList.remove('snapping'), 320);
  };

  pip.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    pip.setPointerCapture(e.pointerId);
    const r = pip.getBoundingClientRect();
    ox = e.clientX - r.left;
    oy = e.clientY - r.top;
    pip.classList.remove('snapping');
    pip.classList.add('dragging');
  });

  pip.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const x = Math.min(Math.max(8, e.clientX - ox), window.innerWidth - pip.offsetWidth - 8);
    const y = Math.min(Math.max(12, e.clientY - oy), window.innerHeight - pip.offsetHeight - 12);
    pip.style.left = `${x}px`;
    pip.style.top = `${y}px`;
  });

  const stop = () => {
    if (!dragging) return;
    dragging = false;
    pip.classList.remove('dragging');
    snap();
  };
  pip.addEventListener('pointerup', stop);
  pip.addEventListener('pointercancel', stop);
}

/* ---------------------------------------------------------
   11. لوحة إدارة المضيف، غرفة الانتظار، والروابط لمرة واحدة
   --------------------------------------------------------- */
function renderNextKnockBanner() {
  const banner = $('host-knock-banner');
  const next = state.session.knockQueue[0];
  if (!next) {
    banner.classList.add('hidden');
    return;
  }
  $('knock-guest-avatar').innerHTML = getAvatarSvg(next.avatarId || 'm1');
  $('knock-guest-name').textContent = next.name || 'ضيف جديد';
  banner.classList.remove('hidden');
}

function openInviteHostModal() {
  const { roomId, isHost, roomMeta } = state.session;
  if (!roomId || !roomMeta) return;

  const isSingleUse = Boolean(roomMeta.singleUse);
  $('invite-modal-title').textContent = isHost ? 'إدارة الجلسة ومشاركة الروابط' : 'مشاركة رابط الجلسة';

  // إظهار الرابط العام (أو إخفاؤه للمضيف إذا فعّل وضع الروابط لمرة واحدة فقط)
  $('standard-link-box').classList.toggle('hidden', isSingleUse);
  if (!isSingleUse) {
    const url = buildRoomShareUrl(roomId);
    $('share-room-url').value = url;
    const qrBox = $('share-qr-box');
    qrBox.innerHTML = '';
    if (window.QRCode) new window.QRCode(qrBox, { text: url, width: 156, height: 156 });
  }

  $('single-use-section').classList.toggle('hidden', !(isHost && isSingleUse));
  if (isHost && isSingleUse) {
    renderSingleUseTokensList(roomMeta.tokens || {});
  }

  $('host-controls-section').classList.toggle('hidden', !isHost);
  if (isHost && state.engine) {
    renderHostParticipantsList(state.engine.getPeersSnapshot());
  }

  openModal('invite-host-modal');
}

function renderSingleUseTokensList(tokensObj) {
  const list = $('single-use-links-list');
  list.innerHTML = '';
  const entries = Object.entries(tokensObj || {}).sort((a, b) => (b[1]?.createdAt || 0) - (a[1]?.createdAt || 0));

  if (entries.length === 0) {
    list.innerHTML = '<small class="muted-xs">اضغط «رابط جديد» لتوليد رابط مخصص لضيف واحد.</small>';
    return;
  }

  entries.forEach(([tok, info]) => {
    const row = document.createElement('div');
    row.className = `token-row ${info.used ? 'used' : ''}`;

    const left = document.createElement('div');
    left.innerHTML = `<span class="token-code">${tok}</span><small style="display:block;color:var(--text-muted)">${info.used ? `استُخدم بواسطة ${info.usedBy || 'ضيف'} واحترق` : 'نشط لمرة واحدة'}</small>`;
    row.appendChild(left);

    if (!info.used) {
      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn-solid-sm';
      copyBtn.innerHTML = '<i data-lucide="copy"></i><span>نسخ</span>';
      copyBtn.onclick = () => {
        const url = buildRoomShareUrl(state.session.roomId, tok);
        navigator.clipboard.writeText(url);
        toast('تم نسخ رابط الضيف لمرة واحدة.');
      };
      row.appendChild(copyBtn);
    }
    list.appendChild(row);
  });
  refreshIcons();
}

function renderHostParticipantsList(peers) {
  const list = $('host-participants-list');
  if (!list) return;
  list.innerHTML = '';

  peers.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'participant-admin-row';

    const info = document.createElement('div');
    info.className = 'participant-admin-info';
    info.innerHTML = `<div class="avatar-svg-box sm">${getAvatarSvg(p.avatarId)}</div><strong>${p.name} ${p.isMe ? '(أنت)' : ''}</strong>`;
    row.appendChild(info);

    if (!p.isMe) {
      const btns = document.createElement('div');
      btns.className = 'participant-admin-btns';

      const muteBtn = document.createElement('button');
      muteBtn.className = 'btn-ghost-sm';
      muteBtn.textContent = 'كتم';
      muteBtn.onclick = () => {
        state.engine.sendModeration(p.id, 'mute');
        toast(`تم إرسال أمر كتم الصوت إلى ${p.name}.`);
      };

      const kickBtn = document.createElement('button');
      kickBtn.className = 'btn-danger-sm';
      kickBtn.textContent = 'إخراج';
      kickBtn.onclick = async () => {
        state.engine.sendModeration(p.id, 'kick');
        await remove(ref(db, `rooms/${state.session.roomId}/peers/${p.id}`)).catch(() => {});
        state.engine.removePeer(p.id);
        toast(`تم إخراج ${p.name} من الجلسة.`);
      };

      btns.append(muteBtn, kickBtn);
      row.appendChild(btns);
    }
    list.appendChild(row);
  });
}

function handleModerationReceived(cmd) {
  if (cmd === 'mute' && state.engine) {
    state.engine.toggleMute(true);
    $('btn-call-mute').classList.add('active');
    $('btn-call-mute').innerHTML = '<i data-lucide="mic-off"></i>';
    refreshIcons();
    toast('قام المضيف بكتم الميكروفون الخاص بك.');
  } else if (cmd === 'kick') {
    toast('قام المضيف بإنهاء مشاركتك في هذه الجلسة.');
    leaveActiveRoom(false);
  }
}

/* ---------------------------------------------------------
   12. غرفة النقل المباشر P2P والمحادثة المؤقتة
   --------------------------------------------------------- */
function setupTransferViewUI(roomId) {
  $('transfer-room-code').textContent = roomId;
  $('transfer-peer-status').textContent = 'بانتظار انضمام الطرف الآخر عبر الرابط...';
  $('transfer-peers-strip').innerHTML = '';
  $('transfers-queue').innerHTML = '';
  $('p2p-messages-list').innerHTML = '<div class="empty-mini">ابدأ بكتابة رسالة أو إرسال ملف فور اتصال الطرف الآخر.</div>';
}

function renderTransferPeersStrip(peers) {
  const strip = $('transfer-peers-strip');
  strip.innerHTML = '';
  peers.forEach((p) => {
    const chip = document.createElement('div');
    chip.className = 'peer-chip';
    chip.innerHTML = `<div class="avatar-svg-box">${getAvatarSvg(p.avatarId)}</div><span>${p.name}${p.isMe ? ' (أنت)' : ''}</span>`;
    strip.appendChild(chip);
  });

  const others = peers.filter((p) => !p.isMe && p.connected);
  $('transfer-peer-status').textContent = others.length > 0
    ? `نفق P2P مباشر نشط مع ${others.map((o) => o.name).join('، ')}`
    : 'بانتظار انضمام الطرف الآخر عبر الرابط...';
}

function upsertTransferItemCard(info) {
  const queue = $('transfers-queue');
  let card = document.querySelector(`[data-transfer-id="${info.fileId}"]`);
  if (!card) {
    card = document.createElement('div');
    card.className = 'transfer-item glass-card';
    card.dataset.transferId = info.fileId;
    queue.prepend(card);
  }

  const dirLabel = info.direction === 'out' ? `إرسال إلى ${info.peerName}` : `استلام من ${info.peerName}`;
  const statusStr = info.done
    ? 'اكتمل النقل المباشر ✓'
    : `${info.percent}% • ${formatSpeed(info.speed)}`;

  card.innerHTML = `
    <div class="transfer-item-top">
      <strong>${info.name}</strong>
      <span class="mono-badge">${formatFileSize(info.size)}</span>
    </div>
    <div class="transfer-progress-bar">
      <div class="transfer-progress-fill" style="width:${info.percent}%"></div>
    </div>
    <div class="transfer-meta">
      <span>${dirLabel}</span>
      <span>${statusStr}</span>
    </div>
  `;

  if (info.done && info.url && info.direction === 'in') {
    const a = document.createElement('a');
    a.className = 'transfer-dl-btn';
    a.href = info.url;
    a.download = info.name;
    a.innerHTML = '<i data-lucide="download"></i><span>حفظ الملف على جهازك</span>';
    card.appendChild(a);
    refreshIcons();
  }
}

async function handleSelectedTransferFiles(fileList, forceCompress = false) {
  if (!fileList || fileList.length === 0 || !state.engine) return;
  const shouldCompress = forceCompress || Boolean($('transfer-compress-toggle').checked);

  for (const rawFile of Array.from(fileList)) {
    try {
      const fileToSend = (shouldCompress && rawFile.type.startsWith('image/'))
        ? await compressImageWebP(rawFile)
        : rawFile;
      await state.engine.sendFileToAllPeers(fileToSend);
      SoundKit.playDone();
    } catch (err) {
      toast(err.message || `تعذر إرسال الملف ${rawFile.name}`);
    }
  }
}

function handleIncomingP2PChat(msg) {
  SoundKit.playMsg();
  if (state.session.mode === 'transfer') {
    appendP2PMessage($('p2p-messages-list'), msg.senderName, msg.text, false, 'p2p-msg');
  } else {
    appendP2PMessage($('incall-messages'), msg.senderName, msg.text, false, 'incall-msg');
    if ($('incall-chat-drawer').classList.contains('hidden')) {
      state.session.unreadInCall++;
      const dot = $('incall-chat-dot');
      dot.textContent = String(state.session.unreadInCall);
      dot.classList.remove('hidden');
    }
  }
}

function appendP2PMessage(container, sender, text, isMine, cls) {
  const empty = container.querySelector('.empty-mini');
  if (empty) empty.remove();

  const div = document.createElement('div');
  div.className = `${cls} ${isMine ? 'mine' : ''}`;
  const small = document.createElement('small');
  small.textContent = isMine ? 'أنت' : sender;
  const body = document.createElement('div');
  body.textContent = text;
  div.append(small, body);
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

/* ---------------------------------------------------------
   13. إنهاء الجلسة، حرق الرابط، وتقييم ما بعد المكالمة
   --------------------------------------------------------- */
function cleanupActiveSession(notifyPeers = true) {
  clearTimeout(state.session.hudTimer);
  clearInterval(state.session.timerInterval);
  state.session.unsubs.forEach((u) => { try { u(); } catch (_) {} });
  state.session.unsubs = [];

  if (state.session.roomId && state.session.myPeerId) {
    remove(ref(db, `rooms/${state.session.roomId}/peers/${state.session.myPeerId}`)).catch(() => {});
    remove(ref(db, `signals/${state.session.roomId}/${state.session.myPeerId}`)).catch(() => {});
  }

  if (state.engine) {
    state.engine.destroy(notifyPeers);
    state.engine = null;
  }

  $('call-mini-pill').classList.add('hidden');
  $('host-knock-banner').classList.add('hidden');
  $('local-pip-wrap').classList.add('hidden');
  $('local-call-video').srcObject = null;
  $('view-call').classList.remove('video-mode', 'hud-hidden', 'fit-contain');
  closeModal('invite-host-modal');

  state.session.active = false;
  state.session.minimized = false;
}

function leaveActiveRoom(showRatingIfCall = true) {
  const wasCall = state.session.mode === 'call';
  const durationSec = state.session.startedAt ? Math.floor((Date.now() - state.session.startedAt) / 1000) : 0;
  const ratingMeta = {
    mode: state.session.mode,
    durationSec,
    maxPeers: state.session.maxPeersSeen,
    quality: state.session.lastQuality
  };

  cleanupActiveSession(true);
  history.replaceState({}, '', location.pathname);
  showView('home');

  if (showRatingIfCall && wasCall && durationSec >= 3) {
    openRatingModal(ratingMeta);
  }
}

async function burnCurrentRoomForAll() {
  const roomId = state.session.roomId;
  if (!roomId) return;
  try {
    await update(ref(db, `rooms/${roomId}`), { burned: true });
    setTimeout(() => {
      remove(ref(db, `rooms/${roomId}`)).catch(() => {});
      remove(ref(db, `signals/${roomId}`)).catch(() => {});
    }, 1500);
  } catch (_) {}
  toast('تم حرق الرابط وإنهاء الجلسة للجميع.');
  leaveActiveRoom(true);
}

function openRatingModal(meta) {
  state.rating = { stars: 5, tags: new Set(), meta };
  $('rating-comment').value = '';
  document.querySelectorAll('#rating-tags .r-tag').forEach((b) => b.classList.remove('active'));
  updateStarsUI(5);
  openModal('rating-modal');
}

function updateStarsUI(count) {
  state.rating.stars = count;
  document.querySelectorAll('#rating-stars .star-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.star) <= count);
  });
}

async function submitPostCallRating() {
  try {
    await ensureFirebase();
    await push(ref(db, 'ratings'), {
      stars: state.rating.stars,
      tags: Array.from(state.rating.tags),
      comment: $('rating-comment').value.trim(),
      durationSec: state.rating.meta?.durationSec || 0,
      maxPeers: state.rating.meta?.maxPeers || 1,
      quality: state.rating.meta?.quality || '',
      domain: location.host,
      ts: Date.now()
    });
    closeModal('rating-modal');
    toast('شكراً لك! تم إرسال تقييمك لتحسين BarqChat.');
  } catch (_) {
    closeModal('rating-modal');
  }
}

/* ---------------------------------------------------------
   14. فتح النوافذ القانونية والدليل التفاعلي
   --------------------------------------------------------- */
function openLegalModal(tab = 'about') {
  document.querySelectorAll('.legal-tabs .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.legal === tab);
  });
  ['about', 'privacy', 'terms', 'safety'].forEach((k) => {
    $(`legal-pane-${k}`).classList.toggle('hidden', k !== tab);
  });
  openModal('legal-modal');
}

/* ---------------------------------------------------------
   15. ربط جميع الأحداث في الواجهة
   --------------------------------------------------------- */
function bindAllEvents() {
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  // إغلاق النوافذ بالضغط على الخلفية
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg && bg.id !== 'ad-gate-modal') bg.classList.add('hidden');
    });
  });

  // المظهر والأمان الاختياري والتنبيه الإداري
  $('btn-theme-toggle').onclick = () => {
    const curr = document.documentElement.getAttribute('data-theme') || 'dark';
    applyTheme(curr === 'dark' ? 'light' : 'dark');
  };
  $('btn-close-broadcast').onclick = () => $('admin-broadcast-bar').classList.add('hidden');
  $('btn-open-security-prefs').onclick = () => openModal('security-prefs-modal');
  $('btn-open-guide').onclick = () => openModal('guide-drawer');
  $('btn-footer-guide').onclick = () => openModal('guide-drawer');

  $('btn-open-about').onclick = () => openLegalModal('about');
  $('btn-open-privacy').onclick = () => openLegalModal('privacy');
  $('btn-open-terms').onclick = () => openLegalModal('terms');
  $('btn-open-safety').onclick = () => openLegalModal('safety');
  document.querySelectorAll('.legal-tabs .seg-btn').forEach((b) => {
    b.onclick = () => openLegalModal(b.dataset.legal);
  });

  // حفظ تفضيلات الأمان الاختيارية
  $('pref-screen-blur').onchange = (e) => {
    state.prefs.screenBlur = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
  };
  $('pref-low-bw').onchange = (e) => {
    state.prefs.lowBw = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
    if (state.engine) state.engine.lowBandwidth = state.prefs.lowBw;
  };
  $('pref-sounds').onchange = (e) => {
    state.prefs.sounds = e.target.checked;
    SoundKit.enabled = e.target.checked;
    saveJSON(STORE.PREFS, state.prefs);
  };

  // حجب الشاشة الاختياري عند مغادرة التبويب
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.prefs.screenBlur && !(state.engine && state.engine.hasLocalVideo())) {
      $('privacy-curtain').classList.remove('hidden');
    }
  });
  $('btn-unlock-curtain').onclick = () => $('privacy-curtain').classList.add('hidden');

  // الهوية المؤقتة ومنتقي الشخصيات (ذكور/إناث)
  $('home-name-input').addEventListener('input', (e) => {
    state.profile.name = e.target.value;
    $('prejoin-name-input').value = e.target.value;
    saveProfile();
  });
  const openAvatar = () => {
    renderAvatarPicker(state.profile.avatarId.startsWith('f') ? 'female' : 'male');
    openModal('avatar-modal');
  };
  $('btn-open-avatar-picker').onclick = openAvatar;
  $('btn-choose-avatar-text').onclick = openAvatar;
  $('btn-prejoin-avatar').onclick = openAvatar;
  $('av-tab-male').onclick = () => renderAvatarPicker('male');
  $('av-tab-female').onclick = () => renderAvatarPicker('female');

  // البابان الرئيسيان والانضمام السريع
  $('btn-open-create-call').onclick = () => openModal('create-call-modal');
  $('btn-open-create-transfer').onclick = () => createNewRoom('transfer');

  document.querySelectorAll('#setup-max-seats .seg-btn').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#setup-max-seats .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
      state.setup.maxSeats = Number(b.dataset.val);
    };
  });
  document.querySelectorAll('#setup-entry-mode .seg-btn').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#setup-entry-mode .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
      state.setup.entryMode = b.dataset.val;
    };
  });
  $('btn-launch-call').onclick = () => createNewRoom('call');

  const triggerQuickJoin = () => {
    const parsed = parseRoomInput($('home-join-input').value);
    if (!parsed) return toast('الصق رابط دعوة أو رمز غرفة صحيحاً.');
    $('home-join-input').value = '';
    inspectAndOpenPrejoin(parsed.roomId, parsed.token);
  };
  $('btn-home-join').onclick = triggerQuickJoin;
  $('home-join-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') triggerQuickJoin(); });

  // شاشة ما قبل الانضمام للضيف
  $('prejoin-mode-audio').onclick = () => {
    state.prejoin.withVideo = false;
    $('prejoin-mode-audio').classList.add('active');
    $('prejoin-mode-video').classList.remove('active');
  };
  $('prejoin-mode-video').onclick = () => {
    state.prejoin.withVideo = true;
    $('prejoin-mode-video').classList.add('active');
    $('prejoin-mode-audio').classList.remove('active');
  };
  $('btn-cancel-prejoin').onclick = () => {
    cleanupPrejoinKnock();
    history.replaceState({}, '', location.pathname);
    showView('home');
  };
  $('btn-confirm-join').onclick = confirmGuestJoin;

  // غرفة الانتظار (قبول أو رفض من المضيف)
  $('btn-approve-knock').onclick = async () => {
    const next = state.session.knockQueue[0];
    if (!next) return;
    await update(ref(db, `rooms/${state.session.roomId}/knocks/${next.peerId}`), { status: 'approved' }).catch(() => {});
    $('host-knock-banner').classList.add('hidden');
  };
  $('btn-deny-knock').onclick = async () => {
    const next = state.session.knockQueue[0];
    if (!next) return;
    await update(ref(db, `rooms/${state.session.roomId}/knocks/${next.peerId}`), { status: 'denied' }).catch(() => {});
    $('host-knock-banner').classList.add('hidden');
  };

  // أزرار المكالمة الفضائية والمرئية
  $('video-stage').onclick = () => {
    const screen = $('view-call');
    if (!screen.classList.contains('video-mode')) return;
    if (screen.classList.contains('hud-hidden')) {
      screen.classList.remove('hud-hidden');
      scheduleAutoHideHud();
    } else {
      clearTimeout(state.session.hudTimer);
      screen.classList.add('hud-hidden');
    }
  };
  $('call-controls-dock').addEventListener('click', () => scheduleAutoHideHud());

  $('btn-call-minimize').onclick = () => {
    state.session.minimized = true;
    $('view-call').classList.add('hidden');
    $('call-mini-pill').classList.remove('hidden');
    document.body.classList.remove('lock-scroll');
    $('main-header').classList.remove('hidden');
    $('view-home').classList.remove('hidden');
  };
  $('btn-call-expand').onclick = () => {
    state.session.minimized = false;
    $('call-mini-pill').classList.add('hidden');
    showView('call');
    scheduleAutoHideHud();
  };
  $('btn-call-mini-hangup').onclick = () => leaveActiveRoom(true);

  $('btn-call-fit-toggle').onclick = () => {
    state.session.fitContain = !state.session.fitContain;
    $('view-call').classList.toggle('fit-contain', state.session.fitContain);
    $('btn-call-fit-toggle').innerHTML = state.session.fitContain
      ? '<i data-lucide="shrink"></i>'
      : '<i data-lucide="maximize-2"></i>';
    refreshIcons();
    toast(state.session.fitContain ? 'عرض الإطار الكامل للفيديو' : 'ملء الشاشة بالكامل', 1800);
  };

  $('btn-call-host-panel').onclick = openInviteHostModal;
  $('btn-call-invite').onclick = openInviteHostModal;

  $('btn-call-mute').onclick = () => {
    if (!state.engine) return;
    const muted = state.engine.toggleMute();
    $('btn-call-mute').classList.toggle('active', muted);
    $('btn-call-mute').innerHTML = muted ? '<i data-lucide="mic-off"></i>' : '<i data-lucide="mic"></i>';
    refreshIcons();
  };

  $('btn-call-video').onclick = async () => {
    if (!state.engine) return;
    try {
      await state.engine.toggleVideo();
    } catch (_) {
      toast('تعذر تشغيل الكاميرا — تأكد من السماح بصلاحية الكاميرا.');
    }
  };

  const doFlip = () => state.engine?.flipCamera().catch(() => {});
  $('btn-call-flip').onclick = doFlip;
  $('btn-pip-flip').onclick = (e) => { e.stopPropagation(); doFlip(); };

  $('btn-call-screen').onclick = async () => {
    if (!state.engine) return;
    try {
      const sharing = await state.engine.toggleScreenShare();
      toast(sharing ? 'بدأت مشاركة الشاشة مباشرة.' : 'تم إيقاف مشاركة الشاشة.');
    } catch (err) {
      if (err.name !== 'NotAllowedError') toast(err.message || 'تعذر مشاركة الشاشة.');
    }
  };

  $('btn-call-speaker').onclick = () => {
    if (!state.engine) return;
    const spk = state.engine.toggleSpeaker();
    $('btn-call-speaker').classList.toggle('active', spk);
    $('btn-call-speaker').innerHTML = spk ? '<i data-lucide="volume-2"></i>' : '<i data-lucide="volume-1"></i>';
    refreshIcons();
  };

  $('btn-call-leave').onclick = () => leaveActiveRoom(true);

  // درج المحادثة السريعة داخل المكالمة
  $('btn-call-chat-drawer').onclick = () => {
    const drawer = $('incall-chat-drawer');
    const opening = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !opening);
    if (opening) {
      state.session.unreadInCall = 0;
      $('incall-chat-dot').classList.add('hidden');
      $('incall-msg-input').focus();
    }
  };
  $('btn-close-incall-chat').onclick = () => $('incall-chat-drawer').classList.add('hidden');
  const sendInCallMsg = () => {
    const inp = $('incall-msg-input');
    const text = inp.value.trim();
    if (!text || !state.engine) return;
    inp.value = '';
    state.engine.sendChatMessage(text);
    appendP2PMessage($('incall-messages'), 'أنت', text, true, 'incall-msg');
    SoundKit.playMsg();
  };
  $('btn-incall-send').onclick = sendInCallMsg;
  $('incall-msg-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendInCallMsg(); });

  // نافذة الإدارة والدعوة والروابط لمرة واحدة
  $('btn-copy-room-url').onclick = () => {
    navigator.clipboard.writeText($('share-room-url').value);
    toast('تم نسخ رابط الجلسة.');
  };
  $('btn-native-share-url').onclick = () => {
    const url = $('share-room-url').value;
    if (navigator.share) navigator.share({ title: 'دعوة BarqChat', url }).catch(() => {});
    else { navigator.clipboard.writeText(url); toast('تم نسخ رابط الجلسة.'); }
  };

  $('btn-gen-single-link').onclick = async () => {
    if (!state.session.isHost || !state.session.roomId) return;
    const tok = generateToken();
    await set(ref(db, `rooms/${state.session.roomId}/tokens/${tok}`), { used: false, createdAt: Date.now() });
    const url = buildRoomShareUrl(state.session.roomId, tok);
    navigator.clipboard.writeText(url).catch(() => {});
    toast('تم توليد ونسخ رابط جديد مخصص لمرة واحدة.');
  };

  $('toggle-lock-room').onchange = (e) => {
    if (state.session.isHost && state.session.roomId) {
      update(ref(db, `rooms/${state.session.roomId}`), { locked: e.target.checked });
      toast(e.target.checked ? 'تم قفل الغرفة أمام أي دخول جديد.' : 'تم فتح الغرفة مجدداً.');
    }
  };
  $('toggle-approval-mode').onchange = (e) => {
    if (state.session.isHost && state.session.roomId) {
      update(ref(db, `rooms/${state.session.roomId}`), { entryMode: e.target.checked ? 'approval' : 'auto' });
    }
  };
  $('toggle-allow-screen').onchange = (e) => {
    if (state.session.isHost && state.session.roomId) {
      update(ref(db, `rooms/${state.session.roomId}`), { allowScreen: e.target.checked });
    }
  };
  $('btn-burn-room-all').onclick = burnCurrentRoomForAll;

  // غرفة النقل المباشر P2P
  $('btn-transfer-back').onclick = () => leaveActiveRoom(false);
  $('btn-transfer-invite').onclick = openInviteHostModal;
  $('btn-transfer-burn').onclick = burnCurrentRoomForAll;

  $('btn-pick-files').onclick = () => $('transfer-file-input').click();
  $('btn-pick-image').onclick = () => $('transfer-image-input').click();
  $('transfer-file-input').onchange = (e) => { handleSelectedTransferFiles(e.target.files, false); e.target.value = ''; };
  $('transfer-image-input').onchange = (e) => { handleSelectedTransferFiles(e.target.files, true); e.target.value = ''; };

  const dz = $('transfer-dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drag-over');
    handleSelectedTransferFiles(e.dataTransfer.files, false);
  });

  const sendTransferChat = () => {
    const inp = $('p2p-msg-input');
    const text = inp.value.trim();
    if (!text || !state.engine) return;
    inp.value = '';
    state.engine.sendChatMessage(text);
    appendP2PMessage($('p2p-messages-list'), 'أنت', text, true, 'p2p-msg');
    SoundKit.playMsg();
  };
  $('btn-p2p-send').onclick = sendTransferChat;
  $('p2p-msg-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendTransferChat(); });

  // تقييم ما بعد المكالمة
  document.querySelectorAll('#rating-stars .star-btn').forEach((btn) => {
    btn.onclick = () => updateStarsUI(Number(btn.dataset.star));
  });
  document.querySelectorAll('#rating-tags .r-tag').forEach((btn) => {
    btn.onclick = () => {
      const t = btn.dataset.tag;
      if (state.rating.tags.has(t)) state.rating.tags.delete(t);
      else state.rating.tags.add(t);
      btn.classList.toggle('active', state.rating.tags.has(t));
    };
  });
  $('btn-submit-rating').onclick = submitPostCallRating;
  $('btn-skip-rating').onclick = () => closeModal('rating-modal');
  $('btn-rating-later').onclick = () => closeModal('rating-modal');

  // تثبيت PWA
  $('btn-pwa-install').onclick = async () => {
    if (!state.deferredPwaPrompt) return;
    state.deferredPwaPrompt.prompt();
    const res = await state.deferredPwaPrompt.userChoice;
    state.deferredPwaPrompt = null;
    if (res.outcome === 'accepted') $('btn-pwa-install').classList.add('hidden');
  };
}

/* ---------------------------------------------------------
   16. نقطة الانطلاق الفورية (0ms Boot)
   --------------------------------------------------------- */
async function bootstrap() {
  applyTheme(localStorage.getItem(STORE.THEME) || 'dark');
  loadLocalProfileAndPrefs();
  setupDraggableLocalPip();
  bindAllEvents();
  refreshIcons();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPwaPrompt = e;
    $('btn-pwa-install').classList.remove('hidden');
  });

  await initBackendServices();

  // التقاط روابط الدعوة المباشرة تلقائياً (?room=...&token=...)
  const params = new URLSearchParams(location.search);
  const roomParam = params.get('room');
  const tokenParam = params.get('token');
  if (roomParam) {
    inspectAndOpenPrejoin(roomParam.trim().toUpperCase(), tokenParam ? tokenParam.trim() : null);
  } else {
    showView('home');
  }
}

bootstrap();
