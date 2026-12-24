/**
 * English syllable splitting for the explanation card. Pure and local: no
 * network, no model, deterministic. A rule-based splitter handles the bulk
 * of words, with a small exception table for common words whose spelling
 * patterns mislead the rules. Splits preserve the original casing and drop
 * only surrounding punctuation.
 */

export interface SyllableRules {
  /** Words with at least this many syllables always get a breakdown. */
  minSyllables: number;
  /** Two-syllable words at least this many letters long also qualify. */
  longTwoSyllableLetters: number;
}

export interface SyllableBreakdown {
  syllables: string[];
  difficult: boolean;
}

/** Onsets that stay together after a vowel when splitting a consonant cluster. */
const ONSETS_2 = new Set([
  'bl', 'br', 'ch', 'cl', 'cr', 'dr', 'dw', 'fl', 'fr', 'gl', 'gr',
  'ph', 'pl', 'pr', 'qu', 'sc', 'sh', 'sk', 'sl', 'sm', 'sn', 'sp', 'st',
  'sw', 'th', 'tr', 'tw', 'wh',
]);
const ONSETS_3 = new Set([
  'chr', 'phr', 'sch', 'scr', 'shr', 'spl', 'spr', 'squ', 'str', 'thr',
]);

/** Suffixes that begin with a consonant after a silent e (hope + ful). */
const SILENT_E_SUFFIXES = ['ful', 'ly', 'ment', 'less', 'ness', 'some', 'ty'];

/** Common words whose spelling patterns need a hand-written split. */
const EXCEPTIONS: Record<string, string[]> = {
  animal: ['an', 'i', 'mal'],
  animals: ['an', 'i', 'mals'],
  another: ['an', 'oth', 'er'],
  area: ['a', 're', 'a'],
  available: ['a', 'vail', 'a', 'ble'],
  beautiful: ['beau', 'ti', 'ful'],
  business: ['busi', 'ness'],
  dangerous: ['dan', 'ger', 'ous'],
  different: ['dif', 'fer', 'ent'],
  elephant: ['el', 'e', 'phant'],
  element: ['el', 'e', 'ment'],
  every: ['ev', 'er', 'y'],
  everybody: ['ev', 'er', 'y', 'bod', 'y'],
  everyone: ['ev', 'er', 'y', 'one'],
  everything: ['ev', 'er', 'y', 'thing'],
  extraordinary: ['ex', 'traor', 'di', 'nar', 'y'],
  family: ['fam', 'i', 'ly'],
  favourite: ['fa', 'vour', 'ite'],
  favorite: ['fa', 'vor', 'ite'],
  finally: ['fi', 'nal', 'ly'],
  fragile: ['frag', 'ile'],
  hospital: ['hos', 'pi', 'tal'],
  idea: ['i', 'de', 'a'],
  interesting: ['in', 'ter', 'est', 'ing'],
  journey: ['jour', 'ney'],
  kindness: ['kind', 'ness'],
  magnificent: ['mag', 'nif', 'i', 'cent'],
  migrate: ['mi', 'grate'],
  nature: ['na', 'ture'],
  people: ['peo', 'ple'],
  quiet: ['qui', 'et'],
  quietly: ['qui', 'et', 'ly'],
  radio: ['ra', 'di', 'o'],
  react: ['re', 'act'],
  science: ['sci', 'ence'],
  scientific: ['sci', 'en', 'tif', 'ic'],
  scientist: ['sci', 'en', 'tist'],
  scientists: ['sci', 'en', 'tists'],
  special: ['spe', 'cial'],
  together: ['to', 'geth', 'er'],
  usually: ['u', 'su', 'al', 'ly'],
  video: ['vid', 'e', 'o'],
  create: ['cre', 'ate'],
  giant: ['gi', 'ant'],
  lion: ['li', 'on'],
};

function isAeiou(ch: string): boolean {
  return ch === 'a' || ch === 'e' || ch === 'i' || ch === 'o' || ch === 'u';
}

/** Slice `core` using lowercase syllable lengths; null if they do not match. */
function sliceParts(core: string, parts: string[]): string[] | null {
  if (parts.join('') !== core.toLowerCase()) return null;
  const out: string[] = [];
  let pos = 0;
  for (const part of parts) {
    out.push(core.slice(pos, pos + part.length));
    pos += part.length;
  }
  return out.length > 1 ? out : null;
}

/** Letters only, for the difficulty length check. */
function letterCount(word: string): number {
  let count = 0;
  for (const ch of word) {
    if (/\p{L}/u.test(ch)) count += 1;
  }
  return count;
}

