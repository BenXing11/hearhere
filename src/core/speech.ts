import { config } from './config';

/**
 * speechSynthesis wrapper. Words use the local English voice;
 * explanations use a voice for their language when one exists, and
 * otherwise stay text-only. Unlocks on the first user gesture, strips
 * surrounding punctuation before speaking a word, and cancels only
 * when a new utterance replaces the current one. Hand loss lets the
 * current word finish — callers never cancel on 'lost'.
 */

/** The subset of a voice that selection depends on. */
export interface VoiceLike {
  /** BCP-47 tag, e.g. 'de-DE'. */
  lang: string;
  /** True when the voice runs on-device. */
  localService: boolean;
}

/** Pure: the voice for a BCP-47 prefix, preferring on-device voices. */
export function selectVoice<T extends VoiceLike>(voices: T[], prefix: string): T | null {
  const lower = prefix.toLowerCase();
  const matches = voices.filter((v) => v.lang.toLowerCase().startsWith(lower));
  return matches.find((v) => v.localService) ?? matches[0] ?? null;
}

interface LineOwner {
  remaining: number;
  watchdog: ReturnType<typeof setTimeout> | null;
}

let voice: SpeechSynthesisVoice | null = null;
/** The word utterance that owns the callbacks; replaced or cleared on cancel. */
let wordUtterance: SpeechSynthesisUtterance | null = null;
/** The explanation utterance that owns the callbacks. */
let explainUtterance: SpeechSynthesisUtterance | null = null;
/** The queued line-reading utterances that own the callbacks. */
let lineOwner: LineOwner | null = null;
let voicesBound = false;

/** Drop the line owner and its fallback timer, if any. */
function detachLineOwner(): void {
  if (lineOwner?.watchdog != null) clearTimeout(lineOwner.watchdog);
  lineOwner = null;
}

