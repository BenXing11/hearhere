import { beforeEach, describe, expect, it } from 'vitest';
import { clearExplainCache, explainCacheKey, requestExplain } from './explain';

/** A fake transport that records requests and answers from a script. */
function fakeFetch(script: (body: { word: string; line: string; language: string }) => Response) {
  const calls: { word: string; line: string; language: string }[] = [];
  const fn = (_url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as { word: string; line: string; language: string };
    calls.push(body);
    return Promise.resolve(script(body));
  };
  return { fn, calls };
}

/** A transport that never settles until aborted, like a stalled network. */
function hangingFetch(): (url: string, init: RequestInit) => Promise<Response> {
  return (_url: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  clearExplainCache();
});

describe('requestExplain', () => {
  it('returns the server text and caches it per language and word', async () => {
    const transport = fakeFetch(() => json(200, { text: 'A small animal with feathers that can fly.' }));
    const first = await requestExplain('bird', 'The small bird sat on a branch.', 'simple', {
      fetchFn: transport.fn,
    });
    expect(first.status).toBe('ok');
    expect(first.text).toBe('A small animal with feathers that can fly.');
    expect(first.cached).toBe(false);

    const again = await requestExplain('Bird', 'any other line', 'simple', { fetchFn: transport.fn });
    expect(again.status).toBe('ok');
    expect(again.cached).toBe(true);
    expect(transport.calls.length).toBe(1); // one request, then the cache
  });

  it('requests again for a different word or language', async () => {
    const transport = fakeFetch(() => json(200, { text: 'answer' }));
    await requestExplain('bird', 'line', 'simple', { fetchFn: transport.fn });
    await requestExplain('bird', 'line', 'german', { fetchFn: transport.fn });
    await requestExplain('tree', 'line', 'simple', { fetchFn: transport.fn });
    expect(transport.calls.length).toBe(3);
  });

  it('sends only word, line and language', async () => {
    const transport = fakeFetch(() => json(200, { text: 'answer' }));
    await requestExplain('bird', 'The small bird sat.', 'german', { fetchFn: transport.fn });
    expect(transport.calls[0]).toEqual({ word: 'bird', line: 'The small bird sat.', language: 'german' });
  });

  it('maps upstream errors to status server with their code', async () => {
    const outcome = await requestExplain('bird', 'line', 'simple', {
      fetchFn: () => Promise.resolve(json(503, { error: 'not-configured' })),
    });
    expect(outcome.status).toBe('server');
    expect(outcome.message).toBe('not-configured');
  });

  it('reports an empty answer as a server problem', async () => {
    const outcome = await requestExplain('bird', 'line', 'simple', {
      fetchFn: () => Promise.resolve(json(200, { text: '   ' })),
    });
    expect(outcome.status).toBe('server');
    expect(outcome.message).toBe('empty-answer');
  });

  it('reports a non-JSON success body as a server problem, not offline', async () => {
    const outcome = await requestExplain('bird', 'line', 'simple', {
      fetchFn: () =>
        Promise.resolve(new Response('<html>ok</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })),
    });
    expect(outcome.status).toBe('server');
    expect(outcome.message).toBe('bad-response');
  });

  it('stops waiting when the caller aborts the request', async () => {
    const controller = new AbortController();
    const pending = requestExplain('bird', 'line', 'simple', {
      fetchFn: hangingFetch(),
      signal: controller.signal,
    });
    controller.abort();
    const outcome = await pending;
    expect(outcome.status).toBe('timeout');
    // Nothing was cached from the cancelled call.
    const next = await requestExplain('bird', 'line', 'simple', {
      fetchFn: () => Promise.resolve(json(200, { text: 'answer' })),
    });
    expect(next.cached).toBe(false);
  });

  it('times out and does not cache the failure', async () => {
    const outcome = await requestExplain('bird', 'line', 'simple', {
      timeoutMs: 30,
      fetchFn: hangingFetch(),
    });
    expect(outcome.status).toBe('timeout');
    const cached = await requestExplain('bird', 'line', 'simple', {
      fetchFn: () => Promise.resolve(json(200, { text: 'late answer' })),
    });
    expect(cached.status).toBe('ok');
    expect(cached.cached).toBe(false);
  });

  it('reports a unreachable server as offline', async () => {
    const outcome = await requestExplain('bird', 'line', 'simple', {
      fetchFn: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    expect(outcome.status).toBe('offline');
  });
});

describe('explainCacheKey', () => {
  it('folds case and whitespace so repeats hit the cache', () => {
    expect(explainCacheKey('  Bird ', 'simple')).toBe('simple:bird');
    expect(explainCacheKey('bird', 'german')).toBe('german:bird');
  });
});
