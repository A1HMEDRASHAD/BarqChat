/* =========================================================
   BarqChat v7 — المحرك الذكي المتكامل (engine.js)
   Monochrome Avatar Library (Male/Female) + WebRTC Mesh (Up to 4)
   Active Speaker Detection + Adaptive Opus + Auto ICE-Restart
   Smart 64KB P2P File Chunking + Background MediaSession
   ========================================================= */

const ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject'
  }
];

const CHUNK_SIZE = 64 * 1024; // 64 كيلوبايت لكل حزمة لضمان ثبات النقل على الإنترنت الضعيف
const MAX_BUFFER_THRESHOLD = 512 * 1024;

/* =========================================================
   1. مكتبة الشخصيات الرمزية الأحادية (8 ذكور + 8 إناث)
   ========================================================= */

function wrapAvatarSvg(innerPaths, bg = '#18181b', fg = '#fafafa') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true">
    <rect width="100" height="100" fill="${bg}"/>
    <circle cx="50" cy="50" r="46" fill="none" stroke="${fg}" stroke-opacity="0.14" stroke-width="1.5"/>
    ${innerPaths}
  </svg>`;
}

export const AVATAR_CATALOG = {
  male: [
    {
      id: 'm1',
      label: 'كلاسيك',
      svg: wrapAvatarSvg(`
        <path d="M22 92c3-18 14-27 28-27s25 9 28 27" fill="#fafafa"/>
        <circle cx="50" cy="42" r="18" fill="#e4e4e7"/>
        <path d="M32 39c0-13 8-20 18-20s18 7 18 20c-4-6-11-9-18-9s-14 3-18 9z" fill="#09090b"/>
        <circle cx="43.5" cy="43" r="2.1" fill="#09090b"/>
        <circle cx="56.5" cy="43" r="2.1" fill="#09090b"/>
        <path d="M44 52c2 2.2 10 2.2 12 0" stroke="#09090b" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm2',
      label: 'نظارة',
      svg: wrapAvatarSvg(`
        <path d="M20 92c4-19 15-28 30-28s26 9 30 28" fill="#d4d4d8"/>
        <path d="M42 66l8 12 8-12" fill="#09090b"/>
        <circle cx="50" cy="42" r="17.5" fill="#fafafa"/>
        <path d="M32 37c2-11 10-17 18-17 9 0 16 6 18 17-5-4-11-6-18-6s-13 2-18 6z" fill="#18181b"/>
        <rect x="36" y="38" width="11.5" height="8" rx="3" fill="none" stroke="#09090b" stroke-width="2.2"/>
        <rect x="52.5" y="38" width="11.5" height="8" rx="3" fill="none" stroke="#09090b" stroke-width="2.2"/>
        <line x1="47.5" y1="42" x2="52.5" y2="42" stroke="#09090b" stroke-width="2.2"/>
        <path d="M45 52.5h10" stroke="#09090b" stroke-width="2" stroke-linecap="round"/>
      `, '#121215')
    },
    {
      id: 'm3',
      label: 'ملتحي',
      svg: wrapAvatarSvg(`
        <path d="M22 92c3-18 14-26 28-26s25 8 28 26" fill="#fafafa"/>
        <circle cx="50" cy="41" r="17.5" fill="#e4e4e7"/>
        <path d="M32.5 41c0 12 7.5 19.5 17.5 19.5s17.5-7.5 17.5-19.5c-2.5 5-7 7.5-17.5 7.5S35 46 32.5 41z" fill="#18181b"/>
        <path d="M33 35c2-10 9-15 17-15s15 5 17 15c-5-4-11-5-17-5s-12 1-17 5z" fill="#18181b"/>
        <circle cx="43.5" cy="40.5" r="2" fill="#09090b"/>
        <circle cx="56.5" cy="40.5" r="2" fill="#09090b"/>
        <path d="M45 50c2 1.8 8 1.8 10 0" stroke="#fafafa" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      `, '#1f1f24')
    },
    {
      id: 'm4',
      label: 'شماغ',
      svg: wrapAvatarSvg(`
        <path d="M18 92c4-22 14-31 32-31s28 9 32 31" fill="#fafafa"/>
        <path d="M28 42c0-15 9-25 22-25s22 10 22 25l6 44H22l6-44z" fill="#d4d4d8"/>
        <circle cx="50" cy="44" r="14.5" fill="#fafafa"/>
        <ellipse cx="50" cy="24" rx="19" ry="4.5" fill="#09090b"/>
        <circle cx="44.5" cy="43" r="1.9" fill="#09090b"/>
        <circle cx="55.5" cy="43" r="1.9" fill="#09090b"/>
        <path d="M44.5 51.5c2 1.8 9 1.8 11 0" stroke="#09090b" stroke-width="2" fill="none" stroke-linecap="round"/>
      `, '#141417')
    },
    {
      id: 'm5',
      label: 'سماعة',
      svg: wrapAvatarSvg(`
        <path d="M22 92c3-18 14-27 28-27s25 9 28 27" fill="#e4e4e7"/>
        <path d="M29 44a21 21 0 0 1 42 0" fill="none" stroke="#fafafa" stroke-width="4.5" stroke-linecap="round"/>
        <rect x="24" y="38" width="8" height="16" rx="4" fill="#fafafa"/>
        <rect x="68" y="38" width="8" height="16" rx="4" fill="#fafafa"/>
        <circle cx="50" cy="45" r="16" fill="#fafafa"/>
        <circle cx="44" cy="45" r="2" fill="#09090b"/>
        <circle cx="56" cy="45" r="2" fill="#09090b"/>
        <path d="M45 53c2 2 8 2 10 0" stroke="#09090b" stroke-width="2" fill="none" stroke-linecap="round"/>
      `, '#0e0e11')
    },
    {
      id: 'm6',
      label: 'قبعة',
      svg: wrapAvatarSvg(`
        <path d="M22 92c3-18 14-27 28-27s25 9 28 27" fill="#fafafa"/>
        <circle cx="50" cy="46" r="16.5" fill="#e4e4e7"/>
        <path d="M31 37c2-11 10-16 19-16s17 5 19 16H31z" fill="#09090b"/>
        <rect x="27" y="34" width="48" height="5" rx="2.5" fill="#fafafa"/>
        <circle cx="44" cy="46" r="2" fill="#09090b"/>
        <circle cx="56" cy="46" r="2" fill="#09090b"/>
        <path d="M45 54c2 2 8 2 10 0" stroke="#09090b" stroke-width="2" fill="none" stroke-linecap="round"/>
      `, '#1c1c21')
    },
    {
      id: 'm7',
      label: 'رائد فضاء',
      svg: wrapAvatarSvg(`
        <path d="M20 92c4-18 15-26 30-26s26 8 30 26" fill="#fafafa"/>
        <circle cx="50" cy="44" r="22" fill="#e4e4e7"/>
        <rect x="34" y="34" width="32" height="20" rx="10" fill="#09090b"/>
        <path d="M40 39h8" stroke="#fafafa" stroke-width="2.5" stroke-linecap="round" opacity="0.7"/>
        <circle cx="44" cy="45" r="1.8" fill="#fafafa"/>
        <circle cx="56" cy="45" r="1.8" fill="#fafafa"/>
      `, '#09090b')
    },
    {
      id: 'm8',
      label: 'رسمي',
      svg: wrapAvatarSvg(`
        <path d="M18 92c4-20 15-29 32-29s28 9 32 29" fill="#fafafa"/>
        <polygon points="50,65 44,78 50,92 56,78" fill="#09090b"/>
        <circle cx="50" cy="41" r="17" fill="#e4e4e7"/>
        <path d="M33 37c1-11 8-17 17-17 10 0 16 5 17 17-6-5-11-7-17-7-6 0-11 2-17 7z" fill="#09090b"/>
        <circle cx="44" cy="42" r="2" fill="#09090b"/>
        <circle cx="56" cy="42" r="2" fill="#09090b"/>
        <path d="M45 50.5h10" stroke="#09090b" stroke-width="2" stroke-linecap="round"/>
      `, '#16161a')
    }
  ],
  female: [
    {
      id: 'f1',
      label: 'حجاب أنيق',
      svg: wrapAvatarSvg(`
        <path d="M20 92c4-22 14-32 30-32s26 10 30 32" fill="#fafafa"/>
        <path d="M27 48c0-17 10-29 23-29s23 12 23 29c0 14-5 24-11 30H38c-6-6-11-16-11-30z" fill="#d4d4d8"/>
        <circle cx="50" cy="45" r="14.5" fill="#fafafa"/>
        <circle cx="44.5" cy="44" r="1.9" fill="#09090b"/>
        <circle cx="55.5" cy="44" r="1.9" fill="#09090b"/>
        <path d="M45 52c2 2.2 8 2.2 10 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#18181b')
    },
    {
      id: 'f2',
      label: 'شعر طويل',
      svg: wrapAvatarSvg(`
        <path d="M26 42c0-15 10-24 24-24s24 9 24 24v34H26V42z" fill="#09090b"/>
        <path d="M22 92c4-17 14-25 28-25s24 8 28 25" fill="#fafafa"/>
        <circle cx="50" cy="44" r="16" fill="#fafafa"/>
        <path d="M34 40c4-8 10-12 16-12s12 4 16 12c-5-3-10-4-16-4s-11 1-16 4z" fill="#09090b"/>
        <circle cx="44" cy="44.5" r="1.9" fill="#09090b"/>
        <circle cx="56" cy="44.5" r="1.9" fill="#09090b"/>
        <path d="M45 52.5c2 2 8 2 10 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#202026')
    },
    {
      id: 'f3',
      label: 'نظارة دائرية',
      svg: wrapAvatarSvg(`
        <path d="M28 43c0-15 9-24 22-24s22 9 22 24v26H28V43z" fill="#d4d4d8"/>
        <path d="M22 92c4-18 14-26 28-26s24 8 28 26" fill="#fafafa"/>
        <circle cx="50" cy="44" r="15.5" fill="#fafafa"/>
        <circle cx="43" cy="44" r="5.5" fill="none" stroke="#09090b" stroke-width="2.1"/>
        <circle cx="57" cy="44" r="5.5" fill="none" stroke="#09090b" stroke-width="2.1"/>
        <line x1="48.5" y1="44" x2="51.5" y2="44" stroke="#09090b" stroke-width="2"/>
        <path d="M45.5 53c2 1.8 7 1.8 9 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#141418')
    },
    {
      id: 'f4',
      label: 'كلاسيك',
      svg: wrapAvatarSvg(`
        <circle cx="50" cy="21" r="10" fill="#fafafa"/>
        <path d="M22 92c4-18 14-27 28-27s24 9 28 27" fill="#e4e4e7"/>
        <circle cx="50" cy="44" r="16.5" fill="#fafafa"/>
        <path d="M33.5 40c2-10 9-15 16.5-15s14.5 5 16.5 15c-5-4-10-6-16.5-6s-11.5 2-16.5 6z" fill="#09090b"/>
        <circle cx="44" cy="45" r="1.9" fill="#09090b"/>
        <circle cx="56" cy="45" r="1.9" fill="#09090b"/>
        <path d="M45 53c2 2.2 8 2.2 10 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#101014')
    },
    {
      id: 'f5',
      label: 'سماعة',
      svg: wrapAvatarSvg(`
        <path d="M22 92c4-18 14-27 28-27s24 9 28 27" fill="#fafafa"/>
        <path d="M29 44a21 21 0 0 1 42 0" fill="none" stroke="#e4e4e7" stroke-width="4.2" stroke-linecap="round"/>
        <rect x="24" y="38" width="8" height="16" rx="4" fill="#fafafa"/>
        <rect x="68" y="38" width="8" height="16" rx="4" fill="#fafafa"/>
        <circle cx="50" cy="45" r="15.5" fill="#e4e4e7"/>
        <path d="M35 39c3-7 9-10 15-10s12 3 15 10" fill="#09090b"/>
        <circle cx="44" cy="46" r="1.9" fill="#09090b"/>
        <circle cx="56" cy="46" r="1.9" fill="#09090b"/>
        <path d="M45.5 53.5c2 2 7 2 9 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#16161b')
    },
    {
      id: 'f6',
      label: 'نجمة',
      svg: wrapAvatarSvg(`
        <path d="M22 92c4-18 14-26 28-26s24 8 28 26" fill="#d4d4d8"/>
        <circle cx="50" cy="44" r="16" fill="#fafafa"/>
        <polygon points="50,14 53,22 61,22 55,27 57,35 50,30 43,35 45,27 39,22 47,22" fill="#fafafa"/>
        <circle cx="44" cy="46" r="1.9" fill="#09090b"/>
        <circle cx="56" cy="46" r="1.9" fill="#09090b"/>
        <path d="M45 53.5c2 2 8 2 10 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#0d0d10')
    },
    {
      id: 'f7',
      label: 'قمر',
      svg: wrapAvatarSvg(`
        <path d="M22 92c4-19 14-27 28-27s24 8 28 27" fill="#fafafa"/>
        <path d="M28 45c0-16 9-27 22-27s22 11 22 27c0 12-4 21-9 27H37c-5-6-9-15-9-27z" fill="#27272a"/>
        <circle cx="50" cy="45" r="14.5" fill="#fafafa"/>
        <path d="M47 22a6 6 0 1 0 7 7 4.8 4.8 0 1 1-7-7z" fill="#fafafa"/>
        <circle cx="44.5" cy="45" r="1.8" fill="#09090b"/>
        <circle cx="55.5" cy="45" r="1.8" fill="#09090b"/>
        <path d="M45.5 52.5c2 1.8 7 1.8 9 0" stroke="#09090b" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      `, '#121216')
    },
    {
      id: 'f8',
      label: 'مبدعة',
      svg: wrapAvatarSvg(`
        <path d="M24 44c0-16 11-26 26-26s26 10 26 26c0 13-6 23-13 28H37c-7-5-13-15-13-28z" fill="#e4e4e7"/>
        <path d="M22 92c4-17 14-25 28-25s24 8 28 25" fill="#fafafa"/>
        <circle cx="50" cy="45" r="15" fill="#fafafa"/>
        <path d="M36 40c4-7 10-10 14-10s10 3 14 10" fill="none" stroke="#09090b" stroke-width="3" stroke-linecap="round"/>
        <circle cx="44" cy="46" r="1.9" fill="#09090b"/>
        <circle cx="56" cy="46" r="1.9" fill="#09090b"/>
        <path d="M45 53.5c2 2 8 2 10 0" stroke="#09090b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `, '#18181c')
    }
  ]
};

export function getAvatarSvg(id = 'm1') {
  const all = [...AVATAR_CATALOG.male, ...AVATAR_CATALOG.female];
  const found = all.find((a) => a.id === id) || AVATAR_CATALOG.male[0];
  return found.svg;
}

/* =========================================================
   2. أدوات التوليد والتشفير وضغط الصور وتنسيق البيانات
   ========================================================= */

export function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rand = new Uint8Array(8);
  crypto.getRandomValues(rand);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[rand[i] % chars.length];
    if (i === 3) out += '-';
  }
  return out;
}

