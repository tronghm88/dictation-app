export interface NavItem {
  to: string;
  /** Full label (desktop). */
  label: string;
  /** Short label for the mobile bottom bar. */
  shortLabel: string;
  /** Decorative symbol shown next to the label; hidden from screen readers. */
  icon: string;
  /** Opened instead of `to` by a learner who can see the library; the item is active on both. */
  libraryTo?: string;
}

/** Main navigation. Order is the same on desktop and mobile. */
export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Trang chủ', shortLabel: 'Trang chủ', icon: '⌂' },
  { to: '/videos', libraryTo: '/library', label: 'Luyện tập', shortLabel: 'Luyện tập', icon: '▶' },
  { to: '/notebook', label: 'Sổ từ vựng', shortLabel: 'Sổ từ', icon: '✎' },
  { to: '/flashcards', label: 'Thẻ ghi nhớ', shortLabel: 'Thẻ', icon: '❏' },
  { to: '/stats', label: 'Thống kê', shortLabel: 'Thống kê', icon: '▤' },
  { to: '/streak', label: 'Ngày học', shortLabel: 'Ngày học', icon: '✦' },
  { to: '/reports', label: 'Báo cáo', shortLabel: 'Báo cáo', icon: '☰' },
  { to: '/settings', label: 'Cài đặt', shortLabel: 'Cài đặt', icon: '⚙' },
];

/**
 * "Báo lỗi bài học" (spec 005 T077, contracts/ui-text.md): moderators only, shown before
 * "Cài đặt" with the open report count. Not "Báo cáo": that is the AI evaluation reports page.
 */
export const MODERATOR_REPORTS_ITEM: NavItem = {
  to: '/moderation/reports',
  label: 'Báo lỗi bài học',
  shortLabel: 'Báo lỗi',
  icon: '⚑',
};
