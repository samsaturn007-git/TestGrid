import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthEventSource, STREAM_CLOSED, STREAM_CONNECTING, STREAM_OPEN } from './eventStream.ts';

// PRD-12 FR-1: the fetch-based stream against a fake fetch (mocked, not live). The Playwright E2E
// runs it against the real API behind nginx.

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function sse(chunks: string[], status = 200, type = 'text/event-stream'): Response {
  return new Response(streamOf(chunks), { status, headers: { 'Content-Type': type } });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('AuthEventSource', () => {
  it('sends the bearer token and parses named events with ids, split across chunks', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sse([
          ': comment\n',
          'retry: 50\nid: 7\nevent: TARGET_CLAIMED\nda',
          'ta: {"a":1}\n\n',
          'id: 8\r\nevent: RESYNC\r\ndata: {}\r\n\r\n',
        ]),
      );
    fetchMock.mockReturnValue(new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const es = new AuthEventSource('/api/v1/runs/r/events', () => ({ Authorization: 'Bearer t' }));
    const seen: string[] = [];
    es.onopen = () => seen.push('open');
    es.addEventListener('TARGET_CLAIMED', (e) => seen.push(`${e.type}#${e.lastEventId}:${e.data}`));
    es.addEventListener('RESYNC', (e) => seen.push(`${e.type}#${e.lastEventId}`));
    await vi.waitFor(() => expect(seen).toHaveLength(3));
    expect(seen).toEqual(['open', 'TARGET_CLAIMED#7:{"a":1}', 'RESYNC#8']);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ Authorization: 'Bearer t', Accept: 'text/event-stream' });
    es.close();
  });

  it('reconnects after a drop with Last-Event-ID', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(sse(['retry: 10\nid: 41\nevent: CASE_FINISHED\ndata: {}\n\n']))
      .mockResolvedValueOnce(sse(['id: 42\nevent: CASE_FINISHED\ndata: {}\n\n']))
      .mockReturnValue(new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const es = new AuthEventSource('/s', () => ({}));
    const ids: string[] = [];
    let errors = 0;
    es.onerror = () => {
      errors += 1;
      expect(es.readyState).toBe(STREAM_CONNECTING);
    };
    es.addEventListener('CASE_FINISHED', (e) => ids.push(e.lastEventId));
    await vi.waitFor(() => expect(ids).toEqual(['41', '42']));
    expect(errors).toBeGreaterThanOrEqual(1);
    const second = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(second.headers).toMatchObject({ 'Last-Event-ID': '41' });
    es.close();
  });

  it('closes for good on a refused answer, like EventSource', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"status":401}', {
        status: 401,
        headers: { 'Content-Type': 'application/problem+json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const es = new AuthEventSource('/s', () => ({}));
    let errors = 0;
    es.onerror = () => (errors += 1);
    await vi.waitFor(() => expect(es.readyState).toBe(STREAM_CLOSED));
    await flush();
    expect(errors).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops reconnecting once closed', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('network down'));
    vi.stubGlobal('fetch', fetchMock);
    const es = new AuthEventSource('/s', () => ({}));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    es.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(es.readyState).toBe(STREAM_CLOSED);
    expect(STREAM_OPEN).toBe(1);
  });
});
