import {
  BlendMode,
  LineCapStyle,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  PDFPage,
  PDFRef,
  StandardFonts,
  TextRenderingMode,
  beginText,
  concatTransformationMatrix,
  degrees,
  endText,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
} from 'pdf-lib';
import type {
  Annotation,
  DocState,
  FontFamily,
  FormField,
  NumberingSettings,
  PageRef,
  Source,
  TextAnn,
  WatermarkSettings,
} from './types';
import { dispSize, dispToPdf, displayToPdfMatrix, totalRot } from './geometry';
import { pdfjs } from './pdf';
import { removeImages } from './images';

export function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/* ---------------- fonts ---------------- */

type FontKey = `${FontFamily}-${0 | 1}${0 | 1}`;
const STD: Record<FontKey, StandardFonts> = {
  'sans-00': StandardFonts.Helvetica,
  'sans-10': StandardFonts.HelveticaBold,
  'sans-01': StandardFonts.HelveticaOblique,
  'sans-11': StandardFonts.HelveticaBoldOblique,
  'serif-00': StandardFonts.TimesRoman,
  'serif-10': StandardFonts.TimesRomanBold,
  'serif-01': StandardFonts.TimesRomanItalic,
  'serif-11': StandardFonts.TimesRomanBoldItalic,
  'mono-00': StandardFonts.Courier,
  'mono-10': StandardFonts.CourierBold,
  'mono-01': StandardFonts.CourierOblique,
  'mono-11': StandardFonts.CourierBoldOblique,
};

/** Where the first baseline sits inside a 1.2 line-height box (matches the CSS on screen). */
export const BASELINE: Record<FontFamily, number> = { sans: 0.947, serif: 0.938, mono: 0.867 };
export const CSS_FONT: Record<FontFamily, string> = {
  sans: 'Helvetica, Arial, "Liberation Sans", sans-serif',
  serif: '"Times New Roman", Times, "Liberation Serif", serif',
  mono: '"Courier New", Courier, "Liberation Mono", monospace',
};

class Fonts {
  private cache = new Map<string, Promise<PDFFont>>();
  constructor(private doc: PDFDocument) {}
  get(family: FontFamily, bold = false, italic = false) {
    const key = `${family}-${bold ? 1 : 0}${italic ? 1 : 0}` as FontKey;
    let f = this.cache.get(key);
    if (!f) {
      f = this.doc.embedFont(STD[key]);
      this.cache.set(key, f);
    }
    return f;
  }
}

/** Standard PDF fonts only know WinAnsi; replace anything else so export never fails. */
export function safeText(font: PDFFont, s: string) {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
      try {
        font.encodeText(base);
        out += base;
      } catch {
        out += ch === '\t' ? '    ' : '?';
      }
    }
  }
  return out;
}

export function wrapLines(font: PDFFont, text: string, size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const test = line + w;
      if (font.widthOfTextAtSize(test, size) <= maxW + 0.5 || !line.trim()) {
        // Break a single over-long word character by character.
        if (font.widthOfTextAtSize(test, size) > maxW + 0.5 && !line.trim()) {
          let chunk = line;
          for (const ch of w) {
            if (font.widthOfTextAtSize(chunk + ch, size) > maxW + 0.5 && chunk) {
              out.push(chunk);
              chunk = '';
            }
            chunk += ch;
          }
          line = chunk;
        } else line = test;
      } else {
        out.push(line.replace(/\s+$/, ''));
        line = w.trim() ? w : '';
      }
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out;
}

/* ---------------- page decorations ---------------- */

export function numberLabel(s: NumberingSettings, n: number, total: number) {
  const pad = (v: number) => String(v).padStart(s.digits, '0');
  return s.template.replaceAll('{n}', pad(n)).replaceAll('{total}', String(total));
}

/** Map of page id → label for every page that gets a number. */
export function numberingMap(pages: PageRef[], s: NumberingSettings) {
  const map = new Map<string, string>();
  if (!s.enabled) return map;
  const numbered = s.skipFirst ? pages.slice(1) : pages;
  const total = s.start + numbered.length - 1;
  numbered.forEach((p, i) => map.set(p.id, numberLabel(s, s.start + i, total)));
  return map;
}