export function generatePeerId() {
  const rand = new Uint8Array(6);
  crypto.getRandomValues(rand);
  return 'P' + Array.from(rand).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function generateToken() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);
  return Array.from(rand).map((b) => chars[b % chars.length]).join('');
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

// ضغط الصور بصيغة WebP قبل إرسالها عبر قناة P2P لتصل بسرعة البرق على الإنترنت الضعيف
export function compressImageWebP(file, maxSide = 1280, quality = 0.76) {
  return new Promise((resolve) => {
    if (!file || !file.type.startsWith('image/')) return resolve(file);
    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w >= h) { h = Math.round((h * maxSide) / w); w = maxSide; }
          else { w = Math.round((w * maxSide) / h); h = maxSide; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);

        canvas.toBlob(
          (blob) => {
            if (!blob || blob.size >= file.size) return resolve(file);
            const ext = blob.type === 'image/webp' ? '.webp' : '.jpg';
            const newName = (file.name || 'image').replace(/\.[^.]+$/, ext);
            resolve(new File([blob], newName, { type: blob.type }));
          },
          'image/webp',
          quality
        );
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// تحسين إعدادات صوت Opus للعمل بأعلى نقاء وأقل تأخير حتى على الإنترنت الضعيف
function optimizeAudioSdp(sdp, lowBandwidth = true) {
  if (!sdp) return sdp;
  const opusMatch = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i);
  if (!opusMatch) return sdp;
  const pt = opusMatch[1];
  const bitrate = lowBandwidth ? 16000 : 28000;
  const params = `maxaveragebitrate=${bitrate};useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0`;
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
   3. الأصوات التفاعلية الهادئة والاهتزاز (SoundKit)
   ========================================================= */

export const SoundKit = {
  enabled: true,
  _ctx: null,

  unlock() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!this._ctx) this._ctx = new Ctx();
      if (this._ctx.state === 'suspended') this._ctx.resume();
    } catch (_) {}
  },

  haptic(pattern = 14) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (_) {}
  },

  _tone(freq1, freq2, dur = 0.14, vol = 0.1) {
    if (!this.enabled) return;
    try {
      this.unlock();
      if (!this._ctx) return;
      const now = this._ctx.currentTime;
      const osc = this._ctx.createOscillator();
      const gain = this._ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq1, now);
      if (freq2) osc.frequency.exponentialRampToValueAtTime(freq2, now + dur * 0.8);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this._ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch (_) {}
  },

  playJoin() { this.haptic(18); this._tone(520, 780, 0.18, 0.11); },
  playLeave() { this.haptic(12); this._tone(500, 320, 0.16, 0.09); },
  playKnock() { this.haptic([30, 40, 30]); this._tone(680, 920, 0.22, 0.14); },
  playMsg() { this.haptic(10); this._tone(640, 960, 0.1, 0.08); },
  playDone() { this.haptic([20, 30, 20]); this._tone(587, 880, 0.24, 0.12); }
};

