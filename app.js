/* =========================================================
   BarqChat v8 — التطبيق التفاعلي النظيف للمكالمات فقط (app.js)
   Instant 0ms Link Pre-Join + Pre-Warmed Firebase Auth
   Zero-Gravity Floating Seats + Mixed Camera/Audio Video Stage
   Single-Use Links + Waiting Room + Post-Call Ratings + Hidden Ads
   ========================================================= */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getDatabase, ref, set, get, push, update, remove,
  onValue, onChildAdded, onDisconnect, runTransaction
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';

import {
  AVATAR_CATALOG, getAvatarSvg,
  generateRoomCode, generatePeerId, generateToken, sha256Hex, formatDuration,
  SoundKit, ZeroGravityArena, BarqMeshEngine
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
   2. مفاتيح التخزين المحلي وحالة التطبيق
   --------------------------------------------------------- */
const STORE = {
  PROFILE: 'barq_v8_profile',
  PREFS: 'barq_v8_prefs',
  THEME: 'barq_v8_theme'
};

const state = {
  fbAuthPromise: null,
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
    mirrorDomains: [],
    ads: {
      enabled: false,
      bannerEnabled: false,
      bannerHtml: '',
      gateCallEnabled: false,
      gateHtml: '',
      gateDurationSec: 5
    }
  },
  setup: {
    maxSeats: 4,
    entryMode: 'auto'
  },
  session: {
    active: false,
    roomId: null,
    myPeerId: null,
    isHost: false,
    roomMeta: null,
    startedAt: 0,
    maxPeersSeen: 1,
    lastQuality: 'مباشر P2P',
    pinnedPeerId: null,
    unreadInCall: 0,
    minimized: false,
    fitContain: false,
    hudTimer: null,
    timerInterval: null,
    knockQueue: [],
    unsubs: []
  },
  prejoin: {
    roomId: null,
    token: null,
    roomMeta: null,
    withVideo: false,
    ready: false,
    knockRef: null,
    knockUnsub: null
  },
  rating: {
    stars: 5,
    tags: new Set(),
    meta: null
  },
  avatarTab: 'male',
  deferredPwaPrompt: null,
  engine: null,
  floatArena: null
};

const $ = (id) => document.getElementById(id);

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

/* ---------------------------------------------------------
   3. الأدوات المساعدة (إشعارات، نوافذ، تخزين، مهلة زمنية)
   --------------------------------------------------------- */
function toast(message, duration = 3500) {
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

function withTimeout(promise, ms = 8000, timeoutMsg = 'انتهت مهلة الاتصال — تحقق من جودة الإنترنت وحاول مجدداً.') {
  let timer = null;
  const t = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMsg)), ms);
  });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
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
  if (meta) meta.setAttribute('content', t === 'light' ? '#f4f4f6' : '#09090b');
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
  if (savedPrefs) state.prefs = { ...state.prefs, ...savedPrefs };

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
  if (state.profile.avatarId.startsWith('f')) return 'ضيفة بارق';
  return 'ضيف بارق';
}

/* ---------------------------------------------------------
   4. الربط الاستباقي الخاطف مع Firebase + تسجيل الدومين + الإعلانات المخفية
   --------------------------------------------------------- */
function ensureFirebase() {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  if (!state.fbAuthPromise) {
    state.fbAuthPromise = signInAnonymously(auth)
      .then((res) => res.user)
      .catch((err) => {
        state.fbAuthPromise = null;
        throw err;
      });
  }
  return state.fbAuthPromise;
}