/** Top-left of the number label in display space. */
export function numberPlacement(s: NumberingSettings, W: number, H: number, textW: number) {
  const pad = s.box ? 4 : 0;
  const x =
    s.position[1] === 'l' ? s.margin : s.position[1] === 'c' ? (W - textW) / 2 : W - s.margin - textW;
  const y = s.position[0] === 't' ? s.margin : H - s.margin - s.size * 1.2;
  return { x, y, pad };
}

/* ---------------- build ---------------- */

export interface BuildOptions {
  pageIds?: string[];
  title?: string;
  /** Skip the safe-redaction rasterisation pass (used for previews). */
  skipRedactionPass?: boolean;
}

export async function buildPdf(
  state: DocState,
  sources: Map<string, Source>,
  formFields: FormField[],
  opts: BuildOptions = {},
): Promise<Uint8Array> {
  const pages = opts.pageIds
    ? opts.pageIds.map((id) => state.pages.find((p) => p.id === id)!).filter(Boolean)
    : state.pages;
  const out = await PDFDocument.create();
  const fonts = new Fonts(out);
  const libDocs = new Map<string, PDFDocument>();

  const libDoc = async (id: string) => {
    let d = libDocs.get(id);
    if (!d) {
      d = await PDFDocument.load(sources.get(id)!.bytes, { ignoreEncryption: true, updateMetadata: false });
      // Drawings on a page with form fields would end up under the field boxes
      // (viewers paint widgets on top), so such forms are flattened too.
      const fieldPages = new Set(formFields.filter((f) => f.sourceId === id).map((f) => f.pageIndex));
      const drawnOver = state.annotations.some((a) => {
        const pg = state.pages.find((x) => x.id === a.pageId);
        return pg?.sourceId === id && fieldPages.has(pg.index);
      });
      fillForm(d, formFields.filter((f) => f.sourceId === id), state.formValues, drawnOver);
      libDocs.set(id, d);
    }
    return d;
  };

  const numbers = numberingMap(pages, state.settings.numbering);
  const redacted: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    let page: PDFPage;
    if (p.sourceId) {
      const src = await libDoc(p.sourceId);
      const [cp] = await out.copyPages(src, [p.index]);
      page = out.addPage(cp);
    } else {
      page = out.addPage([p.box[2], p.box[3]]);
    }
    const rot = totalRot(p);
    page.setRotation(degrees(rot));
    const anns = state.annotations.filter((a) => a.pageId === p.id);
    const label = numbers.get(p.id);
    const wm = state.settings.watermark;
    const removed = p.removedImages?.map((r) => r.rect) ?? [];
    if (!anns.length && !label && !wm.enabled && !p.ocr && !removed.length) continue;

    // Isolate the original content so its graphics state can't leak into ours.
    if (p.sourceId) isolateContent(out, page);

    // Images the user moved or deleted: drop them from the page (or cover them).
    for (const [x0, y0, x1, y1] of removeImages(out, page, removed)) {
      page.drawRectangle({ x: x0, y: y0, width: x1 - x0, height: y1 - y0, color: rgb(1, 1, 1) });
    }

    if (p.ocr && p.ocr.lines.length) await drawOcrText(page, p, fonts);

    const { h: Hd, w: Wd } = dispSize(p);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...displayToPdfMatrix(p.box, rot)));
    if (wm.enabled && wm.text.trim()) await drawWatermark(page, wm, Wd, Hd, fonts);
    for (const a of anns) {
      if (a.type === 'note') continue;
      await drawAnnotation(out, page, a, Hd, fonts);
    }
    if (label) await drawNumber(page, state.settings.numbering, label, Wd, Hd, fonts);
    page.pushOperators(popGraphicsState());

    for (const a of anns) if (a.type === 'note') addNote(out, page, p, a);
    if (anns.some((a) => a.type === 'redact')) redacted.push(i);
  }

  out.setTitle(opts.title || 'Documento');
  out.setProducer('MI PDF · editor de PDF');
  out.setCreator('MI PDF');
  out.setModificationDate(new Date());

  let bytes = await out.save({ useObjectStreams: true });
  if (redacted.length && !opts.skipRedactionPass) bytes = await rasterizePages(bytes, redacted, 200, 0.92);
  return bytes;
}