/* =========================================================
   4. محرك الاتصال الشبكي الذكي + نقل الملفات P2P (BarqMeshEngine)
   ========================================================= */

export class BarqMeshEngine {
  constructor(opts) {
    this.mode = opts.mode || 'call'; // 'call' | 'transfer'
    this.myPeerId = opts.myPeerId;
    this.myProfile = opts.myProfile; // { name, avatarId, isHost }
    this.lowBandwidth = opts.lowBandwidth !== false;
    this.audioContainer = opts.audioContainer || null;
    this.sendSignal = opts.sendSignal;

    this.onPeersChange = opts.onPeersChange || (() => {});
    this.onSpeakingChange = opts.onSpeakingChange || (() => {});
    this.onVideoModeChange = opts.onVideoModeChange || (() => {});
    this.onDataMessage = opts.onDataMessage || (() => {});
    this.onFileProgress = opts.onFileProgress || (() => {});
    this.onFileReceived = opts.onFileReceived || (() => {});
    this.onQualityUpdate = opts.onQualityUpdate || (() => {});
    this.onModerationCommand = opts.onModerationCommand || (() => {});

    this.peers = new Map(); // peerId -> { pc, dc, meta, audioEl, videoStream, speaking, muted, videoOn, connected, pendingIce, outIceBatch, iceTimer, disconnectTimer, rxFiles }
    this.localAudioStream = null;
    this.localVideoStream = null;
    this.screenStream = null;
    this.muted = false;
    this.speaker = true;
    this.videoEnabled = false;
    this.facingMode = 'user';
    this.wasCamBeforeShare = false;

    this._audioCtx = null;
    this._analysers = new Map(); // id -> { analyser, data, speaking }
    this._vadInterval = null;
    this._statsInterval = null;
    this._keepAliveOsc = null;
    this._keepAliveCtx = null;
    this._wakeLock = null;
    this._active = false;
  }

