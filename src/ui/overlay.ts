import { config } from '../core/config';
import { medianWordHeight } from '../core/pointing';
import type { PointingFrame, WordRecord } from '../core/types';

/**
 * Keeps the overlay canvas pixel-aligned with the live video at any
 * window size, including letterboxing: the frame div is sized to the
 * video's aspect ratio inside the stage, so video and canvas fill the
 * exact same rectangle. The canvas's intrinsic size is camera pixels, so
 * everything is drawn in camera-image coordinates — never mirrored, never
 * scaled by hand. Word boxes come from the store; fingertip, dwell and
 * hover styling come from pointing frames at video rate.
 */
export class VideoOverlay {
  private readonly stage: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private words: WordRecord[] = [];
  private debug = false;
  /** camera px -> on-screen CSS px */
  private scale = 1;
  private medianH = 0;
  private pointing: PointingFrame | null = null;
  private debugLine = '';
  /** Size of the content being fitted: the camera or the demo image. */
  private contentW = 0;
  private contentH = 0;
  private readonly observer: ResizeObserver;
  /** Canvas colours, read once from the design tokens (tokens.css). */
  private readonly palette: OverlayPalette;

  constructor(stage: HTMLElement, frame: HTMLElement, video: HTMLVideoElement, canvas: HTMLCanvasElement) {
    this.stage = stage;
    this.frame = frame;
    this.video = video;
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
    this.ctx = ctx;
    this.palette = readOverlayPalette();
    // Layout writes are deferred to the next frame: an observer must
    // never re-trigger inside its own notification cycle.
    this.observer = new ResizeObserver(() => requestAnimationFrame(() => this.sync()));
    this.observer.observe(this.stage);
  }

  /** Stop observing the stage — called when the controller detaches. */
  dispose(): void {
    this.observer.disconnect();
  }