function isolateContent(doc: PDFDocument, page: PDFPage) {
  page.node.normalize();
  const start = doc.context.register(doc.context.contentStream([pushGraphicsState()]));
  const end = doc.context.register(doc.context.contentStream([popGraphicsState()]));
  page.node.wrapContentStreams(start, end);
}

function fillForm(doc: PDFDocument, fields: FormField[], values: DocState['formValues'], force = false) {
  if (!fields.length) return;
  const touched = fields.filter((f) => values[f.id] !== undefined || (f.kind === 'radio' && values[`${f.sourceId}:${f.name}`] !== undefined));
  if (!touched.length && !force) return;
  try {
    const form = doc.getForm();
    for (const f of touched) {
      try {
        if (f.kind === 'text') form.getTextField(f.name).setText(String(values[f.id] ?? ''));
        else if (f.kind === 'checkbox') {
          const cb = form.getCheckBox(f.name);
          if (values[f.id]) cb.check();
          else cb.uncheck();
        } else if (f.kind === 'dropdown') {
          const v = String(values[f.id] ?? '');
          if (v) {
            try {
              form.getDropdown(f.name).select(v);
            } catch {
              form.getOptionList(f.name).select(v);
            }
          }
        } else if (f.kind === 'radio') {
          const v = values[`${f.sourceId}:${f.name}`];
          if (typeof v === 'string' && v) form.getRadioGroup(f.name).select(v);
        }
      } catch (e) {
        console.warn('No se pudo rellenar el campo', f.name, e);
      }
    }
    try {
      form.flatten({ updateFieldAppearances: true });
      // pdf-lib can leave dangling widget references in /Annots after flattening.
      for (const page of doc.getPages()) {
        const annots = page.node.Annots();
        if (!annots) continue;
        for (let i = annots.size() - 1; i >= 0; i--) {
          const ref = annots.get(i);
          if (ref instanceof PDFRef && !doc.context.lookup(ref)) annots.remove(i);
        }
      }
    } catch (e) {
      console.warn('No se pudo aplanar el formulario; se conserva editable', e);
    }
  } catch (e) {
    console.warn('Formulario no compatible', e);
  }
}

async function drawAnnotation(doc: PDFDocument, page: PDFPage, a: Annotation, Hd: number, fonts: Fonts) {
  const Y = (y: number, h = 0) => Hd - y - h;
  switch (a.type) {
    case 'text':
      return drawTextAnn(page, a, Hd, fonts);
    case 'rect':
      page.drawRectangle({
        x: a.x,
        y: Y(a.y, a.h),
        width: a.w,
        height: a.h,
        borderColor: hexToRgb(a.stroke),
        borderWidth: a.width,
        borderOpacity: a.opacity,
        color: a.fill ? hexToRgb(a.fill) : undefined,
        opacity: a.fill ? a.opacity : undefined,
      });
      return;
    case 'ellipse':
      page.drawEllipse({
        x: a.x + a.w / 2,
        y: Y(a.y + a.h / 2),
        xScale: a.w / 2,
        yScale: a.h / 2,
        borderColor: hexToRgb(a.stroke),
        borderWidth: a.width,
        borderOpacity: a.opacity,
        color: a.fill ? hexToRgb(a.fill) : undefined,
        opacity: a.fill ? a.opacity : undefined,
      });
      return;
    case 'line':
    case 'arrow': {
      const color = hexToRgb(a.stroke);
      page.drawLine({
        start: { x: a.x1, y: Y(a.y1) },
        end: { x: a.x2, y: Y(a.y2) },
        thickness: a.width,
        color,
        opacity: a.opacity,
        lineCap: LineCapStyle.Round,
      });
      if (a.type === 'arrow') {
        const head = arrowHead(a.x1, a.y1, a.x2, a.y2, a.width);
        page.drawSvgPath(head, { x: 0, y: Hd, color, opacity: a.opacity });
      }
      return;
    }
    case 'ink':
      page.drawSvgPath(inkPath(a.points), {
        x: 0,
        y: Hd,
        borderColor: hexToRgb(a.stroke),
        borderWidth: a.width,
        borderOpacity: a.opacity,
        borderLineCap: LineCapStyle.Round,
      });
      return;
    case 'highlight':
      for (const r of a.rects) {
        if (a.style === 'highlight') {
          page.drawRectangle({
            x: r.x,
            y: Y(r.y, r.h),
            width: r.w,
            height: r.h,
            color: hexToRgb(a.color),
            // Multiply keeps the text fully dark on top of the colour (like a real marker).
            blendMode: BlendMode.Multiply,
          });
        } else {
          const yy = a.style === 'underline' ? r.y + r.h - 1 : r.y + r.h * 0.55;
          page.drawLine({
            start: { x: r.x, y: Y(yy) },
            end: { x: r.x + r.w, y: Y(yy) },
            thickness: Math.max(1, r.h * 0.07),
            color: hexToRgb(a.color),
          });
        }
      }
      return;
    case 'image': {
      const { bytes, png } = dataUrlBytes(a.src);
      const img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      page.drawImage(img, { x: a.x, y: Y(a.y, a.h), width: a.w, height: a.h });
      return;
    }
    case 'whiteout':
    case 'redact':
      page.drawRectangle({ x: a.x, y: Y(a.y, a.h), width: a.w, height: a.h, color: hexToRgb(a.color) });
      return;
  }
}

