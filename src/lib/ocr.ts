import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import type { OcrResult } from './types';

/**
 * OCR runs fully in the browser with Tesseract 5 (LSTM neural engine, "best"
 * integer models). The engine and language models are served from /ocr (copied
 * at build time by scripts/copy-ocr-assets.mjs) and cached by the browser; the
 * document itself never leaves the device.
 */

export const OCR_LANGS: { code: string; label: string }[] = [
  { code: 'spa', label: 'Español' },
  { code: 'eng', label: 'Inglés' },
  { code: 'por', label: 'Portugués' },
  { code: 'fra', label: 'Francés' },
  { code: 'deu', label: 'Alemán' },
  { code: 'ita', label: 'Italiano' },
  { code: 'cat', label: 'Catalán' },
];

let worker: Worker | null = null;
let workerLangs = '';
let progressCb: ((p: number, status: string) => void) | null = null;

async function getWorker(langs: string[]) {
  const key = langs.join('+');
  if (worker && workerLangs === key) return worker;
  if (worker) await worker.terminate();
  const base = new URL(`${import.meta.env.BASE_URL}ocr/`, location.href).href;
  worker = await createWorker(langs, OEM.LSTM_ONLY, {
    workerPath: `${base}worker.min.js`,
    corePath: base,
    langPath: `${base}lang`,
    gzip: true,
    logger: (m) => progressCb?.(m.progress ?? 0, m.status ?? ''),
  });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.AUTO,
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
  });
  workerLangs = key;
  return worker;
}

/** Light pre-processing that helps Tesseract on phone photos and grey scans. */
function preprocess(src: HTMLCanvasElement) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  // Greyscale + gentle contrast stretch. The limits are clamped so a page that is
  // mostly paper never turns its background black.
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    d[i] = g;
    hist[g | 0]++;
  }
  const n = d.length / 4;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < n * 0.002; lo++);
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < n * 0.005; hi--);
  lo = Math.min(lo, 90);
  hi = Math.max(hi, 170);
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * @param canvas page rendered at `scale` (pixels per PDF point)
 * @param rot rotation the canvas was rendered with
 */
export async function ocrCanvas(
  canvas: HTMLCanvasElement,
  scale: number,
  rot: number,
  langs: string[],
  onProgress?: (p: number, status: string) => void,
): Promise<OcrResult> {
  progressCb = onProgress ?? null;
  const w = await getWorker(langs);
  const { data } = await w.recognize(preprocess(canvas), {}, { blocks: true, text: true });
  const lines: OcrResult['lines'] = [];
  for (const b of data.blocks ?? []) {
    for (const par of b.paragraphs) {
      for (const ln of par.lines) {
        const text = ln.words
          .filter((wd) => wd.confidence > 20)
          .map((wd) => wd.text)
          .join(' ')
          .trim();
        if (!text) continue;
        lines.push({
          x: ln.bbox.x0 / scale,
          y: ln.bbox.y0 / scale,
          w: (ln.bbox.x1 - ln.bbox.x0) / scale,
          h: (ln.bbox.y1 - ln.bbox.y0) / scale,
          text,
        });
      }
    }
  }
  progressCb = null;
  return { rot, lines, text: data.text, confidence: data.confidence };
}

export async function stopOcr() {
  if (worker) await worker.terminate();
  worker = null;
  workerLangs = '';
}
