import { getActiveDocument } from '../../utils/obsidianCompat';
import { BLOB_PATH, EYES, VIEWBOX } from './geometry';
import type { BlobFrame } from './types';

function polyToPath(points: [number, number][]): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  return `M${first[0].toFixed(2)} ${first[1].toFixed(2)}${rest.map((p) => `L${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('')}Z`;
}

export class BlobRenderer {
  private container: HTMLElement | null = null;
  private svg: SVGSVGElement | null = null;
  private bodyPath: SVGPathElement | null = null;
  private eyeEls: SVGPathElement[] = [];
  private overlayEl: SVGCircleElement | null = null;
  private lastLeftD = '';
  private lastRightD = '';

  mount(container: HTMLElement): void {
    this.container = container;
    container.classList.add('claudian-plus-blob');
    const doc = container.ownerDocument ?? getActiveDocument();
    if (!doc) return;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `${VIEWBOX.minX} ${VIEWBOX.minY} ${VIEWBOX.width} ${VIEWBOX.height}`);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.classList.add('claudian-plus-blob__svg');

    const body = doc.createElementNS(ns, 'path');
    body.setAttribute('d', BLOB_PATH);
    body.classList.add('claudian-plus-blob__body');
    svg.appendChild(body);
    this.bodyPath = body;

    const eyesG = doc.createElementNS(ns, 'g');
    eyesG.classList.add('claudian-plus-blob__eyes');
    for (let i = 0; i < 2; i++) {
      const eye = doc.createElementNS(ns, 'path');
      eye.classList.add('claudian-plus-blob__eye');
      eyesG.appendChild(eye);
      this.eyeEls.push(eye);
    }
    svg.appendChild(eyesG);

    const overlay = doc.createElementNS(ns, 'circle');
    overlay.setAttribute('cx', `${114}`);
    overlay.setAttribute('cy', `${114}`);
    overlay.setAttribute('r', '18');
    overlay.classList.add('claudian-plus-blob__overlay');
    svg.appendChild(overlay);
    this.overlayEl = overlay;

    container.appendChild(svg);
    this.svg = svg;
    this.lastLeftD = '';
    this.lastRightD = '';
  }

  getSvgEl(): SVGSVGElement | null {
    return this.svg;
  }

  getOverlayEl(): SVGCircleElement | null {
    return this.overlayEl;
  }

  render(frame: BlobFrame): void {
    if (!this.bodyPath || this.eyeEls.length === 0) return;
    if (this.svg) {
      this.svg.style.transform = `scale(${frame.scale}) rotate(${frame.rotation}deg)`;
    }
    const eyePath = polyToPath(frame.eye.vertices);
    for (const el of this.eyeEls) {
      el.setAttribute('d', eyePath);
    }
    if (this.overlayEl) {
      const visible = frame.overlay !== 'none';
      this.overlayEl.style.opacity = visible ? '0.9' : '0';
      this.overlayEl.style.display = visible ? '' : 'none';
    }
  }

  renderEyes(left: [number, number][], right: [number, number][]): void {
    if (this.eyeEls.length >= 2) {
      const leftD = polyToPath(left);
      if (leftD !== this.lastLeftD) {
        this.eyeEls[0].setAttribute('d', leftD);
        this.lastLeftD = leftD;
      }
      const rightD = polyToPath(right);
      if (rightD !== this.lastRightD) {
        this.eyeEls[1].setAttribute('d', rightD);
        this.lastRightD = rightD;
      }
    }
  }

  unmount(): void {
    if (this.container && this.svg) {
      if (this.svg.parentNode === this.container) {
        this.container.removeChild(this.svg);
      }
      this.container.classList.remove('claudian-plus-blob');
    }
    this.container = null;
    this.svg = null;
    this.bodyPath = null;
    this.eyeEls = [];
    this.overlayEl = null;
    this.lastLeftD = '';
    this.lastRightD = '';
  }
}

/**
 * Renders a static decorative blob SVG with zero rAF loops, observers, or listeners.
 * Used for stored/completed thinking rows and execution detail summaries.
 */
export function renderStaticBlob(
  container: HTMLElement,
  opts?: { size?: 'small' | 'large'; eyeIdx?: number },
): void {
  const renderer = new BlobRenderer();
  renderer.mount(container);
  if (opts?.size === 'small') {
    container.classList.add('claudian-plus-blob--small');
  }
  const eyes = EYES[opts?.eyeIdx ?? 10] ?? EYES[10] ?? EYES[0];
  renderer.renderEyes(eyes[0], eyes[1]);
  const overlay = renderer.getOverlayEl();
  overlay?.remove();
}