async function drawTextAnn(page: PDFPage, a: TextAnn, Hd: number, fonts: Fonts) {
  const font = await fonts.get(a.font, a.bold, a.italic);
  const text = safeText(font, a.text);
  const lines = wrapLines(font, text, a.size, a.w);
  const lh = a.size * 1.2;
  if (a.bg) {
    const h = Math.max(a.h, lines.length * lh);
    page.drawRectangle({ x: a.x - 1, y: Hd - a.y - h - 1, width: a.w + 2, height: h + 2, color: hexToRgb(a.bg) });
  }
  const color = hexToRgb(a.color);
  lines.forEach((ln, i) => {
    if (!ln) return;
    const lw = font.widthOfTextAtSize(ln, a.size);
    const x = a.align === 'center' ? a.x + (a.w - lw) / 2 : a.align === 'right' ? a.x + a.w - lw : a.x;
    const base = a.y + BASELINE[a.font] * a.size + i * lh;
    page.drawText(ln, { x, y: Hd - base, size: a.size, font, color });
  });
}

async function drawNumber(page: PDFPage, s: NumberingSettings, label: string, W: number, H: number, fonts: Fonts) {
  const font = await fonts.get(s.font, false, false);
  const text = safeText(font, label);
  const tw = font.widthOfTextAtSize(text, s.size);
  const { x, y, pad } = numberPlacement(s, W, H, tw);
  if (s.box) {
    page.drawRectangle({
      x: x - pad,
      y: H - y - s.size * 1.2 - pad / 2,
      width: tw + pad * 2,
      height: s.size * 1.2 + pad,
      color: rgb(1, 1, 1),
      opacity: 0.92,
    });
  }
  page.drawText(text, { x, y: H - y - BASELINE[s.font] * s.size, size: s.size, font, color: hexToRgb(s.color) });
}

async function drawWatermark(page: PDFPage, wm: WatermarkSettings, W: number, H: number, fonts: Fonts) {
  const font = await fonts.get('sans', true, false);
  const text = safeText(font, wm.text);
  const tw = font.widthOfTextAtSize(text, wm.size);
  const th = wm.size * 0.7;
  const t = (wm.angle * Math.PI) / 180;
  // Rotate around the page centre: find the origin that puts the text centre there.
  const cx = W / 2 - (Math.cos(t) * tw) / 2 + (Math.sin(t) * th) / 2;
  const cy = H / 2 - (Math.sin(t) * tw) / 2 - (Math.cos(t) * th) / 2;
  page.drawText(text, {
    x: cx,
    y: cy,
    size: wm.size,
    font,
    color: hexToRgb(wm.color),
    opacity: wm.opacity,
    rotate: degrees(wm.angle),
  });
}

