import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Command as CommandIcon,
  Download,
  Droplets,
  FilePlus2,
  FileStack,
  Hash,
  Images,
  Keyboard,
  LayoutPanelLeft,
  Minimize2,
  Redo2,
  RotateCw,
  ScanText,
  Scissors,
  Search,
  Signature,
  Sparkles,
  Undo2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
  AlertCircle,
  Info,
  Image as ImageIcon,
  FileText,
} from 'lucide-react';
import { useStore } from './store';
import { useActions } from './actions';
import { Landing } from './components/Landing';
import { PageView } from './components/PageView';
import { Dock, TOOL_META, ToolPill } from './components/Dock';
import { PagesPanel } from './components/PagesPanel';
import { CommandPalette, type Command } from './components/CommandPalette';
import { DownloadModal, NumberingModal, OcrModal, ShortcutsModal, SignatureModal, SplitModal, WatermarkModal } from './components/Modals';
import { MOD, pickFiles } from './components/ui';
import { dispSize, mapOcrLines, totalRot, translate, uid } from './lib/geometry';
import { numberingMap } from './lib/export';
import { getTextItems } from './lib/pdf';
import { findInItems } from './lib/smart';
import type { Annotation, Rect, Tool } from './lib/types';

export default function App() {
  const store = useStore();
  const { state } = store;
  return (
    <>
      {state.doc.pages.length ? <Editor /> : <Landing />}
      <div className="toasts">
        {store.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'ok' ? <CheckCircle2 size={16} /> : t.kind === 'err' ? <AlertCircle size={16} /> : <Info size={16} />}
            {t.msg}
          </div>
        ))}
      </div>
    </>
  );
}

