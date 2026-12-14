import type { Annotation, Box, OcrWord, PageRef, Rect } from './types';

export const norm = (deg: number) => (((deg % 360) + 360) % 360);

export const totalRot = (p: PageRef) => norm(p.baseRotation + p.rotation);

/** Size of the page as the user sees it (after rotation), in PDF points. */
export function dispSize(p: PageRef, rot = totalRot(p)) {
  const [, , w, h] = p.box;
  return rot % 180 === 0 ? { w, h } : { w: h, h: w };
}

export type Matrix = [number, number, number, number, number, number];

/**
 * Matrix that maps "display space with y pointing up" for a page viewed at
 * rotation `rot` into PDF user space. Drawing inside this matrix lets us place
 * things exactly where the user saw them, upright, whatever the page rotation.
 */
export function displayToPdfMatrix(box: Box, rot: number): Matrix {
  const [x0, y0, W, H] = box;
  switch (norm(rot)) {
    case 90:
      return [0, 1, -1, 0, x0 + W, y0];
    case 180:
      return [-1, 0, 0, -1, x0 + W, y0 + H];
    case 270:
      return [0, -1, 1, 0, x0, y0 + H];
    default:
      return [1, 0, 0, 1, x0, y0];
  }
}

const apply = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** Display point (y down) at rotation `rot` → PDF user space. */
export function dispToPdf(box: Box, rot: number, x: number, y: number) {
  const H = rot % 180 === 0 ? box[3] : box[2];
  return apply(displayToPdfMatrix(box, rot), x, H - y);
}

/** PDF user space → display point (y down) at rotation `rot`. */
export function pdfToDisp(box: Box, rot: number, px: number, py: number): [number, number] {
  const H = rot % 180 === 0 ? box[3] : box[2];
  const [u, v] = apply(invert(displayToPdfMatrix(box, rot)), px, py);
  return [u, H - v];
}

function mapPoint(box: Box, from: number, to: number, x: number, y: number): [number, number] {
  const [px, py] = dispToPdf(box, from, x, y);
  return pdfToDisp(box, to, px, py);
}

export function mapRect(box: Box, from: number, to: number, r: Rect): Rect {
  const a = mapPoint(box, from, to, r.x, r.y);
  const b = mapPoint(box, from, to, r.x + r.w, r.y + r.h);
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    w: Math.abs(a[0] - b[0]),
    h: Math.abs(a[1] - b[1]),
  };
}

/** Move a whole-box annotation by its centre so it keeps its upright size. */
function mapCentre<T extends Rect>(box: Box, from: number, to: number, a: T): T {
  const [cx, cy] = mapPoint(box, from, to, a.x + a.w / 2, a.y + a.h / 2);
  return { ...a, x: cx - a.w / 2, y: cy - a.h / 2 };
}

/** Re-express an annotation after its page rotation changed. */
export function rotateAnnotation(a: Annotation, box: Box, from: number, to: number): Annotation {
  switch (a.type) {
    case 'text':
    case 'image':
      return mapCentre(box, from, to, a);
    case 'note': {
      const [x, y] = mapPoint(box, from, to, a.x, a.y);
      return { ...a, x, y };
    }
    case 'rect':
    case 'ellipse':
    case 'whiteout':
    case 'redact':
      return { ...a, ...mapRect(box, from, to, a) };
    case 'highlight':
      return { ...a, rects: a.rects.map((r) => mapRect(box, from, to, r)) };
    case 'line':
    case 'arrow': {
      const [x1, y1] = mapPoint(box, from, to, a.x1, a.y1);
      const [x2, y2] = mapPoint(box, from, to, a.x2, a.y2);
      return { ...a, x1, y1, x2, y2 };
    }
    case 'ink':
      return { ...a, points: a.points.map(([x, y]) => mapPoint(box, from, to, x, y)) };
  }
}

export function mapOcrLines(box: Box, from: number, to: number, words: OcrWord[]): OcrWord[] {
  if (norm(from) === norm(to)) return words;
  return words.map((w) => ({ ...w, ...mapRect(box, from, to, w) }));
}

export function bounds(a: Annotation): Rect {
  switch (a.type) {
    case 'note':
      return { x: a.x, y: a.y, w: 24, h: 24 };
    case 'line':
    case 'arrow':
      return {
        x: Math.min(a.x1, a.x2),
        y: Math.min(a.y1, a.y2),
        w: Math.abs(a.x2 - a.x1),
        h: Math.abs(a.y2 - a.y1),
      };
    case 'ink': {
      const xs = a.points.map((p) => p[0]);
      const ys = a.points.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    case 'highlight': {
      const x = Math.min(...a.rects.map((r) => r.x));
      const y = Math.min(...a.rects.map((r) => r.y));
      const x2 = Math.max(...a.rects.map((r) => r.x + r.w));
      const y2 = Math.max(...a.rects.map((r) => r.y + r.h));
      return { x, y, w: x2 - x, h: y2 - y };
    }
    default:
      return { x: a.x, y: a.y, w: a.w, h: a.h };
  }
}

export function translate(a: Annotation, dx: number, dy: number): Annotation {
  switch (a.type) {
    case 'line':
    case 'arrow':
      return { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy };
    case 'ink':
      return { ...a, points: a.points.map(([x, y]) => [x + dx, y + dy] as [number, number]) };
    case 'highlight':
      return { ...a, rects: a.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy })) };
    default:
      return { ...a, x: a.x + dx, y: a.y + dy };
  }
}

/** Scale an annotation so that its bounds become `to`. */
export function resize(a: Annotation, from: Rect, to: Rect): Annotation {
  const sx = from.w ? to.w / from.w : 1;
  const sy = from.h ? to.h / from.h : 1;
  const mx = (x: number) => to.x + (x - from.x) * sx;
  const my = (y: number) => to.y + (y - from.y) * sy;
  switch (a.type) {
    case 'line':
    case 'arrow':
      return { ...a, x1: mx(a.x1), y1: my(a.y1), x2: mx(a.x2), y2: my(a.y2) };
    case 'ink':
      return { ...a, points: a.points.map(([x, y]) => [mx(x), my(y)] as [number, number]) };
    case 'highlight':
      return {
        ...a,
        rects: a.rects.map((r) => ({ x: mx(r.x), y: my(r.y), w: r.w * sx, h: r.h * sy })),
      };
    case 'note':
      return a;
    default:
      return { ...a, x: to.x, y: to.y, w: Math.max(4, to.w), h: Math.max(4, to.h) };
  }
}

export const intersects = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
