import { describe, expect, it } from 'vitest';
import { speakableText } from './speech';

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
