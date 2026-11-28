/* =========================================================
   BarqChat v6 Turbo — محرك الضغط الأقصى، التشفير، والمكالمات الخاطفة
   deflate-raw Compression + WebP Media + Multi-Key AES-256-GCM
   ICE-Batched Low-Bitrate (16kbps Opus) 3-Way Calls + MediaSession
   ========================================================= */

// خوادم ربط سريعة وخفيفة للإنترنت الضعيف (STUN فائق السرعة + TURN احتياطي واحد بلا انتظار مسبق)
const VOICE_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  }
];

function arrayBufferToBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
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
   0. محرك الضغط الثنائي الأصلي في المتصفح (deflate-raw)
   ========================================================= */

async function compressBytes(uint8) {
  if (uint8.byteLength < 96 || typeof CompressionStream !== 'function') {
    return { bytes: uint8, compressed: false };
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const writePromise = writer.write(uint8).then(() => writer.close());
    const readPromise = new Response(cs.readable).arrayBuffer();
    const [, buf] = await Promise.all([writePromise, readPromise]);
    const out = new Uint8Array(buf);
    if (out.byteLength < uint8.byteLength) {
      return { bytes: out, compressed: true };
    }
    return { bytes: uint8, compressed: false };
  } catch (_) {
    return { bytes: uint8, compressed: false };
  }
}

async function decompressBytes(uint8) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('المتصفح لا يدعم فك ضغط deflate-raw.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(uint8).then(() => writer.close());
  const readPromise = new Response(ds.readable).arrayBuffer();
  const [, buf] = await Promise.all([writePromise, readPromise]);
  return new Uint8Array(buf);
}

// تحسين إعدادات صوت Opus داخل SDP للعمل بنقاء فائق على الإنترنت الضعيف (16kbps + DTX + FEC)
function optimizeAudioSdp(sdp, maxBitrate = 16000) {
  if (!sdp) return sdp;
  const opusMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i);
  if (!opusMatch) return sdp;
  const pt = opusMatch[1];
  const params = `maxaveragebitrate=${maxBitrate};useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0`;
  const fmtpRegex = new RegExp(`a=fmtp:${pt}\\s+([^\\r\\n]+)`, 'i');
  if (fmtpRegex.test(sdp)) {
    return sdp.replace(fmtpRegex, (line, existing) => {
      const cleaned = existing
        .replace(/;?\s*maxaveragebitrate=\d+/gi, '')
        .replace(/;?\s*usedtx=\d+/gi, '')
        .replace(/;?\s*stereo=\d+/gi, '');
      return `a=fmtp:${pt} ${cleaned};${params}`;
    });
  }
  return sdp.replace(opusMatch[0], `${opusMatch[0]}\r\na=fmtp:${pt} ${params}`);
}

/* =========================================================
   1. التطبيع الذكي لأسماء المستخدمين (@username)
   ========================================================= */