  /** Re-read the video's delivered resolution and re-fit the frame. */
  syncFromVideo(): void {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw && vh) {
      this.contentW = vw;
      this.contentH = vh;
    }
    this.applyContentSize();
    this.sync();
  }

  /** Demo mode: fit to the bundled page image instead of the camera. */
  syncFromImage(w: number, h: number): void {
    if (w && h) {
      this.contentW = w;
      this.contentH = h;
    }
    this.applyContentSize();
    this.sync();
  }

  /** Follow the camera again after demo mode. */
  useVideo(): void {
    this.contentW = 0;
    this.contentH = 0;
    this.syncFromVideo();
  }

  /** Map camera-image pixels to CSS px inside the frame (for the card). */
  mapCameraToFrame(x: number, y: number): { x: number; y: number } {
    const canvasRect = this.canvas.getBoundingClientRect();
    const frameRect = this.frame.getBoundingClientRect();
    return {
      x: canvasRect.left - frameRect.left + (x / this.canvas.width) * canvasRect.width,
      y: canvasRect.top - frameRect.top + (y / this.canvas.height) * canvasRect.height,
    };
  }

  private applyContentSize(): void {
    if (
      this.contentW &&
      this.contentH &&
      (this.canvas.width !== this.contentW || this.canvas.height !== this.contentH)
    ) {
      this.canvas.width = this.contentW;
      this.canvas.height = this.contentH;
    }
  }

  /** New words or debug flag from the store. */
  render(words: WordRecord[], debug: boolean): void {
    this.words = words;
    this.debug = debug;
    this.medianH = medianWordHeight(words);
    this.draw();
  }

  /** Per-frame pointing data: fingertip dot, dwell ring, hover/commit. */
  renderPointing(frame: PointingFrame, debugLine: string): void {
    this.pointing = frame;
    this.debugLine = debugLine;
    this.draw();
  }

  /** Map a mouse position over the video to camera-image pixels. */
  mapClientToCamera(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * this.canvas.width,
      y: ((clientY - rect.top) / rect.height) * this.canvas.height,
    };
  }

  private sync(): void {
    const vw = this.contentW || this.video.videoWidth;
    const vh = this.contentH || this.video.videoHeight;
    const sw = this.stage.clientWidth;
    const sh = this.stage.clientHeight;
    if (!vw || !vh || !sw || !sh) {
      this.frame.style.width = '0px';
      this.frame.style.height = '0px';
      return;
    }
    const scale = Math.min(sw / vw, sh / vh);
    this.scale = scale;
    this.frame.style.width = `${vw * scale}px`;
    this.frame.style.height = `${vh * scale}px`;
    this.draw();
  }

  private draw(): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.ctx.clearRect(0, 0, w, h);
    if (!w || !h) return;
    const lineWidth = Math.max(1, config.overlay.strokeWidthPx / this.scale);
    const p = this.pointing;

    // Word boxes: thin outline, thicker on hover, filled once committed.
    for (let i = 0; i < this.words.length; i++) {
      const word = this.words[i];
      const box = word.box;
      if (p && p.committedIndex === i) {
        this.ctx.fillStyle = this.palette.committedFill;
        this.ctx.fillRect(box.x, box.y, box.w, box.h);
        this.ctx.lineWidth = lineWidth * 1.5;
        this.ctx.strokeStyle = this.palette.committedStroke;
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else if (p && p.activeIndex === i) {
        this.ctx.lineWidth = lineWidth * 2.5;
        this.ctx.strokeStyle = this.palette.hoverStroke;
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else {
        this.ctx.lineWidth = lineWidth;
        this.ctx.strokeStyle = this.palette.boxStroke;
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      }
      if (this.debug) this.drawLabel(word, lineWidth);
    }

    if (p && p.displayX !== null && p.displayY !== null) {
      this.drawFingertip(p, lineWidth);
    }
    if (this.debug && this.debugLine) this.drawDebugLine();
  }

  /** Fingertip dot, dwell-progress ring, and a debug crosshair. */
  private drawFingertip(p: PointingFrame, lineWidth: number): void {
    if (p.displayX === null || p.displayY === null) return;
    const fx = p.displayX;
    const fy = p.displayY;
    const r = Math.max(4 / this.scale, this.medianH * 0.18);
    this.ctx.beginPath();
    this.ctx.arc(fx, fy, r, 0, Math.PI * 2);
    this.ctx.fillStyle = this.palette.fingertipFill;
    this.ctx.fill();

    if (p.dwellProgress > 0) {
      const ringR = Math.max(this.medianH * config.overlay.dwellRingHeights, r * 2);
      this.ctx.beginPath();
      this.ctx.arc(fx, fy, ringR, -Math.PI / 2, -Math.PI / 2 + p.dwellProgress * Math.PI * 2);
      this.ctx.lineWidth = lineWidth * 2;
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      this.ctx.stroke();
    }

    if (this.debug) {
      const l = Math.max(this.medianH * 0.8, r * 2);
      this.ctx.lineWidth = lineWidth;
      this.ctx.strokeStyle = this.palette.fingertipStroke;
      this.ctx.beginPath();
      this.ctx.moveTo(fx - l, fy);
      this.ctx.lineTo(fx + l, fy);
      this.ctx.moveTo(fx, fy - l);
      this.ctx.lineTo(fx, fy + l);
      this.ctx.stroke();
    }
  }

  private drawLabel(word: WordRecord, lineWidth: number): void {
    const fontSize = Math.max(9, word.box.h * config.overlay.debugFontRatio);
    this.ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
    this.ctx.textBaseline = 'bottom';
    this.ctx.lineJoin = 'round';
    const label = `${word.text} ${Math.round(word.confidence)}`;
    // Above the box, unless that would fall off the top of the frame.
    const y =
      word.box.y - lineWidth > fontSize
        ? word.box.y - lineWidth
        : word.box.y + word.box.h + fontSize;
    this.ctx.lineWidth = Math.max(2, fontSize / 5);
    this.ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    this.ctx.strokeText(label, word.box.x, y);
    this.ctx.fillStyle = this.palette.labelFill;
    this.ctx.fillText(label, word.box.x, y);
  }

  private drawDebugLine(): void {
    const fontSize = Math.max(14, this.canvas.width / config.overlay.debugInfoFontDivisor);
    this.ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
    this.ctx.textBaseline = 'top';
    this.ctx.lineJoin = 'round';
    this.ctx.lineWidth = Math.max(2, fontSize / 5);
    this.ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    this.ctx.strokeText(this.debugLine, fontSize / 2, fontSize / 2);
    this.ctx.fillStyle = this.palette.labelFill;
    this.ctx.fillText(this.debugLine, fontSize / 2, fontSize / 2);
  }
}

/* Palette plumbing ---------------------------------------------------------------- */

/** The canvas colours the overlay needs, resolved from tokens.css. */
interface OverlayPalette {
  committedFill: string;
  committedStroke: string;
  hoverStroke: string;
  boxStroke: string;
  labelFill: string;
  fingertipFill: string;
  fingertipStroke: string;
}

/** '#aabbcc' -> [r, g, b]; falls back to the accent on anything else. */
function hexToRgb(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return [255, 181, 71];
  const h = match[1].length === 3 ? match[1].replace(/./g, (d) => d + d) : match[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Lighten a token colour toward white — hover strokes read brighter. */
function mixToWhite(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const mix = (c: number): number => Math.round(c + (255 - c) * amount);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

function tokenValue(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** One-time read; the tokens are static while the page lives. */
function readOverlayPalette(): OverlayPalette {
  const accent = tokenValue('--accent', '#ffb547');
  const highlight = tokenValue('--highlight', accent);
  const fingertip = tokenValue('--fingertip', '#7dd3e8');
  return {
    committedFill: rgba(accent, 0.55),
    committedStroke: rgba(accent, 1),
    hoverStroke: mixToWhite(accent, 0.35),
    boxStroke: rgba(accent, 0.95),
    labelFill: highlight,
    fingertipFill: rgba(fingertip, 0.9),
    fingertipStroke: rgba(fingertip, 0.9),
  };
}
