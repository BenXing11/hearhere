import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import paperSheet from './assets/paper-sheet.jpg';
import {
  PAPER_FALL_MS,
  PAPER_MIN_HOLD_MS,
  WELCOME_HOLD_DISTANCE,
  WELCOME_SCROLL_DISTANCE,
} from './config';
import './PaperTransition.css';

// three.js ships only inside this chunk — none of it loads with the page.
// The warm-up below fetches it just before the paper can appear.
const PaperCrumple = lazy(() => import('./bits/PaperCrumple'));

/**
 * The Continue moment: after the welcome's expansion finishes, a paper
 * sheet (React Bits PaperCrumple) takes over the viewport. Hold the
 * paper and it crumples; release and it falls away, revealing #why.
 *
 * The component itself only knows press-hold-release — it has no
 * external trigger and no "fall away" behaviour — so this wrapper owns
 * the choreography around it: when to mount (scroll position), the
 * minimum hold for quick taps, the jump to #why while covered, the
 * fall (a plain wrapper transition), the scroll lock, and the failsafe
 * (any component error → plain smooth scroll). The crumple itself is
 * entirely the component's.
 *
 * Reduced motion: the overlay never mounts — the welcome's plain
 * Continue button remains and scrolls straight to #why.
 */

type Phase = 'off' | 'ready' | 'holding' | 'settling' | 'falling';

export interface PaperTransitionProps {
  /** True while the paper is on screen (hides the welcome's button). */
  onActiveChange: (active: boolean) => void;
  /** Fired once the reveal completes — schedules the scroll hint. */
  onReveal: () => void;
}

