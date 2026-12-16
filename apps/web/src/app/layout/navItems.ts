export interface NavItem {
  to: string;
  /** Full label (desktop). */
  label: string;
  /** Short label for the mobile bottom bar. */
  shortLabel: string;
  /** Decorative symbol shown next to the label; hidden from screen readers. */
  icon: string;
  /** Shown only to a learner who can see the library (fast 20261214-203557, spec 004 FR-004). */
  libraryOnly?: boolean;
}

/** Main navigation. Order is the same on desktop and mobile. */
export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/videos', label: 'Video', shortLabel: 'Video', icon: '▶' },
  { to: '/library', label: 'Thư viện', shortLabel: 'Thư viện', icon: '▦', libraryOnly: true },
  { to: '/notebook', label: 'Sổ từ vựng', shortLabel: 'Sổ từ', icon: '✎' },
  { to: '/flashcards', label: 'Thẻ ghi nhớ', shortLabel: 'Thẻ', icon: '❏' },
  { to: '/stats', label: 'Thống kê', shortLabel: 'Thống kê', icon: '▤' },
  { to: '/streak', label: 'Chuỗi ngày học', shortLabel: 'Chuỗi', icon: '✦' },
  { to: '/reports', label: 'Báo cáo', shortLabel: 'Báo cáo', icon: '☰' },
  { to: '/settings', label: 'Cài đặt', shortLabel: 'Cài đặt', icon: '⚙' },
];
