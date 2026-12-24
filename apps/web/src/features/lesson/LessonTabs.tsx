import type { KeyboardEvent } from 'react';
import type { LessonTab } from '../../api';
import styles from './lesson.module.css';

/** The two exercises as two steps of one lesson (spec 007 FR-031), in their order. */
export const LESSON_TABS: readonly { id: LessonTab; label: string }[] = [
  { id: 'quiz', label: '1 · Nghe hiểu' },
  { id: 'dictation', label: '2 · Nghe chép' },
];

export const lessonTabId = (tab: LessonTab) => `lesson-tab-${tab}`;
export const lessonPanelId = (tab: LessonTab) => `lesson-panel-${tab}`;

interface LessonTabsProps {
  selected: LessonTab;
  onSelect(tab: LessonTab): void;
}

/** ARIA tabs: arrows, Home and End move the focus; Enter or a click opens the tab. */
export function LessonTabs({ selected, onSelect }: LessonTabsProps) {
  function onKeyDown(e: KeyboardEvent, index: number) {
    const last = LESSON_TABS.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? (index + 1) % LESSON_TABS.length
        : e.key === 'ArrowLeft'
          ? (index + last) % LESSON_TABS.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    const target = next === null ? undefined : LESSON_TABS[next];
    if (!target) return;
    e.preventDefault();
    document.getElementById(lessonTabId(target.id))?.focus();
  }

  return (
    <div role="tablist" aria-label="Phần của bài học" className={styles.tabs}>
      {LESSON_TABS.map(({ id, label }, index) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={lessonTabId(id)}
          aria-selected={selected === id}
          aria-controls={lessonPanelId(id)}
          tabIndex={selected === id ? 0 : -1}
          className={styles.tab}
          onClick={() => onSelect(id)}
          onKeyDown={(e) => onKeyDown(e, index)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
