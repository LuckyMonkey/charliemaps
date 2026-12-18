// Charlie Maps' own mark and ribbon artwork: thick rounded line ribbons in the rapid transit colours, blending
// where they meet, on white, with a quiet grey geometric wordmark. Drawn here for Charlie Maps (not the MBTA's
// marks or artwork; Charlie Maps is not an MBTA product).
import { useId } from 'react';

type Ribbon = { d: string; from: string; to: string };

/** A ribbon field: rounded 90° turns, each ribbon fading from one line colour into the next. */
const FIELD: Ribbon[] = [
  { d: 'M-20 70 H60 a26 26 0 0 1 26 26 V260', from: '#00843D', to: '#80276C' },
  { d: 'M-20 130 H150 a26 26 0 0 0 26 -26 V-20', from: '#00A3E0', to: '#003DA5' },
  { d: 'M120 260 V190 a26 26 0 0 1 26 -26 H340', from: '#FFC72C', to: '#ED8B00' },
  { d: 'M230 -20 V60 a26 26 0 0 1 -26 26 H110 a26 26 0 0 0 -26 26 V150', from: '#DA291C', to: '#ED8B00' },
  { d: 'M340 120 H270 a26 26 0 0 0 -26 26 V260', from: '#80276C', to: '#00A3E0' },
];

export function Ribbons({ className = '' }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={`cm-ribbons ${className}`} viewBox="0 0 320 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        {FIELD.map((r, i) => (
          <linearGradient key={i} id={`${id}g${i}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={r.from} />
            <stop offset="1" stopColor={r.to} />
          </linearGradient>
        ))}
      </defs>
      {FIELD.map((r, i) => (
        <path key={i} d={r.d} fill="none" stroke={`url(#${id}g${i})`} strokeWidth="22" strokeLinecap="butt" strokeLinejoin="round" opacity="0.88" />
      ))}
    </svg>
  );
}

/** The small badge: two ribbons crossing in a ring, then the wordmark. */
export function Mark({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="cm-mark">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ED8B00" /><stop offset="1" stopColor="#80276C" /></linearGradient>
        <linearGradient id={`${id}b`} x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#00843D" /><stop offset="1" stopColor="#00A3E0" /></linearGradient>
        <clipPath id={`${id}c`}><circle cx="16" cy="16" r="13" /></clipPath>
      </defs>
      <circle cx="16" cy="16" r="14.5" fill="#fff" stroke="#3b3a36" strokeWidth="2" />
      <g clipPath={`url(#${id}c)`} opacity="0.92">
        <path d="M2 11 H15 a5 5 0 0 1 5 5 V32" fill="none" stroke={`url(#${id}a)`} strokeWidth="5" />
        <path d="M30 21 H17 a5 5 0 0 1 -5 -5 V0" fill="none" stroke={`url(#${id}b)`} strokeWidth="5" />
      </g>
    </svg>
  );
}

export function Wordmark() {
  return <span className="cm-wordmark"><Mark /> <span>Charlie Maps</span></span>;
}
