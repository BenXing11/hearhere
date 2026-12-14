import { memo, useSyncExternalStore, type RefObject } from 'react';
import { store } from './controller';
import { ExplainCard } from './ExplainCard';
import './Stage.css';

interface StageProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  demoRef: RefObject<HTMLImageElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  frameRef: RefObject<HTMLDivElement | null>;
}

/**
 * The stage: live video, demo image and the overlay canvas. These
 * elements mount once and are never re-created — the controller draws
 * on the canvas at frame rate and toggles `hidden` on input switches.
 * Memoized with stable ref props, so it re-renders only when the demo
 * flag flips, and even then just toggles attributes on the same nodes.
 */
export const Stage = memo(function Stage({
  videoRef,
  demoRef,
  canvasRef,
  stageRef,
  frameRef,
}: StageProps) {
  const demo = useSyncExternalStore(store.subscribe, () => store.get().demo);
  return (
    <div id="stage" className="stage" ref={stageRef}>
      <div id="frame" className="frame" ref={frameRef}>
        <video id="video" autoPlay muted playsInline ref={videoRef} hidden={demo} />
        <img
          id="demoPage"
          alt="Demo page"
          draggable={false}
          ref={demoRef}
          hidden={!demo}
        />
        <canvas id="overlay" ref={canvasRef} />
        <ExplainCard />
      </div>
    </div>
  );
});
