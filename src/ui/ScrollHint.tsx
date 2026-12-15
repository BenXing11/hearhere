import { useEffect, useRef, useState } from 'react';
import { SCROLL_HINT_DELAY_MS } from './config';
import './ScrollHint.css';

/**
 * The small "Scroll" nudge near the bottom of the viewport, a moment
 * after the paper reveal. It fades in with a gentle opacity pulse and
 * hides the moment the user scrolls. Static under reduced motion.
 */
export function ScrollHint({ show }: { show: boolean }) {
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!show) return;
    timer.current = window.setTimeout(() => setVisible(true), SCROLL_HINT_DELAY_MS);
    const hide = (): void => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      setVisible(false);
    };
    window.addEventListener('scroll', hide, { passive: true, once: true });
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      window.removeEventListener('scroll', hide);
    };
  }, [show]);

  if (!show || !visible) return null;

  return (
    <div className="scroll-hint" aria-hidden="true">
      {/*
        PROMPT 3 HOOK: the skip button mounts exactly here, right after
        this hint, with the same show/hide timing — see AGENTS.md
        "Continue sequence" before wiring it.
      */}
      Scroll
    </div>
  );
}
