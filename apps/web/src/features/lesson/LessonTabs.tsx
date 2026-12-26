import type { KeyboardEvent } from 'react';
import type { LessonTab } from '../../api';
import styles from './lesson.module.css';

/** The exercises of one lesson (spec 007 FR-031, spec 008 FR-015), in their order. */
export const LESSON_TAB_IDS: readonly LessonTab[] = ['quiz', 'dictation', 'shadowing'];

const NAMES: Record<LessonTab, string> = { quiz: 'Nghe hiểu', dictation: 'Nghe chép', shadowing: 'Shadowing' };

export const lessonTabId = (tab: LessonTab) => `lesson-tab-${tab}`;
export const lessonPanelId = (tab: LessonTab) => `lesson-panel-${tab}`;

interface LessonTabsProps {
  /** The tabs this lesson has; they are numbered in this order. */
  tabs: readonly LessonTab[];
  selected: LessonTab;
  onSelect(tab: LessonTab): void;
}

/** ARIA tabs: arrows, Home and End move the focus; Enter or a click opens the tab. */
export function LessonTabs({ tabs, selected, onSelect }: LessonTabsProps) {
  function onKeyDown(e: KeyboardEvent, index: number) {
    const last = tabs.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? (index + 1) % tabs.length
        : e.key === 'ArrowLeft'
          ? (index + last) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    const target = next === null ? undefined : tabs[next];
    if (!target) return;
    e.preventDefault();
    document.getElementById(lessonTabId(target))?.focus();
  }

  return (
    <div role="tablist" aria-label="Phần của bài học" className={styles.tabs}>
      {tabs.map((id, index) => (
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
          {index + 1} · {NAMES[id]}
        </button>
      ))}
    </div>
  );
}
