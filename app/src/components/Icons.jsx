const I = ({ children, size = 18, strokeWidth = 1.8, ...p }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...p}
  >
    {children}
  </svg>
);

export const IconLogo = ({ size = 24, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 512 512" fill="none" aria-hidden="true" {...p}>
    <rect width="512" height="512" rx="116" fill="#000000" />
    <rect x="2" y="2" width="508" height="508" rx="114" fill="none" stroke="#ffffff" strokeOpacity="0.1" strokeWidth="4" />
    {/* 5×5 modular X — white arms */}
    <rect x="44" y="44" width="72" height="72" rx="2" fill="#ffffff" />
    <rect x="132" y="132" width="72" height="72" rx="2" fill="#ffffff" />
    <rect x="132" y="308" width="72" height="72" rx="2" fill="#ffffff" />
    <rect x="44" y="396" width="72" height="72" rx="2" fill="#ffffff" />
    <rect x="308" y="308" width="72" height="72" rx="2" fill="#ffffff" />
    <rect x="396" y="396" width="72" height="72" rx="2" fill="#ffffff" />
    {/* lime core + flare arm */}
    <rect x="220" y="220" width="72" height="72" rx="2" fill="#bdfb37" />
    <rect x="308" y="132" width="72" height="72" rx="2" fill="#bdfb37" />
    <path d="M432 28.16 L442.37 69.63 L483.84 80 L442.37 90.37 L432 131.84 L421.63 90.37 L380.16 80 L421.63 69.63 Z" fill="#bdfb37" />
  </svg>
);

export const IconHome = (p) => (
  <I {...p}>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
  </I>
);
export const IconRocket = (p) => (
  <I {...p}>
    <path d="M4.5 16.5c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1 0-2.9a2.1 2.1 0 0 0-3-.1Z" />
    <path d="M12 15 9 12c.5-2.8 2-5.4 4.2-7.4C15.5 2.5 18.8 2 22 2c0 3.2-.5 6.5-2.6 8.8C17.4 13 14.8 14.5 12 15Z" />
    <path d="M9 12H4s.6-2.4 1.7-3.4C7 7.4 10 7.5 10 7.5" />
    <path d="M12 15v5s2.4-.6 3.4-1.7c1.2-1.3 1.1-4.3 1.1-4.3" />
    <circle cx="16" cy="8" r="1.4" />
  </I>
);
export const IconLoop = (p) => (
  <I {...p}>
    <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
    <path d="M3 21v-5h5" />
    <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
    <path d="M21 3v5h-5" />
  </I>
);
export const IconWallet = (p) => (
  <I {...p}>
    <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2" />
    <path d="M21 12a2 2 0 0 0-2-2h-5a2 2 0 0 0 0 4h5a2 2 0 0 0 2-2Z" />
  </I>
);
export const IconShield = (p) => (
  <I {...p}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
    <path d="m9 12 2 2 4-4" />
  </I>
);
export const IconBook = (p) => (
  <I {...p}>
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
  </I>
);
export const IconSearch = (p) => (
  <I {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m21 21-4.3-4.3" />
  </I>
);
export const IconStar = ({ filled = false, ...p }) => (
  <I {...p} fill={filled ? 'currentColor' : 'none'}>
    <path d="m12 2.5 2.9 5.9 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.1 1.2-6.5L2.5 9.3l6.6-.9L12 2.5Z" />
  </I>
);
export const IconArrowUpRight = (p) => (
  <I {...p}>
    <path d="M7 17 17 7" />
    <path d="M8 7h9v9" />
  </I>
);
export const IconArrowDownRight = (p) => (
  <I {...p}>
    <path d="M7 7l10 10" />
    <path d="M17 8v9H8" />
  </I>
);
export const IconArrowRight = (p) => (
  <I {...p}>
    <path d="M5 12h14" />
    <path d="m13 6 6 6-6 6" />
  </I>
);
export const IconChevronRight = (p) => (
  <I {...p}>
    <path d="m9 6 6 6-6 6" />
  </I>
);
export const IconChevronDown = (p) => (
  <I {...p}>
    <path d="m6 9 6 6 6-6" />
  </I>
);
export const IconArrowLeft = (p) => (
  <I {...p}>
    <path d="M19 12H5" />
    <path d="m11 18-6-6 6-6" />
  </I>
);
export const IconCopy = (p) => (
  <I {...p}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </I>
);
export const IconCheck = (p) => (
  <I {...p}>
    <path d="m4 12.5 5 5L20 6.5" />
  </I>
);
export const IconExternal = (p) => (
  <I {...p}>
    <path d="M14 4h6v6" />
    <path d="M20 4 10 14" />
    <path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" />
  </I>
);
export const IconFlame = (p) => (
  <I {...p}>
    <path d="M12 22c4.4 0 7-2.9 7-7 0-2.4-1.2-4.4-2.6-6.1C15 7.4 13.3 5 13 2c-2.2 1.6-4 4-4.6 6.6C7.3 7.5 6 6.6 6 6.6 4.8 8.2 4 10.2 4 12.4 4 17.8 7.4 22 12 22Z" />
    <path d="M12 22c-1.9 0-3.4-1.5-3.4-3.5 0-1.8 1.4-2.9 3.4-5 2 2.1 3.4 3.2 3.4 5 0 2-1.5 3.5-3.4 3.5Z" />
  </I>
);
export const IconClock = (p) => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.2 1.9" />
  </I>
);
export const IconUsers = (p) => (
  <I {...p}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
  </I>
);
export const IconDroplet = (p) => (
  <I {...p}>
    <path d="M12 2.7 6.8 8.2a7.2 7.2 0 1 0 10.4 0L12 2.7Z" />
    <path d="M8 14a4 4 0 0 0 4 4" />
  </I>
);
export const IconTimer = (p) => (
  <I {...p}>
    <circle cx="12" cy="13" r="8" />
    <path d="M12 9v4l2.5 1.5" />
    <path d="M9 2h6" />
  </I>
);
export const IconX = (p) => (
  <I {...p}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </I>
);
export const IconPlus = (p) => (
  <I {...p}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </I>
);
export const IconTrash = (p) => (
  <I {...p}>
    <path d="M3 6h18" />
    <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
    <path d="M19 6v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </I>
);
export const IconUpload = (p) => (
  <I {...p}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="m17 8-5-5-5 5" />
    <path d="M12 3v12" />
  </I>
);
export const IconInfo = (p) => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </I>
);
export const IconAlert = (p) => (
  <I {...p}>
    <path d="M10.3 3.9 1.9 18a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </I>
);
export const IconCheckCircle = (p) => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.2 2.4 2.4 4.6-4.9" />
  </I>
);
export const IconXCircle = (p) => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m15 9-6 6" />
    <path d="m9 9 6 6" />
  </I>
);
export const IconZap = (p) => (
  <I {...p}>
    <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" />
  </I>
);
export const IconGlobe = (p) => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3a14.5 14.5 0 0 1 0 18 14.5 14.5 0 0 1 0-18Z" />
  </I>
);
export const IconXSocial = (p) => (
  <I {...p}>
    <path d="M4 4l7.2 9.4L4.5 20h2.6l5.3-5.4L16.8 20H20l-7.5-9.9L19.3 4h-2.6l-4.9 5L8.2 4H4Z" fill="currentColor" stroke="none" />
  </I>
);
export const IconSend = (p) => (
  <I {...p}>
    <path d="M22 2 11 13" />
    <path d="M22 2 15 22l-4-9-9-4 20-7Z" />
  </I>
);
export const IconSparkles = (p) => (
  <I {...p}>
    <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" />
    <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" />
    <path d="M5 2l.7 1.8L7.5 4.5 5.7 5.2 5 7l-.7-1.8L2.5 4.5l1.8-.7L5 2Z" />
  </I>
);
export const IconTrendUp = (p) => (
  <I {...p}>
    <path d="m3 17 6-6 4 4 8-8" />
    <path d="M15 7h6v6" />
  </I>
);
export const IconCoins = (p) => (
  <I {...p}>
    <circle cx="9" cy="9" r="6" />
    <path d="M15.6 9.7a6 6 0 1 1-5.9 8.7" />
    <path d="M9 6.5v5" />
    <path d="M7 8h3.5" />
  </I>
);
export const IconLock = (p) => (
  <I {...p}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </I>
);
export const IconActivity = (p) => (
  <I {...p}>
    <path d="M22 12h-4l-3 8L9 4l-3 8H2" />
  </I>
);
export const IconChart = (p) => (
  <I {...p}>
    <path d="M3 3v18h18" />
    <path d="M8 16v-5" />
    <path d="M13 16V8" />
    <path d="M18 16v-8" />
  </I>
);
export const IconLayers = (p) => (
  <I {...p}>
    <path d="m12 2 9 5-9 5-9-5 9-5Z" />
    <path d="m3 12 9 5 9-5" />
    <path d="m3 17 9 5 9-5" />
  </I>
);
export const IconRefresh = (p) => (
  <I {...p}>
    <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
    <path d="M3 21v-5h5" />
  </I>
);
export const IconPie = (p) => (
  <I {...p}>
    <path d="M21.2 15.9A10 10 0 1 1 8 2.8" />
    <path d="M22 12A10 10 0 0 0 12 2v10h10Z" />
  </I>
);
export const IconSendPlane = (p) => (
  <I {...p}>
    <path d="M22 2 11 13" />
    <path d="M22 2 15 22l-4-9-9-4 20-7Z" />
  </I>
);
export const IconKey = (p) => (
  <I {...p}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m10.7 12.3 8.3-8.3" />
    <path d="m15 8 3 3" />
    <path d="m18 5 2 2" />
  </I>
);
export const IconEye = (p) => (
  <I {...p}>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </I>
);
export const IconEmpty = (p) => (
  <I {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    <path d="M3 11h18" />
  </I>
);
export const IconFilter = (p) => (
  <I {...p}>
    <path d="M3 5h18" />
    <path d="M6 12h12" />
    <path d="M10 19h4" />
  </I>
);
export const IconDot = ({ size = 8, ...p }) => (
  <svg width={size} height={size} viewBox="0 0 8 8" fill="currentColor" aria-hidden="true" {...p}>
    <circle cx="4" cy="4" r="3" />
  </svg>
);
