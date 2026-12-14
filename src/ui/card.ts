/**
 * The explanation card: a DOM element positioned over the frame next
 * to the pointed word's line. It renders state, never owns it —
 * main.ts decides what to show and where. Pointer events pass through
 * so pointing keeps working underneath it, and it is placed below or
 * above the word's line so it never covers the text being read.
 */

export type CardPhase = 'loading' | 'ok' | 'timeout' | 'offline' | 'server';

export interface CardModel {
  phase: CardPhase;
  word: string;
  languageLabel: string;
  /** Explanation text for 'ok'. */
  text: string;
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
/** Rough card height, only for the above/below placement decision. */
const EST_HEIGHT = 170;

export class ExplainCard {
  private readonly el: HTMLElement;

  constructor(frame: HTMLElement) {
    const el = document.createElement('div');
    el.className = 'explainCard';
    el.hidden = true;
    frame.appendChild(el);
    this.el = el;
  }

  show(model: CardModel, place: CardPlace): void {
    this.el.replaceChildren(...buildContent(model));
    this.el.hidden = false;
    this.position(place);
  }

  hide(): void {
    this.el.hidden = true;
  }

  private position(place: CardPlace): void {
    const width = Math.min(380, Math.max(200, place.frameW - 2 * GAP));
    this.el.style.width = `${width}px`;
    const left = Math.min(Math.max(GAP, place.lineLeft), Math.max(GAP, place.frameW - width - GAP));
    this.el.style.left = `${left}px`;
    if (place.lineBottom + GAP + EST_HEIGHT <= place.frameH) {
      // Room below the line: anchor the card's top just under it.
      this.el.style.top = `${place.lineBottom + GAP}px`;
      this.el.style.transform = '';
    } else {
      // No room below: anchor the card's bottom just above the line.
      this.el.style.top = `${Math.max(GAP, place.lineTop - GAP)}px`;
      this.el.style.transform = 'translateY(-100%)';
    }
  }
}

function buildContent(model: CardModel): HTMLElement[] {
  const head = div('cardHead', `${model.word} · ${model.languageLabel}`);
  switch (model.phase) {
    case 'loading':
      return [head, div('cardText', 'Looking it up…')];
    case 'ok': {
      const parts = [head, div('cardText', model.text)];
      if (!model.spoken) {
        parts.push(div('cardNote', 'No voice for this language — shown as text only.'));
      }
      return parts;
    }
    case 'timeout':
      return [head, div('cardText', 'The lookup took too long. Lift your finger and rest on the word again.')];
    case 'offline':
      return [head, div('cardText', 'Needs connection — reading words aloud still works.')];
    case 'server':
      if (model.code === 'not-configured') {
        return [head, div('cardText', 'Explanations are not set up on this server. Reading words aloud still works.')];
      }
      if (model.code === 'rate-limited') {
        return [head, div('cardText', 'Too many lookups in a minute — try again shortly.')];
      }
      return [head, div('cardText', 'The lookup service had a problem. Try again.')];
  }
}

function div(cls: string, text: string): HTMLElement {
  const el = document.createElement('div');
  el.className = cls;
  el.textContent = text; // word and answer come from OCR/model: text only, never HTML
  return el;
}