/** Invisible, selectable text layer for OCR'd pages (like a scanner's "searchable PDF"). */
async function drawOcrText(page: PDFPage, p: PageRef, fonts: Fonts) {
  const ocr = p.ocr!;
  const font = await fonts.get('sans');
  page.setFont(font);
  const key = (page as unknown as { fontKey: PDFName }).fontKey;
  const Hd = dispSize(p, ocr.rot).h;
  const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(...displayToPdfMatrix(p.box, ocr.rot))];
  for (const ln of ocr.lines) {
    const text = safeText(font, ln.text);
    if (!text.trim()) continue;
    const size = Math.max(2, ln.h * 0.82);
    const natural = font.widthOfTextAtSize(text, size) || 1;
    const scale = (ln.w / natural) * 100;
    ops.push(
      beginText(),
      setFontAndSize(key, size),
      setTextRenderingMode(TextRenderingMode.Invisible),
      PDFOperator.of(PDFOperatorNames.SetTextHorizontalScaling, [PDFNumber.of(scale)]),
      setTextMatrix(1, 0, 0, 1, ln.x, Hd - ln.y - ln.h * 0.8),
      showText(font.encodeText(text)),
      endText(),
    );
  }
  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

function addNote(doc: PDFDocument, page: PDFPage, p: PageRef, a: Extract<Annotation, { type: 'note' }>) {
  const rot = totalRot(p);
  const [x1, y1] = dispToPdf(p.box, rot, a.x, a.y);
  const [x2, y2] = dispToPdf(p.box, rot, a.x + 22, a.y + 22);
  const c = hexToRgb(a.color);
  const annot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Text',
    Rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
    Contents: PDFHexString.fromText(a.text || ''),
    T: PDFHexString.fromText('MI PDF'),
    Name: 'Comment',
    C: [c.red, c.green, c.blue],
    F: 4,
    Open: false,
  });
  const ref = doc.context.register(annot);
  const annots = page.node.Annots();
  if (annots) annots.push(ref);
  else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
}

export function arrowHead(x1: number, y1: number, x2: number, y2: number, w: number) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.max(10, w * 4);
  const spread = Math.PI / 7;
  const p1 = [x2 - len * Math.cos(ang - spread), y2 - len * Math.sin(ang - spread)];
  const p2 = [x2 - len * Math.cos(ang + spread), y2 - len * Math.sin(ang + spread)];
  return `M ${x2} ${y2} L ${p1[0]} ${p1[1]} L ${p2[0]} ${p2[1]} Z`;
}

export function inkPath(pts: [number, number][]) {
  if (pts.length < 2) {
    const [x, y] = pts[0] || [0, 0];
    return `M ${x} ${y} L ${x + 0.1} ${y + 0.1}`;
  }
  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q ${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last[0].toFixed(2)} ${last[1].toFixed(2)}`;
  return d;
}

export function dataUrlBytes(url: string) {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, png: head.includes('image/png') };
}

/* ---------------- raster passes: safe redaction & compression ---------------- */

/**
 * Re-renders the given pages to images so that whatever was under a redaction
 * box is truly gone (not just covered). With `indices = null` every page is
 * rasterised, which is how strong compression works.
 */
export async function rasterizePages(
  bytes: Uint8Array,
  indices: number[] | null,
  dpi: number,
  quality: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Uint8Array> {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const out = await PDFDocument.create();
  const set = indices ? new Set(indices) : null;
  const total = pdf.numPages;
  for (let i = 0; i < total; i++) {
    if (set && !set.has(i)) {
      const [cp] = await out.copyPages(srcDoc, [i]);
      out.addPage(cp);
      continue;
    }
    const pg = await pdf.getPage(i + 1);
    const vp1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: dpi / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pg.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    const blob: Blob = await new Promise((res) => canvas.toBlob((b) => res(b!), 'image/jpeg', quality));
    const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const page = out.addPage([vp1.width, vp1.height]);
    page.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    canvas.width = canvas.height = 0;
    onProgress?.(i + 1, total);
  }
  out.setProducer('MI PDF · editor de PDF');
  const info = srcDoc.getTitle();
  if (info) out.setTitle(info);
  await pdf.loadingTask.destroy();
  return out.save({ useObjectStreams: true });
}

export function downloadBytes(bytes: Uint8Array | Blob, name: string, type = 'application/pdf') {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
