import { config } from './config';

/**
 * speechSynthesis wrapper: prefers a local English voice, unlocks on the
 * first user gesture, strips surrounding punctuation before speaking,
 * and cancels only when a different word is committed. Hand loss lets
 * the current word finish — callers never cancel on 'lost'.
 */

let voice: SpeechSynthesisVoice | null = null;
let currentWord: string | null = null;

function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function pickVoice(): void {
  if (!speechAvailable()) return;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return;
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  // Prefer a voice that runs on-device.
  voice = english.find((v) => v.localService) ?? english[0] ?? null;
}

export function initSpeech(): void {
  if (!speechAvailable()) return;
  pickVoice();
  // Voices often load after startup; re-pick when they arrive.
  window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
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

export interface SpeechCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
}

export function speakWord(rawWord: string, cb: SpeechCallbacks): void {
  if (!speechAvailable()) return;
  const word = speakableText(rawWord);
  if (!word) return;
  if (!voice) pickVoice();
  // Cancel only when a different word is being committed.
  if (currentWord !== null && currentWord !== word) {
    window.speechSynthesis.cancel();
  }
  currentWord = word;
  const utterance = new SpeechSynthesisUtterance(word);
  if (voice) utterance.voice = voice;
  utterance.rate = config.speech.rate;
  utterance.onstart = () => cb.onStart?.();
  utterance.onend = () => {
    if (currentWord === word) currentWord = null;
    cb.onEnd?.();
  };
  utterance.onerror = () => {
    if (currentWord === word) currentWord = null;
    cb.onEnd?.();
  };
  window.speechSynthesis.speak(utterance);
}

/** Stop any speech immediately. */
export function stopSpeaking(): void {
  if (!speechAvailable()) return;
  window.speechSynthesis.cancel();
  currentWord = null;
}
