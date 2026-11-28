import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 16): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
});

export const Check = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M20 6 9 17l-5-5" /></svg>);
export const X = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M18 6 6 18M6 6l12 12" /></svg>);
export const Alert = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></svg>);
export const Info = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>);
export const Minus = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M5 12h14" /></svg>);
export const Chevron = ({ size, ...p }: P) => (<svg {...base(size)} className={'chev ' + (p.className ?? '')} {...p}><path d="m9 18 6-6-6-6" /></svg>);
export const Copy = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>);
export const Refresh = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M21 12a9 9 0 0 0-15.5-6.2L3 8" /><path d="M3 3v5h5" /><path d="M3 12a9 9 0 0 0 15.5 6.2L21 16" /><path d="M21 21v-5h-5" /></svg>);
export const Sun = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>);
export const Moon = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></svg>);
export const External = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>);
export const Sparkle = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z" /><path d="M19 17v4M17 19h4" /></svg>);
export const Bot = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><rect x="4" y="8" width="16" height="12" rx="3" /><path d="M12 8V4M8 14h.01M16 14h.01M9 18h6" /><circle cx="12" cy="3.5" r="1" /></svg>);
export const Code = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m16 18 6-6-6-6M8 6l-6 6 6 6" /></svg>);
export const Eye = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>);
export const Download = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>);
export const Arrow = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>);
export const Search = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>);
export const Shield = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /></svg>);
export const Gauge = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m12 14 4-4" /><path d="M3.3 19a10 10 0 1 1 17.4 0" /></svg>);
export const Layout = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 21V9" /></svg>);
export const Trend = ({ size, ...p }: P) => (<svg {...base(size)} {...p}><path d="m22 7-8.5 8.5-5-5L2 17" /><path d="M16 7h6v6" /></svg>);

export const PillarIcon = {
  technical: Gauge,
  onpage: Layout,
  geo: Sparkle,
} as const;

export const Logo = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <defs>
      <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#338ced" />
        <stop offset="1" stopColor="#9887ef" />
      </linearGradient>
    </defs>
    <rect width="32" height="32" rx="9" fill="url(#lg)" />
    <path d="M9 20.5 13.5 15l3.5 3.5L23 11" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="23" cy="11" r="2" fill="#fff" />
  </svg>
);
