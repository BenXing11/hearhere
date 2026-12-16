import { useSyncExternalStore } from 'react';

/* The demo page's small shared state: which capture mode the frame is in,
   whether the webcam is on, which explanation language is chosen and whether
   the mouse-as-cursor feature is enabled. Framework-free on purpose, like the
   app's own store: React reads it through useSyncExternalStore and the two
   controls that flip the same thing (the frame's Demo pill and the panel's
   Camera row) can never disagree.

   Mode/language/mouse persist in localStorage under intro.* keys; the camera
   is never restored, so a reload never triggers a permission prompt. */

export type PanelMode = 'prototype' | 'demo';

export const LANGUAGES = [
  { id: 'simple', label: 'Simple English' },
  { id: 'tamil', label: 'Tamil' },
  { id: 'hindi', label: 'Hindi' },
  { id: 'spanish', label: 'Spanish' },
] as const;

export type DemoState = {
  mode: PanelMode;
  camera: boolean;
  language: string;
  mouse: boolean;
};

/* One printed page per explanation language, all A4 portrait (1654x2338):
   the same passage about harvest/migration, so switching the picker switches
   the page the reader points at. */
const DEMO_IMAGES: Record<string, string> = {
  simple: '/demo/english.png',
  tamil: '/demo/tamil.png',
  hindi: '/demo/hindi.png',
  spanish: '/demo/spanish.png',
};

export function demoImage(language: string): string {
  return DEMO_IMAGES[language] ?? DEMO_IMAGES.simple;
}

const KEY = {
  mode: 'intro.mode',
  language: 'intro.language',
  mouse: 'intro.mouse',
} as const;

function readStored(key: string, fallback: string, allowed: readonly string[]): string {
  try {
    const value = window.localStorage.getItem(key);
    return allowed.includes(value ?? '') ? (value as string) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode etc. - persistence is a nicety, never a requirement */
  }
}

let state: DemoState = {
  mode: readStored(KEY.mode, 'prototype', ['prototype', 'demo']) as PanelMode,
  camera: false,
  language: readStored(KEY.language, 'simple', LANGUAGES.map((l) => l.id)),
  mouse: readStored(KEY.mouse, 'off', ['off', 'on']) === 'on',
};

const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDemoState(): DemoState {
  return state;
}

function set(patch: Partial<DemoState>): void {
  state = { ...state, ...patch };
  if (patch.mode) writeStored(KEY.mode, patch.mode);
  if (patch.language) writeStored(KEY.language, patch.language);
  if (patch.mouse !== undefined) writeStored(KEY.mouse, patch.mouse ? 'on' : 'off');
  listeners.forEach((listener) => listener());
}

/* Demo mode and the camera are one either/or: turning the demo page on stops
   the webcam, and turning the webcam on leaves demo mode. */
export function setMode(mode: PanelMode): void {
  set(mode === 'demo' ? { mode, camera: false } : { mode });
}

export function toggleDemo(): void {
  setMode(state.mode === 'demo' ? 'prototype' : 'demo');
}

export function setCamera(on: boolean): void {
  set(on ? { camera: true, mode: 'prototype' } : { camera: false });
}

export function setLanguage(id: string): void {
  if (LANGUAGES.some((l) => l.id === id)) set({ language: id });
}

export function setMouse(on: boolean): void {
  set({ mouse: on });
}

export function useDemoState(): DemoState {
  return useSyncExternalStore(subscribe, getDemoState);
}