export function normalizeArabicDigits(str) {
  const arabicNums = '٠١٢٣٤٥٦٧٨٩';
  const persianNums = '۰۱۲۳۴۵۶۷۸۹';
  return String(str || '')
    .replace(/[٠-٩]/g, (d) => String(arabicNums.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(persianNums.indexOf(d)));
}

export function normalizeUsername(raw) {
  return normalizeArabicDigits(raw)
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function isValidUsername(username) {
  const u = normalizeUsername(username);
  return /^[a-z0-9][a-z0-9_-]{2,23}$/.test(u);
}

export function generateRandomUsername() {
  const prefixes = ['barq', 'noor', 'saqr', 'fahd', 'najm', 'raad', 'shihab', 'sayf', 'rawi', 'qamar'];
  const rand = new Uint32Array(2);
  crypto.getRandomValues(rand);
  const word = prefixes[rand[0] % prefixes.length];
  const num = 1000 + (rand[1] % 9000);
  return `${word}_${num}`;
}

export function extractUsernameFromText(raw) {
  const str = normalizeArabicDigits(raw).trim();
  if (!str) return null;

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
   2. حزمة التشفير المضغوط فائق السرعة ورقم الأمان (CryptoKit)
   ========================================================= */

const importedPublicKeyCache = new Map();
let cachedPrivateKeyRaw = null;
let cachedPrivateKeyObj = null;

async function getImportedPublicKey(publicKeyBase64) {
  if (importedPublicKeyCache.has(publicKeyBase64)) {
    return importedPublicKeyCache.get(publicKeyBase64);
  }
  const keyObj = await crypto.subtle.importKey(
    'spki',
    base64ToArrayBuffer(publicKeyBase64),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );
  if (importedPublicKeyCache.size > 120) importedPublicKeyCache.clear();
  importedPublicKeyCache.set(publicKeyBase64, keyObj);
  return keyObj;
}

async function getImportedPrivateKey(privateKeyBase64) {
  if (cachedPrivateKeyObj && cachedPrivateKeyRaw === privateKeyBase64) {
    return cachedPrivateKeyObj;
  }
  cachedPrivateKeyObj = await crypto.subtle.importKey(
    'pkcs8',
    base64ToArrayBuffer(privateKeyBase64),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt']
  );
  cachedPrivateKeyRaw = privateKeyBase64;
  return cachedPrivateKeyObj;
}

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

  async hashSecret(secret, salt = 'barqchat-v5') {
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

  // ضغط وتشفير الحزمة مرة واحدة ثم تغليف المفتاح السريع لكل جهاز مستهدف بالتوازي
  async encryptPayloadMulti(deviceEntries, plainText) {
    const encoded = new TextEncoder().encode(plainText);
    const { bytes, compressed } = await compressBytes(encoded);

    const aesKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt']
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      bytes
    );

    const rawAes = await crypto.subtle.exportKey('raw', aesKey);
    const ivB64 = arrayBufferToBase64(iv);
    const cipherB64 = arrayBufferToBase64(cipherBuf);

    const results = await Promise.all(
      deviceEntries.map(async ({ deviceId, publicKey }) => {
        try {
          const pubKey = await getImportedPublicKey(publicKey);
          const wrappedKey = await crypto.subtle.encrypt(
            { name: 'RSA-OAEP' },
            pubKey,
            rawAes
          );
          const enc = { k: arrayBufferToBase64(wrappedKey), iv: ivB64, c: cipherB64 };
          if (compressed) enc.z = 1;
          return { deviceId, enc };
        } catch (_) {
          return null;
        }
      })
    );

    return results.filter(Boolean);
  },

  async encryptPayload(publicKeyBase64, plainText) {
    const res = await this.encryptPayloadMulti(
      [{ deviceId: 'single', publicKey: publicKeyBase64 }],
      plainText
    );
    if (!res.length) throw new Error('تعذر تشفير الرسالة.');
    return res[0].enc;
  },

  async decryptPayload(privateKeyBase64, payload) {
    const privKey = await getImportedPrivateKey(privateKeyBase64);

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

    let finalBytes = new Uint8Array(plainBuf);
    if (payload.z === 1) {
      finalBytes = await decompressBytes(finalBytes);
    }

    return new TextDecoder().decode(finalBytes);
  },

  async generateSafetyNumber(idA, pubA = '', idB = '', pubB = '') {
    const pair = [
      `${normalizeUsername(idA)}:${String(pubA).slice(0, 64)}`,
      `${normalizeUsername(idB)}:${String(pubB).slice(0, 64)}`
    ].sort().join('|');

    const h1 = await this.sha256Hex(`safety-v5-a:${pair}`);
    const h2 = await this.sha256Hex(`safety-v5-b:${h1}:${pair}`);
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
    const cleanCode = normalizeArabicDigits(inputCode).replace(/\s+/g, '');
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
   3. ضغط الصور الأقصى (WebP + بديل JPEG) وأدوات التنسيق
   ========================================================= */

let webpSupportedCache = null;
function supportsWebPEncode() {
  if (webpSupportedCache !== null) return webpSupportedCache;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    webpSupportedCache = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch (_) {
    webpSupportedCache = false;
  }
  return webpSupportedCache;
}

export const MediaKit = {
  // صورة شخصية فائقة الخفة (أقل من 8 كيلوبايت) لضمان سرعة المزامنة
  compressAvatar(file) {
    return this._resizeImage(file, 160, 0.62, true);
  },

  // ضغط صور الدردشة بصيغة WebP لتصل بسرعة حتى على إنترنت ضعيف
  compressChatImage(file) {
    return this._resizeImage(file, 960, 0.68, false);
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
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

          const useWebp = supportsWebPEncode();
          const mimeType = useWebp ? 'image/webp' : 'image/jpeg';
          const ext = useWebp ? '.webp' : '.jpg';
          const dataUrl = canvas.toDataURL(mimeType, quality);
          const approxBytes = Math.round((dataUrl.length * 3) / 4);

          resolve({
            dataUrl,
            size: approxBytes,
            mimeType,
            fileName: (file.name || `image${ext}`).replace(/\.[^.]+$/, ext)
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
        return reject(new Error('حجم الملف يتجاوز 2.5 ميجابايت — يُنصح بضغطه لسرعة الإرسال.'));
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

export function formatLastSeen(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const timeStr = d.toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) {
    return `آخر ظهور اليوم ${timeStr}`;
  }
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) {
    return `آخر ظهور أمس ${timeStr}`;
  }
  const dateStr = d.toLocaleDateString('ar-SA', { day: 'numeric', month: 'short' });
  return `آخر ظهور ${dateStr} ${timeStr}`;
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
   4. مسجّل الصوت المضغوط للإنترنت الضعيف (16kbps Opus)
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

    // معدل 16 كيلوبت/ثانية: دقيقة صوت كاملة بحجم ~120 كيلوبايت فقط!
    const opts = { audioBitsPerSecond: 16000 };
    if (this.mimeType) opts.mimeType = this.mimeType;

    try {
      this.mediaRecorder = new MediaRecorder(this.stream, opts);
    } catch (_) {
      this.mediaRecorder = new MediaRecorder(this.stream);
    }

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    this.mediaRecorder.start(250);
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
   6. محرك المكالمات الخاطفة والمستمرة للإنترنت الضعيف (VoiceCallEngine)
   - تجميع عناوين ICE في حزمة واحدة (يخفض طلبات الشبكة بنسبة 90%)
   - صوت Opus مضغوط 16kbps (مع DTX + FEC) + فيديو منخفض الاستهلاك
   - استمرار كامل في الخلفية وعند قفل الشاشة (Media Session API)
   ========================================================= */

export class VoiceCallEngine {
  constructor(options) {
    this.sendSignal = options.sendSignal;
    this.audioContainer = options.audioContainer;
    this.videoStageEl = options.videoStageEl;
    this.remoteVideosGrid = options.remoteVideosGrid;
    this.localVideoEl = options.localVideoEl;
    this.onStateChange = options.onStateChange || (() => {});
    this.onParticipantsChange = options.onParticipantsChange || (() => {});
    this.onVideoStateChange = options.onVideoStateChange || (() => {});
    this.onTimerTick = options.onTimerTick || (() => {});
    this.onEnded = options.onEnded || (() => {});

    this.localAudioStream = null;
    this.localVideoStream = null;
    this.videoEnabled = false;
    this.facingMode = 'user';
    this.callId = null;
    this.direction = null;
    this.primaryPeerId = null;
    this.peers = new Map();
    this.muted = false;
    this.speaker = true;
    this.timerId = null;
    this.ringTimeoutId = null;
    this.seconds = 0;
    this.wakeLock = null;
    this._keepAliveOsc = null;
    this._keepAliveCtx = null;
  }

  isActive() {
    return Boolean(this.callId);
  }

  canAddParticipant() {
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

  _activateBackgroundSession() {
    try {
      if ('mediaSession' in navigator) {
        const names = this.getParticipantsList().map((p) => p.name).join(' و ') || 'مكالمة BarqChat';
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'مكالمة مشفرة جارية',
          artist: names,
          album: 'BarqChat'
        });
        navigator.mediaSession.playbackState = 'playing';
        navigator.mediaSession.setActionHandler('hangup', () => this.endCall(true, 'ended'));
        navigator.mediaSession.setActionHandler('pause', () => this.toggleMute());
        navigator.mediaSession.setActionHandler('play', () => {
          if (this.muted) this.toggleMute();
        });
      }
    } catch (_) {}

    try {
      if (!this._keepAliveCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) {
          this._keepAliveCtx = new Ctx();
          const osc = this._keepAliveCtx.createOscillator();
          const gain = this._keepAliveCtx.createGain();
          gain.gain.value = 0.00001;
          osc.connect(gain);
          gain.connect(this._keepAliveCtx.destination);
          osc.start();
          this._keepAliveOsc = osc;
        }
      }
    } catch (_) {}

    try {
      if ('wakeLock' in navigator && !this.wakeLock) {
        navigator.wakeLock.request('screen').then((wl) => { this.wakeLock = wl; }).catch(() => {});
      }
    } catch (_) {}
  }

  _deactivateBackgroundSession() {
    try {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
    } catch (_) {}
    try {
      if (this._keepAliveOsc) { this._keepAliveOsc.stop(); this._keepAliveOsc = null; }
      if (this._keepAliveCtx) { this._keepAliveCtx.close(); this._keepAliveCtx = null; }
    } catch (_) {}
    try {
      if (this.wakeLock) { this.wakeLock.release(); this.wakeLock = null; }
    } catch (_) {}
  }

  async _ensureLocalAudio() {
    if (this.localAudioStream) return this.localAudioStream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم المكالمات الصوتية.');
    }
    this.localAudioStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1
      },
      video: false
    });
    return this.localAudioStream;
  }

  _refreshRemoteVideosLayout() {
    if (!this.remoteVideosGrid || !this.videoStageEl) return;
    const activeVideos = Array.from(this.peers.values()).filter((p) => p.videoEl && p.videoEl.srcObject);
    this.remoteVideosGrid.classList.toggle('two-peers', activeVideos.length >= 2);
    const showStage = this.videoEnabled || activeVideos.length > 0;
    this.videoStageEl.classList.toggle('hidden', !showStage);
  }

  _flushOutboundIceBatch(peerId, entry) {
    clearTimeout(entry.iceFlushTimer);
    entry.iceFlushTimer = null;
    if (!this.callId || entry.outIceBatch.length === 0) return;

    const batch = entry.outIceBatch.splice(0, entry.outIceBatch.length);
    this.sendSignal(peerId, {
      type: 'call_ice_batch',
      callId: this.callId,
      candidates: batch
    }).catch(() => {});
  }

  _applyVideoBitrateLimit(sender) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      // سقف 280 كيلوبت/ثانية للفيديو حتى يبقى سلساً على شبكات الجوال الضعيفة
      params.encodings[0].maxBitrate = 280000;
      sender.setParameters(params).catch(() => {});
    } catch (_) {}
  }

  _createPeerEntry(peerId, meta = {}) {
    if (this.peers.has(peerId)) {
      const existing = this.peers.get(peerId);
      existing.meta = { ...existing.meta, ...meta };
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: VOICE_ICE_SERVERS,
      iceCandidatePoolSize: 2,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require'
    });

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = this.speaker ? 1.0 : 0.45;
    if (this.audioContainer) this.audioContainer.appendChild(audioEl);

    const entry = {
      pc,
      audioEl,
      videoEl: null,
      pendingIce: [],
      outIceBatch: [],
      iceFlushTimer: null,
      connected: false,
      disconnectTimer: null,
      meta: { name: meta.name || peerId, avatar: meta.avatar || '' }
    };

    this.localAudioStream.getTracks().forEach((track) => pc.addTrack(track, this.localAudioStream));
    if (this.videoEnabled && this.localVideoStream) {
      this.localVideoStream.getVideoTracks().forEach((track) => {
        const sender = pc.addTrack(track, this.localVideoStream);
        this._applyVideoBitrateLimit(sender);
      });
    }

    // تجميع عناوين ICE وإرسالها دفعة واحدة كل 180 مللي ثانية (بدلاً من 30 طلباً متفرقاً)
    pc.onicecandidate = (e) => {
      if (!this.callId) return;
      if (e.candidate) {
        entry.outIceBatch.push(e.candidate.toJSON());
        if (!entry.iceFlushTimer) {
          entry.iceFlushTimer = setTimeout(() => this._flushOutboundIceBatch(peerId, entry), 180);
        }
      } else {
        this._flushOutboundIceBatch(peerId, entry);
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams && e.streams[0];
      if (!stream) return;

      if (e.track.kind === 'audio') {
        audioEl.srcObject = stream;
        audioEl.volume = this.speaker ? 1.0 : 0.45;
        audioEl.play().catch(() => {});
      } else if (e.track.kind === 'video') {
        if (!entry.videoEl) {
          const vid = document.createElement('video');
          vid.autoplay = true;
          vid.playsInline = true;
          vid.className = 'remote-video-tile';
          entry.videoEl = vid;
          if (this.remoteVideosGrid) this.remoteVideosGrid.appendChild(vid);
        }
        entry.videoEl.srcObject = stream;
        entry.videoEl.play().catch(() => {});
        this._refreshRemoteVideosLayout();

        e.track.onended = () => {
          if (entry.videoEl) {
            entry.videoEl.remove();
            entry.videoEl = null;
          }
          this._refreshRemoteVideosLayout();
        };
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(this.ringTimeoutId);
        clearTimeout(entry.disconnectTimer);
        entry.connected = true;
        this._activateBackgroundSession();
        this.onStateChange('connected');
        this.onParticipantsChange(this.getParticipantsList());
        this._startTimer();
      } else if (st === 'disconnected') {
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = setTimeout(() => {
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            this._removePeer(peerId, 'connection_lost');
          }
        }, 8000);
      } else if (st === 'failed' || st === 'closed') {
        clearTimeout(entry.disconnectTimer);
        this._removePeer(peerId, 'connection_lost');
      }
    };

    this.peers.set(peerId, entry);
    this.onParticipantsChange(this.getParticipantsList());
    return entry;
  }

  async startOutgoingCall(peerId, callId, meta = {}, { withVideo = false } = {}) {
    this.cleanup();
    this.callId = callId;
    this.direction = 'out';
    this.primaryPeerId = peerId;
    this.seconds = 0;

    await this._ensureLocalAudio();
    if (withVideo) await this._startLocalVideoStream();

    const entry = this._createPeerEntry(peerId, meta);
    const offer = await entry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    offer.sdp = optimizeAudioSdp(offer.sdp, 16000);
    await entry.pc.setLocalDescription(offer);

    this._activateBackgroundSession();
    this.onStateChange('calling');
    await this.sendSignal(peerId, {
      type: 'call_offer',
      callId,
      sdp: offer.sdp,
      withVideo,
      existingPeers: []
    });

    this.ringTimeoutId = setTimeout(() => {
      const anyConnected = Array.from(this.peers.values()).some((p) => p.connected);
      if (!anyConnected && this.isActive()) {
        this.endCall(true, 'no_answer');
      }
    }, 35000);
  }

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
    const offer = await entry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    offer.sdp = optimizeAudioSdp(offer.sdp, 16000);
    await entry.pc.setLocalDescription(offer);

    await this.sendSignal(peerId, {
      type: 'call_offer',
      callId: this.callId,
      sdp: offer.sdp,
      withVideo: this.videoEnabled,
      existingPeers
    });
  }

  async acceptIncomingCall(peerId, callId, offerSdp, meta = {}, existingPeers = [], withVideo = false) {
    this.cleanup();
    this.callId = callId;
    this.direction = 'in';
    this.primaryPeerId = peerId;
    this.seconds = 0;

    await this._ensureLocalAudio();
    if (withVideo) await this._startLocalVideoStream();

    const entry = this._createPeerEntry(peerId, meta);
    await entry.pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
    await this._flushPendingIce(entry);

    const answer = await entry.pc.createAnswer();
    answer.sdp = optimizeAudioSdp(answer.sdp, 16000);
    await entry.pc.setLocalDescription(answer);

    this._activateBackgroundSession();
    this.onStateChange('connecting');
    await this.sendSignal(peerId, {
      type: 'call_answer',
      callId,
      sdp: answer.sdp
    });

    for (const other of (existingPeers || [])) {
      if (!other || !other.id || other.id === peerId || this.peers.size >= 2) continue;
      const peerEntry = this._createPeerEntry(other.id, { name: other.name, avatar: other.avatar });
      const meshOffer = await peerEntry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
      meshOffer.sdp = optimizeAudioSdp(meshOffer.sdp, 16000);
      await peerEntry.pc.setLocalDescription(meshOffer);
      await this.sendSignal(other.id, {
        type: 'call_mesh_offer',
        callId,
        sdp: meshOffer.sdp
      });
    }
  }

  async _startLocalVideoStream() {
    this.localVideoStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: this.facingMode, width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 18, max: 24 } },
      audio: false
    });
    this.videoEnabled = true;
    if (this.localVideoEl) {
      this.localVideoEl.srcObject = this.localVideoStream;
      this.localVideoEl.classList.remove('hidden');
      this.localVideoEl.play().catch(() => {});
    }
    this._refreshRemoteVideosLayout();
    this.onVideoStateChange(true);
  }

  async toggleVideo() {
    if (!this.isActive()) return false;

    if (!this.videoEnabled) {
      await this._startLocalVideoStream();
      const vTrack = this.localVideoStream.getVideoTracks()[0];
      for (const [peerId, entry] of this.peers.entries()) {
        const sender = entry.pc.addTrack(vTrack, this.localVideoStream);
        this._applyVideoBitrateLimit(sender);
        const offer = await entry.pc.createOffer();
        offer.sdp = optimizeAudioSdp(offer.sdp, 16000);
        await entry.pc.setLocalDescription(offer);
        await this.sendSignal(peerId, { type: 'call_renegotiate', callId: this.callId, sdp: offer.sdp });
      }
      return true;
    } else {
      if (this.localVideoStream) {
        this.localVideoStream.getVideoTracks().forEach((t) => t.stop());
        this.localVideoStream = null;
      }
      this.videoEnabled = false;
      if (this.localVideoEl) {
        this.localVideoEl.srcObject = null;
        this.localVideoEl.classList.add('hidden');
      }
      for (const [peerId, entry] of this.peers.entries()) {
        entry.pc.getSenders().forEach((sender) => {
          if (sender.track && sender.track.kind === 'video') {
            try { entry.pc.removeTrack(sender); } catch (_) {}
          }
        });
        this.sendSignal(peerId, { type: 'call_video_off', callId: this.callId }).catch(() => {});
      }
      this._refreshRemoteVideosLayout();
      this.onVideoStateChange(false);
      return false;
    }
  }

  async flipCamera() {
    if (!this.videoEnabled) return;
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    if (this.localVideoStream) {
      this.localVideoStream.getVideoTracks().forEach((t) => t.stop());
    }
    this.localVideoStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: this.facingMode, width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 18, max: 24 } },
      audio: false
    });
    const newTrack = this.localVideoStream.getVideoTracks()[0];
    if (this.localVideoEl) this.localVideoEl.srcObject = this.localVideoStream;
    for (const entry of this.peers.values()) {
      const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) await sender.replaceTrack(newTrack);
    }
  }

  async _addRemoteIceCandidate(entry, candidate) {
    if (!candidate) return;
    if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
      try { await entry.pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
    } else {
      entry.pendingIce.push(candidate);
    }
  }

  async handleSignal(sig) {
    if (!sig || !this.callId || (sig.callId && sig.callId !== this.callId)) return;
    const fromId = sig.fromUsername;
    if (!fromId) return;

    if (sig.type === 'call_mesh_offer' && this.peers.size < 2) {
      await this._ensureLocalAudio();
      const entry = this._createPeerEntry(fromId, { name: sig.fromName, avatar: sig.fromAvatar });
      await entry.pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp });
      await this._flushPendingIce(entry);
      const answer = await entry.pc.createAnswer();
      answer.sdp = optimizeAudioSdp(answer.sdp, 16000);
      await entry.pc.setLocalDescription(answer);
      await this.sendSignal(fromId, { type: 'call_answer', callId: this.callId, sdp: answer.sdp });
      return;
    }

    const entry = this.peers.get(fromId);
    if (!entry) return;

    if (sig.type === 'call_renegotiate') {
      await entry.pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp });
      const answer = await entry.pc.createAnswer();
      answer.sdp = optimizeAudioSdp(answer.sdp, 16000);
      await entry.pc.setLocalDescription(answer);
      await this.sendSignal(fromId, { type: 'call_answer', callId: this.callId, sdp: answer.sdp });
      return;
    }

    if (sig.type === 'call_video_off') {
      if (entry.videoEl) {
        entry.videoEl.remove();
        entry.videoEl = null;
      }
      this._refreshRemoteVideosLayout();
      return;
    }

    if (sig.type === 'call_answer') {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp });
        await this._flushPendingIce(entry);
      }
      return;
    }

    if (sig.type === 'call_ice_batch' && Array.isArray(sig.candidates)) {
      for (const c of sig.candidates) {
        await this._addRemoteIceCandidate(entry, c);
      }
      return;
    }

    if (sig.type === 'call_ice' && sig.candidate) {
      await this._addRemoteIceCandidate(entry, sig.candidate);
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
    clearTimeout(entry.disconnectTimer);
    clearTimeout(entry.iceFlushTimer);
    try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
    if (entry.audioEl) {
      try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
    }
    if (entry.videoEl) {
      try { entry.videoEl.srcObject = null; entry.videoEl.remove(); } catch (_) {}
    }
    this.peers.delete(peerId);
    this._refreshRemoteVideosLayout();
    this.onParticipantsChange(this.getParticipantsList());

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
    if (this.localAudioStream) {
      this.localAudioStream.getAudioTracks().forEach((t) => { t.enabled = !this.muted; });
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
    this._deactivateBackgroundSession();

    for (const entry of this.peers.values()) {
      clearTimeout(entry.disconnectTimer);
      clearTimeout(entry.iceFlushTimer);
      try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
      if (entry.audioEl) {
        try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
      }
      if (entry.videoEl) {
        try { entry.videoEl.srcObject = null; entry.videoEl.remove(); } catch (_) {}
      }
    }
    this.peers.clear();

    if (this.localAudioStream) {
      this.localAudioStream.getTracks().forEach((t) => t.stop());
      this.localAudioStream = null;
    }
    if (this.localVideoStream) {
      this.localVideoStream.getTracks().forEach((t) => t.stop());
      this.localVideoStream = null;
    }
    this.videoEnabled = false;
    if (this.localVideoEl) {
      this.localVideoEl.srcObject = null;
      this.localVideoEl.classList.add('hidden');
    }
    if (this.videoStageEl) this.videoStageEl.classList.add('hidden');

    this.callId = null;
    this.primaryPeerId = null;
    this.muted = false;
    this.speaker = true;
    this.seconds = 0;
  }
}

