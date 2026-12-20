import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import styles from './ui.module.css';

export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const DEFAULT_ICON: Record<StatusTone, IconName> = {
  success: 'check',
  warning: 'clock',
  error: 'ban',
  info: 'info',
  neutral: 'info',
};

/**
 * A status shown with a semantic colour, an icon and its text — never colour alone
 * (MASTER.md §2.3). Brand colours are not status colours: use `Badge` for those.
 */
export function StatusBadge({
  tone,
  icon,
  children,
}: {
  tone: StatusTone;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span className={`${styles.badge} ${styles[`tone-${tone}`]}`} data-tone={tone}>
      <Icon name={icon ?? DEFAULT_ICON[tone]} size={12} />
      {children}
    </span>
  );
}

export type BrandTone = 'blue' | 'orange' | 'pink' | 'meadow' | 'clay' | 'plain';

/** Decorative badge in a brand colour (roles, categories, levels, counts). */
export function Badge({
  tone = 'plain',
  children,
  title,
}: {
  tone?: BrandTone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`${styles.badge} ${styles[`brand-${tone}`]}`} title={title}>
      {children}
    </span>
  );
}