/**
 * Split one English word into syllables, preserving the word's casing and
 * stripping surrounding punctuation. Words containing internal punctuation
 * (apostrophes, hyphens) or no letters are returned as a single part.
 */
export function splitSyllables(rawWord: string): string[] {
  const raw = rawWord.trim();
  if (!raw) return [];
  const core = raw.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  if (!core) return [];
  if (!/^\p{L}+$/u.test(core)) return [core];

  const lower = core.toLowerCase();
  if (lower.length !== core.length) return [core];
  const n = lower.length;
  if (n <= 2) return [core];

  const exception = EXCEPTIONS[lower];
  if (exception) {
    const parts = sliceParts(core, exception);
    if (parts) return parts;
  }

  const vowels: boolean[] = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const ch = lower[i];
    if (isAeiou(ch)) vowels[i] = true;
    else if (ch === 'y') {
      // y is a vowel at the end or before a consonant, a consonant before a
      // vowel (yellow, beyond) or at the start of a word.
      vowels[i] = i > 0 && !(i + 1 < n && isAeiou(lower[i + 1]));
    }
  }

  let suffixBoundary: number | null = null;
  let leStart: number | null = null;
  let reStart: number | null = null;
  const silentE: boolean[] = new Array(n).fill(false);

  // Consonant + le, optionally followed by s or d (table, tables, settled).
  const endsLe = n >= 4 && lower[n - 2] === 'l' && lower[n - 1] === 'e';
  const endsLes = n >= 5 && lower[n - 3] === 'l' && lower[n - 2] === 'e' && lower[n - 1] === 's';
  const endsLed = n >= 5 && lower[n - 3] === 'l' && lower[n - 2] === 'e' && lower[n - 1] === 'd';
  if (endsLe && !vowels[n - 3]) {
    leStart = n - 3;
  } else if (endsLes && !vowels[n - 4] && lower[n - 4] !== 'l') {
    leStart = n - 4;
  } else if (endsLed && !vowels[n - 4] && lower[n - 4] !== 'l') {
    leStart = n - 4;
  }

  // Consonant + re, and its plural (metre, metres, centre, centres): the
  // final syllable is a syllabic -re rather than a silent e.
  if (leStart === null) {
    const endsRe = n >= 4 && lower[n - 2] === 'r' && lower[n - 1] === 'e';
    const endsRes =
      n >= 5 && lower[n - 3] === 'r' && lower[n - 2] === 'e' && lower[n - 1] === 's';
    if (endsRe && !vowels[n - 3]) reStart = n - 3;
    else if (endsRes && !vowels[n - 4] && lower[n - 4] !== 'r') reStart = n - 4;
  }

  // Silent final e (migrate, nature), but not vowel teams (free, blue).
  if (leStart === null && reStart === null && vowels[n - 1] && lower[n - 1] === 'e') {
    if (!vowels[n - 2]) vowels[n - 1] = false;
  }

  // -ing is its own syllable when a vowel precedes it (making, drinking,
  // following, playing, trying). Break a y + i vowel pair before the i.
  if (n >= 5 && lower[n - 3] === 'i' && lower[n - 2] === 'n' && lower[n - 1] === 'g') {
    const ingStart = n - 3;
    if (n >= 6 && lower[n - 4] === 'y') vowels[n - 4] = true;
    let vowelBefore = false;
    for (let i = 0; i < ingStart; i++) {
      if (vowels[i]) {
        vowelBefore = true;
        break;
      }
    }
    if (vowelBefore) suffixBoundary = ingStart;
  }

  // Past-tense -ed: syllabic after t/d (wanted, needed); silent otherwise
  // (played, walked, agreed, raised).
  if (leStart === null && n >= 4 && lower[n - 1] === 'd' && lower[n - 2] === 'e' && vowels[n - 2]) {
    const eIdx = n - 2;
    const before = lower[n - 3];
    if (before === 't' || before === 'd') {
      let vowelBefore = false;
      for (let i = 0; i < eIdx; i++) {
        if (vowels[i]) {
          vowelBefore = true;
          break;
        }
      }
      if (vowelBefore) suffixBoundary = eIdx;
    } else {
      vowels[eIdx] = false;
    }
  }

  // Plural/third-person -es: syllabic after a sibilant (boxes, horses,
  // classes, changes); otherwise the e is silent (makes, names, flies).
  if (
    leStart === null &&
    reStart === null &&
    n >= 4 &&
    lower[n - 1] === 's' &&
    lower[n - 2] === 'e' &&
    vowels[n - 2]
  ) {
    const before = lower[n - 3];
    const prev2 = lower[n - 4];
    const sibilant =
      before === 's' ||
      before === 'x' ||
      before === 'z' ||
      before === 'c' ||
      before === 'g' ||
      (before === 'h' && (prev2 === 'c' || prev2 === 's'));
    if (!sibilant) vowels[n - 2] = false;
  }

  // Silent e before a consonant-initial suffix (hope + ful, love + ly,
  // move + ment). The e stays attached to the preceding syllable.
  for (let i = 1; i < n - 1; i++) {
    if (lower[i] !== 'e' || !vowels[i] || vowels[i - 1]) continue;
    let hasVowelBefore = false;
    for (let j = 0; j < i - 1; j++) {
      if (vowels[j]) {
        hasVowelBefore = true;
        break;
      }
    }
    if (!hasVowelBefore) continue;
    for (const suffix of SILENT_E_SUFFIXES) {
      if (!lower.startsWith(suffix, i + 1)) continue;
      // Avoid "element": the letters "ment" are not a suffix there.
      if (suffix === 'ment' && i < 3) continue;
      vowels[i] = false;
      silentE[i] = true;
      break;
    }
  }

  // Collect vowel nuclei, breaking between y and i in -ying words.
  const nuclei: { start: number; end: number }[] = [];
  let i = 0;
  while (i < n) {
    if (!vowels[i]) {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    while (i < n && vowels[i] && i !== suffixBoundary) i += 1;
    nuclei.push({ start, end: i });
  }
  if (nuclei.length <= 1) return [core];

  const cuts: number[] = [];
  for (let k = 0; k < nuclei.length - 1; k++) {
    const a = nuclei[k].end;
    const b = nuclei[k + 1].start;
    let cut = a;

    if (suffixBoundary !== null && b === suffixBoundary) {
      cut = b;
    } else if (leStart !== null && k === nuclei.length - 2 && b > leStart) {
      cut = Math.max(a, leStart);
    } else if (reStart !== null && k === nuclei.length - 2 && b > reStart) {
      cut = Math.max(a, reStart);
    } else {
      const cluster = lower.slice(a, b);
      const m = cluster.length;
      if (m === 0) {
        cut = a;
      } else if (m === 1) {
        // x closes the preceding syllable (box-es, Mex-i-co); other single
        // consonants move to the next syllable (mi-grate, na-ture).
        cut = cluster === 'x' ? b : a;
      } else if (cluster === 'ck' || cluster === 'ng') {
        // ck never starts a syllable; ng stays back here (sing-ing gets its
        // boundary from the -ing rule above).
        cut = b;
      } else {
        // A silent e inside the cluster stays with the preceding syllable.
        let silentAt = -1;
        for (let s = a; s < b; s++) {
          if (silentE[s]) {
            silentAt = s;
            break;
          }
        }
        if (silentAt >= 0) {
          cut = silentAt + 1;
        } else if (cluster === 'st' && lower.slice(b).startsWith('ion')) {
          // question, suggestion: s closes the syllable, tion starts the next.
          cut = b - 1;
        } else {
          // Keep the longest valid onset (up to three letters) together as
          // the start of the next syllable; otherwise split after the first
          // consonant (butterflies -> ter + flies, un-der-stand).
          let onset = 0;
          if (m >= 3 && ONSETS_3.has(cluster.slice(-3))) onset = 3;
          else if (m >= 2 && ONSETS_2.has(cluster.slice(-2))) onset = 2;
          cut = onset > 0 ? b - onset : a + 1;
        }
      }
    }
    cuts.push(cut);
  }

  const parts: string[] = [];
  let from = 0;
  for (const cut of cuts) {
    if (cut <= from) return [core];
    parts.push(core.slice(from, cut));
    from = cut;
  }
  parts.push(core.slice(from));
  if (parts.some((part) => part.length === 0) || parts.join('') !== core) return [core];
  return parts;
}

/** Syllables plus whether the word counts as difficult for a breakdown. */
export function syllableBreakdown(
  rawWord: string,
  rules: SyllableRules,
): SyllableBreakdown | null {
  const syllables = splitSyllables(rawWord);
  if (syllables.length < 2) return null;
  const letters = letterCount(rawWord);
  const difficult =
    syllables.length >= rules.minSyllables ||
    (syllables.length === 2 && letters >= rules.longTwoSyllableLetters);
  return { syllables, difficult };
}

/** Whether a word should show a syllable breakdown under `rules`. */
export function isDifficultWord(rawWord: string, rules: SyllableRules): boolean {
  return syllableBreakdown(rawWord, rules)?.difficult ?? false;
}
