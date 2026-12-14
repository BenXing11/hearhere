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
const GROQ_TIMEOUT_MS = 15_000;
/** Roomy on purpose so an answer is never cut off mid-sentence. */
const MAX_COMPLETION_TOKENS = 1024;
const WORD_MAX = 40;
const LINE_MAX = 300;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 20;

const limiter = createRateLimiter({ windowMs: RATE_WINDOW_MS, max: RATE_MAX });

/** Per-language instructions for the model, indexed by shared language id. */
const INSTRUCTIONS = {
  simple:
    'Explain the word for a young reader in simple English: a short definition of one or two sentences, at most 25 words, using easy words.',
  tamil:
    'Explain the word in Tamil for a young reader: a short Tamil explanation or translation of one or two sentences. Write it in the Tamil script.',
  hindi:
    'Explain the word in Hindi for a young reader: a short Hindi explanation or translation of one or two sentences. Write it in the Devanagari script.',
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
      throw Object.assign(new Error('groq-status'), { status: res.status });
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
app.set('trust proxy', true); // Render fronts the service; rate-limit by the real client IP
app.disable('x-powered-by');
app.use(express.json({ limit: '2kb' }));

app.post('/api/explain', async (req, res) => {
  const { allowed, retryAfterMs } = limiter.check(req.ip ?? 'unknown');
  if (!allowed) {
    res.set('Retry-After', Math.ceil(retryAfterMs / 1000));
    return res.status(429).json({ error: 'rate-limited' });
  }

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

app.listen(PORT, () => {
  console.log(`HearHere serving ${distDir} on port ${PORT}`);
});
