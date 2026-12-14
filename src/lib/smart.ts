import type { TextItem } from './pdf';
import type { FontFamily, Rect } from './types';
import { CSS_FONT } from './export';

/* ---------------- precise character positions ---------------- */

const edgeCache = new Map<string, number[]>();

/**
 * Cumulative x position (0..1 of the item width) of every character boundary,
 * measured with real font metrics instead of assuming equal-width letters.
 */
function charEdges(str: string, font: FontFamily = 'sans', bold = false, italic = false): number[] {
  const key = `${font}${bold ? 'b' : ''}${italic ? 'i' : ''}|${str}`;
  let e = edgeCache.get(key);
  if (e) return e;
  const n = str.length;
  e = new Array(n + 1).fill(0);
  if (measureCtx) {
    measureCtx.font = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}100px ${CSS_FONT[font]}`;
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += measureCtx.measureText(str[i]).width;
      e[i + 1] = acc;
    }
    const total = acc || 1;
    for (let i = 0; i <= n; i++) e[i] /= total;
  } else for (let i = 0; i <= n; i++) e[i] = i / (n || 1);
  if (edgeCache.size > 5000) edgeCache.clear();
  edgeCache.set(key, e);
  return e;
}

type Measured = { str: string; x: number; w: number; font?: FontFamily; bold?: boolean; italic?: boolean };
const edgeX = (it: Measured, i: number) => it.x + it.w * charEdges(it.str, it.font, it.bold, it.italic)[i];
/** Index of the character under x. */
function charAt(it: Measured, x: number) {
  const e = charEdges(it.str, it.font, it.bold, it.italic);
  const f = (x - it.x) / (it.w || 1);
  for (let i = 0; i < it.str.length; i++) if (f < e[i + 1]) return i;
  return it.str.length - 1;
}

/** Samples a canvas region and returns [background, foreground] colours as hex. */
export function sampleColors(canvas: HTMLCanvasElement, r: Rect, scale: number): [string, string] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const fallback: [string, string] = ['#ffffff', '#111111'];
  if (!ctx) return fallback;
  const x = Math.max(0, Math.floor(r.x * scale));
  const y = Math.max(0, Math.floor(r.y * scale));
  const w = Math.min(canvas.width - x, Math.ceil(r.w * scale));
  const h = Math.min(canvas.height - y, Math.ceil(r.h * scale));
  if (w <= 0 || h <= 0) return fallback;
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(x, y, w, h).data;
  } catch {
    return fallback;
  }
  const counts = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let bgKey = 0;
  let best = -1;
  counts.forEach((v, k) => {
    if (v > best) {
      best = v;
      bgKey = k;
    }
  });
  const bg = [((bgKey >> 10) & 31) * 8 + 4, ((bgKey >> 5) & 31) * 8 + 4, (bgKey & 31) * 8 + 4];
  let fg = [17, 17, 17];
  let far = 0;
  for (let i = 0; i < data.length; i += 4) {
    const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
    if (d > far) {
      far = d;
      fg = [data[i], data[i + 1], data[i + 2]];
    }
  }
  const hex = (c: number[]) => '#' + c.map((v) => Math.min(255, v).toString(16).padStart(2, '0')).join('');
  // Snap near-white backgrounds to pure white so covers are invisible.
  const bgHex = bg.every((v) => v > 238) ? '#ffffff' : hex(bg);
  const fgHex = far < 60 ? '#111111' : fg.every((v) => v < 60) ? '#000000' : hex(fg);
  return [bgHex, fgHex];
}

interface Line {
  y: number;
  h: number;
  items: TextItem[];
}

export function groupLines(items: TextItem[]): Line[] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const ln = lines.find((l) => Math.abs(l.y + l.h / 2 - (it.y + it.h / 2)) < Math.min(l.h, it.h) * 0.45);
    if (ln) {
      ln.items.push(it);
      const top = Math.min(ln.y, it.y);
      ln.h = Math.max(ln.y + ln.h, it.y + it.h) - top;
      ln.y = top;
    } else lines.push({ y: it.y, h: it.h, items: [it] });
  }
  lines.forEach((l) => l.items.sort((a, b) => a.x - b.x));
  return lines.sort((a, b) => a.y - b.y);
}

/** x position of a character boundary near `x` inside the item. */
function snapX(it: TextItem, x: number, mode: 'floor' | 'ceil') {
  const i = charAt(it, x);
  return edgeX(it, mode === 'floor' ? i : i + 1);
}

/**
 * Converts a drag (or click) into highlight rectangles snapped to the text,
 * like selecting text in a document. Returns null when there's no text nearby.
 */
export function snapSelection(items: TextItem[], a: [number, number], b: [number, number]): Rect[] | null {
  if (!items.length) return null;
  const lines = groupLines(items);
  const lineAt = (y: number) => {
    let best = -1;
    let dist = Infinity;
    lines.forEach((l, i) => {
      const d = y < l.y ? l.y - y : y > l.y + l.h ? y - (l.y + l.h) : 0;
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    return dist <= (lines[best]?.h ?? 0) * 0.8 ? best : -1;
  };
  const click = Math.hypot(a[0] - b[0], a[1] - b[1]) < 3;
  if (click) {
    // Select the word under the cursor.
    const it = items.find((t) => a[0] >= t.x && a[0] <= t.x + t.w && a[1] >= t.y && a[1] <= t.y + t.h);
    if (!it) return null;
    const n = it.str.length || 1;
    const ci = charAt(it, a[0]);
    let s = ci;
    let e = ci;
    while (s > 0 && /\S/.test(it.str[s - 1])) s--;
    while (e < n - 1 && /\S/.test(it.str[e + 1])) e++;
    const x0 = edgeX(it, s);
    return [{ x: x0, y: it.y, w: edgeX(it, e + 1) - x0, h: it.h }];
  }
  let l1 = lineAt(a[1]);
  let l2 = lineAt(b[1]);
  if (l1 < 0 && l2 < 0) return null;
  if (l1 < 0) l1 = l2;
  if (l2 < 0) l2 = l1;
  let p1 = a;
  let p2 = b;
  if (l1 > l2 || (l1 === l2 && a[0] > b[0])) {
    [l1, l2] = [l2, l1];
    [p1, p2] = [b, a];
  }
  const rects: Rect[] = [];
  for (let li = l1; li <= l2; li++) {
    const ln = lines[li];
    const xa = li === l1 ? p1[0] : -Infinity;
    const xb = li === l2 ? p2[0] : Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    for (const it of ln.items) {
      if (it.x + it.w < xa || it.x > xb) continue;
      minX = Math.min(minX, it.x >= xa ? it.x : snapX(it, xa, 'floor'));
      maxX = Math.max(maxX, it.x + it.w <= xb ? it.x + it.w : snapX(it, xb, 'ceil'));
    }
    if (maxX > minX) rects.push({ x: minX, y: ln.y, w: maxX - minX, h: ln.h });
  }
  return rects.length ? rects : null;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Finds occurrences of `q` inside text items / OCR lines and returns their rectangles. */
export function findInItems(items: (Measured & { y: number; h: number })[], q: string): Rect[] {
  const needle = fold(q.trim());
  if (!needle) return [];
  const out: Rect[] = [];
  for (const it of items) {
    const hay = fold(it.str);
    let i = hay.indexOf(needle);
    while (i >= 0) {
      const x0 = edgeX(it, i);
      out.push({ x: x0, y: it.y, w: edgeX(it, Math.min(it.str.length, i + needle.length)) - x0, h: it.h });
      i = hay.indexOf(needle, i + needle.length);
    }
  }
  return out;
}

/** Measures text with the same CSS font used on screen. */
const measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
export function measureLines(text: string, cssFont: string) {
  if (!measureCtx) return 0;
  measureCtx.font = cssFont;
  return Math.max(0, ...text.split('\n').map((l) => measureCtx.measureText(l).width));
}