export function PaperTransition({ onActiveChange, onReveal }: PaperTransitionProps) {
  const [phase, setPhase] = useState<Phase>('off');
  const [paperColor, setPaperColor] = useState('#f4efe6');
  const phaseRef = useRef<Phase>('off');
  const pressAt = useRef(0);
  const escapeRef = useRef(false);
  const timers = useRef<number[]>([]);

  const setPhaseBoth = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
    onActiveChange(next !== 'off');
  };

  const later = (fn: () => void, ms: number): void => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const clearTimers = (): void => {
    for (const t of timers.current.splice(0)) clearTimeout(t);
  };

  const lockScroll = (locked: boolean): void => {
    document.documentElement.style.overflow = locked ? 'hidden' : '';
  };

  const setPageInert = (inert: boolean): void => {
    const main = document.querySelector('.page-main');
    if (!main) return;
    if (inert) main.setAttribute('inert', '');
    else main.removeAttribute('inert');
  };

  /** Instant jump to the top of #why — done while covered, so the fall
   *  reveals the section already in place. */
  const jumpToWhy = (): void => {
    document.getElementById('why')?.scrollIntoView({ behavior: 'auto', block: 'start' });
  };

  const finishSequence = (): void => {
    setPhaseBoth('off');
    lockScroll(false);
    setPageInert(false);
    onReveal();
  };

  const cancelOverlay = (): void => {
    // The user declined the paper (Escape, watchdog, scroll-past).
    clearTimers();
    lockScroll(false);
    setPageInert(false);
    setPhaseBoth('off');
  };

  const skipToWhy = (): void => {
    // The failsafe path: leave the paper behind, go straight to #why.
    cancelOverlay();
    document.getElementById('why')?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
    onReveal();
  };

  const beginFall = (): void => {
    if (phaseRef.current === 'falling') return;
    jumpToWhy();
    setPhaseBoth('falling');
    // The paper must never stay on screen, whatever happens next.
    later(finishSequence, PAPER_FALL_MS + 250);
  };

  /** PaperCrumple state → our sequence. */
  const handleState = (state: string): void => {
    if (state === 'holding') {
      pressAt.current = performance.now();
      escapeRef.current = false;
      lockScroll(true);
      setPhaseBoth('holding');
      return;
    }
    if (phaseRef.current !== 'holding') return;
    // 'crumpled' (release with stay) or 'flat' (a very quick tap).
    const held = performance.now() - pressAt.current;
    if (escapeRef.current) {
      cancelOverlay();
      return;
    }
    setPhaseBoth('settling');
    later(beginFall, Math.max(0, PAPER_MIN_HOLD_MS - held));
  };

  const handleError = (): void => {
    // Component failed (WebGL, load): the paper must never appear stuck.
    cancelOverlay();
    skipToWhy();
  };

  /** Is the viewport inside the paper window (expansion done, welcome
   *  stage still on screen)? */
  const inWindow = (): boolean => {
    const track = document.querySelector<HTMLElement>('#welcome .scroll-expand__track');
    const stage = document.querySelector<HTMLElement>('#welcome .scroll-expand__stage');
    if (!track || !stage) return false;
    const vh = window.innerHeight;
    const trackBottom = track.getBoundingClientRect().bottom;
    // Expansion is complete once only the hold phase (plus a little
    // lead-in) remains below the viewport.
    const remaining = trackBottom - vh;
    const holdPx = vh * WELCOME_HOLD_DISTANCE;
    const leadPx = vh * (WELCOME_SCROLL_DISTANCE - WELCOME_SCROLL_DISTANCE * 0.94);
    if (remaining > holdPx + leadPx) return false;
    return stage.getBoundingClientRect().bottom > vh * 0.35;
  };

  /** Warm the three.js chunk before the paper can appear. */
  const warm = useRef(false);
  const warmChunk = (): void => {
    if (warm.current) return;
    warm.current = true;
    void import('./bits/PaperCrumple');
  };

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;

    const onScroll = (): void => {
      const track = document.querySelector<HTMLElement>('#welcome .scroll-expand__track');
      const vh = window.innerHeight;
      if (track) {
        const holdPx = vh * WELCOME_HOLD_DISTANCE;
        const remaining = track.getBoundingClientRect().bottom - vh;
        // Continue is coming into view: fetch the chunk now, not later.
        if (remaining <= holdPx + vh * 0.35) warmChunk();
      }
      const current = phaseRef.current;
      if (current === 'off') {
        if (inWindow()) setPhaseBoth('ready');
      } else if (current === 'ready' && !inWindow()) {
        cancelOverlay();
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // Warm on the welcome button's hover/focus too (keyboard users).
    const onOver = (e: Event): void => {
      if (e.target instanceof HTMLElement && e.target.closest('#welcome-continue')) warmChunk();
    };
    document.addEventListener('pointerover', onOver, { passive: true });
    document.addEventListener('focusin', onOver, true);

    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || phaseRef.current === 'off' || phaseRef.current === 'falling') return;
      escapeRef.current = true;
      cancelOverlay();
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('focusin', onOver, true);
      window.removeEventListener('keydown', onKey);
      clearTimers();
      lockScroll(false);
      setPageInert(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the overlay is up, the page beneath is inert (no focus trap,
  // no tabbing into hidden controls); the paper and its Continue are
  // the only focusable things.
  useEffect(() => {
    setPageInert(phase !== 'off');
    return () => setPageInert(false);
  }, [phase]);

  // The paper must never stay stuck: a hard watchdog on 'ready'.
  useEffect(() => {
    if (phase !== 'ready') return;
    const t = window.setTimeout(() => {
      if (phaseRef.current === 'ready') cancelOverlay();
    }, 20000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    setPaperColor(css.getPropertyValue('--paper').trim() || '#f4efe6');
  }, []);

  if (phase === 'off') return null;

  return (
    <div
      className={`paper-transition ${phase === 'falling' ? 'paper-transition--falling' : ''}`}
      role="dialog"
      aria-label="Continue — press and hold the paper"
    >
      <div className="paper-transition__backdrop" />
      <div className="paper-transition__sheet">
        <Suspense fallback={null}>
          <PaperCrumple
            src={paperSheet}
            alt="Paper sheet — press and hold to continue"
            width={560}
            height={700}
            releaseBehavior="stay"
            crumpleAmount={0.9}
            crumpleDuration={0.55}
            releaseDuration={0.35}
            foldCount={7}
            foldSharpness={0.6}
            wrinkleDepth={0.7}
            paperColor={paperColor}
            draggable={false}
            shadow={true}
            shadowOpacity={0.16}
            lightIntensity={1.6}
            detail={56}
            seed={11}
            onStateChange={handleState}
            onError={handleError}
          />
        </Suspense>
      </div>
      <div className="paper-transition__foot">
        <button type="button" className="paper-transition__continue" onClick={skipToWhy}>
          Continue
        </button>
      </div>
      <span className="paper-transition__sr" role="status">
        {phase === 'ready' ? 'Press and hold the paper to continue.' : ''}
      </span>
    </div>
  );
}
