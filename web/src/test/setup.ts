import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { streams } from '../api/eventStream.ts';
import { FakeEventSource } from './eventSource.ts';

// Every test gets a fresh fake event stream; see test/eventSource.ts. The real stream's parsing and
// reconnects are tested in api/eventStream.test.ts and, against the API, by the Playwright E2E.
const openStream = streams.open;
beforeEach(() => {
  FakeEventSource.reset();
  streams.open = (url) => new FakeEventSource(url);
});
afterEach(() => {
  streams.open = openStream;
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

// jsdom has no HTMLDialogElement.showModal/close (checked against jsdom 31). This stand-in only
// toggles `open` and fires `close`; the real modal behaviour (inert page, focus trap) is the
// browser's, and the Playwright E2E in T7 covers it.
if (typeof HTMLDialogElement !== 'undefined' && !('showModal' in HTMLDialogElement.prototype)) {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    show(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      if (!this.hasAttribute('open')) return;
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    },
  });
}
