/* =========================================================
   BarqChat — محرك التشفير والنقل المباشر بدون سحابة (P2P)
   Web Crypto API + WebRTC DataChannels + Voice RAM Recorder
   ========================================================= */

// قائمة كلمات عربية واضحة لتوليد عبارة الاسترداد السرية (12 كلمة)
const ARABIC_WORDLIST = [
  'برق', 'سحاب', 'جبل', 'نجم', 'قمر', 'شمس', 'بحر', 'نهر',
  'صقر', 'نسر', 'فجر', 'غيث', 'مطر', 'ريح', 'نور', 'ظل',
  'سيف', 'درع', 'حصن', 'برج', 'بوابة', 'مفتاح', 'بوصلة', 'خريطة',
  'واحة', 'نخيل', 'زيتون', 'رمان', 'زعفران', 'عنبر', 'مسك', 'مرجان',
  'ياقوت', 'زمرد', 'لؤلؤ', 'فضة', 'ذهب', 'حديد', 'صخر', 'رمل',
  'قلم', 'كتاب', 'ورقة', 'حبر', 'رسالة', 'ختم', 'عهد', 'وعد',
  'أمان', 'سلام', 'حرية', 'وطن', 'أرض', 'سماء', 'أفق', 'مدار',
  'شعلة', 'منارة', 'ميناء', 'سفينة', 'شراع', 'موج', 'صدى', 'وميض'
];

// رموز التحقق البصري المشتقة من مفاتيح التشفير (4 رموز موحدة لدى الطرفين)
const VERIFY_EMOJIS = [
  '🦅', '⚡', '🛡️', '🔑', '🧭', '🌙', '🔥', '🌊',
  '🏔️', '🛰️', '⚓', '💎', '🔒', '🌟', '🌿', '🦁',
  '🕊️', '🧿', '📡', '🪐', '⚔️', '🏛️', '🌋', '☀️'
];

// خوادم STUN عامة لتجاوز الجدران النارية وتأسيس النفق المباشر
const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' }
];

const CHUNK_SIZE = 16384; // 16 كيلوبايت لكل حزمة لضمان ثبات النقل على جميع الهواتف
const MAX_BUFFERED_AMOUNT = 262144; // 256 كيلوبايت حد التحكم بتدفق الذاكرة

/* =========================================================
   أدوات التحويل الثنائي (Base64 / Base32 / Hex)
   ========================================================= */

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
  const cleaned = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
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
   1. حزمة التشفير والأمان (CryptoKit)
   ========================================================= */

