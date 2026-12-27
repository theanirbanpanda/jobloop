export function LogoMark({ size = 34, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="JobLoop logo"
      style={{ flex: 'none' }}
    >
      <rect width="64" height="64" rx="16" fill="#157a5c" />
      <g
        transform="translate(8 8) scale(2)"
        fill="none"
        stroke="#fffdf9"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
        <path d="M21 3v5h-5" />
      </g>
      <circle cx="32" cy="32" r="3.5" fill="#fffdf9" />
    </svg>
  );
}
