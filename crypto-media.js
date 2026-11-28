/* =========================================================
   BarqChat v4 — المحرك التشفيري، الوسائط، المكالمات الثلاثية، وماسح QR
   AES-256-GCM + Free Usernames + 3-Way Mesh Voice (TURN/STUN) + jsQR
   ========================================================= */

// خوادم STUN + TURN لتمرير الصوت المشفر عبر شبكات الجوال (4G/5G) وجدران الحماية
const VOICE_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  }
];

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function bufferToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base32ToBytes(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = String(base32 || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of cleaned) {
    const val = alphabet.indexOf(ch);
    if (val >= 0) bits += val.toString(2).padStart(5, '0');
  }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    out.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return new Uint8Array(out);
}

/* =========================================================
   1. أدوات اسم المستخدم الحر (@username)
   ========================================================= */

export function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function isValidUsername(username) {
  const u = normalizeUsername(username);
  // 3 إلى 24 خانة: أحرف إنجليزية صغيرة أو أرقام أو _ أو -
  return /^[a-z0-9][a-z0-9_-]{2,23}$/.test(u);
}

export function generateRandomUsername() {
  const prefixes = ['barq', 'noor', 'saqr', 'fahd', 'najm', 'rعد'.replace('عد', 'aad'), 'shihab', 'sayf', 'rawi', 'qamar'];
  const rand = new Uint32Array(2);
  crypto.getRandomValues(rand);
  const word = prefixes[rand[0] % prefixes.length];
  const num = 1000 + (rand[1] % 9000);
  return `${word}_${num}`;
}

export function extractUsernameFromText(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;

  // التقاط اسم المستخدم من رابط QR ذكي (?chat=username)
  try {
    if (/^https?:\/\//i.test(str)) {
      const url = new URL(str);
      const chatParam = url.searchParams.get('chat');
      if (chatParam && isValidUsername(chatParam)) {
        return normalizeUsername(chatParam);
      }
    }
  } catch (_) {}

  const cleaned = normalizeUsername(str);
  return isValidUsername(cleaned) ? cleaned : null;
}

/* =========================================================
   2. حزمة التشفير العتادي فائق السرعة ورقم الأمان (CryptoKit)
   ========================================================= */

