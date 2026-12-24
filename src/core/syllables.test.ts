import { describe, expect, it } from 'vitest';
import { isDifficultWord, splitSyllables, syllableBreakdown } from './syllables';

const rules = { minSyllables: 3, longTwoSyllableLetters: 8 };

describe('splitSyllables', () => {
  it('splits common multi-syllable words sensibly', () => {
    const expected: Record<string, string> = {
      butterflies: 'but-ter-flies',
      butterfly: 'but-ter-fly',
      extraordinary: 'ex-traor-di-nar-y',
      magnificent: 'mag-nif-i-cent',
      understand: 'un-der-stand',
      kilometres: 'ki-lo-me-tres',
      kilometers: 'ki-lo-me-ters',
      descendants: 'de-scen-dants',
      scientists: 'sci-en-tists',
      following: 'fol-low-ing',
      drinking: 'drink-ing',
      thousands: 'thou-sands',
      millions: 'mil-lions',
      every: 'ev-er-y',
      migrate: 'mi-grate',
      journey: 'jour-ney',
      fragile: 'frag-ile',
      nature: 'na-ture',
      computer: 'com-pu-ter',
      elephant: 'el-e-phant',
      element: 'el-e-ment',
      different: 'dif-fer-ent',
      business: 'busi-ness',
      beautiful: 'beau-ti-ful',
      available: 'a-vail-a-ble',
      kindness: 'kind-ness',
      people: 'peo-ple',
      science: 'sci-ence',
      quiet: 'qui-et',
      question: 'ques-tion',
      suggestion: 'sug-ges-tion',
      information: 'in-for-ma-tion',
      syllable: 'syl-la-ble',
      example: 'ex-am-ple',
      tables: 'ta-bles',
      apples: 'ap-ples',
      settled: 'set-tled',
      wanted: 'want-ed',
      needed: 'need-ed',
      making: 'mak-ing',
      trying: 'try-ing',
      playing: 'play-ing',
      being: 'be-ing',
      seeing: 'see-ing',
      boxes: 'box-es',
      horses: 'hor-ses',
      lovely: 'love-ly',
      careful: 'care-ful',
      movement: 'move-ment',
      metres: 'me-tres',
      centre: 'cen-tre',
      animals: 'an-i-mals',
    };
    for (const [word, split] of Object.entries(expected)) {
      expect(splitSyllables(word).join('-'), word).toBe(split);
    }
  });

  it('preserves casing and drops surrounding punctuation', () => {
    expect(splitSyllables('Butterflies')).toEqual(['But', 'ter', 'flies']);
    expect(splitSyllables('JOURNEY')).toEqual(['JOUR', 'NEY']);
    expect(splitSyllables('Journey.')).toEqual(['Jour', 'ney']);
    expect(splitSyllables('  "magnificent,"  ')).toEqual(['mag', 'nif', 'i', 'cent']);
  });

  it('leaves one-syllable and very short words as one part', () => {
    for (const word of ['north', 'they', 'fierce', 'through', 'makes', 'filled', 'played', 'fire', 'the', 'a']) {
      expect(splitSyllables(word), word).toEqual([word]);
    }
    expect(splitSyllables('north.')).toEqual(['north']);
  });

  it('returns safe single parts for contractions, hyphens and empty input', () => {
    expect(splitSyllables("don't")).toEqual(["don't"]);
    expect(splitSyllables('well-known')).toEqual(['well-known']);
    expect(splitSyllables('')).toEqual([]);
    expect(splitSyllables('...')).toEqual([]);
    expect(splitSyllables('123')).toEqual([]);
  });

  it('always rejoins to the cleaned word', () => {
    const words = [
      'Butterflies', 'extraordinary', 'magnificent', 'kilometres', 'descendants',
      'scientists', 'following', 'understand', 'computer', 'available', 'tables',
      'making', 'question', 'lovely', 'movement', 'syllable', 'example', 'people',
      'fire', 'through',
    ];
    for (const word of words) {
      expect(splitSyllables(word).join(''), word).toBe(word);
    }
  });
});

describe('syllableBreakdown and isDifficultWord', () => {
  it('marks 3+ syllable words as difficult', () => {
    for (const word of ['butterflies', 'magnificent', 'extraordinary', 'every', 'scientists', 'understand']) {
      expect(isDifficultWord(word, rules), word).toBe(true);
      const result = syllableBreakdown(word, rules);
      expect(result?.difficult, word).toBe(true);
      expect(result?.syllables.length, word).toBeGreaterThanOrEqual(3);
    }
  });

  it('marks only long 2-syllable words (8+ letters) as difficult', () => {
    for (const word of ['thousands', 'kilometres', 'butterfly', 'millions', 'drinking', 'business', 'kindness']) {
      expect(isDifficultWord(word, rules), word).toBe(true);
    }
    for (const word of ['migrate', 'journey', 'fragile', 'nature', 'forests', 'flowers', 'wonders', 'tables', 'lovely']) {
      expect(isDifficultWord(word, rules), word).toBe(false);
    }
  });

  it('returns null for one-syllable words', () => {
    expect(syllableBreakdown('north', rules)).toBeNull();
    expect(syllableBreakdown('they', rules)).toBeNull();
    expect(isDifficultWord('north', rules)).toBe(false);
  });

  it('honours configurable thresholds', () => {
    expect(isDifficultWord('migrate', { minSyllables: 2, longTwoSyllableLetters: 8 })).toBe(true);
    expect(isDifficultWord('migrate', { minSyllables: 3, longTwoSyllableLetters: 7 })).toBe(true);
    expect(isDifficultWord('journey', { minSyllables: 3, longTwoSyllableLetters: 8 })).toBe(false);
  });

  it('returns syllables for simple words even when not difficult', () => {
    expect(syllableBreakdown('migrate', rules)).toEqual({
      syllables: ['mi', 'grate'],
      difficult: false,
    });
  });
});
