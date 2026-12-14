import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
} from 'pdf-lib';
import type { FormField, PageRef, Source } from './types';
import { norm, uid } from './geometry';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjs };

export async function loadSource(name: string, bytes: Uint8Array): Promise<Source> {
  // pdf.js transfers the buffer it is given, so keep our own copy.
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return { id: uid(), name, bytes, pdf };
}

export async function pagesOf(src: Source): Promise<PageRef[]> {
  const out: PageRef[] = [];
  for (let i = 0; i < src.pdf.numPages; i++) {
    const p = await src.pdf.getPage(i + 1);
    const [x0, y0, x1, y1] = p.view;
    out.push({
      id: uid(),
      sourceId: src.id,
      index: i,
      baseRotation: norm(p.rotate),
      rotation: 0,
      box: [x0, y0, x1 - x0, y1 - y0],
    });
  }
  return out;
}

export function blankPage(w = 595.28, h = 841.89): PageRef {
  return { id: uid(), sourceId: null, index: 0, baseRotation: 0, rotation: 0, box: [0, 0, w, h] };
}

/* ---------------- text content (for smart editing, highlight snapping, search) ---------------- */

export interface TextItem {
  str: string;
  /** In display space at rotation `rot`, scale 1. */
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  font: 'sans' | 'serif' | 'mono';
  bold: boolean;
  italic: boolean;
}

const textCache = new Map<string, Promise<TextItem[]>>();

export function getTextItems(src: Source, index: number, rot: number): Promise<TextItem[]> {
  const key = `${src.id}:${index}:${rot}`;
  let hit = textCache.get(key);
  if (!hit) {
    hit = readText(src, index, rot);
    textCache.set(key, hit);
  }
  return hit;
}

async function readText(src: Source, index: number, rot: number): Promise<TextItem[]> {
  const page = await src.pdf.getPage(index + 1);
  const vp = page.getViewport({ scale: 1, rotation: rot });
  const tc = await page.getTextContent();
  const styles = tc.styles as Record<string, { fontFamily: string }>;
  const items: TextItem[] = [];
  for (const it of tc.items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const tx = pdfjs.Util.transform(vp.transform, it.transform);
    // Only horizontal text (in the current view) is editable/snappable.
    if (Math.abs(tx[1]) > 0.01 || Math.abs(tx[2]) > 0.01) continue;
    const size = Math.hypot(tx[2], tx[3]);
    const w = it.width * (Math.abs(tx[0]) / Math.hypot(it.transform[0], it.transform[1]) || 1);
    const fam = (styles[it.fontName]?.fontFamily || '').toLowerCase();
    let fontName = '';
    try {
      // commonObjs holds the real font name once the page has been rendered/read.
      const f = page.commonObjs.has(it.fontName) ? page.commonObjs.get(it.fontName) : null;
      fontName = String(f?.name || '').toLowerCase();
    } catch {
      /* ignore */
    }
    const font: TextItem['font'] =
      fam.includes('mono') || /courier|mono/.test(fontName)
        ? 'mono'
        : fam.includes('serif') && !fam.includes('sans') || /times|serif|georgia|garamond|roman/.test(fontName) && !/sans/.test(fontName)
          ? 'serif'
          : 'sans';
    items.push({
      str: it.str,
      x: tx[4],
      y: tx[5] - size,
      w: Math.abs(w),
      h: size * 1.18,
      size,
      font,
      bold: /bold|black|heavy|semibold/.test(fontName),
      italic: /italic|oblique/.test(fontName),
    });
  }
  return items;
}

const countCache = new Map<string, Promise<number>>();
/** Number of real characters on a page, whatever their orientation (scan detection). */
export function countChars(src: Source, index: number): Promise<number> {
  const key = `${src.id}:${index}`;
  let hit = countCache.get(key);
  if (!hit) {
    hit = src.pdf
      .getPage(index + 1)
      .then((p) => p.getTextContent())
      .then((tc) => tc.items.reduce((n, it) => n + ('str' in it ? it.str.trim().length : 0), 0));
    countCache.set(key, hit);
  }
  return hit;
}

/* ---------------- rendering ---------------- */

