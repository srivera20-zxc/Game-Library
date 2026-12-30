import type { ReactNode } from 'react'

const PATHS = {
  library: <path d="M4 4h4v16H4zM10 4h4v16h-4zM16.5 5l3.6-.9 3 15.4-3.6.9z" transform="translate(-1.5)" />,
  installed: <path d="M12 3v11m-4.5-4.5L12 14l4.5-4.5M4 17v3h16v-3" />,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
  catalogue: <><rect x="4" y="4" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" /></>,
  chevron: <path d="m9.5 6 6 6-6 6" />,
  palette: <><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.500 0 2-1 1.600-2.100-.5-1.500.3-2.900 2-2.900h1.900a3 3 0 0 0 3-3.100C20.300 7.200 16.600 3.500 12 3.500z" /><path d="M8 11h.01M11 7.700h.01M15.500 8.600h.01" strokeWidth="2.600" /></>,
  store: <path d="M5 8.5h14l-1 11.500H6zM8.500 8.500V7.500a3.500 3.500 0 0 1 7 0v1" />,
  power: <path d="M12 3.500v8M7 6.500a7.500 7.500 0 1 0 10 0" />,
  info: <><circle cx="12" cy="12" r="8.500" /><path d="M12 11v5.500M12 7.700v.01" /></>,
  folder: <path d="M3.5 6h6l2 2.5h9V19h-17z" />,
  hidden: <path d="M4 4l16 16M9.9 5.7A9.6 9.6 0 0 1 21 12a13 13 0 0 1-2.7 3.4M6.3 7.5A13 13 0 0 0 3 12a9.8 9.8 0 0 0 12.6 5.5M10 10a2.8 2.8 0 0 0 4 4" />,
  extras: <path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8" />,
  settings: <><path d="M4 7h9m5 0h2M4 17h2m5 0h9" /><circle cx="15.5" cy="7" r="2.5" /><circle cx="8.5" cy="17" r="2.5" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5 5" /></>,
  sync: <path d="M19.5 12a7.5 7.5 0 0 1-13.4 4.6M4.5 12a7.5 7.5 0 0 1 13.4-4.6M18 3.5v4h-4M6 20.5v-4h4" />,
  list: <path d="M4 6h16M4 12h16M4 18h16" />,
  edit: <path d="m5 19 1-4.200L16 4.800l3.200 3.200L9.200 18zM13.800 7l3.200 3.200" />,
  undo: <path d="M8.5 5 4 9.5 8.5 14M4 9.5h10a5.5 5.5 0 0 1 0 11h-3" />,
  redo: <path d="M15.5 5 20 9.5 15.5 14M20 9.5H10a5.5 5.5 0 0 0 0 11h3" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  more: <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth="3" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  automatic: <path d="M13 3.5 5.5 13.5h5.8L10.5 20.5 18.5 10h-6z" />,
  move: <path d="M4 12h15m-5-5 5 5-5 5" />,
  screen: <path d="M3.5 5h17v11.5h-17zM8.5 20h7M12 16.5V20" />,
  flag: <path d="M6 21V4m0 .5h12.5l-3 4.2 3 4.3H6" />,
  filter: <path d="M4 7h16M7 12h10M10 17h4" />,
  play: <path d="M7.5 5v14l11-7z" fill="currentColor" />,
  open: <path d="M13.5 4.5h6v6M19.5 4.5l-9 9M10 6H5v13h13v-5" />,
  dice: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" strokeWidth="2.4" /></>,
  controller: <><path d="M8 7h8a5 5 0 0 1 4.9 4l1 4.7a2.3 2.3 0 0 1-4 2L15.5 15h-7l-2.4 2.7a2.3 2.3 0 0 1-4-2l1-4.7A5 5 0 0 1 8 7z" /><path d="M8.5 9.7v3M7 11.2h3M15 12.2h.01M17 10.2h.01" /></>,
  gauge: <path d="M4.5 18a9 9 0 1 1 15 0M12 13.5l4-5M12 13.5h.01" />,
  card: <><rect x="3" y="6.5" width="18" height="10" rx="1.5" /><circle cx="14.5" cy="11.5" r="2.7" /><path d="M6.5 9.5v4M6 16.5V19m4-2.5V19" /></>,
  heat: <path d="M14 14.2V5.5a2 2 0 0 0-4 0v8.700a4 4 0 1 0 4 0zM12 9v8" />,
  save: <><path d="M5 4h11l3.500 3.500V20H5z" /><path d="M8.500 4v5h6.500V4M8.500 20v-6.500h7.500V20" /></>,
  arrow: <path d="M12 5v14m-5-5 5 5 5-5" />,
  tag: <><path d="M12.500 3.500H20.500V11.500L11.700 20.300a1.500 1.500 0 0 1-2.100 0L3.700 14.400a1.500 1.500 0 0 1 0-2.100z" /><path d="M16.300 7.700h.01" strokeWidth="2.600" /></>,
  gift: <path d="M4 9h16v3.500H4zM5.500 12.500V20h13v-7.500M12 9v11M12 9C8 9 7 7.500 7.300 6 7.700 4 10.800 3.700 12 9c1.200-5.300 4.300-5 4.700-3C17 7.500 16 9 12 9z" />,
  heart: <path d="M12 20S3.800 15.200 3.800 9.200A4.400 4.400 0 0 1 12 7a4.400 4.400 0 0 1 8.200 2.200C20.200 15.200 12 20 12 20z" />,
  drive: <><path d="M6.500 5h11l3 9.500V19h-17v-4.500zM3.500 14.500h17" /><path d="M16.500 16.800h.01" strokeWidth="2.400" /></>,
  puzzle: <path d="M9.5 8V6.300a2.300 2.300 0 0 1 4.600 0V8H18v4h1.200a2.300 2.300 0 0 1 0 4.600H18v3.900H5.500v-3.900h1a2.300 2.300 0 0 0 0-4.600h-1V8z" />,
  shield: <path d="M12 3.500 19 6v5.500c0 4.300-2.900 7.400-7 9-4.100-1.600-7-4.700-7-9V6zM12 8v4.500m0 3v.010" />,
  layers: <path d="m12 4 8 4.200-8 4.200-8-4.200zM4 12.200l8 4.200 8-4.200M4 16l8 4.200 8-4.200" />,
  trash: <path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.300 10.500l.3 6M13.700 10.500l-.3 6" />,
  warning: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5m0 3v.01" /></>
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export const Icon = ({ name, className = '' }: { name: IconName; className?: string }) => (
  <svg className={`icon ${className}`} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {PATHS[name]}
  </svg>
)
