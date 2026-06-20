export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" role="img" aria-label="BlueTidy">
      <defs>
        <linearGradient id="bt-logo-blue" x1="20" y1="18" x2="108" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#005bff" />
          <stop offset="0.62" stopColor="#168aff" />
          <stop offset="1" stopColor="#32d2ff" />
        </linearGradient>
        <filter id="bt-logo-soft-shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="5" stdDeviation="4" floodColor="#051428" floodOpacity="0.28" />
        </filter>
      </defs>
      <rect
        x="10"
        y="10"
        width="108"
        height="108"
        rx="28"
        fill="url(#bt-logo-blue)"
        stroke="#071426"
        strokeWidth="6"
      />
      <g filter="url(#bt-logo-soft-shadow)">
        <text
          x="19"
          y="84"
          fill="#ffffff"
          fontFamily="Arial Black, Segoe UI Black, Segoe UI, sans-serif"
          fontSize="54"
          fontWeight="900"
        >
          BT
        </text>
      </g>
      <path
        d="M27 94h71"
        fill="none"
        stroke="#c9f5ff"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <path
        d="M84 29h12M90 23v12"
        fill="none"
        stroke="#ffffff"
        strokeWidth="5"
        strokeLinecap="round"
        opacity="0.92"
      />
      <path
        d="M79 95 88 103 105 84"
        fill="none"
        stroke="#071426"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.22"
      />
      <path
        d="M79 95 88 103 105 84"
        fill="none"
        stroke="#ffffff"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
