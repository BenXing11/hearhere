import { config } from '../core/config';
import { medianWordHeight } from '../core/pointing';
import type { PointingFrame, WordRecord } from '../core/types';

/**
 * Keeps the overlay canvas pixel-aligned with the live video (cover-fitted in
 * the 16:9 frame) or the demo page image (contain-fitted) at any window size:
 * the canvas keeps the content's pixel dimensions and is positioned/scaled
 * over the frame exactly as the video/image is fitted. Everything is drawn in
 * camera-image pixels — never mirrored, never scaled by hand. Word boxes come
 * from the store; fingertip, dwell and hover styling come from pointing frames
 * at video rate.
 */
export class VideoOverlay {
  private readonly frame: HTMLElement;
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private words: WordRecord[] = [];
  /** Demo mode shows every word box; camera/prototype mode only the active one. */
  private allBoxes = true;
  /** Camera px -> on-screen CSS px */
  private scale = 1;
  private medianH = 0;
  private pointing: PointingFrame | null = null;
  /** Swept line being read aloud: its line id and the word being spoken. */
  private lineRead: { lineId: number; index: number | null } | null = null;
  /** Size of the content being fitted: the camera or the demo image. */
  private contentW = 0;
  private contentH = 0;
  /** Camera fills the 16:9 frame (cover); the demo page is shown whole. */
  private cover = false;
  private readonly observer: ResizeObserver;

  constructor(frame: HTMLElement, video: HTMLVideoElement, canvas: HTMLCanvasElement) {
    this.frame = frame;
    this.video = video;
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');
    this.ctx = ctx;
    this.observer = new ResizeObserver(() => this.sync());
    this.observer.observe(this.frame);
  }

  /** Stop observing the frame — called when the controller detaches. */
  dispose(): void {
    this.observer.disconnect();
  }

