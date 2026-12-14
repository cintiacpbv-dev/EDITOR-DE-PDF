import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream, decodePDFRawStream, type PDFDocument, type PDFPage } from 'pdf-lib';
import { pdfjs } from './pdf';
import type { Source } from './types';

/**
 * Embedded images: detection (pdf.js operator list), extraction (render only
 * that image) and removal from the exported file (pdf-lib content parsing).
 */

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  n[0] * m[0] + n[1] * m[2],
  n[0] * m[1] + n[1] * m[3],
  n[2] * m[0] + n[3] * m[2],
  n[2] * m[1] + n[3] * m[3],
  n[4] * m[0] + n[5] * m[2] + m[4],
  n[4] * m[1] + n[5] * m[3] + m[5],
];
const unitBox = (m: M): [number, number, number, number] => {
  const pts = [
    [m[4], m[5]],
    [m[0] + m[4], m[1] + m[5]],
    [m[2] + m[4], m[3] + m[5]],
    [m[0] + m[2] + m[4], m[1] + m[3] + m[5]],
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

export interface PdfImage {
  /** Index of the paint operation in pdf.js' operator list. */
  op: number;
  /** Bounding box in PDF user space [x0, y0, x1, y1]. */
  rect: [number, number, number, number];
  /** Native pixel size. */
  px: [number, number];
  /** Drawn inside a Form XObject (can't be removed by name). */
  nested: boolean;
}

const { OPS } = pdfjs;
const IMAGE_OPS = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
/** Ops that only change state; kept when rendering a single image. */
const STATE_OPS = new Set([OPS.dependency, OPS.setGState, OPS.save, OPS.restore, OPS.transform, OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd, OPS.beginGroup, OPS.endGroup]);

const cache = new Map<string, Promise<PdfImage[]>>();

export function getPageImages(src: Source, index: number): Promise<PdfImage[]> {
  const key = `${src.id}:${index}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = detect(src, index).catch(() => []);
    cache.set(key, hit);
  }
  return hit;
}

async function detect(src: Source, index: number): Promise<PdfImage[]> {
  const page = await src.pdf.getPage(index + 1);
  const ops = await page.getOperatorList();
  // Soft-mask groups (transparency defined in the graphics state) must run whole.
  const keep = new Set<number>();
  let smaskDepth = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const g = (ops.argsArray[i] as { smask?: unknown }[] | null)?.[0];
    if (fn === OPS.beginGroup && (smaskDepth > 0 || g?.smask)) smaskDepth++;
    if (smaskDepth > 0) keep.add(i);
    if (fn === OPS.endGroup && smaskDepth > 0) smaskDepth--;
  }
  const [vx0, vy0, vx1, vy1] = page.view;
  const pageArea = (vx1 - vx0) * (vy1 - vy0);
  const out: PdfImage[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  let depth = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, args as unknown as M);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      depth++;
      const m = args?.[0] as M | null;
      if (m && m.length === 6) ctm = mul(ctm, Array.from(m) as M);
    } else if (fn === OPS.paintFormXObjectEnd) {
      ctm = stack.pop() ?? ctm;
      depth = Math.max(0, depth - 1);
    } else if (IMAGE_OPS.has(fn)) {
      const rect = unitBox(ctm);
      const w = rect[2] - rect[0];
      const h = rect[3] - rect[1];
      // Ignore specks and full-page backgrounds (e.g. scans).
      if (w < 8 || h < 8 || w * h > pageArea * 0.8) continue;
      const a = args?.[0] as { width?: number; height?: number } | string | undefined;
      const pw = Number(args?.[1]) || (typeof a === 'object' ? a?.width : 0) || w * 2;
      const ph = Number(args?.[2]) || (typeof a === 'object' ? a?.height : 0) || h * 2;
      out.push({ op: i, rect, px: [pw, ph], nested: depth > 0 });
    }
  }
  return out;
}

/** Renders just one image of the page (transparent elsewhere) and crops it. */
export async function extractImage(src: Source, index: number, img: PdfImage, rot: number): Promise<string> {
  const page = await src.pdf.getPage(index + 1);
  const [x0, y0, x1, y1] = img.rect;
  const scale = Math.max(1, Math.min(4, img.px[0] / (x1 - x0), 3000 / Math.max(x1 - x0, y1 - y0)));
  const vp = page.getViewport({ scale, rotation: rot });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ops = await page.getOperatorList();
  // Soft-mask groups (transparency defined in the graphics state) must run whole.
  const keep = new Set<number>();
  let smaskDepth = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const g = (ops.argsArray[i] as { smask?: unknown }[] | null)?.[0];
    if (fn === OPS.beginGroup && (smaskDepth > 0 || g?.smask)) smaskDepth++;
    if (smaskDepth > 0) keep.add(i);
    if (fn === OPS.endGroup && smaskDepth > 0) smaskDepth--;
  }
  // Our own context keeps the alpha channel (pdf.js would create an opaque one).
  const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true })!;
  await page.render({
    canvas,
    canvasContext: ctx,
    viewport: vp,
    background: 'rgba(0,0,0,0)',
    annotationMode: pdfjs.AnnotationMode.DISABLE,
    operationsFilter: (i: number) => i === img.op || keep.has(i) || STATE_OPS.has(ops.fnArray[i]),
  }).promise;
  const [ax, ay] = vp.convertToViewportPoint(x0, y0);
  const [bx, by] = vp.convertToViewportPoint(x1, y1);
  const cx = Math.max(0, Math.floor(Math.min(ax, bx)));
  const cy = Math.max(0, Math.floor(Math.min(ay, by)));
  const cw = Math.min(canvas.width - cx, Math.ceil(Math.abs(bx - ax)));
  const ch = Math.min(canvas.height - cy, Math.ceil(Math.abs(by - ay)));
  const out = document.createElement('canvas');
  out.width = Math.max(1, cw);
  out.height = Math.max(1, ch);
  out.getContext('2d')!.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
  canvas.width = canvas.height = 0;
  // Opaque photos are much smaller as JPEG; keep PNG when there is transparency.
  const data = out.getContext('2d')!.getImageData(0, 0, out.width, out.height).data;
  let transparent = false;
  for (let i = 3; i < data.length; i += 16) {
    if (data[i] < 250) {
      transparent = true;
      break;
    }
  }
  return transparent ? out.toDataURL('image/png') : out.toDataURL('image/jpeg', 0.92);
}

/* ---------------- removal on export ---------------- */

function contentBytes(doc: PDFDocument, page: PDFPage): string {
  const contents = page.node.Contents();
  const streams: PDFStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const s = contents.lookup(i);
      if (s instanceof PDFStream) streams.push(s);
    }
  } else if (contents instanceof PDFStream) streams.push(contents);
  let out = '';
  for (const s of streams) {
    try {
      const bytes = s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
      out += new TextDecoder('latin1').decode(bytes) + '\n';
    } catch {
      /* unsupported filter */
    }
  }
  void doc;
  return out;
}

const isWs = (c: string) => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f' || c === '\0';
const isDelim = (c: string) => '()<>[]{}/%'.includes(c);

/** Finds `/Name Do` operations and their bounding boxes (top-level only). */
function findDoOps(s: string) {
  const found: { name: string; rect: [number, number, number, number] }[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const operands: (number | string)[] = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (isWs(c)) {
      i++;
      continue;
    }
    if (c === '%') {
      while (i < n && s[i] !== '\n' && s[i] !== '\r') i++;
      continue;
    }
    if (c === '(') {
      let depth = 1;
      i++;
      while (i < n && depth) {
        if (s[i] === '\\') i += 2;
        else {
          if (s[i] === '(') depth++;
          else if (s[i] === ')') depth--;
          i++;
        }
      }
      operands.push('');
      continue;
    }
    if (c === '<' && s[i + 1] === '<') {
      let depth = 0;
      while (i < n) {
        if (s[i] === '<' && s[i + 1] === '<') {
          depth++;
          i += 2;
        } else if (s[i] === '>' && s[i + 1] === '>') {
          depth--;
          i += 2;
          if (!depth) break;
        } else i++;
      }
      operands.push('');
      continue;
    }
    if (c === '<') {
      while (i < n && s[i] !== '>') i++;
      i++;
      operands.push('');
      continue;
    }
    if (c === '[' || c === ']' || c === '{' || c === '}') {
      i++;
      continue;
    }
    if (c === '/') {
      let j = i + 1;
      while (j < n && !isWs(s[j]) && !isDelim(s[j])) j++;
      operands.push('/' + s.slice(i + 1, j));
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !isWs(s[j]) && !isDelim(s[j])) j++;
    if (j === i) {
      i++;
      continue;
    }
    const tok = s.slice(i, j);
    i = j;
    const num = Number(tok);
    if (!Number.isNaN(num) && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
      operands.push(num);
      continue;
    }
    // Operator
    if (tok === 'q') stack.push(ctm);
    else if (tok === 'Q') ctm = stack.pop() ?? ctm;
    else if (tok === 'cm' && operands.length >= 6) ctm = mul(ctm, operands.slice(-6) as M);
    else if (tok === 'Do' && typeof operands[operands.length - 1] === 'string') {
      found.push({ name: String(operands[operands.length - 1]).slice(1), rect: unitBox(ctm) });
    } else if (tok === 'BI') {
      // Skip inline image data up to EI.
      const end = s.indexOf('EI', i);
      i = end < 0 ? n : end + 2;
    }
    operands.length = 0;
  }
  return found;
}

/**
 * Removes images from an exported page by pointing their XObject name at an
 * empty form. Returns the rects that could not be removed (caller covers them).
 */
export function removeImages(doc: PDFDocument, page: PDFPage, rects: [number, number, number, number][]) {
  if (!rects.length) return [];
  const failed: typeof rects = [];
  const ops = findDoOps(contentBytes(doc, page));
  const res = page.node.Resources();
  const xobjs = res?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  const empty = doc.context.register(
    doc.context.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 0, 0] }),
  );
  const close = (a: number[], b: number[]) => a.every((v, k) => Math.abs(v - b[k]) < 1.5);
  for (const r of rects) {
    const hit = ops.find((o) => close(o.rect, r));
    const uses = hit ? ops.filter((o) => o.name === hit.name).length : 0;
    if (hit && xobjs && uses === 1 && xobjs.has(PDFName.of(hit.name))) {
      xobjs.set(PDFName.of(hit.name), empty);
    } else failed.push(r);
  }
  return failed;
}
