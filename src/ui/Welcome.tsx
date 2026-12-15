import { useEffect, useState } from 'react';
import placeholder from './assets/setup-placeholder.jpg';
import ScrollExpand from './bits/ScrollExpand';
import './Welcome.css';

/**
 * The page's first screen: the React Bits ScrollExpand — a centered,
 * rounded image that grows to full bleed as the page scrolls (sticky
 * stage, native window scroll; no wheel or touch interception). The
 * welcome copy rides the component's title slot and fades gently as
 * the frame expands; the Continue button arrives with the overlay at
 * the end. Under prefers-reduced-motion the component renders the
 * final expanded state with no animation, and CSS pins the copy
 * visible (the component's inline styles assume the animated path).
 *
 * When the expansion finishes, the PaperTransition takes over as the
 * Continue moment; the button here hides for that stretch and comes
 * back for the failsafe and reduced-motion paths.
 */
export function Welcome({ continueHidden = false }: { continueHidden?: boolean }) {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const onContinue = () => {
    // Prompt 2 replaces this with the paper-crumple reveal; for now it
    // simply moves the page on to the next section.
    const next = document.getElementById('why') ?? document.getElementById('try-out');
    next?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <section id="welcome" className="welcome">
      <ScrollExpand
        src={placeholder}
        alt="Phone on a stand pointing at a printed page, with a finger on a word"
        useWindowScroll={true}
        enabled={!reduced}
        scrollDistance={reduced ? 0 : 1.15}
        holdDistance={reduced ? 0 : 0.3}
        startWidth={38}
        startHeight={56}
        startRadius={24}
        endRadius={0}
        mediaZoom={1.15}
        overlayScrim={0.5}
        scrollHint={reduced ? '' : 'Scroll'}
        title={
          <span className="welcome__copy">
            <h1 className="welcome__heading">HearHere</h1>
            <p className="welcome__line">
              Point at a word on a printed page, and hear it read aloud.
            </p>
          </span>
        }
      >
        {continueHidden ? null : (
          <button id="welcome-continue" type="button" className="btn-continue" onClick={onContinue}>
            Continue
          </button>
        )}
      </ScrollExpand>
    </section>
  );
}
