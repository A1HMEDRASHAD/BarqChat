/* =========================================================
   BarqChat v8 — المحرك الذكي للمكالمات والطفو الحر (engine.js)
   24 Colorful Avatars (Male / Female / Cute Animals)
   Zero-Gravity Elastic Physics Arena (Drag, Fling & Collide)
   Instant Trickle-ICE WebRTC Mesh (Up to 4) + Background Call API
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

/* =========================================================
   1. مكتبة الشخصيات الافتراضية الملونة والأنيقة (24 شخصية)
   ========================================================= */

function wrapAvatar(bg1, bg2, bodySvg) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#g)"/>
    ${bodySvg}
  </svg>`;
}

export const AVATAR_CATALOG = {
  male: [
    {
      id: 'm1',
      label: 'كلاسيك',
      svg: wrapAvatar('#3b82f6', '#1d4ed8', `
        <path d="M20 96c4-20 15-29 30-29s26 9 30 29" fill="#eff6ff"/>
        <path d="M41 67l9 10 9-10" fill="#bfdbfe"/>
        <circle cx="50" cy="43" r="18" fill="#fde6d0"/>
        <path d="M32 40c0-13 8-21 18-21s18 8 18 21c-5-6-11-9-18-9s-13 3-18 9z" fill="#1e293b"/>
        <circle cx="43.5" cy="44" r="2.1" fill="#0f172a"/>
        <circle cx="56.5" cy="44" r="2.1" fill="#0f172a"/>
        <path d="M44 53c2.5 2.4 9.5 2.4 12 0" stroke="#9a5b3e" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm2',
      label: 'نظارة',
      svg: wrapAvatar('#14b8a6', '#0f766e', `
        <path d="M18 96c5-20 16-29 32-29s27 9 32 29" fill="#134e4a"/>
        <path d="M42 67l8 12 8-12" fill="#f0fdfa"/>
        <circle cx="50" cy="43" r="17.5" fill="#fbdcc4"/>
        <path d="M32.5 38c2-11 9.5-17 17.5-17 9 0 16 6 17.5 17-5-4-11-6-17.5-6s-12.5 2-17.5 6z" fill="#292524"/>
        <rect x="35.5" y="39" width="12" height="8.5" rx="3" fill="rgba(255,255,255,0.22)" stroke="#0f172a" stroke-width="2.1"/>
        <rect x="52.5" y="39" width="12" height="8.5" rx="3" fill="rgba(255,255,255,0.22)" stroke="#0f172a" stroke-width="2.1"/>
        <line x1="47.5" y1="43" x2="52.5" y2="43" stroke="#0f172a" stroke-width="2.1"/>
        <path d="M45 53.5c2 1.8 8 1.8 10 0" stroke="#854d37" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm3',
      label: 'ملتحي',
      svg: wrapAvatar('#f59e0b', '#b45309', `
        <path d="M20 96c4-19 15-28 30-28s26 9 30 28" fill="#1c1917"/>
        <circle cx="50" cy="42" r="17.5" fill="#f3c6a5"/>
        <path d="M32.5 42c0 12 7.5 19.5 17.5 19.5s17.5-7.5 17.5-19.5c-2.5 5-7 7.5-17.5 7.5S35 47 32.5 42z" fill="#292524"/>
        <path d="M33 36c2-10 9-15 17-15s15 5 17 15c-5-4-11-5-17-5s-12 1-17 5z" fill="#292524"/>
        <circle cx="43.5" cy="41.5" r="2" fill="#0f172a"/>
        <circle cx="56.5" cy="41.5" r="2" fill="#0f172a"/>
        <path d="M45 51.5c2 1.8 8 1.8 10 0" stroke="#fef3c7" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm4',
      label: 'شماغ',
      svg: wrapAvatar('#10b981', '#047857', `
        <path d="M18 96c4-22 14-31 32-31s28 9 32 31" fill="#ffffff"/>
        <path d="M28 43c0-15 9-25 22-25s22 10 22 25l6 46H22l6-46z" fill="#fff1f2"/>
        <path d="M26 54h48M24 68h52M30 40h40" stroke="#e11d48" stroke-width="2" stroke-dasharray="4 4" opacity="0.55"/>
        <circle cx="50" cy="45" r="14.5" fill="#f5cca8"/>
        <ellipse cx="50" cy="24" rx="19" ry="4.5" fill="#18181b"/>
        <circle cx="44.5" cy="44" r="1.9" fill="#0f172a"/>
        <circle cx="55.5" cy="44" r="1.9" fill="#0f172a"/>
        <path d="M44.5 52.5c2 1.8 9 1.8 11 0" stroke="#7c2d12" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm5',
      label: 'سماعة',
      svg: wrapAvatar('#6366f1', '#4338ca', `
        <path d="M20 96c4-19 15-28 30-28s26 9 30 28" fill="#1e1b4b"/>
        <path d="M28 45a22 22 0 0 1 44 0" fill="none" stroke="#38bdf8" stroke-width="4.5" stroke-linecap="round"/>
        <rect x="23" y="38" width="8.5" height="17" rx="4" fill="#e0f2fe"/>
        <rect x="68.5" y="38" width="8.5" height="17" rx="4" fill="#e0f2fe"/>
        <circle cx="50" cy="46" r="16" fill="#fde2c8"/>
        <path d="M35 41c3-7 9-10 15-10s12 3 15 10c-5-3-10-4-15-4s-10 1-15 4z" fill="#1e293b"/>
        <circle cx="44" cy="46.5" r="2" fill="#0f172a"/>
        <circle cx="56" cy="46.5" r="2" fill="#0f172a"/>
        <path d="M45 54c2 2 8 2 10 0" stroke="#9a5b3e" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm6',
      label: 'قبعة',
      svg: wrapAvatar('#f43f5e', '#be123c', `
        <path d="M20 96c4-19 15-28 30-28s26 9 30 28" fill="#fef2f2"/>
        <circle cx="50" cy="47" r="16.5" fill="#fbd8b8"/>
        <path d="M31 38c2-11 10-16 19-16s17 5 19 16H31z" fill="#18181b"/>
        <rect x="27" y="35" width="49" height="5.5" rx="2.7" fill="#fbbf24"/>
        <circle cx="44" cy="47" r="2" fill="#0f172a"/>
        <circle cx="56" cy="47" r="2" fill="#0f172a"/>
        <path d="M45 55c2 2 8 2 10 0" stroke="#9a5b3e" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'm7',
      label: 'رائد فضاء',
      svg: wrapAvatar('#0f172a', '#1e3a8a', `
        <circle cx="20" cy="22" r="1.5" fill="#ffffff" opacity="0.7"/>
        <circle cx="80" cy="18" r="2" fill="#38bdf8" opacity="0.8"/>
        <circle cx="84" cy="70" r="1.3" fill="#ffffff" opacity="0.6"/>
        <path d="M18 96c5-19 16-27 32-27s27 8 32 27" fill="#f8fafc"/>
        <rect x="40" y="75" width="20" height="9" rx="3" fill="#38bdf8"/>
        <circle cx="50" cy="45" r="22" fill="#f1f5f9"/>
        <rect x="33" y="34" width="34" height="21" rx="10.5" fill="#0ea5e9"/>
        <path d="M39 39h10" stroke="#e0f2fe" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="44" cy="46" r="1.9" fill="#082f49"/>
        <circle cx="56" cy="46" r="1.9" fill="#082f49"/>
      `)
    },
    {
      id: 'm8',
      label: 'أنيق',
      svg: wrapAvatar('#475569', '#1e293b', `
        <path d="M18 96c4-20 15-29 32-29s28 9 32 29" fill="#0f172a"/>
        <polygon points="50,67 43,79 50,94 57,79" fill="#38bdf8"/>
        <circle cx="50" cy="42" r="17" fill="#f8d4b4"/>
        <path d="M33 38c1-11 8-17 17-17 10 0 16 5 17 17-6-5-11-7-17-7-6 0-11 2-17 7z" fill="#0f172a"/>
        <circle cx="44" cy="43" r="2" fill="#0f172a"/>
        <circle cx="56" cy="43" r="2" fill="#0f172a"/>
        <path d="M45 51.5c2 1.8 8 1.8 10 0" stroke="#854d37" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    }
  ],

  female: [
    {
      id: 'f1',
      label: 'حجاب',
      svg: wrapAvatar('#ec4899', '#be185d', `
        <path d="M20 96c4-22 14-32 30-32s26 10 30 32" fill="#fdf2f8"/>
        <path d="M27 48c0-17 10-29 23-29s23 12 23 29c0 14-5 24-11 30H38c-6-6-11-16-11-30z" fill="#fbcfe8"/>
        <circle cx="50" cy="45" r="14.5" fill="#fde6d2"/>
        <circle cx="40.5" cy="49" r="2.6" fill="#fda4af" opacity="0.5"/>
        <circle cx="59.5" cy="49" r="2.6" fill="#fda4af" opacity="0.5"/>
        <circle cx="44.5" cy="44.5" r="1.9" fill="#1e293b"/>
        <circle cx="55.5" cy="44.5" r="1.9" fill="#1e293b"/>
        <path d="M45.5 52.5c2 2.2 7 2.2 9 0" stroke="#9d174d" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f2',
      label: 'ناعم',
      svg: wrapAvatar('#a855f7', '#7e22ce', `
        <path d="M25 43c0-15 11-25 25-25s25 10 25 25v36H25V43z" fill="#2e1065"/>
        <path d="M22 96c4-18 14-26 28-26s24 8 28 26" fill="#f3e8ff"/>
        <circle cx="50" cy="45" r="16" fill="#fde3cb"/>
        <path d="M34 40c4-8 10-12 16-12s12 4 16 12c-5-3-10-4-16-4s-11 1-16 4z" fill="#2e1065"/>
        <circle cx="44" cy="45.5" r="1.9" fill="#0f172a"/>
        <circle cx="56" cy="45.5" r="1.9" fill="#0f172a"/>
        <path d="M45 53.5c2 2 8 2 10 0" stroke="#9a5b3e" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f3',
      label: 'نظارة',
      svg: wrapAvatar('#10b981', '#0d9488', `
        <path d="M27 44c0-15 10-25 23-25s23 10 23 25v27H27V44z" fill="#3f2718"/>
        <path d="M21 96c4-19 15-27 29-27s25 8 29 27" fill="#ecfdf5"/>
        <circle cx="50" cy="45" r="15.5" fill="#fde5ce"/>
        <circle cx="43" cy="45" r="5.5" fill="rgba(255,255,255,0.28)" stroke="#0f172a" stroke-width="2"/>
        <circle cx="57" cy="45" r="5.5" fill="rgba(255,255,255,0.28)" stroke="#0f172a" stroke-width="2"/>
        <line x1="48.5" y1="45" x2="51.5" y2="45" stroke="#0f172a" stroke-width="2"/>
        <path d="M45.5 54c2 1.8 7 1.8 9 0" stroke="#9a5b3e" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f4',
      label: 'كلاسيك',
      svg: wrapAvatar('#fb923c', '#ea580c', `
        <circle cx="50" cy="20" r="10.5" fill="#271c19"/>
        <path d="M21 96c4-19 15-28 29-28s25 9 29 28" fill="#fff7ed"/>
        <circle cx="50" cy="45" r="16.5" fill="#fce0c5"/>
        <path d="M33.5 41c2-10 9-15 16.5-15s14.5 5 16.5 15c-5-4-10-6-16.5-6s-11.5 2-16.5 6z" fill="#271c19"/>
        <circle cx="44" cy="46" r="1.9" fill="#0f172a"/>
        <circle cx="56" cy="46" r="1.9" fill="#0f172a"/>
        <path d="M45 54c2 2.2 8 2.2 10 0" stroke="#9a3412" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f5',
      label: 'سماعة',
      svg: wrapAvatar('#38bdf8', '#2563eb', `
        <path d="M21 96c4-19 15-28 29-28s25 9 29 28" fill="#f0f9ff"/>
        <path d="M29 45a21 21 0 0 1 42 0" fill="none" stroke="#f472b6" stroke-width="4.2" stroke-linecap="round"/>
        <rect x="24" y="39" width="8" height="16" rx="4" fill="#fbcfe8"/>
        <rect x="68" y="39" width="8" height="16" rx="4" fill="#fbcfe8"/>
        <circle cx="50" cy="46" r="15.5" fill="#fde3cb"/>
        <path d="M35 40c3-7 9-10 15-10s12 3 15 10" fill="#1e293b"/>
        <circle cx="44" cy="47" r="1.9" fill="#0f172a"/>
        <circle cx="56" cy="47" r="1.9" fill="#0f172a"/>
        <path d="M45.5 54.5c2 2 7 2 9 0" stroke="#9a5b3e" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f6',
      label: 'نجمة',
      svg: wrapAvatar('#8b5cf6', '#6d28d9', `
        <path d="M26 44c0-15 10-24 24-24s24 9 24 24v30H26V44z" fill="#1e1b4b"/>
        <path d="M21 96c4-18 15-26 29-26s25 8 29 26" fill="#ede9fe"/>
        <circle cx="50" cy="46" r="15.5" fill="#fde6d2"/>
        <polygon points="64,22 66.2,27.5 72,27.8 67.5,31.5 69,37 64,33.8 59,37 60.5,31.5 56,27.8 61.8,27.5" fill="#fbbf24"/>
        <circle cx="44" cy="47" r="1.9" fill="#0f172a"/>
        <circle cx="56" cy="47" r="1.9" fill="#0f172a"/>
        <path d="M45 54.5c2 2 8 2 10 0" stroke="#9a5b3e" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f7',
      label: 'قمر',
      svg: wrapAvatar('#0ea5e9', '#0369a1', `
        <path d="M20 96c4-21 14-30 30-30s26 9 30 30" fill="#e0f2fe"/>
        <path d="M28 46c0-16 9-27 22-27s22 11 22 27c0 12-4 21-9 27H37c-5-6-9-15-9-27z" fill="#0c4a6e"/>
        <circle cx="50" cy="46" r="14.5" fill="#fde5ce"/>
        <path d="M47 22.5a5.5 5.5 0 1 0 6.5 6.5 4.4 4.4 0 1 1-6.5-6.5z" fill="#fde047"/>
        <circle cx="44.5" cy="46" r="1.8" fill="#0f172a"/>
        <circle cx="55.5" cy="46" r="1.8" fill="#0f172a"/>
        <path d="M45.5 53.5c2 1.8 7 1.8 9 0" stroke="#9a5b3e" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'f8',
      label: 'مبدعة',
      svg: wrapAvatar('#f43f5e', '#e11d48', `
        <path d="M25 47c0-15 11-25 25-25s25 10 25 25v27H25V47z" fill="#3b1d12"/>
        <path d="M21 96c4-18 15-26 29-26s25 8 29 26" fill="#fff1f2"/>
        <circle cx="50" cy="47" r="15.5" fill="#fde3cb"/>
        <ellipse cx="52" cy="27" rx="22" ry="9" transform="rotate(-10 52 27)" fill="#fef08a"/>
        <circle cx="44" cy="48" r="1.9" fill="#0f172a"/>
        <circle cx="56" cy="48" r="1.9" fill="#0f172a"/>
        <path d="M45 55.5c2 2 8 2 10 0" stroke="#9a5b3e" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    }
  ],

  animals: [
    {
      id: 'a1',
      label: 'ثعلب',
      svg: wrapAvatar('#86efac', '#16a34a', `
        <polygon points="24,22 44,36 26,52" fill="#ea580c"/>
        <polygon points="76,22 56,36 74,52" fill="#ea580c"/>
        <polygon points="28,28 38,37 30,45" fill="#ffedd5"/>
        <polygon points="72,28 62,37 70,45" fill="#ffedd5"/>
        <ellipse cx="50" cy="56" rx="28" ry="24" fill="#f97316"/>
        <path d="M23 58c8 0 15 5 27 21 12-16 19-21 27-21-2 15-13 23-27 23S25 73 23 58z" fill="#fff7ed"/>
        <circle cx="39" cy="52" r="3" fill="#0f172a"/>
        <circle cx="61" cy="52" r="3" fill="#0f172a"/>
        <circle cx="40" cy="51" r="1" fill="#ffffff"/>
        <circle cx="62" cy="51" r="1" fill="#ffffff"/>
        <ellipse cx="50" cy="64" rx="4.5" ry="3.2" fill="#0f172a"/>
      `)
    },
    {
      id: 'a2',
      label: 'باندا',
      svg: wrapAvatar('#7dd3fc', '#0284c7', `
        <circle cx="29" cy="30" r="11" fill="#18181b"/>
        <circle cx="71" cy="30" r="11" fill="#18181b"/>
        <ellipse cx="50" cy="55" rx="28" ry="25" fill="#ffffff"/>
        <ellipse cx="38" cy="52" rx="8" ry="9.5" transform="rotate(-14 38 52)" fill="#18181b"/>
        <ellipse cx="62" cy="52" rx="8" ry="9.5" transform="rotate(14 62 52)" fill="#18181b"/>
        <circle cx="39" cy="50" r="2.3" fill="#ffffff"/>
        <circle cx="61" cy="50" r="2.3" fill="#ffffff"/>
        <circle cx="30" cy="62" r="3.8" fill="#fda4af" opacity="0.65"/>
        <circle cx="70" cy="62" r="3.8" fill="#fda4af" opacity="0.65"/>
        <ellipse cx="50" cy="60" rx="4.5" ry="3" fill="#18181b"/>
        <path d="M45 66c2 2.5 8 2.5 10 0" stroke="#18181b" stroke-width="2" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'a3',
      label: 'بومة',
      svg: wrapAvatar('#818cf8', '#4f46e5', `
        <ellipse cx="50" cy="56" rx="27" ry="29" fill="#92400e"/>
        <polygon points="27,32 38,34 32,44" fill="#78350f"/>
        <polygon points="73,32 62,34 68,44" fill="#78350f"/>
        <ellipse cx="50" cy="69" rx="17" ry="13" fill="#fef3c7"/>
        <circle cx="39" cy="48" r="11" fill="#fffbeb"/>
        <circle cx="61" cy="48" r="11" fill="#fffbeb"/>
        <circle cx="39" cy="48" r="5" fill="#0f172a"/>
        <circle cx="61" cy="48" r="5" fill="#0f172a"/>
        <circle cx="41" cy="46" r="1.8" fill="#ffffff"/>
        <circle cx="63" cy="46" r="1.8" fill="#ffffff"/>
        <polygon points="50,53 45.5,60 54.5,60" fill="#f59e0b"/>
      `)
    },
    {
      id: 'a4',
      label: 'قط لطيف',
      svg: wrapAvatar('#fdba74', '#ea580c', `
        <polygon points="25,26 42,38 26,52" fill="#fef3c7"/>
        <polygon points="75,26 58,38 74,52" fill="#fef3c7"/>
        <polygon points="29,32 37,39 30,45" fill="#fda4af"/>
        <polygon points="71,32 63,39 70,45" fill="#fda4af"/>
        <ellipse cx="50" cy="57" rx="27" ry="23" fill="#fffbeb"/>
        <path d="M44 35v8M50 34v10M56 35v8" stroke="#f59e0b" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="39" cy="54" r="3" fill="#0f172a"/>
        <circle cx="61" cy="54" r="3" fill="#0f172a"/>
        <polygon points="50,60 46.5,64 53.5,64" fill="#fb7185"/>
        <path d="M44 67c3 2.5 6 0 6-2 0 2 3 4.5 6 2" stroke="#78350f" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'a5',
      label: 'أرنب',
      svg: wrapAvatar('#f9a8d4', '#db2777', `
        <ellipse cx="38" cy="27" rx="7.5" ry="18" transform="rotate(-8 38 27)" fill="#ffffff"/>
        <ellipse cx="62" cy="27" rx="7.5" ry="18" transform="rotate(8 62 27)" fill="#ffffff"/>
        <ellipse cx="38" cy="28" rx="3.8" ry="12" transform="rotate(-8 38 28)" fill="#fbcfe8"/>
        <ellipse cx="62" cy="28" rx="3.8" ry="12" transform="rotate(8 62 28)" fill="#fbcfe8"/>
        <ellipse cx="50" cy="60" rx="25" ry="22" fill="#ffffff"/>
        <circle cx="40" cy="56" r="2.8" fill="#0f172a"/>
        <circle cx="60" cy="56" r="2.8" fill="#0f172a"/>
        <circle cx="33" cy="63" r="3.8" fill="#f9a8d4" opacity="0.65"/>
        <circle cx="67" cy="63" r="3.8" fill="#f9a8d4" opacity="0.65"/>
        <ellipse cx="50" cy="62" rx="3.5" ry="2.5" fill="#f472b6"/>
        <path d="M46 67c2 2 6 2 8 0" stroke="#9d174d" stroke-width="1.8" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'a6',
      label: 'كوالا',
      svg: wrapAvatar('#6ee7b7', '#059669', `
        <circle cx="24" cy="46" r="14" fill="#94a3b8"/>
        <circle cx="76" cy="46" r="14" fill="#94a3b8"/>
        <circle cx="25" cy="46" r="7.5" fill="#e2e8f0"/>
        <circle cx="75" cy="46" r="7.5" fill="#e2e8f0"/>
        <ellipse cx="50" cy="56" rx="25" ry="24" fill="#cbd5e1"/>
        <circle cx="39" cy="52" r="2.8" fill="#0f172a"/>
        <circle cx="61" cy="52" r="2.8" fill="#0f172a"/>
        <ellipse cx="50" cy="59" rx="6" ry="9" fill="#334155"/>
        <path d="M45 71c2 2 8 2 10 0" stroke="#334155" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      `)
    },
    {
      id: 'a7',
      label: 'بطريق',
      svg: wrapAvatar('#93c5fd', '#2563eb', `
        <ellipse cx="50" cy="58" rx="27" ry="29" fill="#1e293b"/>
        <path d="M29 61c0-13 6-22 14-22 4 0 6 3 7 6 1-3 3-6 7-6 8 0 14 9 14 22 0 14-9 23-21 23S29 75 29 61z" fill="#ffffff"/>
        <circle cx="39" cy="51" r="3" fill="#0f172a"/>
        <circle cx="61" cy="51" r="3" fill="#0f172a"/>
        <circle cx="40" cy="50" r="1" fill="#ffffff"/>
        <circle cx="62" cy="50" r="1" fill="#ffffff"/>
        <polygon points="50,64 43,56 57,56" fill="#f59e0b"/>
      `)
    },
    {
      id: 'a8',
      label: 'ذئب فضي',
      svg: wrapAvatar('#64748b', '#334155', `
        <polygon points="24,20 43,36 27,52" fill="#475569"/>
        <polygon points="76,20 57,36 73,52" fill="#475569"/>
        <polygon points="29,28 38,37 31,45" fill="#cbd5e1"/>
        <polygon points="71,28 62,37 69,45" fill="#cbd5e1"/>
        <ellipse cx="50" cy="57" rx="27" ry="24" fill="#64748b"/>
        <path d="M27 59c6-5 14-5 23 1 9-6 17-6 23-1-2 14-11 22-23 22S29 73 27 59z" fill="#f1f5f9"/>
        <circle cx="39" cy="51" r="3" fill="#38bdf8"/>
        <circle cx="61" cy="51" r="3" fill="#38bdf8"/>
        <circle cx="39" cy="51" r="1.4" fill="#0f172a"/>
        <circle cx="61" cy="51" r="1.4" fill="#0f172a"/>
        <ellipse cx="50" cy="65" rx="4.8" ry="3.2" fill="#0f172a"/>
      `)
    }
  ]
};

export function getAvatarSvg(id = 'm1') {
  const all = [
    ...AVATAR_CATALOG.male,
    ...AVATAR_CATALOG.female,
    ...AVATAR_CATALOG.animals
  ];
  const found = all.find((a) => a.id === id) || AVATAR_CATALOG.male[0];
  return found.svg;
}

/* =========================================================
   2. الأدوات المساعدة (توليد الرموز، الهاش، الوقت، والأصوات)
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

  haptic(pattern = 12) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (_) {}
  },

  _tone(f1, f2, dur = 0.14, vol = 0.1) {
    if (!this.enabled) return;
    try {
      this.unlock();
      if (!this._ctx) return;
      const now = this._ctx.currentTime;
      const osc = this._ctx.createOscillator();
      const gain = this._ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f1, now);
      if (f2) osc.frequency.exponentialRampToValueAtTime(f2, now + dur * 0.8);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this._ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch (_) {}
  },

  playJoin() { this.haptic(16); this._tone(520, 780, 0.17, 0.1); },
  playLeave() { this.haptic(10); this._tone(480, 320, 0.15, 0.08); },
  playKnock() { this.haptic([24, 36, 24]); this._tone(680, 920, 0.2, 0.12); },
  playMsg() { this.haptic(8); this._tone(640, 940, 0.09, 0.07); }
};

/* =========================================================
   3. محرك الطفو الحر والتصادم المرن (ZeroGravityArena)
   تسبح الشخصيات بحرية وترتد من الجدران ومن بعضها ويمكن سحبها ودفعها
   ========================================================= */

export class ZeroGravityArena {
  constructor(arenaEl, onNeedIcons) {
    this.arenaEl = arenaEl;
    this.onNeedIcons = onNeedIcons || (() => {});
    this.bodies = new Map(); // id -> { id, el, x, y, vx, vy, w, h, dragging, pointerId, grabX, grabY, lastPx, lastPy, lastT }
    this._raf = null;
    this._running = false;
    this._lastFrame = 0;
  }

  _getBounds() {
    const w = this.arenaEl ? (this.arenaEl.clientWidth || window.innerWidth) : window.innerWidth;
    const h = this.arenaEl ? (this.arenaEl.clientHeight || window.innerHeight) : window.innerHeight;
    return {
      left: 14,
      right: Math.max(140, w - 14),
      top: 84,
      bottom: Math.max(240, h - 108)
    };
  }

  syncPeers(peers) {
    if (!this.arenaEl) return;
    const activeIds = new Set(peers.map((p) => p.id));

    // إزالة البطاقات للمغادرين
    for (const [id, b] of this.bodies.entries()) {
      if (!activeIds.has(id)) {
        b.el.remove();
        this.bodies.delete(id);
      }
    }

    const bounds = this._getBounds();
    let needsIcons = false;

    peers.forEach((p, idx) => {
      let body = this.bodies.get(p.id);

      if (!body) {
        const el = document.createElement('div');
        el.className = `float-card ${p.speaking ? 'speaking' : ''}`;
        el.dataset.seatId = p.id;
        this.arenaEl.appendChild(el);

        const cw = el.offsetWidth || 114;
        const ch = el.offsetHeight || 142;

        // توزيع البداية بتوازن مريح داخل الشاشة
        const areaW = Math.max(40, bounds.right - bounds.left - cw);
        const areaH = Math.max(40, bounds.bottom - bounds.top - ch);
        const cols = peers.length <= 1 ? 1 : 2;
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = bounds.left + (cols === 1 ? areaW * 0.5 : (col === 0 ? areaW * 0.22 : areaW * 0.78));
        const y = bounds.top + (peers.length <= 2 ? areaH * 0.45 : (row === 0 ? areaH * 0.24 : areaH * 0.72));

        const angle = Math.random() * Math.PI * 2;
        const speed = 0.55 + Math.random() * 0.35;

        body = {
          id: p.id,
          el,
          x: Math.max(bounds.left, Math.min(bounds.right - cw, x)),
          y: Math.max(bounds.top, Math.min(bounds.bottom - ch, y)),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          w: cw,
          h: ch,
          dragging: false,
          pointerId: null,
          grabX: 0,
          grabY: 0,
          lastPx: 0,
          lastPy: 0,
          lastT: 0,
          sig: ''
        };

        this._bindCardDrag(body);
        this.bodies.set(p.id, body);
      }

      // تحديث محتوى البطاقة فقط عند تغير الاسم أو الشخصية أو حالة الكتم
      const subText = p.isMe
        ? (p.isHost ? 'أنت • المضيف' : 'أنت')
        : (p.isHost ? 'المضيف' : (p.connected ? 'متصل' : 'يربط...'));
      const sig = `${p.name}|${p.avatarId}|${p.muted}|${subText}`;

      if (body.sig !== sig) {
        body.sig = sig;
        body.el.innerHTML = `
          <div class="float-avatar-wrap">
            <span class="float-speaking-ring"></span>
            <div class="avatar-svg-box">${getAvatarSvg(p.avatarId)}</div>
            ${p.muted ? '<span class="float-muted-chip"><i data-lucide="mic-off"></i></span>' : ''}
          </div>
          <span class="float-name"></span>
          <span class="float-sub-tag"></span>
          <div class="seat-wave"><i></i><i></i><i></i><i></i></div>
        `;
        body.el.querySelector('.float-name').textContent = p.name;
        body.el.querySelector('.float-sub-tag').textContent = subText;
        needsIcons = true;
      }

      body.el.classList.toggle('speaking', Boolean(p.speaking));
      body.el.style.transform = `translate3d(${body.x}px, ${body.y}px, 0)`;
    });

    if (needsIcons) this.onNeedIcons();
  }

  _bindCardDrag(body) {
    const el = body.el;

    el.addEventListener('pointerdown', (e) => {
      body.dragging = true;
      body.pointerId = e.pointerId;
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
      body.grabX = e.clientX - body.x;
      body.grabY = e.clientY - body.y;
      body.lastPx = e.clientX;
      body.lastPy = e.clientY;
      body.lastT = performance.now();
      body.vx = 0;
      body.vy = 0;
      SoundKit.haptic(8);
    });

    el.addEventListener('pointermove', (e) => {
      if (!body.dragging || e.pointerId !== body.pointerId) return;
      const bounds = this._getBounds();
      const now = performance.now();
      const dt = Math.max(8, now - body.lastT);

      const nx = Math.max(bounds.left, Math.min(bounds.right - body.w, e.clientX - body.grabX));
      const ny = Math.max(bounds.top, Math.min(bounds.bottom - body.h, e.clientY - body.grabY));

      // حساب زخم الدفع ليطير المقعد بانسيابية عند الإفلات
      body.vx = Math.max(-16, Math.min(16, ((e.clientX - body.lastPx) / dt) * 16));
      body.vy = Math.max(-16, Math.min(16, ((e.clientY - body.lastPy) / dt) * 16));

      body.x = nx;
      body.y = ny;
      body.lastPx = e.clientX;
      body.lastPy = e.clientY;
      body.lastT = now;
    });

    const release = (e) => {
      if (!body.dragging || e.pointerId !== body.pointerId) return;
      body.dragging = false;
      body.pointerId = null;
      el.classList.remove('dragging');
      // إذا أُفلت بدون دفع، أعطه طفواً لطيفاً جديداً
      if (Math.hypot(body.vx, body.vy) < 0.3) {
        const a = Math.random() * Math.PI * 2;
        body.vx = Math.cos(a) * 0.7;
        body.vy = Math.sin(a) * 0.7;
      }
    };

    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }

  setSpeaking(peerId, speaking) {
    const body = this.bodies.get(peerId);
    if (body) body.el.classList.toggle('speaking', Boolean(speaking));
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastFrame = performance.now();

    const tick = (now) => {
      if (!this._running) return;
      const dtScale = Math.min(2.2, Math.max(0.4, (now - this._lastFrame) / 16.67));
      this._lastFrame = now;
      this._step(dtScale);
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  stop() {
    this._running = false;
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
  }

  clear() {
    this.stop();
    for (const b of this.bodies.values()) b.el.remove();
    this.bodies.clear();
  }

  _step(dt) {
    const bounds = this._getBounds();
    const list = Array.from(this.bodies.values());

    // 1. تحديث المواقع والارتداد المرن من جدران الشاشة
    for (const b of list) {
      b.w = b.el.offsetWidth || b.w;
      b.h = b.el.offsetHeight || b.h;

      if (!b.dragging) {
        b.x += b.vx * dt;
        b.y += b.vy * dt;

        // تهدئة السرعة العالية بعد الدفع لتعود لطفو فضائي ناعم
        const spd = Math.hypot(b.vx, b.vy);
        if (spd > 1.15) {
          const damp = Math.pow(0.982, dt);
          b.vx *= damp;
          b.vy *= damp;
        } else if (spd < 0.35) {
          const boost = spd === 0 ? 0.5 : (0.45 / spd);
          b.vx *= boost;
          b.vy *= boost;
        }

        if (b.x <= bounds.left) {
          b.x = bounds.left;
          b.vx = Math.abs(b.vx) * 0.86;
        } else if (b.x + b.w >= bounds.right) {
          b.x = bounds.right - b.w;
          b.vx = -Math.abs(b.vx) * 0.86;
        }

        if (b.y <= bounds.top) {
          b.y = bounds.top;
          b.vy = Math.abs(b.vy) * 0.86;
        } else if (b.y + b.h >= bounds.bottom) {
          b.y = bounds.bottom - b.h;
          b.vy = -Math.abs(b.vy) * 0.86;
        }
      }
    }

    // 2. التصادم المرن بين الشخصيات العائمة
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2;
        const by = b.y + b.h / 2;

        const dx = bx - ax;
        const dy = by - ay;
        const dist = Math.hypot(dx, dy) || 0.01;
        const minDist = (Math.min(a.w, a.h) + Math.min(b.w, b.h)) * 0.56;

        if (dist < minDist) {
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (minDist - dist) * 0.52;

          if (!a.dragging) { a.x -= nx * overlap; a.y -= ny * overlap; }
          if (!b.dragging) { b.x += nx * overlap; b.y += ny * overlap; }

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const velAlongNormal = rvx * nx + rvy * ny;

          if (velAlongNormal < 0) {
            const impulse = -(1 + 0.88) * velAlongNormal * 0.5;
            if (!a.dragging) { a.vx -= impulse * nx; a.vy -= impulse * ny; }
            if (!b.dragging) { b.vx += impulse * nx; b.vy += impulse * ny; }
            if (a.dragging || b.dragging) SoundKit.haptic(6);
          }
        }
      }
    }

    // 3. الرسم بتسارع GPU
    for (const b of list) {
      b.el.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0)`;
    }
  }
}

/* =========================================================
   4. محرك المكالمات الفوري (BarqMeshEngine — Trickle ICE)
   ========================================================= */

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

export class BarqMeshEngine {
  constructor(opts) {
    this.myPeerId = opts.myPeerId;
    this.myProfile = opts.myProfile;
    this.lowBandwidth = opts.lowBandwidth !== false;
    this.audioContainer = opts.audioContainer || null;
    this.sendSignal = opts.sendSignal;

    this.onPeersChange = opts.onPeersChange || (() => {});
    this.onSpeakingChange = opts.onSpeakingChange || (() => {});
    this.onVideoModeChange = opts.onVideoModeChange || (() => {});
    this.onDataMessage = opts.onDataMessage || (() => {});
    this.onQualityUpdate = opts.onQualityUpdate || (() => {});
    this.onModerationCommand = opts.onModerationCommand || (() => {});

    this.peers = new Map();
    this.localAudioStream = null;
    this.localVideoStream = null;
    this.screenStream = null;
    this.muted = false;
    this.speaker = true;
    this.videoEnabled = false;
    this.facingMode = 'user';
    this.wasCamBeforeShare = false;

    this._audioCtx = null;
    this._analysers = new Map();
    this._vadInterval = null;
    this._keepAliveOsc = null;
    this._keepAliveCtx = null;
    this._wakeLock = null;
    this._active = false;
  }

  async initLocalMedia({ withVideo = false } = {}) {
    this._active = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('المتصفح لا يدعم المكالمات الصوتية أو أن الرابط لا يعمل عبر HTTPS.');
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
    this._activateBackgroundCallSession();

    if (withVideo) {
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
        navigator.mediaSession.setActionHandler('play', () => { if (this.muted) this.toggleMute(); });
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
    try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none'; } catch (_) {}
    try {
      if (this._keepAliveOsc) { this._keepAliveOsc.stop(); this._keepAliveOsc = null; }
      if (this._keepAliveCtx) { this._keepAliveCtx.close(); this._keepAliveCtx = null; }
    } catch (_) {}
    try { if (this._wakeLock) { this._wakeLock.release(); this._wakeLock = null; } } catch (_) {}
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
        const speaking = (sum / item.data.length) > 15;
        if (speaking !== item.speaking) {
          item.speaking = speaking;
          this.onSpeakingChange(id, speaking);
        }
      }
    }, 150);
  }

  _updateConnectionPill() {
    if (this.peers.size === 0) {
      this.onQualityUpdate('بانتظار الأصدقاء');
      return;
    }
    let connectedCount = 0;
    for (const p of this.peers.values()) {
      if (p.connected) connectedCount++;
    }
    this.onQualityUpdate(connectedCount > 0 ? `متصل P2P (${connectedCount})` : 'جاري الربط...');
  }

  _applyVideoBitrateCap(sender) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      params.encodings[0].maxBitrate = this.lowBandwidth ? 320000 : 680000;
      sender.setParameters(params).catch(() => {});
    } catch (_) {}
  }

  _setupDataChannel(peerId, entry, dc) {
    entry.dc = dc;
    dc.onopen = () => {
      this._sendDcJson(entry, {
        type: 'hello',
        profile: this.myProfile,
        muted: this.muted,
        videoOn: this.hasLocalVideo()
      });
    };
    dc.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === 'hello' || msg.type === 'state') {
          if (msg.profile) entry.meta = { ...entry.meta, ...msg.profile };
          if (typeof msg.muted === 'boolean') entry.muted = msg.muted;
          if (typeof msg.videoOn === 'boolean') entry.videoOn = msg.videoOn;
          this.onPeersChange(this.getPeersSnapshot());
        } else if (msg.type === 'chat') {
          this.onDataMessage({
            fromPeerId: peerId,
            senderName: entry.meta?.name || 'مشارك',
            text: msg.text,
            ts: msg.ts || Date.now()
          });
        } else if (msg.type === 'mod_cmd') {
          this.onModerationCommand(msg.cmd, peerId);
        }
      } catch (_) {}
    };
  }

  _sendDcJson(entry, obj) {
    if (entry?.dc && entry.dc.readyState === 'open') {
      try { entry.dc.send(JSON.stringify(obj)); } catch (_) {}
    }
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

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = this.speaker ? 1.0 : 0.4;
    if (this.audioContainer) this.audioContainer.appendChild(audioEl);

    const entry = {
      peerId,
      pc,
      dc: null,
      meta: { name: meta.name || 'ضيف', avatarId: meta.avatarId || 'm1', isHost: Boolean(meta.isHost) },
      audioEl,
      videoStream: null,
      muted: false,
      videoOn: false,
      connected: false,
      pendingIce: [],
      disconnectTimer: null,
      restartingIce: false
    };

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

    if (isInitiator) {
      const dc = pc.createDataChannel('barq-chat', { ordered: true });
      this._setupDataChannel(peerId, entry, dc);
    } else {
      pc.ondatachannel = (e) => this._setupDataChannel(peerId, entry, e.channel);
    }

    // Trickle ICE فوري: إرسال كل مسار شبكة لحظة اكتشافه لربط المكالمة في أقل من ثانية
    pc.onicecandidate = (e) => {
      if (!this._active || !e.candidate) return;
      this.sendSignal(peerId, { type: 'ice', candidate: e.candidate.toJSON() }).catch(() => {});
    };

    pc.ontrack = (e) => {
      const stream = e.streams && e.streams[0];
      if (!stream) return;

      if (e.track.kind === 'audio') {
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
        this._updateConnectionPill();
        this.onPeersChange(this.getPeersSnapshot());
      } else if (st === 'disconnected') {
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
        }, 2800);
      } else if (st === 'failed' || st === 'closed') {
        this.removePeer(peerId);
      }
    };

    this.peers.set(peerId, entry);
    this._updateConnectionPill();
    this.onPeersChange(this.getPeersSnapshot());
    return entry;
  }

  async connectToPeer(peerId, meta = {}) {
    if (!peerId || peerId === this.myPeerId) return;
    const entry = this._createPeer(peerId, meta, true);
    const offer = await entry.pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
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
      // تجنب تعارض العروض المتزامنة (SDP Glare)
      if (entry.pc.signalingState !== 'stable') {
        if (this.myPeerId > fromPeerId) return;
        await entry.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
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

    if (sig.type === 'ice' && sig.candidate) {
      if (entry.pc.remoteDescription && entry.pc.remoteDescription.type) {
        try { await entry.pc.addIceCandidate(new RTCIceCandidate(sig.candidate)); } catch (_) {}
      } else {
        entry.pendingIce.push(sig.candidate);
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
    clearTimeout(entry.disconnectTimer);
    try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
    if (entry.audioEl) {
      try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
    }
    this._analysers.delete(peerId);
    this.peers.delete(peerId);
    this._updateConnectionPill();
    this._notifyVideoMode();
    this.onPeersChange(this.getPeersSnapshot());
  }

  /* ---------------------------------------------------------
     الصوت، الكاميرا، ومشاركة الشاشة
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
    const pkt = {
      type: 'state',
      profile: this.myProfile,
      muted: this.muted,
      videoOn: this.hasLocalVideo()
    };
    for (const entry of this.peers.values()) this._sendDcJson(entry, pkt);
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
        frameRate: { ideal: 22, max: 24 }
      },
      audio: false
    });
    this.videoEnabled = true;
    return this.localVideoStream;
  }

  async _pushVideoTrackToPeers(stream, track) {
    for (const [peerId, entry] of this.peers.entries()) {
      const existing = entry.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (existing) {
        await existing.replaceTrack(track);
        this._applyVideoBitrateCap(existing);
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
      throw new Error('متصفح هذا الجهاز لا يدعم مشاركة الشاشة.');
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

  sendChatMessage(text) {
    const pkt = { type: 'chat', text, ts: Date.now() };
    for (const entry of this.peers.values()) this._sendDcJson(entry, pkt);
  }

  sendModeration(targetPeerId, cmd) {
    const entry = this.peers.get(targetPeerId);
    if (entry) this._sendDcJson(entry, { type: 'mod_cmd', cmd });
    this.sendSignal(targetPeerId, { type: 'mod_cmd', cmd }).catch(() => {});
  }

  getPeersSnapshot() {
    const list = [{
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
    }];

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
    this._vadInterval = null;
    this._deactivateBackgroundCallSession();

    for (const [peerId, entry] of this.peers.entries()) {
      if (notifyPeers) this.sendSignal(peerId, { type: 'bye' }).catch(() => {});
      clearTimeout(entry.disconnectTimer);
      try { entry.pc.onconnectionstatechange = null; entry.pc.close(); } catch (_) {}
      if (entry.audioEl) {
        try { entry.audioEl.srcObject = null; entry.audioEl.remove(); } catch (_) {}
      }
    }
    this.peers.clear();
    this._analysers.clear();

    if (this._audioCtx) { try { this._audioCtx.close(); } catch (_) {} this._audioCtx = null; }
    if (this.localAudioStream) { this.localAudioStream.getTracks().forEach((t) => t.stop()); this.localAudioStream = null; }
    if (this.localVideoStream) { this.localVideoStream.getTracks().forEach((t) => t.stop()); this.localVideoStream = null; }
    if (this.screenStream) { this.screenStream.getTracks().forEach((t) => t.stop()); this.screenStream = null; }
    this.videoEnabled = false;
    this.muted = false;
  }
}