export const CryptoKit = {
  normalizeUsername,
  isValidUsername,
  generateRandomUsername,
  extractUsernameFromText,

  async sha256Hex(text) {
    const data = new TextEncoder().encode(String(text));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return bufferToHex(hash);
  },

  async hashSecret(secret, salt = 'barqchat-v4') {
    return this.sha256Hex(`${salt}::${String(secret)}`);
  },

  generateDeviceId() {
    const rand = new Uint8Array(5);
    crypto.getRandomValues(rand);
    return `DEV-${bufferToHex(rand).toUpperCase()}`;
  },

  async generateAsymmetricKeys() {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256'
      },
      true,
      ['encrypt', 'decrypt']
    );
    const pubRaw = await crypto.subtle.exportKey('spki', keyPair.publicKey);
    const privRaw = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
    return {
      publicKey: arrayBufferToBase64(pubRaw),
      privateKey: arrayBufferToBase64(privRaw)
    };
  },

  async encryptPayload(publicKeyBase64, plainText) {
    const pubKey = await crypto.subtle.importKey(
      'spki',
      base64ToArrayBuffer(publicKeyBase64),
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt']
    );

    const aesKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt']
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plainText);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      encoded
    );

    const rawAes = await crypto.subtle.exportKey('raw', aesKey);
    const wrappedKey = await crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      pubKey,
      rawAes
    );

    return {
      k: arrayBufferToBase64(wrappedKey),
      iv: arrayBufferToBase64(iv.buffer),
      c: arrayBufferToBase64(cipherBuf)
    };
  },

  async decryptPayload(privateKeyBase64, payload) {
    const privKey = await crypto.subtle.importKey(
      'pkcs8',
      base64ToArrayBuffer(privateKeyBase64),
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt']
    );

    const rawAes = await crypto.subtle.decrypt(
      { name: 'RSA-OAEP' },
      privKey,
      base64ToArrayBuffer(payload.k)
    );

    const aesKey = await crypto.subtle.importKey(
      'raw',
      rawAes,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );

    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(base64ToArrayBuffer(payload.iv)) },
      aesKey,
      base64ToArrayBuffer(payload.c)
    );

    return new TextDecoder().decode(plainBuf);
  },

  // رقم الأمان بأسلوب سيجنال (60 رقماً موزعة على 12 مجموعة × 5 أرقام)
  async generateSafetyNumber(idA, pubA = '', idB = '', pubB = '') {
    const pair = [
      `${normalizeUsername(idA)}:${String(pubA).slice(0, 64)}`,
      `${normalizeUsername(idB)}:${String(pubB).slice(0, 64)}`
    ].sort().join('|');

    const h1 = await this.sha256Hex(`safety-v4-a:${pair}`);
    const h2 = await this.sha256Hex(`safety-v4-b:${h1}:${pair}`);
    const combined = h1 + h2;

    const blocks = [];
    for (let i = 0; i < 12; i++) {
      const slice = combined.slice(i * 8, i * 8 + 8);
      const num = parseInt(slice, 16) % 100000;
      blocks.push(String(num).padStart(5, '0'));
    }
    return blocks;
  },

  generateTOTPSecret() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const rand = new Uint8Array(16);
    crypto.getRandomValues(rand);
    let secret = '';
    for (let i = 0; i < rand.length; i++) {
      secret += alphabet[rand[i] % alphabet.length];
    }
    return secret;
  },

  buildTotpUri(secret, username) {
    const label = encodeURIComponent(`BarqChat (@${username})`);
    const issuer = encodeURIComponent('BarqChat');
    return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&digits=6&period=30`;
  },

  async verifyTOTP(secret, inputCode) {
    const cleanCode = String(inputCode || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) return false;

    const keyBytes = base32ToBytes(secret);
    const hmacKey = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign']
    );

    const currentStep = Math.floor(Date.now() / 1000 / 30);
    for (const offset of [-1, 0, 1]) {
      const step = currentStep + offset;
      const counter = new ArrayBuffer(8);
      const view = new DataView(counter);
      view.setUint32(4, step, false);

      const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, counter));
      const dynOffset = sig[sig.length - 1] & 0x0f;
      const binary =
        ((sig[dynOffset] & 0x7f) << 24) |
        ((sig[dynOffset + 1] & 0xff) << 16) |
        ((sig[dynOffset + 2] & 0xff) << 8) |
        (sig[dynOffset + 3] & 0xff);
      const otp = String(binary % 1000000).padStart(6, '0');
      if (otp === cleanCode) return true;
    }
    return false;
  }
};

/* =========================================================
   3. ضغط الصور والوسائط للاتصال الضعيف + أدوات التنسيق
   ========================================================= */

export const MediaKit = {
  compressAvatar(file) {
    return this._resizeImage(file, 160, 0.72, true);
  },

  compressChatImage(file) {
    return this._resizeImage(file, 1080, 0.76, false);
  },

  _resizeImage(file, maxSide, quality, squareCrop) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('ملف الصورة غير صالح.'));
        img.onload = () => {
          let sx = 0, sy = 0, sw = img.width, sh = img.height;
          let dw = img.width, dh = img.height;

          if (squareCrop) {
            const side = Math.min(sw, sh);
            sx = Math.floor((sw - side) / 2);
            sy = Math.floor((sh - side) / 2);
            sw = side;
            sh = side;
            dw = maxSide;
            dh = maxSide;
          } else if (dw > maxSide || dh > maxSide) {
            if (dw >= dh) {
              dh = Math.round((dh * maxSide) / dw);
              dw = maxSide;
            } else {
              dw = Math.round((dw * maxSide) / dh);
              dh = maxSide;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = dw;
          canvas.height = dh;
          canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const approxBytes = Math.round((dataUrl.length * 3) / 4);
          resolve({
            dataUrl,
            size: approxBytes,
            mimeType: 'image/jpeg',
            fileName: (file.name || 'image.jpg').replace(/\.[^.]+$/, '.jpg')
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  },

  fileToDataUrl(fileOrBlob, maxBytes = 2.6 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      if (fileOrBlob.size > maxBytes) {
        return reject(new Error('حجم الملف يتجاوز 2.5 ميجابايت — يُنصح بضغطه لسرعة الإرسال على الشبكة الضعيفة.'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('تعذر تجهيز الملف للإرسال.'));
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(fileOrBlob);
    });
  }
};

export function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function formatDayDivider(ts) {
  const d = new Date(ts || Date.now());
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return 'اليوم';
  if (d.toDateString() === yesterday.toDateString()) return 'أمس';
  return d.toLocaleDateString('ar-SA', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function inspectFileSafety(fileName = '', mimeType = '') {
  const lower = String(fileName).toLowerCase();
  const ext = lower.includes('.') ? lower.split('.').pop() : '';

  const dangerousExts = [
    'apk', 'exe', 'msi', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'scr', 'jar', 'dmg', 'pkg', 'html', 'htm', 'js'
  ];
  const archiveExts = ['zip', 'rar', '7z', 'tar', 'gz'];

  if (dangerousExts.includes(ext)) {
    return {
      kind: 'executable',
      level: 'warn',
      icon: 'alert-triangle',
      guidance: 'تنبيه أمني: ملف تنفيذي — لا تفتحه أو تثبّته إلا إذا كنت تثق بالمرسل ثقة تامة.'
    };
  }
  if (archiveExts.includes(ext)) {
    return {
      kind: 'archive',
      level: 'warn',
      icon: 'archive',
      guidance: 'ملف مضغوط: افحص محتوياته بحذر قبل الفتح.'
    };
  }
  if (mimeType.startsWith('image/')) {
    return { kind: 'image', level: 'safe', icon: 'image', guidance: 'صورة مشفرة — جاهزة للعرض والحفظ.' };
  }
  if (mimeType.startsWith('video/')) {
    return { kind: 'video', level: 'safe', icon: 'film', guidance: 'مقطع فيديو مشفر — جاهز للتحميل.' };
  }
  if (mimeType.startsWith('audio/')) {
    return { kind: 'audio', level: 'safe', icon: 'music', guidance: 'ملف صوتي مشفر — جاهز للحفظ.' };
  }
  return { kind: 'document', level: 'safe', icon: 'file-text', guidance: 'مستند مشفر — جاهز للتحميل.' };
}

/* =========================================================
   4. مسجّل الرسائل الصوتية الخفيف (VoiceRecorder)
   ========================================================= */

export class VoiceRecorder {
  constructor(onTick) {
    this.onTick = onTick;
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.timerId = null;
    this.seconds = 0;
    this.mimeType = 'audio/webm';
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم تسجيل الصوت أو أن الرابط لا يعمل عبر HTTPS.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }
    });
    this.chunks = [];
    this.seconds = 0;

    const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    this.mimeType = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    const opts = { audioBitsPerSecond: 24000 };
    if (this.mimeType) opts.mimeType = this.mimeType;

    try {
      this.mediaRecorder = new MediaRecorder(this.stream, opts);
    } catch (_) {
      this.mediaRecorder = new MediaRecorder(this.stream);
    }

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    this.mediaRecorder.start(200);
    this.timerId = setInterval(() => {
      this.seconds++;
      if (this.onTick) this.onTick(this.seconds);
    }, 1000);
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
        this._cleanup();
        return resolve(null);
      }
      this.mediaRecorder.onstop = () => {
        const finalType = this.mediaRecorder.mimeType || this.mimeType || 'audio/webm';
        const blob = new Blob(this.chunks, { type: finalType });
        const duration = Math.max(1, this.seconds);
        this._cleanup();
        resolve({ blob, mimeType: finalType, duration });
      };
      this.mediaRecorder.stop();
    });
  }

  cancel() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.stop();
    }
    this._cleanup();
  }

  _cleanup() {
    clearInterval(this.timerId);
    this.timerId = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.chunks = [];
  }
}

/* =========================================================
   5. ماسح رمز QR المدمج بالكاميرا (QRScanner)
   ========================================================= */

export class QRScanner {
  constructor() {
    this.stream = null;
    this.rafId = null;
    this.active = false;
  }

  async start(videoEl, canvasEl, onDetected, onError) {
    this.stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (onError) onError('الكاميرا غير مدعومة في هذا المتصفح.');
      return;
    }
    if (typeof window.jsQR !== 'function') {
      if (onError) onError('جاري تحميل مكتبة المسح، حاول بعد ثوانٍ.');
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      videoEl.srcObject = this.stream;
      await videoEl.play();
      this.active = true;

      const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
      const scanFrame = () => {
        if (!this.active) return;
        if (videoEl.readyState === videoEl.HAVE_ENOUGH_DATA) {
          canvasEl.width = videoEl.videoWidth;
          canvasEl.height = videoEl.videoHeight;
          ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
          const imageData = ctx.getImageData(0, 0, canvasEl.width, canvasEl.height);
          const code = window.jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert'
          });
          if (code && code.data) {
            const username = extractUsernameFromText(code.data);
            if (username) {
              this.stop(videoEl);
              if (onDetected) onDetected(username);
              return;
            }
          }
        }
        this.rafId = requestAnimationFrame(scanFrame);
      };
      this.rafId = requestAnimationFrame(scanFrame);
    } catch (_) {
      this.stop(videoEl);
      if (onError) onError('تعذر فتح الكاميرا — يرجى السماح بصلاحية الكاميرا للمتصفح.');
    }
  }

  stop(videoEl = null) {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (videoEl) {
      try { videoEl.srcObject = null; } catch (_) {}
    }
  }
}

/* =========================================================
   6. محرك المكالمات الصوتية الفردية والثلاثية (VoiceCallEngine)
   يدعم حتى 3 أشخاص (أنت + مشاركين كحد أقصى) عبر TURN + STUN
   ========================================================= */

export class VoiceCallEngine {
  constructor(options) {
    this.sendSignal = options.sendSignal;
    this.audioContainer = options.audioContainer;
    this.onStateChange = options.onStateChange || (() => {});
    this.onParticipantsChange = options.onParticipantsChange || (() => {});
    this.onTimerTick = options.onTimerTick || (() => {});
    this.onEnded = options.onEnded || (() => {});

    this.localStream = null;
    this.callId = null;
    this.direction = null;
    this.primaryPeerId = null;
    this.peers = new Map(); // peerId -> { pc, audioEl, pendingIce, connected, meta }
    this.muted = false;
    this.speaker = true;
    this.timerId = null;
    this.ringTimeoutId = null;
    this.seconds = 0;
  }

  isActive() {
    return Boolean(this.callId);
  }

  canAddParticipant() {
    // الحد الأقصى للمكالمة 3 أشخاص (أنت + شخصين آخرين)
    return this.isActive() && this.peers.size < 2;
  }

  getParticipantsList() {
    return Array.from(this.peers.entries()).map(([id, p]) => ({
      id,
      name: p.meta?.name || id,
      avatar: p.meta?.avatar || '',
      connected: Boolean(p.connected)
    }));
  }

  async _ensureLocalAudio() {
    if (this.localStream) return this.localStream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم المكالمات الصوتية.');
    }
    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      },
      video: false
    });
    return this.localStream;
  }

  _createPeerEntry(peerId, meta = {}) {
    if (this.peers.has(peerId)) {
      const existing = this.peers.get(peerId);
      existing.meta = { ...existing.meta, ...meta };
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: VOICE_ICE_SERVERS,
      iceCandidatePoolSize: 6
    });

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = this.speaker ? 1.0 : 0.45;
    if (this.audioContainer) this.audioContainer.appendChild(audioEl);

    const entry = {
      pc,
      audioEl,
      pendingIce: [],
      connected: false,
      meta: { name: meta.name || peerId, avatar: meta.avatar || '' }
    };

    this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream));

    pc.onicecandidate = (e) => {
      if (e.candidate && this.callId) {
        this.sendSignal(peerId, {
          type: 'call_ice',
          callId: this.callId,
          candidate: e.candidate.toJSON()
        }).catch(() => {});
      }
    };

    pc.ontrack = (e) => {
      if (e.streams && e.streams[0]) {
        audioEl.srcObject = e.streams[0];
        audioEl.volume = this.speaker ? 1.0 : 0.45;
        audioEl.play().catch(() => {});
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(this.ringTimeoutId);
        entry.connected = true;
        this.onStateChange('connected');
        this.onParticipantsChange(this.getParticipantsList());
        this._startTimer();
      } else if (st === 'failed' || st === 'disconnected' || st === 'closed') {
        this._removePeer(peerId, 'connection_lost');
      }
    };

    this.peers.set(peerId, entry);
    this.onParticipantsChange(this.getParticipantsList());
    return entry;
  }

  // بدء مكالمة صادرة (شخص لشخص) مع مهلة رنين 35 ثانية
  async startOutgoingCall(peerId, callId, meta = {}) {
    this.cleanup();
    this.callId = callId;
    this.direction = 'out';
    this.primaryPeerId = peerId;
    this.seconds = 0;

    await this._ensureLocalAudio();
    const entry = this._createPeerEntry(peerId, meta);

    const offer = await entry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await entry.pc.setLocalDescription(offer);

    this.onStateChange('calling');
    await this.sendSignal(peerId, {
      type: 'call_offer',
      callId,
      sdp: offer.sdp,
      existingPeers: []
    });

    // إنهاء الرنين تلقائياً بعد 35 ثانية إذا لم يرد أحد
    this.ringTimeoutId = setTimeout(() => {
      const anyConnected = Array.from(this.peers.values()).some((p) => p.connected);
      if (!anyConnected && this.isActive()) {
        this.endCall(true, 'no_answer');
      }
    }, 35000);
  }

  // إضافة مشارك ثالث إلى المكالمة الجارية (الحد الأقصى 3 أشخاص فقط)
  async addParticipant(peerId, meta = {}) {
    if (!this.canAddParticipant()) {
      throw new Error('وصلت للحد الأقصى للمكالمة (3 أشخاص فقط).');
    }
    if (this.peers.has(peerId)) {
      throw new Error('هذا الشخص موجود بالفعل في المكالمة.');
    }

    const existingPeers = Array.from(this.peers.entries()).map(([id, p]) => ({
      id,
      name: p.meta?.name || id,
      avatar: p.meta?.avatar || ''
    }));

    const entry = this._createPeerEntry(peerId, meta);
    const offer = await entry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await entry.pc.setLocalDescription(offer);

    await this.sendSignal(peerId, {
      type: 'call_offer',
      callId: this.callId,
      sdp: offer.sdp,
      existingPeers
    });
  }

  // قبول مكالمة واردة (فردية أو ثلاثية مع ربط المشارك الآخر تلقائياً)
  async acceptIncomingCall(peerId, callId, offerSdp, meta = {}, existingPeers = []) {
    this.cleanup();
    this.callId = callId;
    this.direction = 'in';
    this.primaryPeerId = peerId;
    this.seconds = 0;

    await this._ensureLocalAudio();
    const entry = this._createPeerEntry(peerId, meta);

    await entry.pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
    await this._flushPendingIce(entry);

    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);

    this.onStateChange('connecting');
    await this.sendSignal(peerId, {
      type: 'call_answer',
      callId,
      sdp: answer.sdp
    });

    // في حال كانت المكالمة ثلاثية، يربط المشارك الثالث نفسه بالمشارك الثاني مباشرة
    for (const other of (existingPeers || [])) {
      if (!other || !other.id || other.id === peerId || this.peers.size >= 2) continue;
      const peerEntry = this._createPeerEntry(other.id, { name: other.name, avatar: other.avatar });
      const meshOffer = await peerEntry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
      await peerEntry.pc.setLocalDescription(meshOffer);
      await this.sendSignal(other.id, {
        type: 'call_mesh_offer',
        callId,
        sdp: meshOffer.sdp
      });
    }
  }

  async handleSignal(sig) {
    if (!sig || !this.callId || (sig.callId && sig.callId !== this.callId)) return;
    const fromId = sig.fromUsername;
    if (!fromId) return;

    // ربط تلقائي للمشارك الثالث في المكالمة الثلاثية
    if (sig.type === 'call_mesh_offer' && this.peers.size < 2) {
      await this._ensureLocalAudio();
      const entry = this._createPeerEntry(fromId, { name: sig.fromName, avatar: sig.fromAvatar });
      await entry.pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp });
      await this._flushPendingIce(entry);
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      await this.sendSignal(fromId, {
        type: 'call_answer',
        callId: this.callId,
        sdp: answer.sdp
      });
      return;
    }

    const entry = this.peers.get(fromId);
    if (!entry) return;

    if (sig.type === 'call_answer') {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp });
        await this._flushPendingIce(entry);
      }
      return;
    }

    if (sig.type === 'call_ice' && sig.candidate) {
      if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
        try { await entry.pc.addIceCandidate(new RTCIceCandidate(sig.candidate)); } catch (_) {}
      } else {
        entry.pendingIce.push(sig.candidate);
      }
      return;
    }

    if (sig.type === 'call_hangup' || sig.type === 'call_reject') {
      const reason = sig.type === 'call_reject' ? 'rejected' : 'remote_ended';
      this._removePeer(fromId, reason);
    }
  }

  _removePeer(peerId, reason) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
    if (entry.audioEl) {
      try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
    }
    this.peers.delete(peerId);
    this.onParticipantsChange(this.getParticipantsList());

    // إذا لم يبقَ أي مشارك في المكالمة نغلقها بالكامل
    if (this.peers.size === 0 && this.isActive()) {
      this.endCall(false, reason);
    }
  }

  async _flushPendingIce(entry) {
    while (entry.pendingIce.length > 0 && entry.pc) {
      const c = entry.pendingIce.shift();
      try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
    }
  }

  _startTimer() {
    if (this.timerId) return;
    this.seconds = 0;
    this.onTimerTick(0);
    this.timerId = setInterval(() => {
      this.seconds++;
      this.onTimerTick(this.seconds);
    }, 1000);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => { t.enabled = !this.muted; });
    }
    return this.muted;
  }

  toggleSpeaker() {
    this.speaker = !this.speaker;
    for (const entry of this.peers.values()) {
      if (entry.audioEl) entry.audioEl.volume = this.speaker ? 1.0 : 0.4;
    }
    return this.speaker;
  }

  endCall(notifyPeers = true, reason = 'ended') {
    const callId = this.callId;
    const primary = this.primaryPeerId;
    const duration = this.seconds;
    const dir = this.direction;
    const peerIds = Array.from(this.peers.keys());

    if (notifyPeers && callId) {
      for (const pid of peerIds) {
        this.sendSignal(pid, { type: 'call_hangup', callId }).catch(() => {});
      }
    }

    this.cleanup();
    if (primary) {
      this.onEnded({ peerId: primary, callId, duration, direction: dir, reason });
    }
  }

  cleanup() {
    clearInterval(this.timerId);
    clearTimeout(this.ringTimeoutId);
    this.timerId = null;
    this.ringTimeoutId = null;

    for (const entry of this.peers.values()) {
      try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
      if (entry.audioEl) {
        try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
      }
    }
    this.peers.clear();

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    this.callId = null;
    this.primaryPeerId = null;
    this.muted = false;
    this.speaker = true;
    this.seconds = 0;
  }
}

/* =========================================================
   7. النغمات الناعمة ونغمة الرنين وفتح الصوت للموبايل (SoundKit)
   ========================================================= */

export const SoundKit = {
  _ringTimer: null,
  _ctx: null,

  unlock() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!this._ctx) this._ctx = new Ctx();
      if (this._ctx.state === 'suspended') this._ctx.resume();
    } catch (_) {}
  },

  playIncoming() {
    try {
      this.unlock();
      if (!this._ctx) return;
      const now = this._ctx.currentTime;
      const osc = this._ctx.createOscillator();
      const gain = this._ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(760, now);
      osc.frequency.exponentialRampToValueAtTime(1020, now + 0.11);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(this._ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    } catch (_) {}
  },

  startRingtone(mode = 'incoming') {
    this.stopRingtone();
    const beep = () => {
      try {
        this.unlock();
        if (!this._ctx) return;
        const now = this._ctx.currentTime;
        const osc = this._ctx.createOscillator();
        const gain = this._ctx.createGain();
        osc.type = 'sine';
        const freq = mode === 'incoming' ? 523.25 : 440;
        osc.frequency.setValueAtTime(freq, now);
        if (mode === 'incoming') osc.frequency.setValueAtTime(659.25, now + 0.18);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
        osc.connect(gain);
        gain.connect(this._ctx.destination);
        osc.start(now);
        osc.stop(now + 0.48);
      } catch (_) {}
    };
    beep();
    this._ringTimer = setInterval(beep, mode === 'incoming' ? 1800 : 2600);
  },

  stopRingtone() {
    if (this._ringTimer) {
      clearInterval(this._ringTimer);
      this._ringTimer = null;
    }
  }
};
