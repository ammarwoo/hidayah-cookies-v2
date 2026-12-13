type IconProps = { className?: string };

const base = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function DashboardIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

export function CartIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="17" cy="20" r="1.5" />
      <path d="M3 4h2l2.4 10.5a1.5 1.5 0 0 0 1.5 1.2h8.8a1.5 1.5 0 0 0 1.45-1.15L21 7H6" />
    </svg>
  );
}

export function ClipboardListIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <rect x="8" y="2.5" width="8" height="3.5" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M9 11h6M9 15h6M9 19h4" />
    </svg>
  );
}

export function PackageIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="M12 2.5 20 7v10l-8 4.5L4 17V7l8-4.5Z" />
      <path d="M12 12 20 7M12 12v9.5M12 12 4 7" />
    </svg>
  );
}

export function UsersIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5c0-3 2.7-5 6-5s6 2 6 5" />
      <path d="M16.5 6.2a2.8 2.8 0 0 1 0 5.4M21 19.5c0-2.3-1.6-4-4-4.5" />
    </svg>
  );
}

export function ClipboardCheckIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <rect x="8" y="2.5" width="8" height="3.5" rx="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="m9 14 2 2 4-4.5" />
    </svg>
  );
}

export function CalendarCheckIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <rect x="3" y="4.5" width="18" height="16.5" rx="2" />
      <path d="M8 2.5v4M16 2.5v4M3 9.5h18" />
      <path d="m9 15 2 2 4-4" />
    </svg>
  );
}

export function RecipeBookIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z" />
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M9 8h6M9 11.5h4" />
    </svg>
  );
}

export function WalletIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <rect x="3" y="5.5" width="18" height="14" rx="2" />
      <path d="M16 12.5h5M3 9.5h18" />
      <circle cx="16.5" cy="12.5" r="0.8" fill="currentColor" />
    </svg>
  );
}

export function LayersIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
      <path d="m3 12 9 4.5 9-4.5" />
      <path d="m3 16.5 9 4.5 9-4.5" />
    </svg>
  );
}

export function ReceiptIcon({ className = "side-icon" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="M5 3v18l2.5-1.5L10 21l2-1.5L14 21l2.5-1.5L19 21V3H5Z" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </svg>
  );
}

export function ChevronIcon({ className = "side-chevron" }: IconProps) {
  return (
    <svg {...base} className={className}>
      <path d="m6 15 6-6 6 6" />
    </svg>
  );
}