/** pdf.js filter that skips the images the user moved off their original spot. */
export function hiddenOpsFilter(p: PageRef) {
  if (!p.removedImages?.length) return undefined;
  const hidden = new Set(p.removedImages.map((r) => r.op));
  return (i: number) => !hidden.has(i);
}

/** Renders a page (source or blank) to a new canvas. */
export async function renderPage(src: Source | undefined, p: PageRef, scale: number, rot: number) {
  const canvas = document.createElement('canvas');
  if (!src) {
    const w = (rot % 180 === 0 ? p.box[2] : p.box[3]) * scale;
    const h = (rot % 180 === 0 ? p.box[3] : p.box[2]) * scale;
    canvas.width = Math.ceil(w);
    canvas.height = Math.ceil(h);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas;
  }
  const page = await src.pdf.getPage(p.index + 1);
  const vp = page.getViewport({ scale, rotation: rot });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  await page.render({ canvas, viewport: vp, operationsFilter: hiddenOpsFilter(p) }).promise;
  return canvas;
}

/* ---------------- forms ---------------- */

export async function readFormFields(src: Source): Promise<FormField[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(src.bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return [];
  }
  const fields: FormField[] = [];
  const pages = doc.getPages();
  const pageIndexOf = (ref: unknown) => pages.findIndex((p) => p.ref === ref);
  let form;
  try {
    form = doc.getForm();
  } catch {
    return [];
  }
  for (const f of form.getFields()) {
    let kind: FormField['kind'] | null = null;
    let options: string[] | undefined;
    if (f instanceof PDFTextField) kind = 'text';
    else if (f instanceof PDFCheckBox) kind = 'checkbox';
    else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
      kind = 'dropdown';
      options = f.getOptions();
    } else if (f instanceof PDFRadioGroup) {
      kind = 'radio';
      options = f.getOptions();
    }
    if (!kind) continue;
    const widgets = f.acroField.getWidgets();
    widgets.forEach((w, wi) => {
      const pRef = w.P();
      let pageIndex = pRef ? pageIndexOf(pRef) : -1;
      if (pageIndex < 0) {
        // Fallback: find the page whose /Annots contains this widget.
        pageIndex = pages.findIndex((pg) => {
          const annots = pg.node.Annots();
          if (!annots) return false;
          for (let i = 0; i < annots.size(); i++) {
            if (annots.lookup(i) === w.dict) return true;
          }
          return false;
        });
      }
      if (pageIndex < 0) return;
      const r = w.getRectangle();
      fields.push({
        id: `${src.id}:${f.getName()}:${wi}`,
        sourceId: src.id,
        name: f.getName(),
        kind: kind!,
        options,
        pageIndex,
        rect: [r.x, r.y, r.x + r.width, r.y + r.height],
        multiline: f instanceof PDFTextField ? f.isMultiline() : undefined,
        exportValue: kind === 'radio' ? options?.[wi] : undefined,
      });
    });
  }
  return fields;
}

/* ---------------- images → PDF ---------------- */

export async function imageToPngOrJpeg(file: File | Blob): Promise<{ bytes: Uint8Array; type: 'png' | 'jpg'; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const isJpg = file.type === 'image/jpeg';
  if (isJpg || file.type === 'image/png') {
    return { bytes: new Uint8Array(await file.arrayBuffer()), type: isJpg ? 'jpg' : 'png', w: bmp.width, h: bmp.height };
  }
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'png', w: bmp.width, h: bmp.height };
}

/** Builds a PDF with one page per image, fitted to A4 with a soft margin. */
export async function imagesToPdf(files: File[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const f of files) {
    const img = await imageToPngOrJpeg(f);
    const emb = img.type === 'jpg' ? await doc.embedJpg(img.bytes) : await doc.embedPng(img.bytes);
    const landscape = img.w > img.h;
    const [W, H] = landscape ? [841.89, 595.28] : [595.28, 841.89];
    const m = 24;
    const s = Math.min((W - 2 * m) / img.w, (H - 2 * m) / img.h);
    const page = doc.addPage([W, H]);
    page.drawImage(emb, { x: (W - img.w * s) / 2, y: (H - img.h * s) / 2, width: img.w * s, height: img.h * s });
  }
  return doc.save();
}

export const isPdf = (f: File) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
export const isImage = (f: File) => /^image\/(png|jpe?g|webp|gif|bmp)$/.test(f.type);
