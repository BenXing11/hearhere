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

let voice: SpeechSynthesisVoice | null = null;
let playingWord: string | null = null;
let explainUtterance: SpeechSynthesisUtterance | null = null;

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
  // Voices often load after startup; re-pick when they arrive.
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    voice = pickVoiceFor('en');
  });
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
  if ((playingWord !== null && playingWord !== word) || explainUtterance !== null) {
    window.speechSynthesis.cancel();
  }
  playingWord = word;
  const utterance = new SpeechSynthesisUtterance(word);
  if (voice) utterance.voice = voice;
  utterance.rate = config.speech.rate;
  utterance.onstart = () => cb.onStart?.();
  utterance.onend = () => {
    if (playingWord === word) playingWord = null;
    cb.onEnd?.();
  };
  utterance.onerror = () => {
    if (playingWord === word) playingWord = null;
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
  window.speechSynthesis.cancel();
  playingWord = null;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = picked;
  utterance.rate = config.speech.rate;
  explainUtterance = utterance;
  utterance.onstart = () => cb.onStart?.();
  utterance.onend = () => {
    if (explainUtterance === utterance) {
      explainUtterance = null;
      cb.onEnd?.();
    }
  };
  utterance.onerror = () => {
    if (explainUtterance === utterance) {
      explainUtterance = null;
      cb.onEnd?.();
    }
  };
  window.speechSynthesis.speak(utterance);
}

/** Stop any speech immediately. */
export function stopSpeaking(): void {
  if (!speechAvailable()) return;
  window.speechSynthesis.cancel();
  playingWord = null;
  explainUtterance = null;
}
