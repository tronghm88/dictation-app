import { useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import styles from './Modal.module.css';

interface ModalProps {
  title: string;
  onClose(): void;
  /** True while closing would lose running work (for example an upload). */
  locked?: boolean;
  children: ReactNode;
}

/**
 * Modal window on the native `<dialog>`: the browser keeps the focus inside, makes the page behind
 * inert and gives the focus back on close. Render it to open it, remove it to close it.
 */
export function Modal({ title, onClose, locked = false, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.modal}
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        // Handled here, so that the browser does not close the dialog while it is locked.
        e.preventDefault();
        if (!locked) onClose();
      }}
      onCancel={(e) => {
        // Other close requests (for example the Android back gesture).
        if (e.target !== e.currentTarget) return; // A file input inside also sends "cancel".
        e.preventDefault();
        if (!locked) onClose();
      }}
    >
      <header className={styles.header}>
        <h2 id={titleId}>{title}</h2>
        <button type="button" className={styles.close} aria-label="Đóng" disabled={locked} onClick={onClose}>
          ✕
        </button>
      </header>
      {children}
    </dialog>
  );
}
