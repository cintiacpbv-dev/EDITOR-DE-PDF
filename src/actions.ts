import { zipSync } from 'fflate';
import { useStore } from './store';
import { blankPage, countChars, imagesToPdf, isImage, isPdf, loadSource, pagesOf, readFormFields, renderPage } from './lib/pdf';
import { buildPdf, downloadBytes, rasterizePages } from './lib/export';
import { mapOcrLines, norm, rotateAnnotation, totalRot, uid } from './lib/geometry';
import { emptyDoc } from './store';
import type { FormField, PageRef } from './lib/types';
import { ocrCanvas } from './lib/ocr';

const baseName = (n: string) => n.replace(/\.[^.]+$/, '') || 'documento';

export function useActions() {
  const store = useStore();
  const { state, dispatch, sources, addSource, setFormFields, commit, toast } = store;

  async function filesToSources(files: File[]) {
    const pdfs = files.filter(isPdf);
    const imgs = files.filter(isImage);
    const out = [];
    for (const f of pdfs) {
      try {
        out.push(await loadSource(f.name, new Uint8Array(await f.arrayBuffer())));
      } catch (e) {
        const msg = String((e as Error)?.name || e);
        toast(
          msg.includes('Password')
            ? `«${f.name}» está protegido con contraseña. Quítale la contraseña e inténtalo de nuevo.`
            : `No se pudo abrir «${f.name}». ¿Es un PDF válido?`,
          'err',
        );
      }
    }
    if (imgs.length) {
      const bytes = await imagesToPdf(imgs);
      out.push(await loadSource(imgs.length === 1 ? imgs[0].name : 'Imágenes', bytes));
    }
    if (!pdfs.length && !imgs.length) toast('Ese tipo de archivo no es compatible. Usa PDF, JPG o PNG.', 'err');
    return out;
  }

  /** Open files: replace the document, or append pages (merge). */
  async function openFiles(files: File[], mode: 'replace' | 'append' = 'replace', at?: number) {
    if (!files.length) return;
    const srcs = await filesToSources(files);
    if (!srcs.length) return;
    const newPages: PageRef[] = [];
    const fields: FormField[] = [];
    for (const s of srcs) {
      addSource(s);
      newPages.push(...(await pagesOf(s)));
      fields.push(...(await readFormFields(s)));
    }
    if (mode === 'replace' || !state.doc.pages.length) {
      setFormFields(fields);
      dispatch({ type: 'load', doc: { ...emptyDoc(), pages: newPages }, fileName: baseName(srcs[0].name) });
      if (srcs.length > 1) toast(`${srcs.length} archivos unidos en un solo documento`, 'ok');
    } else {
      setFormFields((f) => [...f, ...fields]);
      commit((d) => {
        const pages = [...d.pages];
        pages.splice(at ?? pages.length, 0, ...newPages);
        return { ...d, pages };
      });
      toast(`${newPages.length} página${newPages.length === 1 ? '' : 's'} añadida${newPages.length === 1 ? '' : 's'}`, 'ok');
    }
  }

  function newBlankDocument() {
    dispatch({ type: 'load', doc: { ...emptyDoc(), pages: [blankPage()] }, fileName: 'documento-nuevo' });
  }

  function insertBlank(after?: number) {
    const ref = state.doc.pages[after ?? state.currentPage];
    const p = blankPage(ref ? ref.box[2] : undefined, ref ? ref.box[3] : undefined);
    if (ref && totalRot(ref) % 180 !== 0) p.rotation = 90;
    commit((d) => {
      const pages = [...d.pages];
      pages.splice((after ?? state.currentPage) + 1, 0, p);
      return { ...d, pages };
    });
  }

  function rotatePages(ids: string[], delta: number) {
    commit((d) => {
      const set = new Set(ids);
      const changed = new Map<string, { from: number; to: number; page: PageRef }>();
      const pages = d.pages.map((p) => {
        if (!set.has(p.id)) return p;
        const np = { ...p, rotation: norm(p.rotation + delta) };
        changed.set(p.id, { from: totalRot(p), to: totalRot(np), page: np });
        return np;
      });
      const annotations = d.annotations.map((a) => {
        const c = changed.get(a.pageId);
        return c ? rotateAnnotation(a, c.page.box, c.from, c.to) : a;
      });
      return { ...d, pages, annotations };
    });
  }

  function deletePages(ids: string[]) {
    if (ids.length >= state.doc.pages.length) {
      toast('Un PDF necesita al menos una página', 'err');
      return;
    }
    const set = new Set(ids);
    commit((d) => ({
      ...d,
      pages: d.pages.filter((p) => !set.has(p.id)),
      annotations: d.annotations.filter((a) => !set.has(a.pageId)),
    }));
    dispatch({ type: 'ui', patch: { selectedPages: [], currentPage: Math.min(state.currentPage, state.doc.pages.length - ids.length - 1) } });
    toast(`${ids.length} página${ids.length === 1 ? '' : 's'} eliminada${ids.length === 1 ? '' : 's'} · Ctrl+Z para deshacer`, 'info');
  }

  function duplicatePages(ids: string[]) {
    commit((d) => {
      const pages: PageRef[] = [];
      const anns = [...d.annotations];
      for (const p of d.pages) {
        pages.push(p);
        if (ids.includes(p.id)) {
          const np = { ...p, id: uid() };
          pages.push(np);
          for (const a of d.annotations) if (a.pageId === p.id) anns.push({ ...a, id: uid(), pageId: np.id });
        }
      }
      return { ...d, pages, annotations: anns };
    });
  }

  function movePages(ids: string[], toIndex: number) {
    commit((d) => {
      const moving = d.pages.filter((p) => ids.includes(p.id));
      const rest = d.pages.filter((p) => !ids.includes(p.id));
      const before = d.pages.slice(0, toIndex).filter((p) => !ids.includes(p.id)).length;
      rest.splice(before, 0, ...moving);
      return { ...d, pages: rest };
    });
  }

  function reversePages() {
    commit((d) => ({ ...d, pages: [...d.pages].reverse() }));
  }

  const build = (pageIds?: string[]) =>
    buildPdf(state.doc, sources, store.formFields, { pageIds, title: state.fileName });

  async function download(opts: { compress?: 'none' | 'balanced' | 'strong'; pageIds?: string[]; name?: string; onProgress?: (d: number, t: number) => void } = {}) {
    let bytes = await build(opts.pageIds);
    if (opts.compress === 'balanced') bytes = await smallest(bytes, await rasterizePages(bytes, null, 150, 0.72, opts.onProgress));
    if (opts.compress === 'strong') bytes = await smallest(bytes, await rasterizePages(bytes, null, 100, 0.5, opts.onProgress));
    const name = opts.name || `${state.fileName || 'documento'}.pdf`;
    downloadBytes(bytes, name.endsWith('.pdf') ? name : `${name}.pdf`);
    dispatch({ type: 'ui', patch: { dirty: false } });
    return bytes.length;
  }

  async function smallest(a: Uint8Array, b: Uint8Array) {
    return b.length < a.length ? b : a;
  }

  /** Split into several PDFs; one file → direct download, several → ZIP. */
  async function split(groups: string[][], prefix: string) {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < groups.length; i++) {
      files[`${prefix}-${String(i + 1).padStart(2, '0')}.pdf`] = await build(groups[i]);
    }
    const names = Object.keys(files);
    if (names.length === 1) downloadBytes(files[names[0]], names[0]);
    else downloadBytes(zipSync(files, { level: 0 }), `${prefix}-dividido.zip`, 'application/zip');
  }

  async function exportImages(pageIds: string[]) {
    const files: Record<string, Uint8Array> = {};
    for (const id of pageIds) {
      const p = state.doc.pages.find((x) => x.id === id)!;
      const bytes = await build([id]);
      const src = await loadSource('tmp', bytes);
      const c = await renderPage(src, { ...p, sourceId: src.id, index: 0 }, 2, totalRot(p));
      await src.pdf.loadingTask.destroy();
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.92));
      const n = state.doc.pages.indexOf(p) + 1;
      files[`${state.fileName}-p${String(n).padStart(3, '0')}.jpg`] = new Uint8Array(await blob.arrayBuffer());
    }
    const names = Object.keys(files);
    if (names.length === 1) downloadBytes(new Blob([files[names[0]] as BlobPart], { type: 'image/jpeg' }), names[0]);
    else downloadBytes(zipSync(files, { level: 0 }), `${state.fileName}-imagenes.zip`, 'application/zip');
  }

  /** Is this page a scan (no real text)? */
  async function isScanned(p: PageRef) {
    if (!p.sourceId) return false;
    return (await countChars(sources.get(p.sourceId)!, p.index)) < 12;
  }

  async function runOcr(pageIds: string[], langs: string[], onProgress: (page: number, total: number, p: number, status: string) => void) {
    const results = new Map<string, PageRef['ocr']>();
    for (let i = 0; i < pageIds.length; i++) {
      const p = state.doc.pages.find((x) => x.id === pageIds[i]);
      if (!p || !p.sourceId) continue;
      const rot = totalRot(p);
      // ~300 dpi works best for Tesseract, capped for very large pages.
      const longest = Math.max(p.box[2], p.box[3]);
      const scale = Math.min(300 / 72, 4200 / longest);
      const canvas = await renderPage(sources.get(p.sourceId), p, scale, rot);
      const res = await ocrCanvas(canvas, scale, rot, langs, (pr, st) => onProgress(i, pageIds.length, pr, st));
      canvas.width = canvas.height = 0;
      results.set(p.id, res);
    }
    commit((d) => ({
      ...d,
      pages: d.pages.map((p) => (results.has(p.id) ? { ...p, ocr: results.get(p.id) } : p)),
    }));
    return results;
  }

  return {
    openFiles,
    newBlankDocument,
    insertBlank,
    rotatePages,
    deletePages,
    duplicatePages,
    movePages,
    reversePages,
    download,
    split,
    exportImages,
    isScanned,
    runOcr,
    build,
    mapOcrLines,
  };
}
