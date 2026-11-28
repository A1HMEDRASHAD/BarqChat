/* =========================================================
   BarqChat v3 — المحرك التشفيري، الوسائط، المكالمات الصوتية، وماسح QR
   Web Crypto AES-256-GCM + Safety Number + Audio-Only WebRTC + jsQR
   ========================================================= */

const VOICE_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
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
   1. حزمة التشفير فائق السرعة ورقم الأمان (CryptoKit)
   ========================================================= */

export const CryptoKit = {
  async sha256Hex(text) {
    const data = new TextEncoder().encode(String(text));
    const hash = await crypto.subtle.digest('SHA-256', data);
    return bufferToHex(hash);
  },

  async hashSecret(secret, salt = 'barqchat-v3') {
    return this.sha256Hex(`${salt}::${String(secret)}`);
  },

  // هوية بارق رقمية نظيفة من 6 أرقام فقط (BRQ-XXXXXX)
  generateBarqId() {
    const rand = new Uint32Array(1);
    crypto.getRandomValues(rand);
    return `BRQ-${String(100000 + (rand[0] % 900000))}`;
  },

  generateDeviceId() {
    const rand = new Uint8Array(5);
    crypto.getRandomValues(rand);
    return `DEV-${bufferToHex(rand).toUpperCase()}`;
  },

  // زوج مفاتيح RSA-OAEP (2048-bit) لتشفير الرسائل والوسائط من طرف لطرف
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

  // التشفير الهجين (AES-256-GCM + RSA-OAEP) مع دعم المرسل المختوم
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

  // توليد رقم الأمان بأسلوب سيجنال (60 رقماً موزعة على 12 مجموعة × 5 أرقام)
  async generateSafetyNumber(idA, pubA = '', idB = '', pubB = '') {
    const pair = [
      `${idA}:${String(pubA).slice(0, 64)}`,
      `${idB}:${String(pubB).slice(0, 64)}`
    ].sort().join('|');

    const h1 = await this.sha256Hex(`safety-v3-a:${pair}`);
    const h2 = await this.sha256Hex(`safety-v3-b:${h1}:${pair}`);
    const combined = h1 + h2; // 128 خانة ست عشرية

    const blocks = [];
    for (let i = 0; i < 12; i++) {
      const slice = combined.slice(i * 8, i * 8 + 8);
      const num = parseInt(slice, 16) % 100000;
      blocks.push(String(num).padStart(5, '0'));
    }
    return blocks;
  },

  // مفتاح تطبيق المصادقة (TOTP Base32)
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

  buildTotpUri(secret, barqId) {
    const label = encodeURIComponent(`BarqChat (${barqId})`);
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
   2. ضغط الصور والوسائط للاتصال الضعيف + أدوات التنسيق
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
        return reject(new Error('حجم الملف يتجاوز 2.5 ميجابايت — يُنصح بضغطه لسرعة الوصول على الاتصال الضعيف.'));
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

export function extractBarqIdFromText(raw) {
  const str = String(raw || '').trim().toUpperCase();
  const match = str.match(/BRQ-\d{6}/);
  if (match) return match[0];
  if (/^\d{6}$/.test(str)) return `BRQ-${str}`;
  return null;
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
  return { kind: 'document', level: 'safe', icon: 'file-text', guidance: 'مستند مشفر — جاهز للتحميل على جهازك.' };
}

/* =========================================================
   3. مسجّل الصوت الخفيف للرسائل الصوتية (VoiceRecorder)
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
   4. ماسح رمز QR المدمج بالكاميرا (QRScanner)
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
            const barqId = extractBarqIdFromText(code.data);
            if (barqId) {
              this.stop(videoEl);
              if (onDetected) onDetected(barqId);
              return;
            }
          }
        }
        this.rafId = requestAnimationFrame(scanFrame);
      };
      this.rafId = requestAnimationFrame(scanFrame);
    } catch (err) {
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
   5. محرك المكالمات الصوتية المشفرة الحية (VoiceCallEngine)
   ========================================================= */

export class VoiceCallEngine {
  constructor(options) {
    this.sendSignal = options.sendSignal;
    this.audioEl = options.audioEl;
    this.onStateChange = options.onStateChange || (() => {});
    this.onTimerTick = options.onTimerTick || (() => {});
    this.onEnded = options.onEnded || (() => {});

    this.pc = null;
    this.localStream = null;
    this.peerId = null;
    this.callId = null;
    this.direction = null; // 'out' | 'in'
    this.pendingIce = [];
    this.muted = false;
    this.speaker = true;
    this.timerId = null;
    this.seconds = 0;
  }

  isActive() {
    return Boolean(this.callId);
  }

  async startOutgoingCall(peerId, callId) {
    this.cleanup(false);
    this.peerId = peerId;
    this.callId = callId;
    this.direction = 'out';
    this.seconds = 0;

    await this._prepareMediaAndPC();
    const offer = await this.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
    await this.pc.setLocalDescription(offer);

    this.onStateChange('calling');
    await this.sendSignal(peerId, {
      type: 'call_offer',
      callId,
      sdp: offer.sdp
    });
  }

  async acceptIncomingCall(peerId, callId, offerSdp) {
    this.cleanup(false);
    this.peerId = peerId;
    this.callId = callId;
    this.direction = 'in';
    this.seconds = 0;

    await this._prepareMediaAndPC();
    await this.pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
    await this._flushPendingIce();

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);

    this.onStateChange('connecting');
    await this.sendSignal(peerId, {
      type: 'call_answer',
      callId,
      sdp: answer.sdp
    });
  }

  async handleSignal(signal) {
    if (!signal || (this.callId && signal.callId && signal.callId !== this.callId)) return;

    if (signal.type === 'call_answer' && this.pc) {
      if (this.pc.signalingState === 'have-local-offer') {
        await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
        await this._flushPendingIce();
      }
      return;
    }

    if (signal.type === 'call_ice' && signal.candidate) {
      if (this.pc && this.pc.remoteDescription && this.pc.remoteDescription.type) {
        try { await this.pc.addIceCandidate(new RTCIceCandidate(signal.candidate)); } catch (_) {}
      } else {
        this.pendingIce.push(signal.candidate);
      }
      return;
    }

    if (signal.type === 'call_hangup' || signal.type === 'call_reject') {
      const reason = signal.type === 'call_reject' ? 'rejected' : 'remote_ended';
      this.endCall(false, reason);
    }
  }

  async _prepareMediaAndPC() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم المكالمات الصوتية.');
    }
    this.localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });

    this.pc = new RTCPeerConnection({ iceServers: VOICE_ICE_SERVERS });
    this.localStream.getTracks().forEach((track) => this.pc.addTrack(track, this.localStream));

    this.pc.onicecandidate = (e) => {
      if (e.candidate && this.peerId && this.callId) {
        this.sendSignal(this.peerId, {
          type: 'call_ice',
          callId: this.callId,
          candidate: e.candidate.toJSON()
        }).catch(() => {});
      }
    };

    this.pc.ontrack = (e) => {
      if (this.audioEl && e.streams && e.streams[0]) {
        this.audioEl.srcObject = e.streams[0];
        this.audioEl.volume = this.speaker ? 1.0 : 0.45;
        this.audioEl.play().catch(() => {});
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (!this.pc) return;
      const st = this.pc.connectionState;
      if (st === 'connected') {
        this.onStateChange('connected');
        this._startTimer();
      } else if (st === 'failed' || st === 'disconnected' || st === 'closed') {
        this.endCall(false, 'connection_lost');
      }
    };
  }

  async _flushPendingIce() {
    while (this.pendingIce.length > 0 && this.pc) {
      const c = this.pendingIce.shift();
      try { await this.pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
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
    if (this.audioEl) {
      this.audioEl.volume = this.speaker ? 1.0 : 0.4;
    }
    return this.speaker;
  }

  endCall(notifyPeer = true, reason = 'ended') {
    const peer = this.peerId;
    const callId = this.callId;
    const duration = this.seconds;
    const dir = this.direction;

    if (notifyPeer && peer && callId) {
      this.sendSignal(peer, { type: 'call_hangup', callId }).catch(() => {});
    }

    this.cleanup(false);
    if (peer) {
      this.onEnded({ peerId: peer, callId, duration, direction: dir, reason });
    }
  }

  cleanup(clearHandlers = false) {
    clearInterval(this.timerId);
    this.timerId = null;
    if (this.pc) {
      try { this.pc.onconnectionstatechange = null; this.pc.close(); } catch (_) {}
      this.pc = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.audioEl) {
      try { this.audioEl.srcObject = null; } catch (_) {}
    }
    this.peerId = null;
    this.callId = null;
    this.pendingIce = [];
    this.muted = false;
    this.speaker = true;
    this.seconds = 0;
    if (clearHandlers) {
      this.onStateChange = () => {};
      this.onEnded = () => {};
    }
  }
}

/* =========================================================
   6. النغمات الناعمة ونغمة الرنين للمكالمات (SoundKit)
   ========================================================= */

export const SoundKit = {
  _ringTimer: null,

  playIncoming() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(760, now);
      osc.frequency.exponentialRampToValueAtTime(1020, now + 0.11);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    } catch (_) {}
  },

  startRingtone(mode = 'incoming') {
    this.stopRingtone();
    const beep = () => {
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const freq = mode === 'incoming' ? 523.25 : 440;
        osc.frequency.setValueAtTime(freq, now);
        if (mode === 'incoming') {
          osc.frequency.setValueAtTime(659.25, now + 0.18);
        }
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.06, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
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
