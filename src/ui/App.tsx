import { useEffect, useRef, useState } from 'react';
import { controller } from './controller';
import { Controls } from './Controls';
import { DebugPanel } from './DebugPanel';
import { DotGridBackground } from './DotGridBackground';
import { ErrorBanner } from './ErrorBanner';
import { PaperTransition } from './PaperTransition';
import { ScrollHint } from './ScrollHint';
import { Stage } from './Stage';
import { Welcome } from './Welcome';
import { Why } from './Why';
import './App.css';

/**
 * The shell. Layout only — every panel subscribes to the stores it
 * needs, and all app logic lives in the controller. The stage's DOM
 * handles are lent to the controller once, on mount.
 */
export function App() {
  const [paperActive, setPaperActive] = useState(false);
  const [whyRevealed, setWhyRevealed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const demoPage = useRef<HTMLImageElement>(null);
  const overlayCanvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const v = video.current;
    const d = demoPage.current;
    const c = overlayCanvas.current;
    const s = stage.current;
    const f = frame.current;
    if (!v || !d || !c || !s || !f) return;
    return controller.attach({ video: v, demoPage: d, overlayCanvas: c, stage: s, frame: f });
  }, []);

  return (
    <>
      <DotGridBackground />
      <main className="page-main">
        <Welcome continueHidden={paperActive} />
        <Why />
        {/* Prompt 3 fills this section: the demo-setup list and the skip
            button. The id and stub stay ready for it. */}
        <section id="demo-setup" className="stub-demo-setup" aria-label="Demo setup" />
        <section id="try-out" className="try-out">
          <header className="topbar">
            <h2 className="topbar__title">Try it out</h2>
            <span className="tag">point &middot; speak &middot; understand</span>
          </header>
          <Controls />
          <ErrorBanner />
          <Stage
            videoRef={video}
            demoRef={demoPage}
            canvasRef={overlayCanvas}
            stageRef={stage}
            frameRef={frame}
          />
          <DebugPanel />
        </section>
      </main>
      <PaperTransition
        onActiveChange={setPaperActive}
        onReveal={() => {
          setWhyRevealed(true);
        }}
      />
      <ScrollHint show={whyRevealed} />
    </>
  );
}