function Editor() {
  const store = useStore();
  const { state, dispatch, sources, toast } = store;
  const act = useActions();
  const viewerRef = useRef<HTMLDivElement>(null);
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [fileOver, setFileOver] = useState(false);
  const [hits, setHits] = useState<Map<string, Rect[]>>(new Map());
  const [activeHit, setActiveHit] = useState(0);
  const [suggest, setSuggest] = useState<null | { kind: 'scan' | 'form'; count: number }>(null);
  const clipboard = useRef<Annotation | null>(null);
  const { pages } = state.doc;
  const modal = state.modal;
  const setModal = (m: string | null) => dispatch({ type: 'ui', patch: { modal: m } });

  /* ---------------- zoom ---------------- */
  const maxW = Math.max(...pages.map((p) => dispSize(p).w));
  const fitWidth = useCallback(() => {
    const el = viewerRef.current;
    if (!el) return;
    const pad = window.innerWidth < 720 ? 76 : window.innerWidth < 980 ? 100 : 250;
    const z = Math.min(2.2, Math.max(0.3, (el.clientWidth - pad) / maxW));
    dispatch({ type: 'ui', patch: { zoom: Math.round(z * 100) / 100, fit: 'width' } });
  }, [maxW, dispatch]);

  useEffect(() => {
    if (state.fit !== 'width') return;
    fitWidth();
    const ro = new ResizeObserver(() => fitWidth());
    if (viewerRef.current) ro.observe(viewerRef.current);
    return () => ro.disconnect();
  }, [state.fit, fitWidth, state.panel]);

  const setZoom = (z: number) => {
    const el = viewerRef.current;
    const ratio = el ? (el.scrollTop + el.clientHeight / 2) / el.scrollHeight : 0;
    dispatch({ type: 'ui', patch: { zoom: Math.min(5, Math.max(0.2, Math.round(z * 100) / 100)), fit: null } });
    requestAnimationFrame(() => {
      if (el) el.scrollTop = ratio * el.scrollHeight - el.clientHeight / 2;
    });
  };

  useEffect(() => {
    const el = viewerRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom(state.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const jumpTo = useCallback((i: number) => {
    const el = viewerRef.current?.querySelector(`[data-page-index="${i}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    dispatch({ type: 'ui', patch: { currentPage: i } });
  }, [dispatch]);

  const onVisible = useCallback(
    (i: number) => {
      dispatch({ type: 'ui', patch: { currentPage: i } });
    },
    [dispatch],
  );

  /* ---------------- smart suggestions ---------------- */
  const firstSource = pages[0]?.sourceId;
  useEffect(() => {
    let alive = true;
    setSuggest(null);
    (async () => {
      const sample = pages.slice(0, 6);
      let scanned = 0;
      for (const p of sample) if (!p.ocr && (await act.isScanned(p))) scanned++;
      if (!alive) return;
      if (scanned > 0 && sample.some((p) => p.sourceId)) setSuggest({ kind: 'scan', count: scanned });
      else if (store.formFields.length) {
        setSuggest({ kind: 'form', count: new Set(store.formFields.map((f) => f.name)).size });
        setTimeout(() => alive && setSuggest((s) => (s?.kind === 'form' ? null : s)), 9000);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSource, store.formFields.length]);

  /* ---------------- search ---------------- */
  useEffect(() => {
    const q = state.search.trim();
    if (!q) {
      setHits(new Map());
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      const map = new Map<string, Rect[]>();
      for (const p of pages) {
        const rot = totalRot(p);
        const rects: Rect[] = [];
        if (p.sourceId) {
          const items = await getTextItems(sources.get(p.sourceId)!, p.index, rot);
          rects.push(...findInItems(items, q));
        }
        if (p.ocr) {
          const lines = mapOcrLines(p.box, p.ocr.rot, rot, p.ocr.lines);
          rects.push(...findInItems(lines.map((l) => ({ ...l, str: l.text })), q));
        }
        if (rects.length) map.set(p.id, rects);
      }
      if (alive) {
        setHits(map);
        setActiveHit(0);
      }
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [state.search, pages, sources]);

  const flatHits = useMemo(() => {
    const out: { pageIndex: number; i: number }[] = [];
    pages.forEach((p, pi) => hits.get(p.id)?.forEach((_, i) => out.push({ pageIndex: pi, i })));
    return out;
  }, [hits, pages]);

  const gotoHit = (k: number) => {
    if (!flatHits.length) return;
    const n = (k + flatHits.length) % flatHits.length;
    setActiveHit(n);
    const h = flatHits[n];
    const page = pages[h.pageIndex];
    const r = hits.get(page.id)![h.i];
    const el = viewerRef.current?.querySelector(`[data-page-index="${h.pageIndex}"]`) as HTMLElement | null;
    const v = viewerRef.current;
    if (el && v) v.scrollTo({ top: el.offsetTop + r.y * state.zoom - v.clientHeight / 3, behavior: 'smooth' });
  };

  /* ---------------- images & signatures ---------------- */
  async function insertImage(src: string, signature = false) {
    const img = new Image();
    img.src = src;
    await img.decode();
    const p = pages[state.currentPage] ?? pages[0];
    const { w: W, h: H } = dispSize(p);
    let w = signature ? Math.min(170, W * 0.35) : Math.min(W * 0.5, img.naturalWidth * 0.75);
    let h = (w * img.naturalHeight) / img.naturalWidth;
    if (h > H * 0.6) {
      h = H * 0.6;
      w = (h * img.naturalWidth) / img.naturalHeight;
    }
    const x = signature ? W - w - W * 0.12 : (W - w) / 2;
    const y = signature ? H * 0.72 : (H - h) / 2;
    store.addAnn({ id: uid(), pageId: p.id, type: 'image', x, y, w, h, src, signature });
    dispatch({ type: 'ui', patch: { tool: 'select' } });
    toast(signature ? 'Firma colocada: arrástrala a su sitio' : 'Imagen insertada', 'ok');
  }

  async function pickImage() {
    const [f] = await pickFiles('image/png,image/jpeg,image/webp,image/gif', false);
    if (f) insertImage(await fileToDataUrl(f));
  }

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      const typing = t instanceof Element && t.closest('input, textarea, select, [contenteditable]');
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'k') {
        e.preventDefault();
        setPalette((x) => !x);
        return;
      }
      if (mod && k === 's') {
        e.preventDefault();
        setModal('download');
        return;
      }
      if (mod && k === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => (document.querySelector('.searchbar input') as HTMLInputElement | null)?.select(), 0);
        return;
      }
      if (mod && e.shiftKey && k === 'o') {
        e.preventDefault();
        setModal('ocr');
        return;
      }
      if (typing || modal || palette) return;
      if (mod && k === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
        return;
      }
      if (mod && (k === '=' || k === '+')) {
        e.preventDefault();
        setZoom(state.zoom * 1.2);
        return;
      }
      if (mod && k === '-') {
        e.preventDefault();
        setZoom(state.zoom / 1.2);
        return;
      }
      if (mod && k === '0') {
        e.preventDefault();
        fitWidth();
        return;
      }
      const sel = state.doc.annotations.find((a) => a.id === state.selected);
      if (mod && k === 'c' && sel) {
        clipboard.current = sel;
        return;
      }
      if (mod && k === 'd' && sel) {
        e.preventDefault();
        store.addAnn({ ...translate(sel, 12, 12), id: uid() } as Annotation);
        return;
      }
      if (mod && k === 'a') {
        e.preventDefault();
        dispatch({ type: 'ui', patch: { selectedPages: pages.map((p) => p.id) } });
        return;
      }
      if (mod) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault();
        store.removeAnn(sel.id);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedPages.length) {
        e.preventDefault();
        act.deletePages(state.selectedPages);
        return;
      }
      if (sel && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key] as [number, number];
        store.commit((doc) => ({ ...doc, annotations: doc.annotations.map((a) => (a.id === sel.id ? translate(a, dx, dy) : a)) }));
        return;
      }
      if (!sel && (e.key === 'PageDown' || e.key === 'PageUp')) {
        e.preventDefault();
        jumpTo(Math.max(0, Math.min(pages.length - 1, state.currentPage + (e.key === 'PageDown' ? 1 : -1))));
        return;
      }
      if (e.key === 'Escape') {
        dispatch({ type: 'ui', patch: { tool: 'select', selected: null, editing: null, selectedPages: [] } });
        setSearchOpen(false);
        setMenu(false);
        return;
      }
      if (k === 'i') return void pickImage();
      if (k === 's') return void setModal('signature');
      const tool = (Object.keys(TOOL_META) as Tool[]).find((tk) => TOOL_META[tk].key.toLowerCase() === k);
      if (tool) dispatch({ type: 'ui', patch: { tool, selected: null, editing: null } });
      if (k === '?') setModal('shortcuts');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------------- paste: images & copied annotations ---------------- */
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea')) return;
      const file = Array.from(e.clipboardData?.files || []).find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        insertImage(await fileToDataUrl(file));
        return;
      }
      const c = clipboard.current;
      if (c) {
        e.preventDefault();
        const page = pages[state.currentPage];
        store.addAnn({ ...translate(c, c.pageId === page.id ? 14 : 0, c.pageId === page.id ? 14 : 0), id: uid(), pageId: page.id } as Annotation);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  /* ---------------- unsaved changes ---------------- */
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (state.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [state.dirty]);

  /* ---------------- commands ---------------- */
  const commands: Command[] = useMemo(() => {
    const T = (tool: Tool, words = ''): Command => ({
      id: 'tool-' + tool,
      group: 'Herramientas',
      label: TOOL_META[tool].label,
      desc: TOOL_META[tool].hint,
      keys: TOOL_META[tool].key,
      icon: TOOL_META[tool].icon,
      words,
      run: () => dispatch({ type: 'ui', patch: { tool, selected: null } }),
    });
    const all = pages.map((p) => p.id);
    return [
      { id: 'download', group: 'Documento', label: 'Descargar PDF', keys: `${MOD} S`, icon: <Download size={16} />, words: 'guardar exportar save', run: () => setModal('download') },
      { id: 'merge', group: 'Organizar', label: 'Unir PDF', desc: 'añade otros PDF o imágenes al final', icon: <FileStack size={16} />, words: 'combinar juntar merge anexar', run: async () => act.openFiles(await pickFiles('application/pdf,image/*'), 'append') },
      { id: 'split', group: 'Organizar', label: 'Dividir o extraer páginas', icon: <Scissors size={16} />, words: 'separar split cortar extraer', run: () => setModal('split') },
      { id: 'number', group: 'Organizar', label: 'Foliar / numerar páginas', icon: <Hash size={16} />, words: 'folio numeracion paginas bates numeros', run: () => setModal('numbering') },
      { id: 'ocr', group: 'Organizar', label: 'Reconocer texto (OCR)', desc: 'escaneos a texto buscable', keys: `${MOD} ⇧ O`, icon: <ScanText size={16} />, words: 'escaneado ocr tesseract reconocimiento', run: () => setModal('ocr') },
      { id: 'compress', group: 'Organizar', label: 'Comprimir PDF', icon: <Minimize2 size={16} />, words: 'reducir peso tamaño optimizar', run: () => setModal('compress') },
      { id: 'watermark', group: 'Organizar', label: 'Marca de agua', icon: <Droplets size={16} />, words: 'sello confidencial borrador', run: () => setModal('watermark') },
      { id: 'rotate-all', group: 'Organizar', label: 'Girar todas las páginas', icon: <RotateCw size={16} />, words: 'rotar', run: () => act.rotatePages(all, 90) },
      { id: 'rotate-cur', group: 'Organizar', label: 'Girar página actual', icon: <RotateCw size={16} />, words: 'rotar', run: () => act.rotatePages([pages[state.currentPage].id], 90) },
      { id: 'delete-cur', group: 'Organizar', label: 'Eliminar página actual', icon: <X size={16} />, words: 'borrar quitar', run: () => act.deletePages([pages[state.currentPage].id]) },
      { id: 'blank', group: 'Organizar', label: 'Insertar página en blanco', icon: <FilePlus2 size={16} />, words: 'nueva añadir', run: () => act.insertBlank() },
      { id: 'reverse', group: 'Organizar', label: 'Invertir orden de páginas', icon: <ArrowDownUp size={16} />, words: 'reordenar', run: () => act.reversePages() },
      { id: 'images', group: 'Organizar', label: 'Exportar páginas como JPG', icon: <Images size={16} />, words: 'imagen convertir pdf a jpg', run: () => act.exportImages(state.selectedPages.length ? state.selectedPages : all) },
      { id: 'sign', group: 'Herramientas', label: 'Firmar', keys: 'S', icon: <Signature size={16} />, words: 'firma rubrica', run: () => setModal('signature') },
      { id: 'image', group: 'Herramientas', label: 'Insertar imagen', keys: 'I', icon: <ImageIcon size={16} />, words: 'foto logo', run: pickImage },
      T('edit', 'modificar corregir cambiar reemplazar'),
      T('text', 'escribir agregar'),
      T('highlight', 'marcar subrayador'),
      T('underline'),
      T('strike', 'tachado'),
      T('draw', 'lapiz mano alzada'),
      T('rect', 'cuadro forma'),
      T('ellipse', 'circulo forma'),
      T('line', 'forma'),
      T('arrow', 'forma'),
      T('note', 'comentario nota'),
      T('whiteout', 'tipex borrar tapar'),
      T('redact', 'censura ocultar tachar datos privacidad'),
      { id: 'search', group: 'Ver', label: 'Buscar en el documento', keys: `${MOD} F`, icon: <Search size={16} />, run: () => setSearchOpen(true) },
      { id: 'fit', group: 'Ver', label: 'Ajustar al ancho', keys: `${MOD} 0`, icon: <ZoomIn size={16} />, run: fitWidth },
      { id: 'panel', group: 'Ver', label: state.panel ? 'Ocultar panel de páginas' : 'Mostrar panel de páginas', icon: <LayoutPanelLeft size={16} />, run: () => dispatch({ type: 'ui', patch: { panel: state.panel ? null : 'pages' } }) },
      { id: 'shortcuts', group: 'Ver', label: 'Atajos de teclado', keys: '?', icon: <Keyboard size={16} />, run: () => setModal('shortcuts') },
      { id: 'new', group: 'Documento', label: 'Abrir otro documento', icon: <FileText size={16} />, words: 'nuevo cerrar', run: async () => {
        const files = await pickFiles('application/pdf,image/*');
        if (files.length && (!state.dirty || window.confirm('Tienes cambios sin descargar. ¿Abrir otro documento de todos modos?'))) act.openFiles(files);
      } },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, state.currentPage, state.selectedPages, state.panel, state.dirty]);

  const numbers = useMemo(() => numberingMap(pages, state.doc.settings.numbering), [pages, state.doc.settings.numbering]);

  let hitCounter = 0;
  const activeHitPos = flatHits[activeHit];

  return (
    <div className="app">
      <header className="topbar">
        <div
          className="brand"
          onClick={() => {
            if (!state.dirty || window.confirm('Tienes cambios sin descargar. ¿Cerrar el documento?')) dispatch({ type: 'load', doc: { ...state.doc, pages: [] }, fileName: '' });
          }}
          title="Cerrar documento"
        >
          <span className="brand-name">MI PDF</span>
          <span className="dot" />
        </div>
        <input
          className="filename"
          value={state.fileName}
          onChange={(e) => dispatch({ type: 'ui', patch: { fileName: e.target.value } })}
          aria-label="Nombre del documento"
          size={Math.max(8, state.fileName.length)}
        />
        {state.dirty && <span className="dirty-dot" title="Cambios sin descargar" />}
        <div className="sep" />
        <button className="icon-btn" disabled={!state.past.length} onClick={() => dispatch({ type: 'undo' })} title={`Deshacer (${MOD} Z)`}>
          <Undo2 size={18} />
        </button>
        <button className="icon-btn" disabled={!state.future.length} onClick={() => dispatch({ type: 'redo' })} title={`Rehacer (${MOD} ⇧ Z)`}>
          <Redo2 size={18} />
        </button>
        <div className="sep" />
        <div className="zoom">
          <button className="icon-btn" onClick={() => setZoom(state.zoom / 1.2)} title="Alejar">
            <ZoomOut size={16} />
          </button>
          <button className="pct" onClick={fitWidth} title="Ajustar al ancho">
            {Math.round(state.zoom * 100)}%
          </button>
          <button className="icon-btn" onClick={() => setZoom(state.zoom * 1.2)} title="Acercar">
            <ZoomIn size={16} />
          </button>
        </div>
        <span className="page-count" style={{ color: 'var(--muted)', fontSize: 12.5, fontVariantNumeric: 'tabular-nums', marginLeft: 4 }}>
          {state.currentPage + 1} / {pages.length}
        </span>
        <div className="spacer" />
        <button className="cmdk-hint" onClick={() => setPalette(true)}>
          <CommandIcon size={15} />
          <span className="grow">Buscar herramienta…</span>
          <kbd>{MOD} K</kbd>
        </button>
        <button className="icon-btn" onClick={() => setSearchOpen((x) => !x)} title={`Buscar texto (${MOD} F)`}>
          <Search size={18} />
        </button>
        <div style={{ position: 'relative' }}>
          <button className="btn sm" onClick={() => setMenu((x) => !x)}>
            <Wand2 size={15} /> <span className="tools-label">Herramientas</span> <ChevronDown size={14} />
          </button>
          {menu && (
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 39 }} onClick={() => setMenu(false)} />
              <div className="menu" onClick={() => setMenu(false)}>
                <div className="menu-label">Organizar</div>
                {['merge', 'split', 'number', 'watermark', 'compress', 'ocr', 'images'].map((id) => {
                  const c = commands.find((x) => x.id === id)!;
                  return (
                    <button key={id} className="menu-item" onClick={c.run}>
                      {c.icon}
                      <span className="grow">
                        {c.label}
                        {c.desc && <small>{c.desc}</small>}
                      </span>
                    </button>
                  );
                })}
                <div className="menu-label">Más</div>
                <button className="menu-item" onClick={() => setModal('shortcuts')}>
                  <Keyboard size={16} />
                  <span className="grow">Atajos de teclado</span>
                  <kbd>?</kbd>
                </button>
              </div>
            </>
          )}
        </div>
        <button className={`icon-btn ${state.panel ? 'on' : ''}`} onClick={() => dispatch({ type: 'ui', patch: { panel: state.panel ? null : 'pages' } })} title="Panel de páginas">
          <LayoutPanelLeft size={18} style={{ transform: 'scaleX(-1)' }} />
        </button>
        <button className="btn accent sm" onClick={() => setModal('download')}>
          <Download size={15} /> <span className="tools-label">Descargar</span>
        </button>
      </header>

      <div className="workspace">
        <div
          className="viewer"
          ref={viewerRef}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setFileOver(true);
            }
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setFileOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setFileOver(false);
            const files = Array.from(e.dataTransfer.files);
            const imgs = files.filter((f) => f.type.startsWith('image/'));
            if (files.length === 1 && imgs.length === 1) fileToDataUrl(imgs[0]).then((u) => insertImage(u));
            else if (files.length) act.openFiles(files, 'append');
          }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('pages-col')) {
              dispatch({ type: 'ui', patch: { selected: null, editing: null } });
            }
          }}
        >
          <div className="pages-col">
            {pages.map((p, i) => {
              const ph = hits.get(p.id);
              const base = hitCounter;
              hitCounter += ph?.length ?? 0;
              return (
                <PageView
                  key={p.id}
                  page={p}
                  index={i}
                  zoom={state.zoom}
                  current={i === state.currentPage}
                  numberLabel={numbers.get(p.id)}
                  hits={ph}
                  activeHit={activeHitPos && activeHitPos.pageIndex === i ? activeHit - base : undefined}
                  onVisible={onVisible}
                />
              );
            })}
          </div>
        </div>
        {state.panel && <PagesPanel onJump={jumpTo} />}

        <Dock onImage={pickImage} onSignature={() => setModal('signature')} onOcr={() => setModal('ocr')} />
        <ToolPill />

        {suggest && (
          <div className="suggest">
            <span className="ico">
              <Sparkles size={15} />
            </span>
            {suggest.kind === 'scan' ? (
              <>
                <span>Este documento parece escaneado. Reconoce su texto para poder buscarlo, copiarlo y editarlo.</span>
                <button className="btn sm primary" onClick={() => { setSuggest(null); setModal('ocr'); }}>
                  <ScanText size={14} /> Hacer OCR
                </button>
              </>
            ) : (
              <span>
                Este PDF tiene <b>{suggest.count}</b> campo{suggest.count === 1 ? '' : 's'} rellenable{suggest.count === 1 ? '' : 's'}. Haz clic en ellos para escribir.
              </span>
            )}
            <button className="icon-btn" onClick={() => setSuggest(null)} title="Cerrar">
              <X size={15} />
            </button>
          </div>
        )}

        {searchOpen && (
          <div className="searchbar">
            <Search size={15} color="var(--muted)" />
            <input
              autoFocus
              placeholder="Buscar en el documento"
              value={state.search}
              onChange={(e) => dispatch({ type: 'ui', patch: { search: e.target.value } })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') gotoHit(activeHit + (e.shiftKey ? -1 : 1));
                if (e.key === 'Escape') {
                  setSearchOpen(false);
                  dispatch({ type: 'ui', patch: { search: '' } });
                }
              }}
            />
            <span className="count">{state.search ? (flatHits.length ? `${activeHit + 1}/${flatHits.length}` : '0') : ''}</span>
            <button className="icon-btn" onClick={() => gotoHit(activeHit - 1)} title="Anterior">
              <ChevronUp size={16} />
            </button>
            <button className="icon-btn" onClick={() => gotoHit(activeHit + 1)} title="Siguiente">
              <ChevronDown size={16} />
            </button>
            <button
              className="icon-btn"
              onClick={() => {
                setSearchOpen(false);
                dispatch({ type: 'ui', patch: { search: '' } });
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {fileOver && <div className="file-drop-overlay">Suelta para añadir al documento</div>}
      </div>

      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      {modal === 'download' && <DownloadModal onClose={() => setModal(null)} />}
      {modal === 'compress' && <DownloadModal onClose={() => setModal(null)} initialCompress="balanced" />}
      {modal === 'numbering' && <NumberingModal onClose={() => setModal(null)} />}
      {modal === 'watermark' && <WatermarkModal onClose={() => setModal(null)} />}
      {modal === 'split' && <SplitModal onClose={() => setModal(null)} />}
      {modal === 'ocr' && <OcrModal onClose={() => setModal(null)} />}
      {modal === 'shortcuts' && <ShortcutsModal onClose={() => setModal(null)} />}
      {modal === 'signature' && (
        <SignatureModal
          onClose={() => setModal(null)}
          onInsert={(u) => {
            setModal(null);
            insertImage(u, true);
          }}
        />
      )}
    </div>
  );
}

async function fileToDataUrl(f: File): Promise<string> {
  if (f.type !== 'image/png' && f.type !== 'image/jpeg') {
    // pdf-lib only embeds PNG/JPEG: convert anything else (WebP, GIF…) to PNG.
    const bmp = await createImageBitmap(f);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    return c.toDataURL('image/png');
  }
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = rej;
    r.readAsDataURL(f);
  });
}