export const CryptoKit = {
  // تجزئة SHA-256
  async sha256Hex(text) {
    const data = new TextEncoder().encode(String(text));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return bufferToHex(hash);
  },

  // تجزئة آمنة لكلمة المرور أو رمز PIN باستخدام PBKDF2
  async hashSecret(secret, salt = 'barqchat-v1-salt') {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(salt),
        iterations: 100000,
        hash: 'SHA-256'
      },
      keyMaterial,
      256
    );
    return bufferToHex(bits);
  },

  // توليد هوية بارق فريدة ومعقدة عشوائياً (Barq ID)
  generateBarqId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const segment = (len) => {
      const rand = new Uint8Array(len);
      crypto.getRandomValues(rand);
      let s = '';
      for (let i = 0; i < len; i++) {
        s += chars[rand[i] % chars.length];
      }
      return s;
    };
    return `BRQ-${segment(4)}-${segment(4)}-${segment(4)}`;
  },

  // توليد معرّف فريد للجهاز الحالي
  generateDeviceId() {
    const rand = new Uint8Array(6);
    crypto.getRandomValues(rand);
    return `DEV-${bufferToHex(rand).toUpperCase()}`;
  },

  // توليد عبارة استرداد سرية من 12 كلمة عربية
  generateRecoveryPhrase() {
    const rand = new Uint8Array(12);
    crypto.getRandomValues(rand);
    const words = [];
    for (let i = 0; i < 12; i++) {
      words.push(ARABIC_WORDLIST[rand[i] % ARABIC_WORDLIST.length]);
    }
    return words;
  },

  // درع إثبات العمل الخفيف ضد هجمات البوتات (Proof-of-Work)
  async solveProofOfWork(seed, difficulty = 3) {
    const prefix = '0'.repeat(difficulty);
    const start = performance.now();
    let nonce = 0;
    while (true) {
      const hash = await this.sha256Hex(`${seed}:${nonce}`);
      if (hash.startsWith(prefix)) {
        return {
          nonce,
          hash,
          elapsedMs: Math.round(performance.now() - start)
        };
      }
      nonce++;
      // إتاحة نفس قصير لواجهة المتصفح كل 250 محاولة لئلا تتجمد الشاشة
      if (nonce % 250 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  },

  // توليد زوج مفاتيح RSA-OAEP (2048-bit) لتشفير الصندوق الأعمى المؤقت عند غياب الطرف الآخر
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

  // تشفير هجين (AES-256-GCM + RSA-OAEP) لرسائل صندوق الانتظار الأعمى
  async encryptForPublicKey(publicKeyBase64, plainText) {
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

  // فك التشفير الهجين بالمفتاح الخاص المحفوظ على الجهاز فقط
  async decryptWithPrivateKey(privateKeyBase64, payload) {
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

  // اشتقاق 4 رموز تحقق بصرية موحدة بين الطرفين لإثبات عدم وجود تنصت
  async deriveEmojiVerification(idA, idB, pubA = '', pubB = '') {
    const pair = [
      `${idA}:${pubA.slice(0, 32)}`,
      `${idB}:${pubB.slice(0, 32)}`
    ].sort().join('|');
    const hex = await this.sha256Hex(`barq-verify:${pair}`);
    let emojis = '';
    for (let i = 0; i < 4; i++) {
      const byteVal = parseInt(hex.slice(i * 4, i * 4 + 4), 16);
      emojis += VERIFY_EMOJIS[byteVal % VERIFY_EMOJIS.length];
    }
    return emojis;
  },

  // توليد مفتاح التحقق بخطوتين (TOTP Base32) بدون بريد أو رقم هاتف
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

  // التحقق الفعلي من رمز TOTP المكوّن من 6 أرقام (متوافق مع Google/Microsoft Authenticator)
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
    // السماح بهامش ±30 ثانية لتفادي فرق توقيت الساعة بين الأجهزة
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
   2. درع فحص وتوعية الملفات قبل التحميل
   ========================================================= */

export function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

export function inspectFileSafety(fileName = '', mimeType = '') {
  const lower = fileName.toLowerCase();
  const ext = lower.includes('.') ? lower.split('.').pop() : '';

  const dangerousExts = [
    'apk', 'exe', 'msi', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'scr', 'jar', 'dmg', 'pkg', 'html', 'htm', 'js'
  ];
  const archiveExts = ['zip', 'rar', '7z', 'tar', 'gz'];
  const imageExts = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
  const videoExts = ['mp4', 'webm', 'mov', 'mkv'];
  const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'webm'];

  if (dangerousExts.includes(ext)) {
    return {
      kind: 'executable',
      level: 'warn',
      icon: '⚠️',
      guidance: 'تنبيه أمني عالي: ملف تنفيذي أو برمجي — لا تقم بفتحه أو تثبيته إلا إذا كنت تثق بالمرسل ثقة تامة.'
    };
  }

  if (archiveExts.includes(ext)) {
    return {
      kind: 'archive',
      level: 'warn',
      icon: '🗜️',
      guidance: 'ملف مضغوط: افحص محتوياته بحذر قبل الفتح ولا تشغّل أي ملفات تنفيذية بداخله.'
    };
  }

  if (mimeType.startsWith('image/') || imageExts.includes(ext)) {
    return {
      kind: 'image',
      level: 'safe',
      icon: '🖼️',
      guidance: 'صورة قياسية منقولة مباشرة دون سحابة — جاهزة للعرض أو الحفظ على جهازك.'
    };
  }

  if (mimeType.startsWith('video/') || videoExts.includes(ext)) {
    return {
      kind: 'video',
      level: 'safe',
      icon: '🎬',
      guidance: 'مقطع فيديو منقول مباشرة بين الأجهزة — يمكنك تحميله وحفظه على جهازك.'
    };
  }

  if (mimeType.startsWith('audio/') || audioExts.includes(ext)) {
    return {
      kind: 'audio',
      level: 'safe',
      icon: '🎵',
      guidance: 'ملف صوتي مباشر — جاهز للاستماع أو التحميل.'
    };
  }

  return {
    kind: 'document',
    level: 'safe',
    icon: '📄',
    guidance: 'مستند قياسي منقول عبر نفق مشفر — جاهز للتحميل على جهازك.'
  };
}

/* =========================================================
   3. مسجّل الصوت المباشر في الذاكرة (بدون تخزين سحابي)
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
      throw new Error('المتصفح لا يدعم تسجيل الصوت أو أن الموقع لا يعمل عبر HTTPS.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.seconds = 0;

    const preferredTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus'
    ];
    this.mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    this.mediaRecorder = this.mimeType
      ? new MediaRecorder(this.stream, { mimeType: this.mimeType })
      : new MediaRecorder(this.stream);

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
   4. محرك الاتصال المباشر بين الأجهزة (BarqP2PEngine)
   ========================================================= */

export class BarqP2PEngine {
  constructor(options) {
    this.myBarqId = options.myBarqId;
    this.myDeviceId = options.myDeviceId;
    this.iceServers = options.iceServers || DEFAULT_ICE_SERVERS;
    this.sendSignal = options.sendSignal; // دالة تمرير إشارة الربط المؤقتة عبر Firebase
    this.onMessage = options.onMessage || (() => {});
    this.onFileProgress = options.onFileProgress || (() => {});
    this.onFileReceived = options.onFileReceived || (() => {});
    this.onConnectionState = options.onConnectionState || (() => {});
    this.onTyping = options.onTyping || (() => {});
    this.onCommand = options.onCommand || (() => {});

    // خريطة الاتصالات النشطة: peerKey = `${peerBarqId}::${peerDeviceId}`
    this.peers = new Map();
    // خريطة تجميع حزم الملفات الواردة في الذاكرة المؤقتة فقط
    this.incomingTransfers = new Map();
  }

  _peerKey(peerBarqId, peerDeviceId) {
    return `${peerBarqId}::${peerDeviceId}`;
  }

  // هل يوجد نفق مباشر مفتوح حالياً مع هذه الهوية (على أي من أجهزتها)؟
  isConnected(peerBarqId) {
    for (const entry of this.peers.values()) {
      if (entry.peerBarqId === peerBarqId && entry.dc && entry.dc.readyState === 'open') {
        return true;
      }
    }
    return false;
  }

  // الحصول على كل القنوات المفتوحة لهوية معينة (يدعم تعدد الأجهزة المعزول)
  _getOpenChannelsFor(peerBarqId) {
    const channels = [];
    for (const entry of this.peers.values()) {
      if (entry.peerBarqId === peerBarqId && entry.dc && entry.dc.readyState === 'open') {
        channels.push(entry.dc);
      }
    }
    return channels;
  }

  // تأسيس نفق WebRTC مباشر مع جهاز محدد لهوية معينة
  async connectToPeer(peerBarqId, peerDeviceId) {
    if (!peerBarqId || !peerDeviceId) return;
    if (peerBarqId === this.myBarqId && peerDeviceId === this.myDeviceId) return;

    const key = this._peerKey(peerBarqId, peerDeviceId);
    const existing = this.peers.get(key);
    if (existing && (existing.pc.connectionState === 'connected' || existing.pc.connectionState === 'connecting')) {
      return;
    }

    const entry = this._createPeerEntry(peerBarqId, peerDeviceId);
    const dc = entry.pc.createDataChannel('barq-direct-channel', { ordered: true });
    this._bindDataChannel(entry, dc);

    try {
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      await this.sendSignal(peerBarqId, peerDeviceId, {
        type: 'offer',
        sdp: offer.sdp,
        fromBarqId: this.myBarqId,
        fromDeviceId: this.myDeviceId
      });
    } catch (err) {
      console.error('[BarqP2P] تعذر إنشاء عرض الاتصال:', err);
    }
  }

  // معالجة إشارات الربط الواردة (Offer / Answer / ICE)
  async handleIncomingSignal(signal) {
    if (!signal || !signal.fromBarqId || !signal.fromDeviceId) return;
    const { fromBarqId, fromDeviceId, type } = signal;
    const key = this._peerKey(fromBarqId, fromDeviceId);

    let entry = this.peers.get(key);

    if (type === 'offer') {
      // حل تعارض الاتصال المتزامن (Glare Resolution) بحتمية ثابتة
      const myRank = `${this.myBarqId}::${this.myDeviceId}`;
      const peerRank = key;
      const isPolite = myRank < peerRank;

      if (entry && entry.pc.signalingState !== 'stable') {
        if (!isPolite) return; // الطرف الأعلى رتبة يتجاهل العرض المتصادم
        this._disposeEntry(key);
        entry = null;
      }

      if (!entry) {
        entry = this._createPeerEntry(fromBarqId, fromDeviceId);
      }

      try {
        await entry.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
        await this._flushPendingIce(entry);

        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        await this.sendSignal(fromBarqId, fromDeviceId, {
          type: 'answer',
          sdp: answer.sdp,
          fromBarqId: this.myBarqId,
          fromDeviceId: this.myDeviceId
        });
      } catch (err) {
        console.error('[BarqP2P] فشل معالجة عرض الاتصال:', err);
      }
      return;
    }

    if (type === 'answer' && entry) {
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          await this._flushPendingIce(entry);
        }
      } catch (err) {
        console.error('[BarqP2P] فشل تطبيق رد الاتصال:', err);
      }
      return;
    }

    if (type === 'ice' && signal.candidate) {
      if (!entry) {
        entry = this._createPeerEntry(fromBarqId, fromDeviceId);
      }
      if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
        } catch (_) {}
      } else {
        entry.pendingIce.push(signal.candidate);
      }
    }
  }

  _createPeerEntry(peerBarqId, peerDeviceId) {
    const key = this._peerKey(peerBarqId, peerDeviceId);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry = {
      key,
      peerBarqId,
      peerDeviceId,
      pc,
      dc: null,
      pendingIce: []
    };
    this.peers.set(key, entry);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal(peerBarqId, peerDeviceId, {
          type: 'ice',
          candidate: event.candidate.toJSON(),
          fromBarqId: this.myBarqId,
          fromDeviceId: this.myDeviceId
        });
      }
    };

    pc.ondatachannel = (event) => {
      this._bindDataChannel(entry, event.channel);
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      this.onConnectionState(peerBarqId, this.isConnected(peerBarqId) ? 'direct' : state);
      if (state === 'failed' || state === 'closed') {
        this._disposeEntry(key);
      }
    };

    return entry;
  }

  _bindDataChannel(entry, dc) {
    entry.dc = dc;
    dc.bufferedAmountLowThreshold = 65536;

    dc.onopen = () => {
      this.onConnectionState(entry.peerBarqId, 'direct');
    };

    dc.onclose = () => {
      this.onConnectionState(entry.peerBarqId, this.isConnected(entry.peerBarqId) ? 'direct' : 'disconnected');
    };

    dc.onmessage = (event) => {
      try {
        const packet = JSON.parse(event.data);
        this._handlePacket(entry.peerBarqId, entry.peerDeviceId, packet);
      } catch (err) {
        console.error('[BarqP2P] حزمة بيانات غير صالحة:', err);
      }
    };
  }

  async _flushPendingIce(entry) {
    while (entry.pendingIce.length > 0) {
      const cand = entry.pendingIce.shift();
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (_) {}
    }
  }

  _handlePacket(fromBarqId, fromDeviceId, packet) {
    switch (packet.type) {
      case 'chat_text':
        this.onMessage(fromBarqId, packet);
        break;

      case 'typing':
        this.onTyping(fromBarqId, packet.state, packet.squadId || null);
        break;

      case 'command':
        this.onCommand(fromBarqId, packet.command, packet.payload || {});
        break;

      case 'file_meta':
        this.incomingTransfers.set(packet.transferId, {
          meta: packet,
          chunks: new Array(packet.totalChunks),
          receivedCount: 0,
          fromBarqId
        });
        this.onFileProgress(fromBarqId, packet.transferId, 0, packet);
        break;

      case 'file_chunk': {
        const transfer = this.incomingTransfers.get(packet.transferId);
        if (!transfer) return;
        transfer.chunks[packet.index] = new Uint8Array(base64ToArrayBuffer(packet.data));
        transfer.receivedCount++;
        const pct = Math.round((transfer.receivedCount / transfer.meta.totalChunks) * 100);
        this.onFileProgress(fromBarqId, packet.transferId, pct, transfer.meta);
        break;
      }

      case 'file_end': {
        const transfer = this.incomingTransfers.get(packet.transferId);
        if (!transfer) return;
        const blob = new Blob(transfer.chunks, {
          type: transfer.meta.mimeType || 'application/octet-stream'
        });
        this.incomingTransfers.delete(packet.transferId);
        this.onFileReceived(fromBarqId, {
          ...transfer.meta,
          blob,
          fromBarqId,
          fromDeviceId
        });
        break;
      }
    }
  }

  // إرسال رسالة نصية أو حزمة JSON مباشرة لكل الأجهزة المفتوحة للمستلم
  sendPacket(peerBarqId, packet) {
    const channels = this._getOpenChannelsFor(peerBarqId);
    if (channels.length === 0) return false;
    const raw = JSON.stringify(packet);
    let sentAny = false;
    for (const dc of channels) {
      try {
        dc.send(raw);
        sentAny = true;
      } catch (_) {}
    }
    return sentAny;
  }

  // إرسال مؤشر الكتابة أو التسجيل الصوتي لحظياً
  sendTyping(peerBarqId, state, squadId = null) {
    this.sendPacket(peerBarqId, {
      type: 'typing',
      state, // 'typing' | 'recording' | 'idle'
      squadId
    });
  }

  // إرسال أمر فوري (تدمير محادثة، فض فرقة، تأكيد قراءة، إشعار تغيير الهوية)
  sendCommand(peerBarqId, command, payload = {}) {
    return this.sendPacket(peerBarqId, {
      type: 'command',
      command,
      payload,
      ts: Date.now()
    });
  }

  // إرسال أي ملف أو صورة أو تسجيل صوتي مباشرة من جهازك لجهاز المستلم دون سحابة
  async sendFileDirect(peerBarqId, fileOrBlob, meta = {}, onProgress = null) {
    const channels = this._getOpenChannelsFor(peerBarqId);
    if (channels.length === 0) {
      throw new Error('الطرف الآخر غير متصل بالنفق المباشر حالياً — يجب أن يكون متصلاً لاستلام الملفات مباشرة دون سحابة.');
    }

    const arrayBuffer = await fileOrBlob.arrayBuffer();
    const totalChunks = Math.max(1, Math.ceil(arrayBuffer.byteLength / CHUNK_SIZE));
    const transferId = `TRF-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const metaPacket = {
      type: 'file_meta',
      transferId,
      msgId: meta.msgId || transferId,
      fileName: meta.fileName || fileOrBlob.name || 'ملف',
      fileSize: arrayBuffer.byteLength,
      mimeType: meta.mimeType || fileOrBlob.type || 'application/octet-stream',
      totalChunks,
      viewOnce: Boolean(meta.viewOnce),
      isVoice: Boolean(meta.isVoice),
      duration: meta.duration || 0,
      squadId: meta.squadId || null,
      vault: Boolean(meta.vault),
      senderName: meta.senderName || '',
      ts: Date.now()
    };

    const metaRaw = JSON.stringify(metaPacket);
    for (const dc of channels) dc.send(metaRaw);

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(arrayBuffer.byteLength, start + CHUNK_SIZE);
      const slice = arrayBuffer.slice(start, end);
      const chunkRaw = JSON.stringify({
        type: 'file_chunk',
        transferId,
        index: i,
        data: arrayBufferToBase64(slice)
      });

      for (const dc of channels) {
        if (dc.readyState !== 'open') continue;
        // التحكم بتدفق الذاكرة لمنع اختناق المتصفح في الفيديوهات والملفات الكبيرة
        if (dc.bufferedAmount > MAX_BUFFERED_AMOUNT) {
          await new Promise((resolve) => {
            const onLow = () => {
              dc.removeEventListener('bufferedamountlow', onLow);
              resolve();
            };
            dc.addEventListener('bufferedamountlow', onLow);
            setTimeout(onLow, 120);
          });
        }
        dc.send(chunkRaw);
      }

      if (onProgress) {
        onProgress(Math.round(((i + 1) / totalChunks) * 100));
      }
    }

    const endRaw = JSON.stringify({ type: 'file_end', transferId });
    for (const dc of channels) {
      if (dc.readyState === 'open') dc.send(endRaw);
    }

    return metaPacket;
  }

  _disposeEntry(key) {
    const entry = this.peers.get(key);
    if (!entry) return;
    try { if (entry.dc) entry.dc.close(); } catch (_) {}
    try { entry.pc.close(); } catch (_) {}
    this.peers.delete(key);
  }

  closePeer(peerBarqId) {
    for (const [key, entry] of this.peers.entries()) {
      if (entry.peerBarqId === peerBarqId) this._disposeEntry(key);
    }
  }

  closeAll() {
    for (const key of Array.from(this.peers.keys())) {
      this._disposeEntry(key);
    }
    this.incomingTransfers.clear();
  }
}