async function initBackendServices() {
  try {
    await ensureFirebase();

    // تسجيل الدومين الحالي تلقائياً للوحة التحكم (لتوليد sitemap.xml بضغطة زر)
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

    // قراءة إعدادات لوحة التحكم (التنبيهات، النطاقات البديلة، الإعلانات المخفية افتراضياً)
    onValue(ref(db, 'config'), (snap) => {
      const cfg = snap.val() || {};

      if (cfg.broadcast && cfg.broadcast.active && cfg.broadcast.text) {
        $('admin-broadcast-text').textContent = cfg.broadcast.text;
        $('admin-broadcast-bar').classList.remove('hidden');
      } else {
        $('admin-broadcast-bar').classList.add('hidden');
      }

      const mirrors = Array.isArray(cfg.mirrorDomains)
        ? cfg.mirrorDomains
        : Object.values(cfg.mirrorDomains || {});
      state.config.mirrorDomains = mirrors.filter((m) => typeof m === 'string' && m.trim());
      renderMirrorDomains();

      const ads = cfg.ads || {};
      state.config.ads = {
        enabled: Boolean(ads.enabled),
        bannerEnabled: Boolean(ads.enabled && ads.bannerEnabled),
        bannerHtml: String(ads.bannerHtml || ''),
        gateCallEnabled: Boolean(ads.enabled && ads.gateCallEnabled),
        gateHtml: String(ads.gateHtml || ''),
        gateDurationSec: Math.max(2, Math.min(15, Number(ads.gateDurationSec || 5)))
      };
      applyAdBannerUI();
    });
  } catch (err) {
    console.warn('[BarqChat Backend]', err);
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

function passAdGateIfEnabled() {
  const ads = state.config.ads;
  if (!(ads.enabled && ads.gateCallEnabled)) return Promise.resolve(true);

  return new Promise((resolve) => {
    $('ad-gate-title').textContent = 'شاهد إعلاناً قصيراً لإنشاء المكالمة';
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
        lbl.textContent = 'متابعة لإنشاء المكالمة';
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
   5. منتقي الشخصيات الملونة (ذكور / إناث / حيوانات لطيفة)
   --------------------------------------------------------- */
function renderAvatarPicker(tab = 'male') {
  state.avatarTab = tab;
  $('av-tab-male').classList.toggle('active', tab === 'male');
  $('av-tab-female').classList.toggle('active', tab === 'female');
  $('av-tab-animals').classList.toggle('active', tab === 'animals');

  const grid = $('avatar-grid');
  grid.innerHTML = '';
  const items = AVATAR_CATALOG[tab] || AVATAR_CATALOG.male;

  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `avatar-choice ${state.profile.avatarId === item.id ? 'selected' : ''}`;
    btn.innerHTML = `<div class="avatar-svg-box">${item.svg}</div><span>${item.label}</span>`;
    btn.onclick = () => {
      state.profile.avatarId = item.id;
      saveProfile();
      syncAvatarPreviews();
      SoundKit.haptic(10);
      closeModal('avatar-modal');
    };
    grid.appendChild(btn);
  });
}

/* ---------------------------------------------------------
   6. التنقل بين الشاشات وبناء وقراءة روابط الدعوة
   --------------------------------------------------------- */
function showView(viewName) {
  const isHome = viewName === 'home';
  $('main-header').classList.toggle('hidden', !isHome);
  $('view-home').classList.toggle('hidden', !isHome);
  $('view-prejoin').classList.toggle('hidden', viewName !== 'prejoin');
  $('view-call').classList.toggle('hidden', viewName !== 'call');
  document.body.classList.toggle('lock-scroll', viewName === 'call');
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
   7. إنشاء مكالمة جديدة (صلاحيات المضيف الكاملة)
   --------------------------------------------------------- */
async function createNewCall() {
  const passed = await passAdGateIfEnabled();
  if (!passed) return;

  const launchBtn = $('btn-launch-call');
  launchBtn.disabled = true;

  try {
    await withTimeout(ensureFirebase(), 8000);
    const roomId = generateRoomCode();
    const myPeerId = generatePeerId();
    const now = Date.now();

    const maxSeats = state.setup.maxSeats;
    const entryMode = state.setup.entryMode;
    const singleUse = Boolean($('setup-single-use').checked);
    const startVideo = Boolean($('setup-start-video').checked);
    const rawPass = $('setup-passcode').value.trim();
    const passcodeHash = rawPass ? await sha256Hex(`${roomId}::${rawPass}`) : '';

    const initialTokens = {};
    if (singleUse) {
      initialTokens[generateToken()] = { used: false, createdAt: now };
    }

    const roomData = {
      type: 'call',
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

    await withTimeout(set(ref(db, `rooms/${roomId}`), roomData), 8000);
    closeModal('create-call-modal');

    await enterActiveCall({
      roomId,
      myPeerId,
      isHost: true,
      roomMeta: roomData,
      withVideo: startVideo
    });

    openInviteHostModal();
  } catch (err) {
    toast(err.message || 'تعذر إنشاء المكالمة — تأكد من الإنترنت وصلاحية الميكروفون.');
  } finally {
    launchBtn.disabled = false;
  }
}

/* ---------------------------------------------------------
   8. شاشة الانضمام الفورية (0ms + شريط حالة حي + مهلة ذكية وإعادة محاولة)
   --------------------------------------------------------- */
function setPrejoinStatus(kind, text) {
  const bar = $('prejoin-status-bar');
  bar.className = `prejoin-status ${kind}`; // 'loading' | 'ready' | 'error'
  $('prejoin-status-text').textContent = text;
}

async function openInstantPrejoin(roomId, token = null) {
  cleanupPrejoinKnock();

  state.prejoin = {
    roomId,
    token,
    roomMeta: null,
    withVideo: false,
    ready: false,
    knockRef: null,
    knockUnsub: null
  };

  // فتح شاشة الانضمام فوراً في 0ms قبل انتظار الخادم حتى لا يشعر المستخدم بأي تجمد
  $('prejoin-room-code').textContent = roomId;
  $('prejoin-title').textContent = 'الاستعداد للانضمام للمكالمة';
  $('prejoin-sub').textContent = 'يمكنك تعديل اسمك وشخصيتك بينما نتحقق من الرابط في الخلفية.';
  $('prejoin-name-input').value = state.profile.name;
  syncAvatarPreviews();

  $('prejoin-mode-audio').classList.add('active');
  $('prejoin-mode-video').classList.remove('active');
  $('prejoin-passcode-wrap').classList.add('hidden');
  $('prejoin-passcode-input').value = '';
  $('prejoin-waiting-box').classList.add('hidden');
  $('prejoin-actions').classList.remove('hidden');
  $('btn-prejoin-retry').classList.add('hidden');

  $('btn-confirm-join').disabled = true;
  $('btn-confirm-join-label').textContent = 'جاري الفحص...';
  setPrejoinStatus('loading', 'جاري التحقق من الرابط وتأمين القناة...');

  showView('prejoin');

  // فحص الغرفة بالتوازي مع مهلة ذكية 8 ثوانٍ
  try {
    await withTimeout(ensureFirebase(), 8000, 'تعذر الاتصال بالخادم — تحقق من الإنترنت ثم اضغط إعادة المحاولة.');
    const snap = await withTimeout(get(ref(db, `rooms/${roomId}`)), 8000, 'استغرق فحص الرابط وقتاً طويلاً — جرّب إعادة المحاولة.');
    const room = snap.val();

    if (!room || room.burned) {
      setPrejoinStatus('error', 'هذا الرابط منتهي الصلاحية أو تم حرقه من قِبل المضيف.');
      $('prejoin-title').textContent = 'المكالمة غير متاحة';
      $('btn-confirm-join-label').textContent = 'الرابط منتهٍ';
      toast('هذا الرابط انتهت صلاحيته أو غير موجود.');
      return;
    }

    if (room.locked) {
      setPrejoinStatus('error', 'قام المضيف بقفل الغرفة — لا يمكن دخول مشاركين جدد حالياً.');
      $('prejoin-title').textContent = 'الغرفة مقفلة';
      $('btn-confirm-join-label').textContent = 'مقفلة';
      return;
    }

    const currentPeers = Object.keys(room.peers || {}).length;
    if (currentPeers >= (room.maxSeats || 4)) {
      setPrejoinStatus('error', `اكتمل عدد المقاعد (${room.maxSeats || 4}) في هذه المكالمة.`);
      $('prejoin-title').textContent = 'الغرفة ممتلئة';
      $('btn-confirm-join-label').textContent = 'ممتلئة';
      return;
    }

    if (room.singleUse) {
      if (!token) {
        setPrejoinStatus('error', 'هذه المكالمة تتطلب رابط دعوة خاصاً لمرة واحدة من المضيف.');
        $('btn-confirm-join-label').textContent = 'رابط غير صالح';
        return;
      }
      const tokSnap = await withTimeout(get(ref(db, `rooms/${roomId}/tokens/${token}`)), 6000);
      if (!tokSnap.exists() || tokSnap.val().used) {
        setPrejoinStatus('error', 'هذا الرابط المخصص لمرة واحدة استُخدم مسبقاً واحترق.');
        $('btn-confirm-join-label').textContent = 'رابط مستخدم';
        return;
      }
    }

    // الرابط سليم 100% — تفعيل الدخول فوراً
    state.prejoin.roomMeta = room;
    state.prejoin.ready = true;

    setPrejoinStatus('ready', `الرابط نشط (${currentPeers}/${room.maxSeats || 4} مقاعد) — جاهز للدخول المباشر ✓`);
    $('prejoin-title').textContent = `دعوة من ${room.hostName || 'المضيف'}`;
    $('prejoin-sub').textContent = room.entryMode === 'approval'
      ? 'الغرفة بنظام غرفة الانتظار — سيوافق المضيف على دخولك فوراً.'
      : 'اضغط «انضمام الآن» للاتصال المباشر بالصوت أو الفيديو.';

    $('prejoin-passcode-wrap').classList.toggle('hidden', !room.hasPasscode);
    $('btn-confirm-join').disabled = false;
    $('btn-confirm-join-label').textContent = 'انضمام الآن';
  } catch (err) {
    setPrejoinStatus('error', err.message || 'تعذر التحقق من الرابط — تحقق من الإنترنت.');
    $('btn-confirm-join-label').textContent = 'تعذر الاتصال';
    $('btn-prejoin-retry').classList.remove('hidden');
    toast(err.message || 'تعذر الاتصال بالخادم.');
  }
}

async function consumeSingleUseTokenAtomically(roomId, token, guestName) {
  if (!token) return true;
  const tokRef = ref(db, `rooms/${roomId}/tokens/${token}`);
  const result = await runTransaction(tokRef, (curr) => {
    if (!curr || curr.used) return;
    return { ...curr, used: true, usedAt: Date.now(), usedBy: guestName };
  });
  return Boolean(result.committed);
}

async function confirmGuestJoin() {
  const { roomId, token, roomMeta, withVideo, ready } = state.prejoin;
  if (!roomId || !roomMeta || !ready) return;

  const typedName = $('prejoin-name-input').value.trim();
  if (typedName) {
    state.profile.name = typedName;
    $('home-name-input').value = typedName;
    saveProfile();
  }

  if (roomMeta.hasPasscode) {
    const enteredPass = $('prejoin-passcode-input').value.trim();
    const enteredHash = await sha256Hex(`${roomId}::${enteredPass}`);
    if (enteredHash !== roomMeta.passcodeHash) {
      setPrejoinStatus('error', 'الرمز السري للغرفة غير صحيح — حاول مجدداً.');
      return toast('الرمز السري غير صحيح.');
    }
  }

  $('btn-confirm-join').disabled = true;
  $('btn-confirm-join-label').textContent = 'جاري الدخول...';
  setPrejoinStatus('loading', 'جاري فتح الميكروفون وتأمين الاتصال المباشر...');

  try {
    const freshSnap = await withTimeout(get(ref(db, `rooms/${roomId}`)), 7000);
    const fresh = freshSnap.val();
    if (!fresh || fresh.burned) throw new Error('انتهت هذه المكالمة للتو.');
    if (fresh.locked) throw new Error('قام المضيف بقفل الغرفة.');
    if (Object.keys(fresh.peers || {}).length >= (fresh.maxSeats || 4)) {
      throw new Error('اكتملت جميع المقاعد في المكالمة.');
    }

    if (fresh.singleUse) {
      const ok = await consumeSingleUseTokenAtomically(roomId, token, getEffectiveName());
      if (!ok) throw new Error('تم استخدام هذا الرابط مسبقاً وانتهت صلاحيته.');
    }

    const myPeerId = generatePeerId();

    if (fresh.entryMode === 'approval') {
      setPrejoinStatus('loading', 'تم إرسال طلب الانضمام — بانتظار موافقة المضيف...');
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
          try {
            await enterActiveCall({
              roomId,
              myPeerId,
              isHost: false,
              roomMeta: fresh,
              withVideo
            });
          } catch (e) {
            toast(e.message || 'تعذر فتح الميكروفون.');
            showView('home');
          }
        } else if (val.status === 'denied') {
          cleanupPrejoinKnock();
          remove(knockRef).catch(() => {});
          toast('لم يوافق المضيف على طلب الانضمام.');
          history.replaceState({}, '', location.pathname);
          showView('home');
        }
      });
      return;
    }

    await enterActiveCall({
      roomId,
      myPeerId,
      isHost: false,
      roomMeta: fresh,
      withVideo
    });
  } catch (err) {
    setPrejoinStatus('error', err.message || 'تعذر الانضمام — تحقق من صلاحية الميكروفون والإنترنت.');
    toast(err.message || 'تعذر الانضمام للمكالمة.');
    $('btn-confirm-join').disabled = false;
    $('btn-confirm-join-label').textContent = 'انضمام الآن';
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
   9. تشغيل المكالمة النشطة (الطفو الحر + الفيديو المختلط + Trickle ICE)
   --------------------------------------------------------- */
async function enterActiveCall({ roomId, myPeerId, isHost, roomMeta, withVideo = false }) {
  cleanupActiveSession(false);

  state.session = {
    active: true,
    roomId,
    myPeerId,
    isHost,
    roomMeta: { ...roomMeta },
    startedAt: Date.now(),
    maxPeersSeen: 1,
    lastQuality: 'مباشر P2P',
    pinnedPeerId: null,
    unreadInCall: 0,
    minimized: false,
    fitContain: false,
    hudTimer: null,
    timerInterval: null,
    knockQueue: [],
    unsubs: []
  };

  history.replaceState({}, '', `${location.pathname}?room=${encodeURIComponent(roomId)}`);

  const myProfile = {
    name: getEffectiveName(),
    avatarId: state.profile.avatarId,
    isHost
  };

  state.engine = new BarqMeshEngine({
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
    onDataMessage: (msg) => handleIncomingChat(msg),
    onQualityUpdate: (label) => {
      state.session.lastQuality = label;
      $('call-net-quality-pill').textContent = label;
    },
    onModerationCommand: (cmd) => handleModerationReceived(cmd)
  });

  await state.engine.initLocalMedia({ withVideo });
  setupCallViewUI(roomId, roomMeta, withVideo);
  showView('call');

  if (!state.floatArena) {
    state.floatArena = new ZeroGravityArena($('float-arena'), refreshIcons);
  }
  if (!state.engine.hasAnyVideo()) {
    state.floatArena.start();
  }

  // قراءة المشاركين الحاليين قبل تسجيل حضورنا لبدء الربط الخاطف (Mesh)
  const existingPeersSnap = await get(ref(db, `rooms/${roomId}/peers`));
  const existingPeers = existingPeersSnap.val() || {};

  const myPeerRef = ref(db, `rooms/${roomId}/peers/${myPeerId}`);
  await set(myPeerRef, { ...myProfile, joinedAt: Date.now() });
  onDisconnect(myPeerRef).remove();

  // الاستماع الفوري لإشارات Trickle ICE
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

  // بدء ربط WebRTC بالتوازي مع جميع الموجودين
  for (const [peerId, meta] of Object.entries(existingPeers)) {
    if (peerId !== myPeerId) {
      state.engine.connectToPeer(peerId, meta).catch(() => {});
    }
  }

  // مراقبة تغيرات الغرفة (الحرق، القفل، الصلاحيات، الروابط لمرة واحدة)
  const uRoom = onValue(ref(db, `rooms/${roomId}`), (snap) => {
    const r = snap.val();
    if (!r || r.burned) {
      if (state.session.active) {
        toast('انتهت المكالمة وتم حرق الرابط للجميع.');
        leaveActiveCall(false);
      }
      return;
    }
    state.session.roomMeta = r;
    $('call-lock-badge').classList.toggle('hidden', !r.locked);
    $('toggle-lock-room').checked = Boolean(r.locked);
    $('toggle-approval-mode').checked = r.entryMode === 'approval';
    $('toggle-allow-screen').checked = r.allowScreen !== false;

    const screenAllowed = state.session.isHost || r.allowScreen !== false;
    $('btn-call-screen').classList.toggle('hidden', !screenAllowed);
    if (!screenAllowed && state.engine?.screenStream) {
      state.engine.stopScreenShare(true);
      toast('أوقف المضيف صلاحية مشاركة الشاشة.');
    }

    if (r.singleUse && state.session.isHost) {
      renderSingleUseTokensList(r.tokens || {});
    }
  });
  state.session.unsubs.push(uRoom);

  // مراقبة مغادرة أي مشارك
  const uPeers = onValue(ref(db, `rooms/${roomId}/peers`), (snap) => {
    const liveIds = new Set(Object.keys(snap.val() || {}));
    if (!state.engine) return;
    for (const pid of Array.from(state.engine.peers.keys())) {
      if (!liveIds.has(pid)) {
        const departedName = state.engine.peers.get(pid)?.meta?.name || 'مشارك';
        state.engine.removePeer(pid);
        SoundKit.playLeave();
        toast(`غادر ${departedName} المكالمة.`, 2200);
      }
    }
  });
  state.session.unsubs.push(uPeers);

  // غرفة الانتظار للمضيف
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
   10. واجهة المكالمة (الطفو الحر التفاعلي + مسرح الفيديو المختلط)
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
    if (peers.length > 1) SoundKit.playJoin();
    state.session.maxPeersSeen = peers.length;
  }

  const maxSeats = state.session.roomMeta?.maxSeats || 4;
  $('float-seat-counter').textContent = `${peers.length} / ${maxSeats} مقاعد`;

  if (state.floatArena) {
    state.floatArena.syncPeers(peers);
  }
  if (state.engine?.hasAnyVideo()) {
    handleVideoModeChanged(true, state.engine.getActiveLocalVideoStream());
  }
  renderPeerStatePill(peers);
  if (state.session.isHost) renderHostParticipantsList(peers);
}

function handleSpeakingChanged(peerId, speaking) {
  if (state.floatArena) state.floatArena.setSpeaking(peerId, speaking);
  const videoTile = document.querySelector(`[data-tile-id="${peerId}"]`);
  if (videoTile) videoTile.classList.toggle('speaking', speaking);
}

function handleVideoModeChanged(hasAnyVideo, localStream) {
  if (!state.session.active) return;

  const screen = $('view-call');
  const floatStage = $('float-stage');
  const videoStage = $('video-stage');
  const pipWrap = $('local-pip-wrap');
  const localVid = $('local-call-video');
  const fitBtn = $('btn-call-fit-toggle');

  const peers = state.engine ? state.engine.getPeersSnapshot() : [];
  const hasRemotePeers = peers.length > 1;

  screen.classList.toggle('video-mode', hasAnyVideo);
  floatStage.classList.toggle('hidden', hasAnyVideo);
  videoStage.classList.toggle('hidden', !hasAnyVideo);
  fitBtn.classList.toggle('hidden', !hasAnyVideo);

  // إيقاف فيزياء الطفو مؤقتاً أثناء الفيديو لتوفير المعالج، وإعادة تشغيلها فور العودة للصوت
  if (state.floatArena) {
    if (hasAnyVideo) state.floatArena.stop();
    else state.floatArena.start();
  }

  // نافذة كاميرتك العائمة تظهر عند وجود مشاركين آخرين مع تشغيل كاميرتك (حتى لو بقي صديقك بصوت فقط)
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

// شبكة الفيديو الذكية مع دعم كامل للمكالمة المختلطة (كاميرا مقابل شخصية صوتية ملونة)
function renderVideoGrid(peers) {
  const grid = $('video-grid');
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
      // الطرف الآخر لم يفتح الكاميرا: عرض أنيق لشخصيته الافتراضية وحالته الصوتية الحية
      const ph = document.createElement('div');
      ph.className = 'video-audio-placeholder';
      ph.innerHTML = `
        <div class="float-avatar-wrap">
          <span class="float-speaking-ring"></span>
          <div class="avatar-svg-box">${getAvatarSvg(p.avatarId)}</div>
          ${p.muted ? '<span class="float-muted-chip"><i data-lucide="mic-off"></i></span>' : ''}
        </div>
        <strong class="audio-peer-title"></strong>
        <span class="audio-only-badge">
          <i data-lucide="${p.muted ? 'mic-off' : 'video-off'}"></i>
          <span>${p.muted ? 'صوت مكتوم • الكاميرا مغلقة' : 'الكاميرا مغلقة • صوت فقط'}</span>
        </span>
        <div class="seat-wave"><i></i><i></i><i></i><i></i></div>
      `;
      ph.querySelector('.audio-peer-title').textContent = p.name;
      tile.appendChild(ph);
    }

    const overlay = document.createElement('div');
    overlay.className = 'video-tile-overlay';

    const nameTag = document.createElement('span');
    nameTag.className = 'video-tile-name';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = p.name;
    if (p.muted) {
      const ic = document.createElement('i');
      ic.setAttribute('data-lucide', 'mic-off');
      ic.style.width = '13px';
      ic.style.height = '13px';
      nameTag.appendChild(ic);
    }
    nameTag.appendChild(nameSpan);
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
  $('invite-modal-title').textContent = isHost ? 'إدارة المكالمة ومشاركة الرابط' : 'مشاركة رابط المكالمة';

  $('standard-link-box').classList.toggle('hidden', isSingleUse);
  if (!isSingleUse) {
    $('share-room-url').value = buildRoomShareUrl(roomId);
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
    list.innerHTML = '<small class="muted-xs">اضغط «رابط جديد» لتوليد رابط خاص بضيف واحد.</small>';
    return;
  }

  entries.forEach(([tok, info]) => {
    const row = document.createElement('div');
    row.className = `token-row ${info.used ? 'used' : ''}`;

    const left = document.createElement('div');
    const codeSpan = document.createElement('span');
    codeSpan.className = 'token-code';
    codeSpan.textContent = tok;
    const sub = document.createElement('small');
    sub.style.display = 'block';
    sub.style.color = 'var(--text-muted)';
    sub.textContent = info.used ? `استُخدم بواسطة ${info.usedBy || 'ضيف'} واحترق` : 'نشط لمرة واحدة';
    left.append(codeSpan, sub);
    row.appendChild(left);

    if (!info.used) {
      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn-solid-sm';
      copyBtn.innerHTML = '<i data-lucide="copy"></i><span>نسخ</span>';
      copyBtn.onclick = () => {
        navigator.clipboard.writeText(buildRoomShareUrl(state.session.roomId, tok));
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
    const av = document.createElement('div');
    av.className = 'avatar-svg-box sm';
    av.innerHTML = getAvatarSvg(p.avatarId);
    const strong = document.createElement('strong');
    strong.textContent = `${p.name}${p.isMe ? ' (أنت)' : ''}`;
    info.append(av, strong);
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
        toast(`تم إخراج ${p.name} من المكالمة.`);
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
    toast('قام المضيف بإنهاء مشاركتك في المكالمة.');
    leaveActiveCall(false);
  }
}

/* ---------------------------------------------------------
   12. الرسائل السريعة داخل المكالمة
   --------------------------------------------------------- */
function handleIncomingChat(msg) {
  SoundKit.playMsg();
  appendInCallMessage(msg.senderName, msg.text, false);
  if ($('incall-chat-drawer').classList.contains('hidden')) {
    state.session.unreadInCall++;
    const dot = $('incall-chat-dot');
    dot.textContent = String(state.session.unreadInCall);
    dot.classList.remove('hidden');
  }
}

function appendInCallMessage(sender, text, isMine) {
  const container = $('incall-messages');
  const div = document.createElement('div');
  div.className = `incall-msg ${isMine ? 'mine' : ''}`;
  const small = document.createElement('small');
  small.textContent = isMine ? 'أنت' : sender;
  const body = document.createElement('div');
  body.textContent = text;
  div.append(small, body);
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

/* ---------------------------------------------------------
   13. إنهاء المكالمة، حرق الرابط، وتقييم ما بعد المكالمة
   --------------------------------------------------------- */
function cleanupActiveSession(notifyPeers = true) {
  clearTimeout(state.session.hudTimer);
  clearInterval(state.session.timerInterval);
  state.session.unsubs.forEach((u) => { try { u(); } catch (_) {} });
  state.session.unsubs = [];

  if (state.floatArena) state.floatArena.clear();

  if (state.session.roomId && state.session.myPeerId) {
    const rid = state.session.roomId;
    const pid = state.session.myPeerId;
    remove(ref(db, `rooms/${rid}/peers/${pid}`)).catch(() => {});
    remove(ref(db, `signals/${rid}/${pid}`)).catch(() => {});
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

function leaveActiveCall(showRating = true) {
  const durationSec = state.session.startedAt ? Math.floor((Date.now() - state.session.startedAt) / 1000) : 0;
  const ratingMeta = {
    durationSec,
    maxPeers: state.session.maxPeersSeen,
    quality: state.session.lastQuality
  };

  cleanupActiveSession(true);
  history.replaceState({}, '', location.pathname);
  showView('home');

  if (showRating && durationSec >= 3) {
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
  toast('تم حرق الرابط وإنهاء المكالمة للجميع.');
  leaveActiveCall(true);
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
    toast('شكراً لك! تم إرسال تقييمك بنجاح.');
  } catch (_) {
    closeModal('rating-modal');
  }
}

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
   14. ربط جميع أحداث الواجهة
   --------------------------------------------------------- */
function bindAllEvents() {
  document.querySelectorAll('.modal-close').forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg && bg.id !== 'ad-gate-modal') bg.classList.add('hidden');
    });
  });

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

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.prefs.screenBlur && !(state.engine && state.engine.hasLocalVideo())) {
      $('privacy-curtain').classList.remove('hidden');
    }
  });
  $('btn-unlock-curtain').onclick = () => $('privacy-curtain').classList.add('hidden');

  // الاسم والشخصية الافتراضية (ذكور / إناث / حيوانات)
  $('home-name-input').addEventListener('input', (e) => {
    state.profile.name = e.target.value;
    $('prejoin-name-input').value = e.target.value;
    saveProfile();
  });
  const openAvatar = () => {
    const id = state.profile.avatarId || 'm1';
    const tab = id.startsWith('a') ? 'animals' : (id.startsWith('f') ? 'female' : 'male');
    renderAvatarPicker(tab);
    openModal('avatar-modal');
  };
  $('btn-open-avatar-picker').onclick = openAvatar;
  $('btn-choose-avatar-text').onclick = openAvatar;
  $('btn-prejoin-avatar').onclick = openAvatar;
  $('av-tab-male').onclick = () => renderAvatarPicker('male');
  $('av-tab-female').onclick = () => renderAvatarPicker('female');
  $('av-tab-animals').onclick = () => renderAvatarPicker('animals');

  // إنشاء المكالمة والانضمام السريع
  $('btn-open-create-call').onclick = () => openModal('create-call-modal');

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
  $('btn-launch-call').onclick = createNewCall;

  const triggerQuickJoin = () => {
    const parsed = parseRoomInput($('home-join-input').value);
    if (!parsed) return toast('الصق رابط دعوة أو رمز غرفة صحيحاً.');
    $('home-join-input').value = '';
    openInstantPrejoin(parsed.roomId, parsed.token);
  };
  $('btn-home-join').onclick = triggerQuickJoin;
  $('home-join-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') triggerQuickJoin(); });

  // شاشة ما قبل الانضمام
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
  $('btn-prejoin-retry').onclick = () => {
    if (state.prejoin.roomId) openInstantPrejoin(state.prejoin.roomId, state.prejoin.token);
  };

  // غرفة الانتظار (قبول أو رفض)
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

  // أزرار المكالمة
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
    if (state.floatArena) state.floatArena.stop();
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
    if (state.floatArena && !state.engine?.hasAnyVideo()) state.floatArena.start();
    scheduleAutoHideHud();
  };
  $('btn-call-mini-hangup').onclick = () => leaveActiveCall(true);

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
      toast('تعذر تشغيل الكاميرا — تأكد من منح إذن الكاميرا في المتصفح.');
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

  $('btn-call-leave').onclick = () => leaveActiveCall(true);

  // الرسائل السريعة داخل المكالمة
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
    appendInCallMessage('أنت', text, true);
    SoundKit.playMsg();
  };
  $('btn-incall-send').onclick = sendInCallMsg;
  $('incall-msg-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendInCallMsg(); });

  // الدعوة وإدارة الغرفة
  $('btn-copy-room-url').onclick = () => {
    navigator.clipboard.writeText($('share-room-url').value);
    toast('تم نسخ رابط المكالمة.');
  };
  $('btn-native-share-url').onclick = () => {
    const url = $('share-room-url').value;
    if (navigator.share) navigator.share({ title: 'دعوة مكالمة BarqChat', url }).catch(() => {});
    else { navigator.clipboard.writeText(url); toast('تم نسخ رابط المكالمة.'); }
  };

  $('btn-gen-single-link').onclick = async () => {
    if (!state.session.isHost || !state.session.roomId) return;
    const tok = generateToken();
    await set(ref(db, `rooms/${state.session.roomId}/tokens/${tok}`), { used: false, createdAt: Date.now() });
    navigator.clipboard.writeText(buildRoomShareUrl(state.session.roomId, tok)).catch(() => {});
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
   15. الإقلاع الفوري (0ms Boot + الربط الاستباقي بالتوازي)
   --------------------------------------------------------- */
function bootstrap() {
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

  // بدء تهيئة Firebase في الخلفية فوراً دون تعطيل الواجهة
  initBackendServices();

  // التقاط رابط الدعوة وعرض شاشة الانضمام في 0ms
  const params = new URLSearchParams(location.search);
  const roomParam = params.get('room');
  const tokenParam = params.get('token');
  if (roomParam) {
    openInstantPrejoin(roomParam.trim().toUpperCase(), tokenParam ? tokenParam.trim() : null);
  } else {
    showView('home');
  }
}

bootstrap();