/* =========================================================
   7. الأصوات القوية والواضحة والاهتزاز التفاعلي (SoundKit)
   ========================================================= */

export const SoundKit = {
  enabled: true,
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

  haptic(pattern = 18) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (_) {}
  },

  playSend() {
    this.haptic(14);
    if (!this.enabled) return;
    try {
      this.unlock();
      if (!this._ctx) return;
      const now = this._ctx.currentTime;
      const osc = this._ctx.createOscillator();
      const gain = this._ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(840, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.09, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.connect(gain);
      gain.connect(this._ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch (_) {}
  },

  playInChatBubble() {
    this.haptic([18, 30, 18]);
    if (!this.enabled) return;
    try {
      this.unlock();
      if (!this._ctx) return;
      const now = this._ctx.currentTime;
      const osc = this._ctx.createOscillator();
      const gain = this._ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.09);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.16, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain);
      gain.connect(this._ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    } catch (_) {}
  },

  playIncoming() {
    this.haptic([40, 50, 40]);
    if (!this.enabled) return;
    try {
      this.unlock();
      if (!this._ctx) return;
      const now = this._ctx.currentTime;

      const playTone = (freq, start, dur) => {
        const osc = this._ctx.createOscillator();
        const gain = this._ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(this._ctx.destination);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      };

      playTone(784, now, 0.16);
      playTone(1046.5, now + 0.14, 0.24);
    } catch (_) {}
  },

  startRingtone(mode = 'incoming') {
    this.stopRingtone();
    const ring = () => {
      if (mode === 'incoming') this.haptic([220, 120, 220]);
      if (!this.enabled && mode !== 'incoming') return;
      try {
        this.unlock();
        if (!this._ctx) return;
        const now = this._ctx.currentTime;
        const osc = this._ctx.createOscillator();
        const gain = this._ctx.createGain();
        osc.type = 'sine';

        if (mode === 'incoming') {
          osc.frequency.setValueAtTime(587.33, now);
          osc.frequency.setValueAtTime(783.99, now + 0.18);
          osc.frequency.setValueAtTime(987.77, now + 0.36);
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
          osc.connect(gain);
          gain.connect(this._ctx.destination);
          osc.start(now);
          osc.stop(now + 0.65);
        } else {
          osc.frequency.setValueAtTime(440, now);
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.exponentialRampToValueAtTime(0.11, now + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
          osc.connect(gain);
          gain.connect(this._ctx.destination);
          osc.start(now);
          osc.stop(now + 0.48);
        }
      } catch (_) {}
    };
    ring();
    this._ringTimer = setInterval(ring, mode === 'incoming' ? 1700 : 2500);
  },

  stopRingtone() {
    if (this._ringTimer) {
      clearInterval(this._ringTimer);
      this._ringTimer = null;
    }
  }
};
