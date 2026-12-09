import { authHeaders } from './auth.ts';

/**
 * PRD-12 FR-1: a server-sent event stream that can send the bearer header, which the browser's
 * EventSource can't. It keeps EventSource's contract (readyState, onopen, onerror, named events,
 * automatic reconnect with Last-Event-ID), so useRunEvents works with either; tests swap in
 * FakeEventSource through `streams.open`.
 *
 * Like EventSource: a non-2xx answer or a non-event-stream body closes the stream for good
 * (CLOSED, then one error); a dropped connection goes back to CONNECTING, fires an error and
 * reconnects after the server's `retry:` (3 s until it sends one).
 */
export interface RunStream {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

export const STREAM_CONNECTING = 0;
export const STREAM_OPEN = 1;
export const STREAM_CLOSED = 2;

type Listener = (event: MessageEvent<string>) => void;

export class AuthEventSource implements RunStream {
  readyState = STREAM_CONNECTING;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  private readonly listeners = new Map<string, Set<Listener>>();
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastEventId = '';
  private retryMs = 3000;

  readonly url: string;
  private readonly headers: () => Record<string, string>;

  constructor(url: string, headers: () => Record<string, string> = authHeaders) {
    this.url = url;
    this.headers = headers;
    void this.connect();
  }

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  close(): void {
    this.readyState = STREAM_CLOSED;
    clearTimeout(this.timer);
    this.controller?.abort();
  }

  private async connect(): Promise<void> {
    const controller = new AbortController();
    this.controller = controller;
    let response: Response;
    try {
      response = await fetch(this.url, {
        headers: {
          Accept: 'text/event-stream',
          ...(this.lastEventId === '' ? {} : { 'Last-Event-ID': this.lastEventId }),
          ...this.headers(),
        },
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch {
      this.dropped();
      return;
    }
    const type = response.headers.get('Content-Type') ?? '';
    if (!response.ok || response.body === null || !type.startsWith('text/event-stream')) {
      if (this.readyState === STREAM_CLOSED) return;
      this.readyState = STREAM_CLOSED;
      this.onerror?.(new Event('error'));
      return;
    }
    if (this.readyState === STREAM_CLOSED) return;
    this.readyState = STREAM_OPEN;
    this.onopen?.(new Event('open'));
    try {
      await this.read(response.body);
    } catch {
      // A reset connection; handled below like a clean end.
    }
    this.dropped();
  }

  private dropped(): void {
    if (this.readyState === STREAM_CLOSED) return;
    this.readyState = STREAM_CONNECTING;
    this.onerror?.(new Event('error'));
    if (this.readyState !== STREAM_CLOSED) {
      this.timer = setTimeout(() => void this.connect(), this.retryMs);
    }
  }

  /** The event-stream format (HTML Living Standard §9.2.6): fields per line, a blank line ends an event. */
  private async read(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let data: string[] = [];
    let eventType = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done || this.readyState === STREAM_CLOSED) return;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r\n|\r|\n/);
      // The last piece may be half a line; keep it for the next chunk.
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line === '') {
          if (data.length > 0) {
            this.dispatch(eventType === '' ? 'message' : eventType, data.join('\n'));
          }
          data = [];
          eventType = '';
          continue;
        }
        if (line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        let text = colon === -1 ? '' : line.slice(colon + 1);
        if (text.startsWith(' ')) text = text.slice(1);
        if (field === 'data') data.push(text);
        else if (field === 'event') eventType = text;
        else if (field === 'id' && !text.includes('\0')) this.lastEventId = text;
        else if (field === 'retry' && /^\d+$/.test(text)) this.retryMs = Number(text);
      }
    }
  }

  private dispatch(type: string, data: string): void {
    const event = new MessageEvent<string>(type, { data, lastEventId: this.lastEventId });
    this.listeners.get(type)?.forEach((listener) => listener(event));
  }
}

/** The seam tests use to swap in FakeEventSource. */
export const streams = {
  open: (url: string): RunStream => new AuthEventSource(url),
};