  /** Re-read the video's delivered resolution and re-fit the canvas. */
  syncFromVideo(): void {
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw && vh) {
      this.contentW = vw;
      this.contentH = vh;
    }
    this.cover = true;
    this.applyContentSize();
    this.sync();
  }

  /** Demo mode: fit the canvas to the bundled page image instead. */
  syncFromImage(w: number, h: number): void {
    if (w && h) {
      this.contentW = w;
      this.contentH = h;
    }
    this.cover = false;
    this.applyContentSize();
    this.sync();
  }

  /** Follow the camera again after demo mode. */
  useVideo(): void {
    this.contentW = 0;
    this.contentH = 0;
    this.syncFromVideo();
  }

  /** Map camera-image pixels to CSS px inside the frame's padding box (for
      the card): the card is absolutely positioned against that box. */
  mapCameraToFrame(x: number, y: number): { x: number; y: number } {
    const canvasRect = this.canvas.getBoundingClientRect();
    const frameRect = this.frame.getBoundingClientRect();
    return {
      x:
        canvasRect.left -
        frameRect.left -
        this.frame.clientLeft +
        (x / this.canvas.width) * canvasRect.width,
      y:
        canvasRect.top -
        frameRect.top -
        this.frame.clientTop +
        (y / this.canvas.height) * canvasRect.height,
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

  /** New words from the store. `allBoxes` is true in demo mode. */
  render(words: WordRecord[], allBoxes: boolean): void {
    this.words = words;
    this.allBoxes = allBoxes;
    this.medianH = medianWordHeight(words);
    const readLine = this.lineRead?.lineId;
    if (readLine !== undefined && !words.some((word) => word.lineId === readLine)) {
      this.lineRead = null;
    }
    this.draw();
  }

  /** Per-frame pointing data: fingertip dot, dwell ring, hover/commit. */
  renderPointing(frame: PointingFrame): void {
    this.pointing = frame;
    this.draw();
  }

  /** A swept line being read aloud; pass null lineId to clear it. */
  renderLineRead(lineId: number | null, index: number | null): void {
    this.lineRead = lineId === null ? null : { lineId, index };
    this.draw();
  }

  /** Drop the last fingertip/hover drawing when the input resets. */
  clearPointing(): void {
    this.pointing = null;
    this.lineRead = null;
    this.draw();
  }

  /** Map a mouse position over the frame to camera-image pixels. */
  mapClientToCamera(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((clientX - rect.left) / rect.width) * this.canvas.width;
    const y = ((clientY - rect.top) / rect.height) * this.canvas.height;
    if (x < 0 || y < 0 || x > this.canvas.width || y > this.canvas.height) return null;
    return { x, y };
  }

  private sync(): void {
    const vw = this.contentW || this.video.videoWidth;
    const vh = this.contentH || this.video.videoHeight;
    const fw = this.frame.clientWidth;
    const fh = this.frame.clientHeight;
    if (!vw || !vh || !fw || !fh) {
      this.canvas.style.width = '0px';
      this.canvas.style.height = '0px';
      return;
    }
    const scale = this.cover ? Math.max(fw / vw, fh / vh) : Math.min(fw / vw, fh / vh);
    this.scale = scale;
    const cssW = vw * scale;
    const cssH = vh * scale;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.style.left = `${(fw - cssW) / 2}px`;
    this.canvas.style.top = `${(fh - cssH) / 2}px`;
    this.draw();
  }

  private draw(): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.ctx.clearRect(0, 0, w, h);
    if (!w || !h) return;
    const lineWidth = Math.max(1, config.overlay.strokeWidthPx / this.scale);
    const p = this.pointing;
    const lr = this.lineRead;

    // Word boxes: thin outline, thicker on hover, filled once committed.
    // Demo mode always draws every box. Prototype/camera mode draws all of
    // them briefly after a scan if allBoxes is set, then only the word the
    // fingertip is on. While a swept line is being read aloud, that line's
    // words are outlined and the currently spoken word is filled. While the
    // line reads, other boxes stay quiet (camera) or thin (demo).
    for (let i = 0; i < this.words.length; i++) {
      const word = this.words[i];
      const onReadLine = lr !== null && word.lineId === lr.lineId;
      if (
        !this.allBoxes &&
        !onReadLine &&
        (lr !== null || !p || (i !== p.activeIndex && i !== p.committedIndex))
      ) {
        continue;
      }
      const box = word.box;
      if (lr !== null && lr.index === i) {
        this.ctx.fillStyle = 'rgba(46, 220, 254, 0.5)';
        this.ctx.fillRect(box.x, box.y, box.w, box.h);
        this.ctx.lineWidth = lineWidth * 1.5;
        this.ctx.strokeStyle = 'rgba(46, 220, 254, 1)';
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else if (onReadLine) {
        this.ctx.lineWidth = lineWidth * 1.8;
        this.ctx.strokeStyle = 'rgba(120, 235, 255, 1)';
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else if (lr !== null) {
        this.ctx.lineWidth = lineWidth;
        this.ctx.strokeStyle = 'rgba(46, 220, 254, 0.95)';
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else if (p && p.committedIndex === i) {
        this.ctx.fillStyle = 'rgba(46, 220, 254, 0.5)';
        this.ctx.fillRect(box.x, box.y, box.w, box.h);
        this.ctx.lineWidth = lineWidth * 1.5;
        this.ctx.strokeStyle = 'rgba(46, 220, 254, 1)';
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else if (p && p.activeIndex === i) {
        this.ctx.lineWidth = lineWidth * 2.5;
        this.ctx.strokeStyle = 'rgba(120, 235, 255, 1)';
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      } else {
        this.ctx.lineWidth = lineWidth;
        this.ctx.strokeStyle = 'rgba(46, 220, 254, 0.95)';
        this.ctx.strokeRect(box.x, box.y, box.w, box.h);
      }
    }

    if (p && p.displayX !== null && p.displayY !== null) {
      this.drawFingertip(p, lineWidth);
    }
  }

  /** Fingertip dot and dwell-progress ring. */
  private drawFingertip(p: PointingFrame, lineWidth: number): void {
    if (p.displayX === null || p.displayY === null) return;
    const fx = p.displayX;
    const fy = p.displayY;
    const r = Math.max(4 / this.scale, this.medianH * 0.18);
    this.ctx.beginPath();
    this.ctx.arc(fx, fy, r, 0, Math.PI * 2);
    this.ctx.fillStyle = 'rgba(80, 220, 255, 0.9)';
    this.ctx.fill();

    if (p.dwellProgress > 0 && this.lineRead === null) {
      const ringR = Math.max(this.medianH * config.overlay.dwellRingHeights, r * 2);
      this.ctx.beginPath();
      this.ctx.arc(fx, fy, ringR, -Math.PI / 2, -Math.PI / 2 + p.dwellProgress * Math.PI * 2);
      this.ctx.lineWidth = lineWidth * 2;
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      this.ctx.stroke();
    }
  }
}
