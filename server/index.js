import { fileURLToPath } from 'node:url';
import express from 'express';
import { languageIds, languages } from '../shared/languages.mjs';
import { createRateLimiter } from './rate-limit.mjs';

/**
 * HearHere's one small service: it serves the built app and answers
 * POST /api/explain. The Groq key lives only here, read from the
 * environment — it is never sent to the browser, never logged and
 * never committed (.env is gitignored; .env.example documents it).
 *
 * Client contract: { word, line, language } -> { text }.
 */

// Tunables for the service (the app's tunables live in src/core/config).
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'openai/gpt-oss-20b';
/** Kept below the client's 12 s timeout so the server answers first. */
const GROQ_TIMEOUT_MS = 10_000;
/** Roomy on purpose so an answer is never cut off mid-sentence. */
const MAX_COMPLETION_TOKENS = 1024;
const WORD_MAX = 40;
const LINE_MAX = 300;
const RATE_WINDOW_MS = 60_000;
/** Per client IP per minute. */
const RATE_MAX = 10;
/** Whole service per minute, matching Groq's free-tier 10 RPM for this model. */
const RATE_GLOBAL_MAX = 10;

const limiter = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX });
const sharedLimiter = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_GLOBAL_MAX });

/** Upstream failure carrying the Groq status for route-level mapping. */
class UpstreamError extends Error {
  constructor(message, status, retryAfterSeconds = null) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfter(value) {
  if (!value) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : null;
}

/** Per-language instructions for the model, indexed by shared language id. */
const INSTRUCTIONS = {
  simple:
    'Explain the word for a young reader in English: a short definition of one or two sentences, at most 25 words, using easy words.',
  german:
    'Explain the word in German for a young reader: a short German explanation or translation of one or two sentences.',
  japanese:
    'Explain the word in Japanese for a young reader: a short Japanese explanation or translation of one or two sentences. Write it in the Japanese script.',
  spanish:
    'Explain the word in Spanish for a young reader: a short Spanish explanation or translation of one or two sentences.',
};

/** The prompt is built here, on the server, from validated input. */
function buildPrompt(word, line, language) {
  const sentence = line ? `The sentence it appears in: "${line}"` : 'It appears on its own.';
  return [
    `A student is reading a printed page and points at the word "${word}".`,
    sentence,
    INSTRUCTIONS[language],
    'Answer with plain text only — no quotation marks, no markdown, no lists.',
  ].join('\n');
}

/** Call Groq and return the answer text. Throws on failure. */
async function askGroq(prompt) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GROQ_TIMEOUT_MS);
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [{ role: 'user', content: prompt }], // no system prompt
        temperature: 0.6,
        top_p: 0.95,
        max_completion_tokens: MAX_COMPLETION_TOKENS,
        reasoning_effort: 'low',
        include_reasoning: false, // gpt-oss keeps its reasoning out of the answer
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      // Status only — response bodies from upstream never reach our logs.
      if (res.status === 429) {
        throw new UpstreamError('groq-rate-limited', 429, parseRetryAfter(res.headers.get('retry-after')));
      }
      throw new UpstreamError('groq-status', res.status);
    }
    const data = await res.json();
    const text = String(data.choices?.[0]?.message?.content ?? '').trim();
    if (!text) throw new Error('empty-answer');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

const app = express();
// Render fronts the service with one proxy hop. Trusting only that hop makes
// req.ip the address the proxy saw, so clients cannot spoof X-Forwarded-For
// to bypass the rate limiter.
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2kb' }));

const sendRateLimited = (res, retryAfterMs) => {
  res.set('Retry-After', Math.ceil(retryAfterMs / 1000));
  return res.status(429).json({ error: 'rate-limited' });
};

app.post('/api/explain', async (req, res) => {
  const { allowed, retryAfterMs } = limiter.check(req.ip ?? 'unknown');
  if (!allowed) return sendRateLimited(res, retryAfterMs);
  const shared = sharedLimiter.check('service');
  if (!shared.allowed) return sendRateLimited(res, shared.retryAfterMs);

  const { word, line, language } = req.body ?? {};
  if (typeof word !== 'string' || !word.trim() || word.length > WORD_MAX) {
    return res.status(400).json({ error: 'bad-word' });
  }
  if (typeof line !== 'string' || line.length > LINE_MAX) {
    return res.status(400).json({ error: 'bad-line' });
  }
  if (!languageIds.includes(language)) {
    return res.status(400).json({ error: 'bad-language' });
  }
  if (!process.env.GROQ_API_KEY) {
    return res.status(503).json({ error: 'not-configured' });
  }

  try {
    const text = await askGroq(buildPrompt(word.trim(), line.trim(), language));
    return res.json({ text });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return res.status(504).json({ error: 'upstream-timeout' });
    }
    if (err instanceof UpstreamError && err.status === 429) {
      if (err.retryAfterSeconds !== null) res.set('Retry-After', String(err.retryAfterSeconds));
      return res.status(429).json({ error: 'rate-limited' });
    }
    console.error('explain failed:', err instanceof Error ? err.message : err);
    return res.status(502).json({ error: 'upstream' });
  }
});

// The built app. `npm run build` must run before `npm start`.
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
app.use(express.static(distDir));

// Languages for anyone who asks (also handy as a health probe).
app.get('/api/languages', (_req, res) => {
  res.json({ languages });
});

// Malformed or oversized JSON bodies follow the same JSON error contract.
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const type = typeof err?.type === 'string' ? err.type : '';
  if (type === 'entity.too.large') return res.status(413).json({ error: 'too-large' });
  if (type === 'entity.parse.failed' || err?.status === 400) {
    return res.status(400).json({ error: 'bad-json' });
  }
  console.error('request failed:', err instanceof Error ? err.message : err);
  return res.status(500).json({ error: 'server' });
});

app.listen(PORT, () => {
  console.log(`HearHere serving ${distDir} on port ${PORT}`);
});
