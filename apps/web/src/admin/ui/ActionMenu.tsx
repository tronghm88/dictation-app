import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Icon } from './Icon';
import styles from './ui.module.css';

/**
 * Row-action menu (MASTER.md §5 "Action menu"; fast 20261225-114838). A disclosure: one button
 * ("Thao tác", accessible name from `label`) shows a list of the row's actions, which stay real
 * buttons with their own names. Opening focuses the first action; ↑/↓ (and Home/End) move;
 * Esc closes and gives focus back; a click outside, scrolling, or running an action closes it.
 * The panel is `position: fixed` so the table's scroll container cannot clip it.
 */
export function ActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const items = () =>
    Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setPlace(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // Place the panel under the button, right-aligned, and keep it inside the window.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current?.getBoundingClientRect();
    const panel = panelRef.current?.getBoundingClientRect();
    if (!trigger || !panel) return;
    const gap = 4;
    const below = trigger.bottom + gap;
    const top =
      below + panel.height > window.innerHeight ? Math.max(gap, trigger.top - gap - panel.height) : below;
    const left = Math.max(gap, Math.min(trigger.right - panel.width, window.innerWidth - panel.width - gap));
    setPlace({ top, left });
  }, [open]);

  // Focus the first action once the panel is placed (a hidden element cannot take focus).
  useLayoutEffect(() => {
    if (open && place) items()[0]?.focus();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent | MouseEvent) => {
      const target = e.target as Node;
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) close(false);
    };
    const onScroll = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onPointer);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, close]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    if (list.length === 0) return;
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') move(index + 1);
    else if (e.key === 'ArrowUp') move(index - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(list.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') close(false);
  };

  return (
    <div className={styles.menu}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.menuTrigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        Thao tác
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className={styles.menuPanel}
          style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
          onKeyDown={onKeyDown}
          // Running an action closes the menu (the action may open a dialog).
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('button')) close(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
