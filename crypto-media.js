/* =========================================================
   BarqChat v2 — محرك التشفير السريع وضغط الوسائط (crypto-media.js)
   Web Crypto AES-256-GCM + Smart Image/Voice Compression + TOTP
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
   1. حزمة التشفير العتادي فائق السرعة (2ms)
   ========================================================= */

export const CryptoKit = {
  async sha256Hex(text) {
    const data = new TextEncoder().encode(String(text));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return bufferToHex(hash);
  },

  // تجزئة فورية لكلمات المرور والرموز السرية دون إبطاء معالج الهاتف
  async hashSecret(secret, salt = 'barqchat-v2') {
    return this.sha256Hex(`${salt}::${String(secret)}`);
  },

  // توليد هوية بارق رقمية نظيفة وسهلة الحفظ من 6 أرقام (BRQ-XXXXXX)
  generateBarqId() {
    const rand = new Uint32Array(1);
    crypto.getRandomValues(rand);
    const sixDigits = String(100000 + (rand[0] % 900000));
    return `BRQ-${sixDigits}`;
  },

  // معرّف فريد للجهاز الحالي
  generateDeviceId() {
    const rand = new Uint8Array(5);
    crypto.getRandomValues(rand);
    return `DEV-${bufferToHex(rand).toUpperCase()}`;
  },

  // توليد زوج مفاتيح RSA-OAEP + AES-256-GCM لتشفير الرسائل والوسائط من طرف لطرف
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

  // تشفير أي نص أو صورة أو تسجيل صوتي بمفتاح المستلم العام في أجزاء من الثانية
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

  // فك التشفير بالمفتاح الخاص المحفوظ داخل جهاز المستلم فقط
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

  // توليد مفتاح تطبيق المصادقة (TOTP Base32)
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

  // رابط الفتح المباشر لتطبيقات المصادقة (Google / Microsoft Authenticator)
  buildTotpUri(secret, barqId) {
    const label = encodeURIComponent(`BarqChat (${barqId})`);
    const issuer = encodeURIComponent('BarqChat');
    return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&digits=6&period=30`;
  },

  // التحقق الفعلي من الرمز السداسي لتأكيد ربط تطبيق المصادقة قبل تفعيله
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
   2. محرك ضغط الصور والملفات لدعم الاتصال الضعيف (MediaKit)
   ========================================================= */

export const MediaKit = {
  // ضغط الصورة الشخصية إلى 160x160 (< 12 كيلوبايت) لسرعة التحميل الفورية
  compressAvatar(file) {
    return this._resizeImage(file, 160, 0.72, true);
  },

  // ضغط صور الدردشة تلقائياً لتعمل بسرعة البرق حتى على شبكات 3G الضعيفة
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
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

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

  // تحويل التسجيلات الصوتية والملفات القياسية إلى DataURL لنقلها عبر الممر المشفر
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
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const mins = String(Math.floor(s / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function inspectFileSafety(fileName = '', mimeType = '') {
  const lower = String(fileName).toLowerCase();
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
      icon: 'alert-triangle',
      guidance: 'تنبيه أمني: ملف تنفيذي أو برمجي — لا تقم بفتحه أو تثبيته إلا إذا كنت تثق بالمرسل ثقة تامة.'
    };
  }

  if (archiveExts.includes(ext)) {
    return {
      kind: 'archive',
      level: 'warn',
      icon: 'archive',
      guidance: 'ملف مضغوط: افحص محتوياته بحذر قبل الفتح ولا تشغّل أي ملفات تنفيذية بداخله.'
    };
  }

  if (mimeType.startsWith('image/') || imageExts.includes(ext)) {
    return {
      kind: 'image',
      level: 'safe',
      icon: 'image',
      guidance: 'صورة مشفرة — جاهزة للعرض أو الحفظ على جهازك.'
    };
  }

  if (mimeType.startsWith('video/') || videoExts.includes(ext)) {
    return {
      kind: 'video',
      level: 'safe',
      icon: 'film',
      guidance: 'مقطع فيديو مشفر — جاهز للتحميل على جهازك.'
    };
  }

  if (mimeType.startsWith('audio/') || audioExts.includes(ext)) {
    return {
      kind: 'audio',
      level: 'safe',
      icon: 'music',
      guidance: 'ملف صوتي مشفر — جاهز للاستماع أو الحفظ.'
    };
  }

  return {
    kind: 'document',
    level: 'safe',
    icon: 'file-text',
    guidance: 'مستند مشفر — جاهز للتحميل على جهازك.'
  };
}

/* =========================================================
   3. مسجّل الصوت الخفيف للاتصال الضعيف (VoiceRecorder)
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
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1
      }
    });
    this.chunks = [];
    this.seconds = 0;

    const preferred = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus'
    ];
    this.mimeType = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    const options = { audioBitsPerSecond: 24000 }; // 24kbps لصوت واضح وحجم صغير جداً
    if (this.mimeType) options.mimeType = this.mimeType;

    try {
      this.mediaRecorder = new MediaRecorder(this.stream, options);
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
   4. نغمات التنبيه الفورية الناعمة (بأسلوب iOS بدون ملفات خارجية)
   ========================================================= */

export const SoundKit = {
  playIncoming() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(987.77, now + 0.11);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch (_) {}
  }
};
