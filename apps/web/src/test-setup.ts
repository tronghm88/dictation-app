import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(() => cleanup());

// jsdom has no modal <dialog>: this stand-in opens it and gives the focus back on close.
let opener: Element | null = null;
HTMLDialogElement.prototype.showModal = function showModal() {
  opener = document.activeElement;
  this.setAttribute('open', '');
  this.querySelector<HTMLElement>('button, input, a[href]')?.focus();
};
HTMLDialogElement.prototype.close = function close() {
  this.removeAttribute('open');
  if (opener instanceof HTMLElement) opener.focus();
};
