import { useSyncExternalStore } from 'react';
import { cardStyle, type CardModel } from './cardPlace';
import { controller } from './controller';
import './ExplainCard.css';

/**
 * The definition/translation card. Event-driven, not per-frame: the
 * controller publishes what to show and where; this renders it.
 * Pointer events pass through so pointing keeps working underneath.
 */
export function ExplainCard() {
  const view = useSyncExternalStore(controller.subscribeCard, controller.getCard);
  if (!view) return null;
  const { model, place } = view;
  return (
    <div
      className="explainCard"
      style={cardStyle(place)}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-busy={model.phase === 'loading'}
    >
      <div className="cardHead">
        {model.word} · {model.languageLabel}
      </div>
      {model.syllables.length >= 2 ? (
        <div className="cardSyllables">
          <span className="cardSyllablesLabel" aria-hidden="true">
            Syllables
          </span>
          <span className="cardSyllablesRow" aria-hidden="true">
            {model.syllables.map((part, i) => (
              <span key={i}>
                {i > 0 ? <span className="cardSyllableDot">·</span> : null}
                <span className="cardSyllable">{part}</span>
              </span>
            ))}
          </span>
          <span className="cardSyllableSr">Syllables: {model.syllables.join(', ')}</span>
        </div>
      ) : null}
      <div className="cardText">{cardText(model)}</div>
      {model.phase === 'ok' && !model.spoken ? (
        <div className="cardNote">No voice for this language — shown as text only.</div>
      ) : null}
    </div>
  );
}

function cardText(model: CardModel): string {
  switch (model.phase) {
    case 'loading':
      return 'Looking it up…';
    case 'ok':
      return model.text;
    case 'timeout':
      return 'The lookup took too long. Lift your finger and rest on the word again.';
    case 'offline':
      return 'Needs connection — reading words aloud still works.';
    case 'server':
      if (model.code === 'not-configured') {
        return 'Explanations are not set up on this server. Reading words aloud still works.';
      }
      if (model.code === 'rate-limited') {
        return 'Too many lookups in a minute — try again shortly.';
      }
      return 'The lookup service had a problem. Try again.';
  }
}