function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function pickVoiceFor(prefix: string): SpeechSynthesisVoice | null {
  if (!speechAvailable()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  return selectVoice(voices, prefix);
}

export function initSpeech(): void {
  if (!speechAvailable()) return;
  voice = pickVoiceFor('en');
  // Voices often load after startup; re-pick when they arrive. Bind once:
  // initSpeech is called again if the controller re-attaches.
  if (!voicesBound) {
    voicesBound = true;
    window.speechSynthesis.addEventListener('voiceschanged', () => {
      voice = pickVoiceFor('en');
    });
  }
}

/** Call from a click or keypress so the browser allows speech later. */
export function unlockSpeech(): void {
  if (!speechAvailable()) return;
  const utterance = new SpeechSynthesisUtterance(' ');
  utterance.volume = 0;
  window.speechSynthesis.speak(utterance);
}

/** Strip surrounding punctuation; keep inner apostrophes and hyphens. */
export function speakableText(word: string): string {
  return word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/** Whether a spoken voice exists for a BCP-47 prefix. */
export function hasVoiceFor(speechLang: string): boolean {
  return pickVoiceFor(speechLang) !== null;
}

export interface SpeechCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
}

export function speakWord(rawWord: string, cb: SpeechCallbacks): void {
  if (!speechAvailable()) return;
  const word = speakableText(rawWord);
  if (!word) return;
  if (!voice) voice = pickVoiceFor('en');
  // A new word replaces anything already speaking, explanation included.
  // Drop the old owner first so its late onend/onerror is ignored.
  if (
    lineOwner !== null ||
    explainUtterance !== null ||
    (wordUtterance !== null && wordUtterance.text !== word)
  ) {
    explainUtterance = null;
    detachLineOwner();
    window.speechSynthesis.cancel();
  }
  const utterance = new SpeechSynthesisUtterance(word);
  if (voice) utterance.voice = voice;
  utterance.rate = config.speech.rate;
  wordUtterance = utterance;
  utterance.onstart = () => {
    if (wordUtterance === utterance) cb.onStart?.();
  };
  utterance.onend = () => {
    if (wordUtterance !== utterance) return;
    wordUtterance = null;
    cb.onEnd?.();
  };
  utterance.onerror = () => {
    if (wordUtterance !== utterance) return;
    wordUtterance = null;
    cb.onEnd?.();
  };
  window.speechSynthesis.speak(utterance);
}

/**
 * Speak an explanation with a voice for its language. The caller shows
 * text only when hasVoiceFor is false; this never invents a voice.
 */
export function speakExplanation(rawText: string, speechLang: string, cb: SpeechCallbacks): void {
  if (!speechAvailable()) return;
  const text = rawText.trim();
  if (!text) return;
  const picked = pickVoiceFor(speechLang);
  if (!picked) return;
  // An explanation replaces anything already speaking, word included.
  // Drop the old owners first so their late callbacks are ignored.
  wordUtterance = null;
  explainUtterance = null;
  detachLineOwner();
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = picked;
  utterance.rate = config.speech.rate;
  explainUtterance = utterance;
  utterance.onstart = () => {
    if (explainUtterance === utterance) cb.onStart?.();
  };
  utterance.onend = () => {
    if (explainUtterance !== utterance) return;
    explainUtterance = null;
    cb.onEnd?.();
  };
  utterance.onerror = () => {
    if (explainUtterance !== utterance) return;
    explainUtterance = null;
    cb.onEnd?.();
  };
  window.speechSynthesis.speak(utterance);
}

export interface LineSpeechItem {
  /** Word index in the store's word list. */
  index: number;
  text: string;
}

export interface LineSpeechCallbacks {
  /** Fired as each word's utterance begins. */
  onWordStart?: (index: number) => void;
  /** Fired once when the last word ends, errors or the fallback timer fires. */
  onEnd?: () => void;
}

/**
 * Queue a whole line's words in order, replacing anything already speaking.
 * Returns false when no word could be queued (no speech support or empty
 * line); the caller then has no playback to wait for. Replacement or
 * cancellation drops the owner so old callbacks never report an end.
 */
export function speakLine(items: LineSpeechItem[], cb: LineSpeechCallbacks): boolean {
  if (!speechAvailable()) return false;
  if (!voice) voice = pickVoiceFor('en');
  const spoken: { index: number; text: string }[] = [];
  for (const item of items) {
    const text = speakableText(item.text);
    if (text) spoken.push({ index: item.index, text });
  }
  if (spoken.length === 0) return false;

  wordUtterance = null;
  explainUtterance = null;
  detachLineOwner();
  window.speechSynthesis.cancel();

  const owner: LineOwner = { remaining: spoken.length, watchdog: null };
  lineOwner = owner;
  let finished = false;
  const finish = () => {
    if (finished || lineOwner !== owner) return;
    finished = true;
    if (owner.watchdog !== null) clearTimeout(owner.watchdog);
    lineOwner = null;
    cb.onEnd?.();
  };
  // Fallback: if the browser silently drops the queue, release the line
  // instead of leaving pointing suppressed forever.
  owner.watchdog = setTimeout(() => {
    if (lineOwner !== owner) return;
    detachLineOwner();
    window.speechSynthesis.cancel();
    cb.onEnd?.();
  }, 1500 + spoken.length * 4000);

  for (const item of spoken) {
    const utterance = new SpeechSynthesisUtterance(item.text);
    if (voice) utterance.voice = voice;
    utterance.rate = config.speech.rate;
    utterance.onstart = () => {
      if (lineOwner !== owner) return;
      cb.onWordStart?.(item.index);
    };
    const done = () => {
      if (lineOwner !== owner || finished) return;
      owner.remaining -= 1;
      if (owner.remaining <= 0) finish();
    };
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  }
  return true;
}

/** Stop any speech immediately. */
export function stopSpeaking(): void {
  if (!speechAvailable()) return;
  wordUtterance = null;
  explainUtterance = null;
  detachLineOwner();
  window.speechSynthesis.cancel();
}
