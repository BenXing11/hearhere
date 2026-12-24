import { config } from './config';

/**
 * Definition/translation requests. The client sends only the word, its
 * whole line and the language id — the server owns the prompt and the
 * model key. Successful results are cached per language and word, so
 * reading the same word again is instant. Reading words aloud never
 * depends on this module: every failure here is display-only.
 */

export type ExplainStatus = 'ok' | 'timeout' | 'offline' | 'server';

export interface ExplainOutcome {
  status: ExplainStatus;
  /** The explanation, set for 'ok'. */
  text: string;
  /** True when it came from the cache without a request. */
  cached: boolean;
  /** Detail code for 'server' (e.g. 'not-configured', 'rate-limited'). */
  message: string;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Successful explanations, keyed by language + lowercased word. */
const cache = new Map<string, string>();

/** Test isolation. */
export function clearExplainCache(): void {
  cache.clear();
}

/** Cache key for a word in a language. */
export function explainCacheKey(word: string, language: string): string {
  return `${language}:${word.trim().toLowerCase()}`;
}

const TIMEOUT_OUTCOME: ExplainOutcome = { status: 'timeout', text: '', cached: false, message: '' };
const OFFLINE_OUTCOME: ExplainOutcome = { status: 'offline', text: '', cached: false, message: '' };

export async function requestExplain(
  word: string,
  line: string,
  language: string,
  options: { timeoutMs?: number; fetchFn?: FetchLike; signal?: AbortSignal } = {},
): Promise<ExplainOutcome> {
  const key = explainCacheKey(word, language);
  const hit = cache.get(key);
  if (hit !== undefined) return { status: 'ok', text: hit, cached: true, message: '' };
  if (options.signal?.aborted) return { ...TIMEOUT_OUTCOME };

  const timeoutMs = options.timeoutMs ?? config.explain.timeoutMs;
  const fetchFn = options.fetchFn ?? ((url: string, init: RequestInit) => fetch(url, init));
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, line, language }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const message = await errorCode(res);
      if (controller.signal.aborted) return { ...TIMEOUT_OUTCOME };
      return { status: 'server', text: '', cached: false, message };
    }
    let data: { text?: unknown } | null;
    try {
      data = (await res.json()) as { text?: unknown } | null;
    } catch {
      if (controller.signal.aborted) return { ...TIMEOUT_OUTCOME };
      // A 2xx that is not JSON is a server problem, not a network outage.
      return { status: 'server', text: '', cached: false, message: 'bad-response' };
    }
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!text) return { status: 'server', text: '', cached: false, message: 'empty-answer' };
    cache.set(key, text);
    return { status: 'ok', text, cached: false, message: '' };
  } catch {
    if (controller.signal.aborted) return { ...TIMEOUT_OUTCOME };
    return { ...OFFLINE_OUTCOME };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

async function errorCode(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    return typeof data.error === 'string' ? data.error : '';
  } catch {
    return '';
  }
}
