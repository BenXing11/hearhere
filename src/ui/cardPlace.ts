import type { CSSProperties } from 'react';

/**
 * Pure card geometry and model. The controller computes where the card
 * may sit (never covering the word or its line); ExplainCard turns
 * that into inline styles. No DOM, no React beyond the style type.
 */

export type CardPhase = 'loading' | 'ok' | 'timeout' | 'offline' | 'server';

export interface CardModel {
  phase: CardPhase;
  word: string;
  languageLabel: string;
  /** Explanation text for 'ok'. */
  text: string;
  /** Syllable split for difficult words, in reading order; empty otherwise. */
  syllables: string[];
  /** Detail code for 'server' (e.g. 'not-configured', 'rate-limited'). */
  code: string;
  /** Whether the explanation was also spoken aloud. */
  spoken: boolean;
}

/** Where the word's line is, in frame-relative CSS px. */
export interface CardPlace {
  frameW: number;
  frameH: number;
  lineTop: number;
  lineBottom: number;
  lineLeft: number;
}

const GAP = 10;
/**
 * Rough card height for the above/below placement decision. Explanations
 * wrap inside the card now, so a long one runs several lines (a 7-line
 * answer measures ~210 px); reserving too little clips it at the frame's
 * bottom edge.
 */
const EST_HEIGHT = 280;

/**
 * Inline styles placing the card: below the word's line when there is
 * room, otherwise anchored by its bottom just above the line; clamped
 * inside the frame horizontally.
 */
export function cardStyle(place: CardPlace): CSSProperties {
  const width = Math.min(380, Math.max(200, place.frameW - 2 * GAP));
  const left = Math.min(Math.max(GAP, place.lineLeft), Math.max(GAP, place.frameW - width - GAP));
  if (place.lineBottom + GAP + EST_HEIGHT <= place.frameH) {
    return {
      width: `${width}px`,
      left: `${left}px`,
      top: `${place.lineBottom + GAP}px`,
    };
  }
  return {
    width: `${width}px`,
    left: `${left}px`,
    top: `${Math.max(GAP, place.lineTop - GAP)}px`,
    transform: 'translateY(-100%)',
  };
}
