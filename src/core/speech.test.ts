import { describe, expect, it } from 'vitest';
import { selectVoice, speakableText } from './speech';

describe('speakableText', () => {
  it('strips surrounding punctuation', () => {
    expect(speakableText('word.')).toBe('word');
    expect(speakableText('(word),')).toBe('word');
    expect(speakableText('"quoted—"')).toBe('quoted');
  });

  it('keeps inner punctuation that matters for pronunciation', () => {
    expect(speakableText("don't")).toBe("don't");
    expect(speakableText('well-known')).toBe('well-known');
  });

  it('empties purely symbolic tokens', () => {
    expect(speakableText('---')).toBe('');
    expect(speakableText('$')).toBe('');
  });
});

describe('selectVoice', () => {
  const voices = [
    { lang: 'en-US', localService: true },
    { lang: 'ta-IN', localService: false },
    { lang: 'ta-IN-Local', localService: true },
    { lang: 'hi-IN', localService: true },
    { lang: 'es-ES', localService: false },
  ];

  it('matches a BCP-47 prefix, case-insensitively', () => {
    expect(selectVoice(voices, 'ta')?.lang).toBe('ta-IN-Local');
    expect(selectVoice(voices, 'ES')?.lang).toBe('es-ES');
  });

  it('prefers an on-device voice when one matches', () => {
    // Only the non-local es-ES exists: still selected as the only match.
    expect(selectVoice(voices, 'es')?.localService).toBe(false);
    // Tamil has a local voice: it wins over the remote one.
    expect(selectVoice(voices, 'ta')?.localService).toBe(true);
  });

  it('returns null when no voice matches the language', () => {
    expect(selectVoice(voices, 'fr')).toBeNull();
    expect(selectVoice([], 'en')).toBeNull();
  });
});
