import type { SVGProps } from 'react';

export type IconName =
  | 'grid'
  | 'users'
  | 'check'
  | 'pin'
  | 'car'
  | 'chat'
  | 'sliders'
  | 'plus'
  | 'phone'
  | 'trash'
  | 'download'
  | 'upload'
  | 'route'
  | 'menu'
  | 'close'
  | 'bot';

const PATHS: Record<IconName, JSX.Element> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.6" />
      <rect x="14" y="3" width="7" height="7" rx="1.6" />
      <rect x="3" y="14" width="7" height="7" rx="1.6" />
      <rect x="14" y="14" width="7" height="7" rx="1.6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 20c0-3.1 2.7-5.2 6-5.2s6 2.1 6 5.2" />
      <path d="M16 5.4a3.2 3.2 0 0 1 0 6.2M17.5 15.2c2.1.6 3.5 2.3 3.5 4.6" />
    </>
  ),
  check: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="m7.5 12.2 3.1 3.1 5.9-6.4" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s7-5.3 7-11a7 7 0 1 0-14 0c0 5.7 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.6" />
    </>
  ),
  car: (
    <>
      <path d="M4.5 16.5V13l1.9-4.4A2 2 0 0 1 8.2 7.2h7.6a2 2 0 0 1 1.8 1.4L19.5 13v3.5" />
      <path d="M4.5 13h15" />
      <circle cx="7.5" cy="17.6" r="1.6" />
      <circle cx="16.5" cy="17.6" r="1.6" />
    </>
  ),
  chat: (
    <>
      <path d="M20.5 11.6c0 4-3.8 7.2-8.5 7.2a9.9 9.9 0 0 1-2.7-.4L4 20.2l1.3-3.5A6.9 6.9 0 0 1 3.5 11.6c0-4 3.8-7.2 8.5-7.2s8.5 3.2 8.5 7.2Z" />
      <path d="M8.7 11.6h.01M12 11.6h.01M15.3 11.6h.01" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
      <circle cx="15" cy="8" r="2.1" />
      <circle cx="9" cy="16" r="2.1" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  bot: (
    <>
      <rect x="4" y="7.5" width="16" height="12" rx="4" />
      <path d="M12 4.5v3" />
      <circle cx="12" cy="3.4" r="1.2" />
      <circle cx="9.3" cy="12.6" r="0.9" />
      <circle cx="14.7" cy="12.6" r="0.9" />
      <path d="M9.6 16.2h4.8" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  phone: (
    <path d="M6.3 3.5h2.9l1.4 3.6-2 1.4a11 11 0 0 0 5 5l1.4-2 3.6 1.4v2.9a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.3 5.7a2 2 0 0 1 2-2.2Z" />
  ),
  trash: (
    <>
      <path d="M4.5 6.5h15M9.5 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7" />
      <path d="M6.5 6.5 7.4 20a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-13.5" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.5v-11M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  route: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M6 8.5v4a3 3 0 0 0 3 3h6a3 3 0 0 1 3 3" />
    </>
  ),
};

export function Icon({ name, ...props }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {PATHS[name]}
    </svg>
  );
}