  async initLocalMedia({ withAudio = true, withVideo = false } = {}) {
    this._active = true;
    if (this.mode === 'call' && withAudio) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('المتصفح لا يدعم المكالمات الصوتية أو أن الصفحة لا تعمل عبر HTTPS.');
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
      this._attachAnalyser(this.myPeerId, this.localAudioStream);
      this._startVadLoop();
      this._startStatsLoop();
      this._activateBackgroundCallSession();
    }

    if (this.mode === 'call' && withVideo) {
      await this._startCameraStream();
    }
    this._notifyVideoMode();
  }

  _activateBackgroundCallSession() {
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'مكالمة BarqChat نشطة',
          artist: `${this.peers.size + 1} مشارك • اتصال مباشر P2P`,
          album: 'BarqChat'
        });
        navigator.mediaSession.playbackState = 'playing';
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
      if ('wakeLock' in navigator && !this._wakeLock) {
        navigator.wakeLock.request('screen').then((wl) => { this._wakeLock = wl; }).catch(() => {});
      }
    } catch (_) {}
  }

  _deactivateBackgroundCallSession() {
    try {
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
    } catch (_) {}
    try {
      if (this._keepAliveOsc) { this._keepAliveOsc.stop(); this._keepAliveOsc = null; }
      if (this._keepAliveCtx) { this._keepAliveCtx.close(); this._keepAliveCtx = null; }
    } catch (_) {}
    try {
      if (this._wakeLock) { this._wakeLock.release(); this._wakeLock = null; }
    } catch (_) {}
  }

  _attachAnalyser(id, stream) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || !stream || stream.getAudioTracks().length === 0) return;
      if (!this._audioCtx) this._audioCtx = new Ctx();
      if (this._audioCtx.state === 'suspended') this._audioCtx.resume().catch(() => {});
      const src = this._audioCtx.createMediaStreamSource(stream);
      const analyser = this._audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      src.connect(analyser);
      this._analysers.set(id, {
        analyser,
        data: new Uint8Array(analyser.frequencyBinCount),
        speaking: false
      });
    } catch (_) {}
  }

  _startVadLoop() {
    if (this._vadInterval) return;
    this._vadInterval = setInterval(() => {
      for (const [id, item] of this._analysers.entries()) {
        if (id === this.myPeerId && this.muted) {
          if (item.speaking) {
            item.speaking = false;
            this.onSpeakingChange(id, false);
          }
          continue;
        }
        item.analyser.getByteFrequencyData(item.data);
        let sum = 0;
        for (let i = 0; i < item.data.length; i++) sum += item.data[i];
        const avg = sum / item.data.length;
        const isSpeaking = avg > 15;
        if (isSpeaking !== item.speaking) {
          item.speaking = isSpeaking;
          this.onSpeakingChange(id, isSpeaking);
        }
      }
    }, 140);
  }

  // ذكاء الشبكة التكيفي: قراءة زمن الاستجابة (RTT) ومعدل فقدان الحزم
  _startStatsLoop() {
    if (this._statsInterval) return;
    this._statsInterval = setInterval(async () => {
      if (this.peers.size === 0) {
        this.onQualityUpdate('جاهز P2P');
        return;
      }
      let bestRtt = null;
      for (const entry of this.peers.values()) {
        if (!entry.pc || entry.pc.connectionState !== 'connected') continue;
        try {
          const stats = await entry.pc.getStats();
          stats.forEach((rep) => {
            if (rep.type === 'candidate-pair' && rep.state === 'succeeded' && typeof rep.currentRoundTripTime === 'number') {
              const ms = Math.round(rep.currentRoundTripTime * 1000);
              if (bestRtt === null || ms < bestRtt) bestRtt = ms;
            }
          });
        } catch (_) {}
      }
      if (bestRtt === null) this.onQualityUpdate('جاري الربط...');
      else if (bestRtt < 120) this.onQualityUpdate(`ممتاز • ${bestRtt}ms`);
      else if (bestRtt < 280) this.onQualityUpdate(`جيد • ${bestRtt}ms`);
      else this.onQualityUpdate(`مضغوط • ${bestRtt}ms`);
    }, 3500);
  }

  _applyVideoBitrateCap(sender) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      params.encodings[0].maxBitrate = this.lowBandwidth ? 300000 : 650000;
      sender.setParameters(params).catch(() => {});
    } catch (_) {}
  }

  _flushIceBatch(peerId, entry) {
    clearTimeout(entry.iceTimer);
    entry.iceTimer = null;
    if (!this._active || entry.outIceBatch.length === 0) return;
    const candidates = entry.outIceBatch.splice(0, entry.outIceBatch.length);
    this.sendSignal(peerId, { type: 'ice_batch', candidates }).catch(() => {});
  }

  _setupDataChannel(peerId, entry, dc) {
    entry.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = CHUNK_SIZE * 2;

    dc.onopen = () => {
      entry.connected = true;
      this._sendDcJson(entry, {
        type: 'hello',
        profile: this.myProfile,
        muted: this.muted,
        videoOn: this.hasLocalVideo()
      });
      this.onPeersChange(this.getPeersSnapshot());
    };

    dc.onmessage = (e) => {
      if (typeof e.data === 'string') {
        try {
          const msg = JSON.parse(e.data);
          this._handleDcControl(peerId, entry, msg);
        } catch (_) {}
      } else {
        this._handleDcBinaryChunk(peerId, entry, e.data);
      }
    };
  }

  _sendDcJson(entry, obj) {
    if (entry?.dc && entry.dc.readyState === 'open') {
      try { entry.dc.send(JSON.stringify(obj)); } catch (_) {}
    }
  }

  _handleDcControl(peerId, entry, msg) {
    if (msg.type === 'hello' || msg.type === 'state') {
      if (msg.profile) entry.meta = { ...entry.meta, ...msg.profile };
      if (typeof msg.muted === 'boolean') entry.muted = msg.muted;
      if (typeof msg.videoOn === 'boolean') entry.videoOn = msg.videoOn;
      this.onPeersChange(this.getPeersSnapshot());
      return;
    }

    if (msg.type === 'chat') {
      this.onDataMessage({
        fromPeerId: peerId,
        senderName: entry.meta?.name || 'مشارك',
        text: msg.text,
        ts: msg.ts || Date.now()
      });
      return;
    }

    if (msg.type === 'mod_cmd') {
      this.onModerationCommand(msg.cmd, peerId);
      return;
    }

    if (msg.type === 'file_meta') {
      entry.rxFiles.set(msg.fileId, {
        fileId: msg.fileId,
        name: msg.name,
        size: msg.size,
        mime: msg.mime || 'application/octet-stream',
        chunks: [],
        received: 0,
        startedAt: Date.now(),
        senderName: entry.meta?.name || 'مشارك'
      });
      this.onFileProgress({
        fileId: msg.fileId,
        name: msg.name,
        size: msg.size,
        direction: 'in',
        peerName: entry.meta?.name || 'مشارك',
        percent: 0,
        speed: 0,
        done: false
      });
      return;
    }

    if (msg.type === 'file_end') {
      const rx = entry.rxFiles.get(msg.fileId);
      if (!rx) return;
      const blob = new Blob(rx.chunks, { type: rx.mime });
      const url = URL.createObjectURL(blob);
      entry.rxFiles.delete(msg.fileId);
      this.onFileProgress({
        fileId: rx.fileId,
        name: rx.name,
        size: rx.size,
        direction: 'in',
        peerName: rx.senderName,
        percent: 100,
        speed: 0,
        done: true,
        url
      });
      this.onFileReceived({ fileId: rx.fileId, name: rx.name, size: rx.size, url, senderName: rx.senderName });
    }
  }

  _handleDcBinaryChunk(peerId, entry, buffer) {
    // الإطار الثنائي: أول 16 بايت لمعرف الملف ثم بيانات الحزمة
    const view = new Uint8Array(buffer);
    if (view.byteLength <= 16) return;
    const fileId = new TextDecoder().decode(view.subarray(0, 16)).replace(/\0+$/, '');
    const payload = view.subarray(16);

    const rx = entry.rxFiles.get(fileId);
    if (!rx) return;
    rx.chunks.push(payload);
    rx.received += payload.byteLength;

    const elapsedSec = Math.max(0.15, (Date.now() - rx.startedAt) / 1000);
    const speed = rx.received / elapsedSec;
    const percent = rx.size > 0 ? Math.min(99, Math.round((rx.received / rx.size) * 100)) : 50;

    this.onFileProgress({
      fileId: rx.fileId,
      name: rx.name,
      size: rx.size,
      direction: 'in',
      peerName: rx.senderName,
      percent,
      speed,
      done: false
    });
  }

  _createPeer(peerId, meta = {}, isInitiator = false) {
    if (this.peers.has(peerId)) {
      const ex = this.peers.get(peerId);
      ex.meta = { ...ex.meta, ...meta };
      return ex;
    }

    const pc = new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 2,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require'
    });

    const entry = {
      peerId,
      pc,
      dc: null,
      meta: { name: meta.name || 'ضيف', avatarId: meta.avatarId || 'm1', isHost: Boolean(meta.isHost) },
      audioEl: null,
      videoStream: null,
      speaking: false,
      muted: false,
      videoOn: false,
      connected: false,
      pendingIce: [],
      outIceBatch: [],
      iceTimer: null,
      disconnectTimer: null,
      restartingIce: false,
      rxFiles: new Map()
    };

    if (this.mode === 'call') {
      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.playsInline = true;
      audioEl.volume = this.speaker ? 1.0 : 0.4;
      if (this.audioContainer) this.audioContainer.appendChild(audioEl);
      entry.audioEl = audioEl;

      if (this.localAudioStream) {
        this.localAudioStream.getTracks().forEach((t) => pc.addTrack(t, this.localAudioStream));
      }
      const activeVid = this.getActiveLocalVideoStream();
      if (activeVid) {
        activeVid.getVideoTracks().forEach((t) => {
          const sender = pc.addTrack(t, activeVid);
          this._applyVideoBitrateCap(sender);
        });
      }
    }

    if (isInitiator) {
      const dc = pc.createDataChannel('barq-p2p', { ordered: true });
      this._setupDataChannel(peerId, entry, dc);
    } else {
      pc.ondatachannel = (e) => {
        this._setupDataChannel(peerId, entry, e.channel);
      };
    }

    pc.onicecandidate = (e) => {
      if (!this._active) return;
      if (e.candidate) {
        entry.outIceBatch.push(e.candidate.toJSON());
        if (!entry.iceTimer) {
          entry.iceTimer = setTimeout(() => this._flushIceBatch(peerId, entry), 150);
        }
      } else {
        this._flushIceBatch(peerId, entry);
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams && e.streams[0];
      if (!stream) return;

      if (e.track.kind === 'audio' && entry.audioEl) {
        entry.audioEl.srcObject = stream;
        entry.audioEl.volume = this.speaker ? 1.0 : 0.4;
        entry.audioEl.play().catch(() => {});
        this._attachAnalyser(peerId, stream);
      } else if (e.track.kind === 'video') {
        entry.videoStream = stream;
        entry.videoOn = true;
        this._notifyVideoMode();
        this.onPeersChange(this.getPeersSnapshot());

        e.track.onended = () => {
          entry.videoStream = null;
          entry.videoOn = false;
          this._notifyVideoMode();
          this.onPeersChange(this.getPeersSnapshot());
        };
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        clearTimeout(entry.disconnectTimer);
        entry.connected = true;
        entry.restartingIce = false;
        this._activateBackgroundCallSession();
        this.onPeersChange(this.getPeersSnapshot());
      } else if (st === 'disconnected') {
        // تعافي تلقائي للشبكة (Auto ICE-Restart) قبل طرد المشارك
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = setTimeout(async () => {
          if (pc.connectionState === 'disconnected' && isInitiator && !entry.restartingIce) {
            entry.restartingIce = true;
            try {
              const offer = await pc.createOffer({ iceRestart: true });
              offer.sdp = optimizeAudioSdp(offer.sdp, this.lowBandwidth);
              await pc.setLocalDescription(offer);
              await this.sendSignal(peerId, { type: 'offer', sdp: offer.sdp, meta: this.myProfile });
            } catch (_) {}
          }
          setTimeout(() => {
            if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
              this.removePeer(peerId);
            }
          }, 7000);
        }, 3000);
      } else if (st === 'failed' || st === 'closed') {
        this.removePeer(peerId);
      }
    };

    this.peers.set(peerId, entry);
    this.onPeersChange(this.getPeersSnapshot());
    return entry;
  }

  async connectToPeer(peerId, meta = {}) {
    if (!peerId || peerId === this.myPeerId) return;
    const entry = this._createPeer(peerId, meta, true);
    const offerOpts = this.mode === 'call' ? { offerToReceiveAudio: true, offerToReceiveVideo: true } : {};
    const offer = await entry.pc.createOffer(offerOpts);
    offer.sdp = optimizeAudioSdp(offer.sdp, this.lowBandwidth);
    await entry.pc.setLocalDescription(offer);
    await this.sendSignal(peerId, {
      type: 'offer',
      sdp: offer.sdp,
      meta: this.myProfile
    });
  }

  async handleSignal(fromPeerId, sig) {
    if (!this._active || !fromPeerId || fromPeerId === this.myPeerId || !sig) return;

    if (sig.type === 'offer') {
      const entry = this._createPeer(fromPeerId, sig.meta || {}, false);
      await entry.pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp });
      await this._flushPendingIce(entry);
      const answer = await entry.pc.createAnswer();
      answer.sdp = optimizeAudioSdp(answer.sdp, this.lowBandwidth);
      await entry.pc.setLocalDescription(answer);
      await this.sendSignal(fromPeerId, {
        type: 'answer',
        sdp: answer.sdp,
        meta: this.myProfile
      });
      return;
    }

    const entry = this.peers.get(fromPeerId);
    if (!entry) return;

    if (sig.type === 'answer') {
      if (entry.pc.signalingState === 'have-local-offer') {
        await entry.pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp });
        await this._flushPendingIce(entry);
      }
      return;
    }

    if (sig.type === 'ice_batch' && Array.isArray(sig.candidates)) {
      for (const c of sig.candidates) {
        if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
          try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
        } else {
          entry.pendingIce.push(c);
        }
      }
      return;
    }

    if (sig.type === 'video_off') {
      entry.videoStream = null;
      entry.videoOn = false;
      this._notifyVideoMode();
      this.onPeersChange(this.getPeersSnapshot());
      return;
    }

    if (sig.type === 'mod_cmd') {
      this.onModerationCommand(sig.cmd, fromPeerId);
      return;
    }

    if (sig.type === 'bye') {
      this.removePeer(fromPeerId);
    }
  }

  async _flushPendingIce(entry) {
    while (entry.pendingIce.length > 0 && entry.pc) {
      const c = entry.pendingIce.shift();
      try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
    }
  }

  removePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    clearTimeout(entry.iceTimer);
    clearTimeout(entry.disconnectTimer);
    try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
    if (entry.audioEl) {
      try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
    }
    this._analysers.delete(peerId);
    this.peers.delete(peerId);
    this._notifyVideoMode();
    this.onPeersChange(this.getPeersSnapshot());
  }

  /* ---------------------------------------------------------
     التحكم بالصوت، الكاميرا، ومشاركة الشاشة
     --------------------------------------------------------- */
  getActiveLocalVideoStream() {
    return this.screenStream || (this.videoEnabled ? this.localVideoStream : null);
  }

  hasLocalVideo() {
    return Boolean(this.getActiveLocalVideoStream());
  }

  hasAnyVideo() {
    if (this.hasLocalVideo()) return true;
    for (const p of this.peers.values()) {
      if (p.videoStream) return true;
    }
    return false;
  }

  _notifyVideoMode() {
    this.onVideoModeChange(this.hasAnyVideo(), this.getActiveLocalVideoStream());
  }

  broadcastState() {
    const statePacket = {
      type: 'state',
      profile: this.myProfile,
      muted: this.muted,
      videoOn: this.hasLocalVideo()
    };
    for (const entry of this.peers.values()) {
      this._sendDcJson(entry, statePacket);
    }
  }

  toggleMute(forceState = null) {
    this.muted = forceState !== null ? Boolean(forceState) : !this.muted;
    if (this.localAudioStream) {
      this.localAudioStream.getAudioTracks().forEach((t) => { t.enabled = !this.muted; });
    }
    this.broadcastState();
    this.onPeersChange(this.getPeersSnapshot());
    return this.muted;
  }

  toggleSpeaker() {
    this.speaker = !this.speaker;
    for (const entry of this.peers.values()) {
      if (entry.audioEl) entry.audioEl.volume = this.speaker ? 1.0 : 0.4;
    }
    return this.speaker;
  }

  async _startCameraStream() {
    this.localVideoStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: this.facingMode,
        width: { ideal: this.lowBandwidth ? 480 : 720 },
        height: { ideal: this.lowBandwidth ? 360 : 540 },
        frameRate: { ideal: 20, max: 24 }
      },
      audio: false
    });
    this.videoEnabled = true;
    return this.localVideoStream;
  }

  async _pushVideoTrackToPeers(stream, track) {
    for (const [peerId, entry] of this.peers.entries()) {
      const existingSender = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (existingSender) {
        await existingSender.replaceTrack(track);
        this._applyVideoBitrateCap(existingSender);
      } else {
        const sender = entry.pc.addTrack(track, stream);
        this._applyVideoBitrateCap(sender);
        const offer = await entry.pc.createOffer();
        offer.sdp = optimizeAudioSdp(offer.sdp, this.lowBandwidth);
        await entry.pc.setLocalDescription(offer);
        await this.sendSignal(peerId, { type: 'offer', sdp: offer.sdp, meta: this.myProfile });
      }
    }
  }

  async _removeVideoTrackFromPeers() {
    for (const [peerId, entry] of this.peers.entries()) {
      entry.pc.getSenders().forEach((s) => {
        if (s.track && s.track.kind === 'video') {
          try { entry.pc.removeTrack(s); } catch (_) {}
        }
      });
      this.sendSignal(peerId, { type: 'video_off' }).catch(() => {});
    }
  }

  async toggleVideo() {
    if (this.screenStream) await this.stopScreenShare(false);

    if (!this.videoEnabled) {
      await this._startCameraStream();
      const track = this.localVideoStream.getVideoTracks()[0];
      await this._pushVideoTrackToPeers(this.localVideoStream, track);
    } else {
      if (this.localVideoStream) {
        this.localVideoStream.getVideoTracks().forEach((t) => t.stop());
        this.localVideoStream = null;
      }
      this.videoEnabled = false;
      await this._removeVideoTrackFromPeers();
    }

    this.broadcastState();
    this._notifyVideoMode();
    this.onPeersChange(this.getPeersSnapshot());
    return this.videoEnabled;
  }

  async flipCamera() {
    if (!this.videoEnabled || this.screenStream) return;
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    if (this.localVideoStream) {
      this.localVideoStream.getVideoTracks().forEach((t) => t.stop());
    }
    await this._startCameraStream();
    const track = this.localVideoStream.getVideoTracks()[0];
    await this._pushVideoTrackToPeers(this.localVideoStream, track);
    this._notifyVideoMode();
  }

  async toggleScreenShare() {
    if (this.screenStream) {
      await this.stopScreenShare(true);
      return false;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      throw new Error('متصفح هذا الجهاز لا يدعم مشاركة الشاشة حالياً.');
    }

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 24 } },
      audio: false
    });
    const track = stream.getVideoTracks()[0];
    if (!track) return false;

    this.wasCamBeforeShare = this.videoEnabled;
    this.screenStream = stream;
    await this._pushVideoTrackToPeers(stream, track);
    track.onended = () => { this.stopScreenShare(true); };

    this.broadcastState();
    this._notifyVideoMode();
    this.onPeersChange(this.getPeersSnapshot());
    return true;
  }

  async stopScreenShare(restoreCam = true) {
    if (!this.screenStream) return;
    this.screenStream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.screenStream = null;

    if (restoreCam && this.wasCamBeforeShare && this.localVideoStream) {
      const camTrack = this.localVideoStream.getVideoTracks()[0];
      if (camTrack && camTrack.readyState === 'live') {
        await this._pushVideoTrackToPeers(this.localVideoStream, camTrack);
        this.wasCamBeforeShare = false;
        this._notifyVideoMode();
        this.onPeersChange(this.getPeersSnapshot());
        return;
      }
    }

    this.wasCamBeforeShare = false;
    if (!this.videoEnabled) await this._removeVideoTrackFromPeers();
    this.broadcastState();
    this._notifyVideoMode();
    this.onPeersChange(this.getPeersSnapshot());
  }

  /* ---------------------------------------------------------
     إرسال الرسائل، أوامر الإدارة، ونقل الملفات بالتقطيع الذكي (64KB)
     --------------------------------------------------------- */
  sendChatMessage(text) {
    const packet = { type: 'chat', text, ts: Date.now() };
    for (const entry of this.peers.values()) {
      this._sendDcJson(entry, packet);
    }
  }

  sendModeration(targetPeerId, cmd) {
    const entry = this.peers.get(targetPeerId);
    if (entry) this._sendDcJson(entry, { type: 'mod_cmd', cmd });
    this.sendSignal(targetPeerId, { type: 'mod_cmd', cmd }).catch(() => {});
  }

  async sendFileToAllPeers(file) {
    const openPeers = Array.from(this.peers.values()).filter((p) => p.dc && p.dc.readyState === 'open');
    if (openPeers.length === 0) {
      throw new Error('لم ينضم الطرف الآخر بعد — أرسل له الرابط وانتظر اتصاله.');
    }

    const fileId = ('F' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).slice(0, 16);
    const idBytes = new Uint8Array(16);
    idBytes.set(new TextEncoder().encode(fileId).subarray(0, 16));

    const meta = {
      type: 'file_meta',
      fileId,
      name: file.name || 'ملف',
      size: file.size,
      mime: file.type || 'application/octet-stream'
    };

    for (const entry of openPeers) this._sendDcJson(entry, meta);

    this.onFileProgress({
      fileId,
      name: meta.name,
      size: meta.size,
      direction: 'out',
      peerName: openPeers.map((p) => p.meta?.name || 'ضيف').join('، '),
      percent: 0,
      speed: 0,
      done: false
    });

    const startedAt = Date.now();
    let offset = 0;

    while (offset < file.size && this._active) {
      const slice = file.slice(offset, offset + CHUNK_SIZE);
      const chunkBuf = await slice.arrayBuffer();
      const frame = new Uint8Array(16 + chunkBuf.byteLength);
      frame.set(idBytes, 0);
      frame.set(new Uint8Array(chunkBuf), 16);

      for (const entry of openPeers) {
        if (!entry.dc || entry.dc.readyState !== 'open') continue;
        // التحكم الذكي بالتدفق لمنع امتلاء الذاكرة على الإنترنت الضعيف
        if (entry.dc.bufferedAmount > MAX_BUFFER_THRESHOLD) {
          await new Promise((resolve) => {
            const onLow = () => {
              entry.dc.removeEventListener('bufferedamountlow', onLow);
              resolve();
            };
            entry.dc.addEventListener('bufferedamountlow', onLow);
            setTimeout(onLow, 1500);
          });
        }
        try { entry.dc.send(frame.buffer); } catch (_) {}
      }

      offset += chunkBuf.byteLength;
      const elapsed = Math.max(0.15, (Date.now() - startedAt) / 1000);
      const speed = offset / elapsed;
      const percent = file.size > 0 ? Math.min(99, Math.round((offset / file.size) * 100)) : 100;

      this.onFileProgress({
        fileId,
        name: meta.name,
        size: meta.size,
        direction: 'out',
        peerName: openPeers.map((p) => p.meta?.name || 'ضيف').join('، '),
        percent,
        speed,
        done: false
      });
    }

    for (const entry of openPeers) this._sendDcJson(entry, { type: 'file_end', fileId });

    this.onFileProgress({
      fileId,
      name: meta.name,
      size: meta.size,
      direction: 'out',
      peerName: openPeers.map((p) => p.meta?.name || 'ضيف').join('، '),
      percent: 100,
      speed: 0,
      done: true
    });
  }

  getPeersSnapshot() {
    const list = [];
    list.push({
      id: this.myPeerId,
      isMe: true,
      name: this.myProfile.name,
      avatarId: this.myProfile.avatarId,
      isHost: Boolean(this.myProfile.isHost),
      muted: this.muted,
      videoOn: this.hasLocalVideo(),
      videoStream: this.getActiveLocalVideoStream(),
      connected: true,
      speaking: Boolean(this._analysers.get(this.myPeerId)?.speaking)
    });

    for (const [id, p] of this.peers.entries()) {
      list.push({
        id,
        isMe: false,
        name: p.meta?.name || 'مشارك',
        avatarId: p.meta?.avatarId || 'm1',
        isHost: Boolean(p.meta?.isHost),
        muted: Boolean(p.muted),
        videoOn: Boolean(p.videoStream),
        videoStream: p.videoStream || null,
        connected: Boolean(p.connected),
        speaking: Boolean(this._analysers.get(id)?.speaking)
      });
    }
    return list;
  }

  destroy(notifyPeers = true) {
    this._active = false;
    clearInterval(this._vadInterval);
    clearInterval(this._statsInterval);
    this._vadInterval = null;
    this._statsInterval = null;
    this._deactivateBackgroundCallSession();

    for (const [peerId, entry] of this.peers.entries()) {
      if (notifyPeers) this.sendSignal(peerId, { type: 'bye' }).catch(() => {});
      clearTimeout(entry.iceTimer);
      clearTimeout(entry.disconnectTimer);
      try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
      if (entry.audioEl) {
        try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
      }
    }
    this.peers.clear();
    this._analysers.clear();

    if (this._audioCtx) {
      try { this._audioCtx.close(); } catch (_) {}
      this._audioCtx = null;
    }
    if (this.localAudioStream) {
      this.localAudioStream.getTracks().forEach((t) => t.stop());
      this.localAudioStream = null;
    }
    if (this.localVideoStream) {
      this.localVideoStream.getTracks().forEach((t) => t.stop());
      this.localVideoStream = null;
    }
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => t.stop());
      this.screenStream = null;
    }
    this.videoEnabled = false;
    this.muted = false;
  }
}
