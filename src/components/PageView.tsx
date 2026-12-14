import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import { useStore } from '../store';
import type { Annotation, FormField, PageRef, Rect, TextAnn } from '../lib/types';
import { bounds, dispSize, intersects, pdfToDisp, resize, totalRot, translate, uid } from '../lib/geometry';
import { getTextItems, hiddenOpsFilter, type TextItem } from '../lib/pdf';
import { extractImage, getPageImages, type PdfImage } from '../lib/images';
import { arrowHead, BASELINE, CSS_FONT, inkPath } from '../lib/export';
import { measureLines, sampleColors, snapSelection } from '../lib/smart';
import { ContextBar } from './ContextBar';
import type { RenderTask } from 'pdfjs-dist';

interface Props {
  page: PageRef;
  index: number;
  zoom: number;
  current: boolean;
  numberLabel?: string;
  hits?: Rect[];
  activeHit?: number;
  onVisible: (index: number) => void;
}

type Drag =
  | { kind: 'move'; id: string; start: [number, number]; orig: Annotation; before: unknown | null }
  | { kind: 'resize'; id: string; handle: string; start: [number, number]; orig: Annotation; box: Rect; before: unknown }
  | { kind: 'draw'; points: [number, number][] }
  | { kind: 'shape'; start: [number, number]; end: [number, number] };

const SNAP_TOOLS = new Set(['highlight', 'underline', 'strike']);
/** Where to put the caret when a text box opens for editing (by annotation id). */
const pendingCaret = new Map<string, number>();
const dpr = () => Math.min(window.devicePixelRatio || 1, 2.5);

export const PageView = memo(function PageView({ page, index, zoom, current, numberLabel, hits, activeHit, onVisible }: Props) {
  const store = useStore();
  const { state, dispatch, sources, formFields } = store;
  const { tool, style, selected, editing } = state;
  const rot = totalRot(page);
  const { w: W, h: H } = dispSize(page);
  const src = page.sourceId ? sources.get(page.sourceId) : undefined;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(index < 3);
  const [rendered, setRendered] = useState(false);
  const [items, setItems] = useState<TextItem[] | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const renderScale = useRef(1);
  const hiddenKey = page.removedImages?.map((r) => r.op).join(',') ?? '';
  const [pdfImages, setPdfImages] = useState<PdfImage[]>([]);
  const [detaching, setDetaching] = useState<number | null>(null);

  /* ---------- visibility ---------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          setVisible(e.isIntersecting);
          if (e.isIntersecting && e.intersectionRatio > 0.35) onVisible(index);
        }
      },
      { rootMargin: '900px 0px', threshold: [0, 0.35, 0.6] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [index, onVisible]);

  /* ---------- canvas rendering ---------- */
  useEffect(() => {
    if (!visible) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    const scale = zoom * dpr();
    const t = setTimeout(async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (!src) {
        canvas.width = Math.ceil(W * scale);
        canvas.height = Math.ceil(H * scale);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderScale.current = scale;
        setRendered(true);
        return;
      }
      try {
        const p = await src.pdf.getPage(page.index + 1);
        if (cancelled) return;
        // Render off-screen first so zooming doesn't flash white.
        const off = document.createElement('canvas');
        const vp = p.getViewport({ scale, rotation: rot });
        off.width = Math.ceil(vp.width);
        off.height = Math.ceil(vp.height);
        task = p.render({ canvas: off, viewport: vp, operationsFilter: hiddenOpsFilter(page) });
        await task.promise;
        if (cancelled) return;
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.getContext('2d')!.drawImage(off, 0, 0);
        renderScale.current = scale;
        setRendered(true);
      } catch {
        /* cancelled */
      }
    }, rendered ? 120 : 0);
    return () => {
      cancelled = true;
      clearTimeout(t);
      task?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, zoom, rot, src, page.index, W, H, hiddenKey]);

  /* ---------- text items for smart tools ---------- */
  // Text positions are preloaded for visible pages so smart tools work instantly.
  useEffect(() => {
    if (!src || !visible) return;
    let alive = true;
    getTextItems(src, page.index, rot).then((it) => alive && setItems(it));
    return () => {
      alive = false;
    };
  }, [src, page.index, rot, visible]);

  /* ---------- embedded images (select & move them) ---------- */
  useEffect(() => {
    if (tool !== 'select' || !src || !visible) return;
    let alive = true;
    getPageImages(src, page.index).then((imgs) => alive && setPdfImages(imgs));
    return () => {
      alive = false;
    };
  }, [tool, src, page.index, visible]);
  const liveImages = pdfImages.filter((im) => !page.removedImages?.some((r) => r.op === im.op));

  async function detachImage(img: PdfImage, e: React.PointerEvent) {
    if (!src || detaching !== null) return;
    e.preventDefault();
    e.stopPropagation();
    const down = local(e);
    let last = down;
    let released = false;
    const mv = (ev: PointerEvent) => (last = local(ev));
    const upEarly = () => (released = true);
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', upEarly);
    setDetaching(img.op);
    try {
      const url = await extractImage(src, page.index, img, rot);
      const a1 = pdfToDisp(page.box, rot, img.rect[0], img.rect[1]);
      const a2 = pdfToDisp(page.box, rot, img.rect[2], img.rect[3]);
      const base: Annotation = {
        id: uid(),
        pageId: page.id,
        type: 'image',
        x: Math.min(a1[0], a2[0]),
        y: Math.min(a1[1], a2[1]),
        w: Math.abs(a1[0] - a2[0]),
        h: Math.abs(a1[1] - a2[1]),
        src: url,
        fromPdf: true,
      };
      const placed = translate(base, last[0] - down[0], last[1] - down[1]);
      store.commit((d) => ({
        ...d,
        pages: d.pages.map((p) => (p.id === page.id ? { ...p, removedImages: [...(p.removedImages ?? []), { op: img.op, rect: img.rect }] } : p)),
        annotations: [...d.annotations, placed],
      }));
      dispatch({ type: 'ui', patch: { selected: base.id, editing: null } });
      if (!released) startDrag(e, { kind: 'move', id: base.id, start: down, orig: base, before: null });
    } catch (err) {
      console.error(err);
      store.toast('No se pudo separar esta imagen', 'err');
    } finally {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', upEarly);
      setDetaching(null);
    }
  }

  const anns = state.doc.annotations.filter((a) => a.pageId === page.id);
  const fields = src ? formFields.filter((f) => f.sourceId === src.id && f.pageIndex === page.index) : [];

  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = layerRef.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
  };

  /* ---------- pointer handling ---------- */
  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('.form-field, .ctx, textarea, .note-pop')) return;
    const pt = local(e);
    dispatch({ type: 'ui', patch: { currentPage: index } });
    const annEl = target.closest('[data-ann]') as HTMLElement | null;
    const annId = annEl?.dataset.ann;
    const handle = target.dataset.handle;

    // Clicking an existing text box with a text tool edits it, caret where clicked.
    if (annId && !handle && (tool === 'text' || tool === 'edit')) {
      const a = anns.find((x) => x.id === annId);
      if (a?.type === 'text') {
        e.preventDefault();
        pendingCaret.set(a.id, caretIndex(a, pt[0], pt[1]));
        dispatch({ type: 'ui', patch: { selected: a.id, editing: a.id } });
        return;
      }
    }

    if (tool === 'select' || (annId && (tool === 'text' || tool === 'note'))) {
      if (handle && selected) {
        const a = anns.find((x) => x.id === selected)!;
        startDrag(e, { kind: 'resize', id: a.id, handle, start: pt, orig: a, box: bounds(a), before: state.doc });
        return;
      }
      if (annId) {
        const a = anns.find((x) => x.id === annId)!;
        if (editing === annId) return;
        dispatch({ type: 'ui', patch: { selected: annId, editing: a.type === 'note' ? annId : null } });
        startDrag(e, { kind: 'move', id: annId, start: pt, orig: a, before: state.doc });
        return;
      }
      dispatch({ type: 'ui', patch: { selected: null, editing: null } });
      return;
    }

    e.preventDefault();
    switch (tool) {
      case 'text': {
        const a: TextAnn = {
          id: uid(),
          pageId: page.id,
          type: 'text',
          x: pt[0],
          y: pt[1] - style.size * 0.6,
          w: 40,
          h: style.size * 1.2,
          text: '',
          size: style.size,
          color: style.color === '#FFFFFF' ? '#1B1A17' : style.color,
          font: style.font,
          bold: false,
          italic: false,
          align: 'left',
          bg: null,
          auto: true,
        };
        store.addAnn(a);
        dispatch({ type: 'ui', patch: { editing: a.id, tool: 'select' } });
        return;
      }
      case 'edit': {
        const it = items?.find((t) => pt[0] >= t.x - 1 && pt[0] <= t.x + t.w + 1 && pt[1] >= t.y - 1 && pt[1] <= t.y + t.h + 1);
        if (!it) {
          store.toast('Haz clic sobre un texto del documento para editarlo', 'info');
          return;
        }
        const top = it.y + it.size - BASELINE[it.font] * it.size;
        const box = { x: it.x, y: top, w: it.w, h: it.size * 1.2 };
        const [bg, fg] = canvasRef.current
          ? sampleColors(canvasRef.current, { x: it.x, y: it.y, w: it.w, h: it.h }, renderScale.current)
          : ['#ffffff', '#111111'];
        const a: TextAnn = {
          id: uid(),
          pageId: page.id,
          type: 'text',
          ...box,
          w: box.w + 2,
          text: it.str,
          size: Math.round(it.size * 10) / 10,
          color: fg,
          font: it.font,
          bold: it.bold,
          italic: it.italic,
          align: 'left',
          bg,
          auto: true,
          minW: box.w + 2,
        };
        pendingCaret.set(a.id, caretInItem(it, pt[0]));
        store.addAnn(a);
        dispatch({ type: 'ui', patch: { editing: a.id } });
        return;
      }
      case 'note': {
        const a: Annotation = { id: uid(), pageId: page.id, type: 'note', x: pt[0] - 12, y: pt[1] - 12, text: '', color: '#FFD84D' };
        store.addAnn(a);
        dispatch({ type: 'ui', patch: { editing: a.id, tool: 'select' } });
        return;
      }
      case 'draw':
        startDrag(e, { kind: 'draw', points: [pt] });
        return;
      default:
        startDrag(e, { kind: 'shape', start: pt, end: pt });
    }
  }

  const dragRef = useRef<Drag | null>(null);
  function startDrag(e: React.PointerEvent, d: Drag) {
    dragRef.current = d;
    setDrag(d);
    const move = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const pt = local(ev);
      if (cur.kind === 'move') {
        const dx = pt[0] - cur.start[0];
        const dy = pt[1] - cur.start[1];
        if (Math.abs(dx) + Math.abs(dy) < 1) return;
        dispatch({
          type: 'transient',
          fn: (doc) => ({ ...doc, annotations: doc.annotations.map((a) => (a.id === cur.id ? translate(cur.orig, dx, dy) : a)) }),
        });
      } else if (cur.kind === 'resize') {
        const b = cur.box;
        let x1 = b.x;
        let y1 = b.y;
        let x2 = b.x + b.w;
        let y2 = b.y + b.h;
        if (cur.handle.includes('w')) x1 = Math.min(pt[0], x2 - 6);
        if (cur.handle.includes('e')) x2 = Math.max(pt[0], x1 + 6);
        if (cur.handle.includes('n')) y1 = Math.min(pt[1], y2 - 6);
        if (cur.handle.includes('s')) y2 = Math.max(pt[1], y1 + 6);
        let to = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
        if (cur.orig.type === 'image' && cur.handle.length === 2 && !ev.shiftKey) {
          const ratio = b.w / b.h;
          const w = Math.max(to.w, to.h * ratio);
          const h = w / ratio;
          to = { x: cur.handle.includes('w') ? x2 - w : x1, y: cur.handle.includes('n') ? y2 - h : y1, w, h };
        }
        let next = resize(cur.orig, b, to);
        if (next.type === 'text') next = { ...next, auto: false, minW: undefined };
        dispatch({ type: 'transient', fn: (doc) => ({ ...doc, annotations: doc.annotations.map((a) => (a.id === cur.id ? next : a)) }) });
      } else if (cur.kind === 'draw') {
        const last = cur.points[cur.points.length - 1];
        if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 1.2 / zoom) return;
        const nd = { ...cur, points: [...cur.points, pt] };
        dragRef.current = nd;
        setDrag(nd);
      } else {
        const nd = { ...cur, end: ev.shiftKey ? constrain(cur.start, pt, tool) : pt };
        dragRef.current = nd;
        setDrag(nd);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!cur) return;
      if (cur.kind === 'move' || cur.kind === 'resize') {
        if (cur.before) dispatch({ type: 'checkpoint', before: cur.before as never });
      } else if (cur.kind === 'draw') finishInk(cur.points);
      else finishShape(cur.start, cur.end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    void e;
  }

  function finishInk(points: [number, number][]) {
    if (points.length < 2) return;
    store.addAnn({ id: uid(), pageId: page.id, type: 'ink', points, stroke: style.color, width: style.width, opacity: 1 }, false);
  }

  async function finishShape(a: [number, number], b: [number, number]) {
    const r = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
    const id = uid();
    if (SNAP_TOOLS.has(tool)) {
      const textItems = items ?? (src ? await getTextItems(src, page.index, rot) : []);
      const rects = snapSelection(textItems, a, b) ?? (r.w > 3 && r.h > 3 ? [r] : null);
      if (!rects) return;
      store.addAnn(
        {
          id,
          pageId: page.id,
          type: 'highlight',
          rects,
          color: tool === 'highlight' ? style.highlight : tool === 'underline' ? '#2F5BFF' : '#E8412C',
          style: tool as 'highlight',
        },
        false,
      );
      return;
    }
    const tiny = r.w < 4 && r.h < 4;
    if (tool === 'line' || tool === 'arrow') {
      if (tiny) return;
      store.addAnn({ id, pageId: page.id, type: tool, x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: style.color, width: style.width, opacity: 1 });
    } else if (tool === 'rect' || tool === 'ellipse') {
      if (tiny) return;
      store.addAnn({ id, pageId: page.id, type: tool, ...r, stroke: style.color, fill: style.fill, width: style.width, opacity: 1 });
    } else if (tool === 'whiteout' || tool === 'redact') {
      if (tiny) return;
      let color = '#ffffff';
      if (tool === 'whiteout' && canvasRef.current) {
        // Pick the paper colour around the area so the cover blends in.
        const ring = { x: r.x - 3, y: r.y - 3, w: r.w + 6, h: 3 };
        color = sampleColors(canvasRef.current, ring, renderScale.current)[0];
      }
      store.addAnn({ id, pageId: page.id, type: tool, ...r, color: tool === 'redact' ? '#000000' : color }, false);
      return;
    } else return;
    dispatch({ type: 'ui', patch: { tool: 'select' } });
  }

  /* ---------- render ---------- */
  const sel = anns.find((a) => a.id === selected);
  const draft = drag && drag.kind === 'shape' ? drag : null;

  return (
    <div className="page-wrap" ref={wrapRef} data-page-index={index}>
      <div className="page-label">{String(index + 1).padStart(2, '0')}</div>
      <div className={`page ${current ? 'current' : ''}`} style={{ width: W * zoom, height: H * zoom }}>
        {!rendered && <div className="skeleton" />}
        <canvas ref={canvasRef} className="pdf" />
        {/* Highlights blend with the page (multiply) so the text stays crisp on top. */}
        <div className="layer hl-layer" style={{ width: W, height: H, transform: `scale(${zoom})` }}>
          {anns.map((a) =>
            a.type === 'highlight' && a.style === 'highlight'
              ? a.rects.map((r, i) => <div key={a.id + i} style={{ position: 'absolute', left: r.x, top: r.y, width: r.w, height: r.h, background: a.color }} />)
              : null,
          )}
          {hits?.map((r, i) => (
            <div key={'h' + i} className={`search-hit ${i === activeHit ? 'on' : ''}`} style={{ left: r.x - 0.5, top: r.y, width: r.w + 1, height: r.h }} />
          ))}
          {draft && SNAP_TOOLS.has(tool) && <Draft start={draft.start} end={draft.end} />}
        </div>
        <div
          ref={layerRef}
          className={`layer tool-${tool}`}
          style={{ width: W, height: H, transform: `scale(${zoom})` }}
          onPointerDown={onPointerDown}
          onDoubleClick={(e) => {
            const id = (e.target as HTMLElement).closest('[data-ann]')?.getAttribute('data-ann');
            const a = anns.find((x) => x.id === id);
            if (a?.type === 'text') {
              const pt = local(e);
              pendingCaret.set(a.id, caretIndex(a, pt[0], pt[1]));
              dispatch({ type: 'ui', patch: { editing: a.id, selected: a.id } });
            }
          }}
        >
          {tool === 'edit' &&
            items?.map((it, i) => (
              <div key={i} className="textitem" style={{ left: it.x, top: it.y, width: it.w, height: it.h }} title={it.str} />
            ))}
          {page.ocr && tool === 'edit' &&
            page.ocr.rot === rot &&
            page.ocr.lines.map((l, i) => <div key={'o' + i} className="textitem" style={{ left: l.x, top: l.y, width: l.w, height: l.h }} title={l.text} />)}

          {state.doc.settings.watermark.enabled && <WatermarkPreview W={W} H={H} />}

          {tool === 'select' &&
            liveImages.map((im) => {
              const a1 = pdfToDisp(page.box, rot, im.rect[0], im.rect[1]);
              const a2 = pdfToDisp(page.box, rot, im.rect[2], im.rect[3]);
              return (
                <div
                  key={'img' + im.op}
                  className={`pdf-image ${detaching === im.op ? 'busy' : ''}`}
                  style={{ left: Math.min(a1[0], a2[0]), top: Math.min(a1[1], a2[1]), width: Math.abs(a1[0] - a2[0]), height: Math.abs(a1[1] - a2[1]) }}
                  title="Imagen del documento: arrástrala para moverla"
                  onPointerDown={(e) => e.button === 0 && detachImage(im, e)}
                />
              );
            })}

          {anns.map((a) => (
            <AnnView key={a.id} a={a} W={W} H={H} editing={editing === a.id} zoom={zoom} />
          ))}

          {fields.map((f) => (
            <FieldInput key={f.id} f={f} page={page} rot={rot} />
          ))}

          {numberLabel && <NumberPreview label={numberLabel} W={W} H={H} />}


          {drag?.kind === 'draw' && (
            <svg className="ann-svg" width={W} height={H}>
              <path d={inkPath(drag.points)} fill="none" stroke={style.color} strokeWidth={style.width} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
          {draft && !SNAP_TOOLS.has(tool) && <Draft start={draft.start} end={draft.end} />}

          {sel && editing !== sel.id && sel.type !== 'note' && !drag && <Selection a={sel} zoom={zoom} />}
        </div>
        {sel && !drag && <ContextBar a={sel} zoom={zoom} pageW={W} />}
      </div>
    </div>
  );

  function Draft({ start, end }: { start: [number, number]; end: [number, number] }) {
    const r = { x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]), w: Math.abs(start[0] - end[0]), h: Math.abs(start[1] - end[1]) };
    if (tool === 'line' || tool === 'arrow') {
      return (
        <svg className="ann-svg" width={W} height={H}>
          <line x1={start[0]} y1={start[1]} x2={end[0]} y2={end[1]} stroke={style.color} strokeWidth={style.width} strokeLinecap="round" />
          {tool === 'arrow' && <path d={arrowHead(start[0], start[1], end[0], end[1], style.width)} fill={style.color} />}
        </svg>
      );
    }
    if (tool === 'rect' || tool === 'ellipse') {
      return (
        <svg className="ann-svg" width={W} height={H}>
          {tool === 'rect' ? (
            <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={style.fill ?? 'none'} stroke={style.color} strokeWidth={style.width} />
          ) : (
            <ellipse cx={r.x + r.w / 2} cy={r.y + r.h / 2} rx={r.w / 2} ry={r.h / 2} fill={style.fill ?? 'none'} stroke={style.color} strokeWidth={style.width} />
          )}
        </svg>
      );
    }
    if (SNAP_TOOLS.has(tool) && items) {
      const rects = snapSelection(items, start, end);
      if (rects)
        return (
          <>
            {rects.map((q, i) => (
              <div key={i} style={{ position: 'absolute', left: q.x, top: q.y, width: q.w, height: q.h, background: tool === 'highlight' ? style.highlight : '#D6E0FF' }} />
            ))}
          </>
        );
    }
    return <div className="draft" style={{ left: r.x, top: r.y, width: r.w, height: r.h, ...(tool === 'redact' ? { background: 'rgba(0,0,0,.6)' } : {}) }} />;
  }
});

/** Caret index for a click at x inside a PDF text item (uses real glyph widths). */
function caretInItem(it: TextItem, x: number) {
  const ctx = measureCanvas();
  ctx.font = `${it.italic ? 'italic ' : ''}${it.bold ? 'bold ' : ''}100px ${CSS_FONT[it.font]}`;
  const total = ctx.measureText(it.str).width || 1;
  let best = it.str.length;
  for (let i = 0; i <= it.str.length; i++) {
    const edge = it.x + (it.w * ctx.measureText(it.str.slice(0, i)).width) / total;
    if (edge >= x) {
      const prev = i > 0 ? it.x + (it.w * ctx.measureText(it.str.slice(0, i - 1)).width) / total : edge;
      best = x - prev < edge - x && i > 0 ? i - 1 : i;
      break;
    }
  }
  return best;
}

/** Caret index for a click inside one of our text boxes (handles wrapped lines). */
function caretIndex(a: TextAnn, x: number, y: number) {
  const ctx = measureCanvas();
  ctx.font = `${a.italic ? 'italic ' : ''}${a.bold ? 'bold ' : ''}${a.size}px ${CSS_FONT[a.font]}`;
  const lineNo = Math.max(0, Math.floor((y - a.y) / (a.size * 1.2)));
  // Rebuild the visual lines the same way the browser wraps them (approximation).
  const lines: { start: number; text: string }[] = [];
  let offset = 0;
  for (const para of a.text.split('\n')) {
    let start = 0;
    let line = '';
    const words = para.split(/(?<=\s)/);
    for (const w of words) {
      if (line && ctx.measureText(line + w).width > a.w) {
        lines.push({ start: offset + start, text: line });
        start += line.length;
        line = '';
      }
      line += w;
    }
    lines.push({ start: offset + start, text: line });
    offset += para.length + 1;
  }
  const ln = lines[Math.min(lineNo, lines.length - 1)];
  const lw = ctx.measureText(ln.text).width;
  const x0 = a.align === 'center' ? a.x + (a.w - lw) / 2 : a.align === 'right' ? a.x + a.w - lw : a.x;
  let i = 0;
  while (i < ln.text.length && x0 + ctx.measureText(ln.text.slice(0, i + 1)).width - ctx.measureText(ln.text[i]).width / 2 < x) i++;
  return ln.start + i;
}

let mc: CanvasRenderingContext2D | null = null;
const measureCanvas = () => (mc ??= document.createElement('canvas').getContext('2d')!);

function constrain(a: [number, number], b: [number, number], tool: string): [number, number] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (tool === 'line' || tool === 'arrow') {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return [a[0] + Math.sign(dx || 1) * s, a[1] + Math.sign(dy || 1) * s];
}

/* ====================================================================== annotations */

function AnnView({ a, W, H, editing, zoom }: { a: Annotation; W: number; H: number; editing: boolean; zoom: number }) {
  switch (a.type) {
    case 'text':
      return <TextView a={a} editing={editing} />;
    case 'image':
      return (
        <div className="ann image box" data-ann={a.id} style={{ left: a.x, top: a.y, width: a.w, height: a.h }}>
          <img src={a.src} alt="" draggable={false} />
        </div>
      );
    case 'note':
      return <NoteView a={a} editing={editing} zoom={zoom} />;
    case 'whiteout':
      return <div className="ann box" data-ann={a.id} style={{ left: a.x, top: a.y, width: a.w, height: a.h, background: a.color }} />;
    case 'redact':
      return <div className="ann box redact" data-ann={a.id} style={{ left: a.x, top: a.y, width: a.w, height: a.h }} title="Contenido censurado" />;
    case 'highlight':
      return (
        <>
          {a.rects.map((r, i) => (
            <div
              key={i}
              className="ann box"
              data-ann={a.id}
              style={{
                left: r.x,
                top: a.style === 'highlight' ? r.y : a.style === 'underline' ? r.y + r.h - Math.max(1, r.h * 0.07) - 0.5 : r.y + r.h * 0.55 - Math.max(1, r.h * 0.07) / 2,
                width: r.w,
                height: a.style === 'highlight' ? r.h : Math.max(1, r.h * 0.07),
                // The visible colour of a highlight lives in the blended layer below.
                background: a.style === 'highlight' ? 'transparent' : a.color,
              }}
            />
          ))}
        </>
      );
    default:
      return (
        <svg className="ann-svg" width={W} height={H}>
          <ShapeSvg a={a} />
        </svg>
      );
  }
}

function ShapeSvg({ a }: { a: Annotation }) {
  const hitW = (w: number) => Math.max(10, w + 8);
  switch (a.type) {
    case 'rect':
      return (
        <g data-ann={a.id} opacity={a.opacity}>
          <rect x={a.x} y={a.y} width={a.w} height={a.h} fill={a.fill ?? 'none'} stroke={a.stroke} strokeWidth={a.width} />
          <rect className={a.fill ? 'hit-fill' : 'hit'} data-ann={a.id} x={a.x} y={a.y} width={a.w} height={a.h} fill={a.fill ? 'transparent' : 'none'} stroke="transparent" strokeWidth={hitW(a.width)} />
        </g>
      );
    case 'ellipse':
      return (
        <g opacity={a.opacity}>
          <ellipse cx={a.x + a.w / 2} cy={a.y + a.h / 2} rx={a.w / 2} ry={a.h / 2} fill={a.fill ?? 'none'} stroke={a.stroke} strokeWidth={a.width} />
          <ellipse className={a.fill ? 'hit-fill' : 'hit'} data-ann={a.id} cx={a.x + a.w / 2} cy={a.y + a.h / 2} rx={a.w / 2} ry={a.h / 2} fill={a.fill ? 'transparent' : 'none'} stroke="transparent" strokeWidth={hitW(a.width)} />
        </g>
      );
    case 'line':
    case 'arrow':
      return (
        <g opacity={a.opacity}>
          <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke={a.stroke} strokeWidth={a.width} strokeLinecap="round" />
          {a.type === 'arrow' && <path d={arrowHead(a.x1, a.y1, a.x2, a.y2, a.width)} fill={a.stroke} />}
          <line className="hit" data-ann={a.id} x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke="transparent" strokeWidth={hitW(a.width)} />
        </g>
      );
    case 'ink': {
      const d = inkPath(a.points);
      return (
        <g opacity={a.opacity}>
          <path d={d} fill="none" stroke={a.stroke} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" />
          <path className="hit" data-ann={a.id} d={d} fill="none" stroke="transparent" strokeWidth={hitW(a.width)} />
        </g>
      );
    }
    default:
      return null;
  }
}

function TextView({ a, editing }: { a: TextAnn; editing: boolean }) {
  const { dispatch, removeAnn, state } = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const before = useRef(state.doc);
  const cssFont = `${a.italic ? 'italic ' : ''}${a.bold ? 'bold ' : ''}${a.size}px ${CSS_FONT[a.font]}`;

  useEffect(() => {
    if (editing) {
      before.current = state.doc;
      const ta = taRef.current!;
      ta.focus();
      const at = pendingCaret.get(a.id) ?? ta.value.length;
      pendingCaret.delete(a.id);
      ta.setSelectionRange(at, at);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // Keep the box height in sync with its content.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const probe = el.querySelector('.measure') as HTMLElement | null;
    const h = Math.max(a.size * 1.2, probe ? probe.offsetHeight : el.scrollHeight);
    if (Math.abs(h - a.h) > 0.5) {
      dispatch({ type: 'transient', fn: (d) => ({ ...d, annotations: d.annotations.map((x) => (x.id === a.id ? { ...x, h } : x)) }) });
    }
  });

  function onChange(text: string) {
    let w = a.w;
    if (a.auto) w = Math.max(a.minW ?? 24, measureLines(text || ' ', cssFont) + 3);
    dispatch({ type: 'transient', fn: (d) => ({ ...d, annotations: d.annotations.map((x) => (x.id === a.id ? { ...x, text, w } : x)) }) });
  }

  return (
    <div
      ref={ref}
      className={`ann text box ${!a.text && !editing ? 'placeholder' : ''}`}
      data-ann={a.id}
      style={{
        left: a.x,
        top: a.y,
        width: a.w,
        minHeight: a.h,
        font: cssFont,
        lineHeight: 1.2,
        color: a.color,
        background: a.bg ?? undefined,
        textAlign: a.align,
        boxShadow: a.bg ? `0 0 0 1px ${a.bg}` : undefined,
        cursor: editing ? 'text' : undefined,
      }}
    >
      <div className="measure" style={{ visibility: editing ? 'hidden' : 'visible' }}>
        {(a.text || (editing ? ' ' : 'Escribe aquí')) + (a.text.endsWith('\n') ? ' ' : '')}
      </div>
      {editing && (
        <textarea
          ref={taRef}
          value={a.text}
          spellCheck
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
            e.stopPropagation();
          }}
          onBlur={() => {
            if (!a.text.trim()) removeAnn(a.id);
            else {
              dispatch({ type: 'checkpoint', before: before.current });
              dispatch({ type: 'ui', patch: { editing: null } });
            }
          }}
        />
      )}
    </div>
  );
}

function NoteView({ a, editing, zoom }: { a: Extract<Annotation, { type: 'note' }>; editing: boolean; zoom: number }) {
  const { updateAnn, dispatch, removeAnn } = useStore();
  const [text, setText] = useState(a.text);
  useEffect(() => setText(a.text), [a.text]);
  return (
    <>
      <div className="ann note" data-ann={a.id} style={{ left: a.x, top: a.y, background: a.color }} title={a.text || 'Nota'}>
        <MessageSquareText size={14} />
      </div>
      {editing && (
        <div
          className="note-pop"
          style={{ position: 'absolute', left: a.x + 30, top: a.y, transform: `scale(${1 / zoom})`, transformOrigin: '0 0', zIndex: 30 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div style={{ background: '#FFF6C9', borderRadius: 12, boxShadow: 'var(--shadow)', padding: 10, width: 240, display: 'grid', gap: 8 }}>
            <textarea
              autoFocus
              value={text}
              placeholder="Escribe un comentario…"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              style={{ border: 0, background: 'transparent', resize: 'none', height: 90, outline: 'none', fontSize: 14 }}
            />
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
              <button className="btn sm ghost" onClick={() => removeAnn(a.id)}>Eliminar</button>
              <button
                className="btn sm primary"
                onClick={() => {
                  updateAnn(a.id, { text });
                  dispatch({ type: 'ui', patch: { editing: null, selected: null } });
                }}
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Selection({ a, zoom }: { a: Annotation; zoom: number }) {
  const b = bounds(a);
  const pad = Math.max(2, a.type === 'line' || a.type === 'arrow' || a.type === 'ink' ? a.width / 2 + 3 : 0);
  const x = b.x - pad;
  const y = b.y - pad;
  const w = b.w + pad * 2;
  const h = b.h + pad * 2;
  const handles =
    a.type === 'text'
      ? ['w', 'e']
      : a.type === 'highlight'
        ? []
        : ['nw', 'ne', 'sw', 'se', ...(a.type === 'image' ? [] : ['n', 's', 'w', 'e'])];
  const pos = (hd: string) => ({
    left: hd.includes('w') ? x : hd.includes('e') ? x + w : x + w / 2,
    top: hd.includes('n') ? y : hd.includes('s') ? y + h : y + h / 2,
  });
  const s = 1 / zoom;
  return (
    <>
      <div className="sel-frame" style={{ left: x, top: y, width: w, height: h, outlineWidth: 1.5 * s, outlineOffset: 2 * s }} />
      {handles.map((hd) => (
        <div
          key={hd}
          className="handle"
          data-handle={hd}
          data-ann={a.id}
          style={{ ...pos(hd), width: 10 * s, height: 10 * s, borderWidth: 1.5 * s, borderRadius: 3 * s, cursor: `${hd}-resize` }}
        />
      ))}
    </>
  );
}

function FieldInput({ f, page, rot }: { f: FormField; page: PageRef; rot: number }) {
  const { state, dispatch } = useStore();
  const a = pdfToDisp(page.box, rot, f.rect[0], f.rect[1]);
  const b = pdfToDisp(page.box, rot, f.rect[2], f.rect[3]);
  const r = { left: Math.min(a[0], b[0]), top: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
  const set = (key: string, v: string | boolean) =>
    dispatch({ type: 'commit', fn: (d) => ({ ...d, formValues: { ...d.formValues, [key]: v } }) });
  const fontSize = Math.max(7, Math.min(r.height * 0.68, 13));
  if (f.kind === 'checkbox') {
    return (
      <input
        type="checkbox"
        className="form-field"
        title={f.name}
        style={{ ...r, position: 'absolute' }}
        checked={Boolean(state.doc.formValues[f.id])}
        onChange={(e) => set(f.id, e.target.checked)}
      />
    );
  }
  if (f.kind === 'radio') {
    const key = `${f.sourceId}:${f.name}`;
    return (
      <input
        type="radio"
        className="form-field"
        title={f.name}
        name={key}
        style={{ ...r, position: 'absolute' }}
        checked={state.doc.formValues[key] === f.exportValue}
        onChange={() => set(key, f.exportValue || '')}
      />
    );
  }
  if (f.kind === 'dropdown') {
    return (
      <select className="form-field" title={f.name} style={{ ...r, fontSize }} value={String(state.doc.formValues[f.id] ?? '')} onChange={(e) => set(f.id, e.target.value)}>
        <option value="" />
        {f.options?.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  }
  const value = String(state.doc.formValues[f.id] ?? '');
  return f.multiline ? (
    <TextFieldInput multiline value={value} title={f.name} style={{ ...r, fontSize }} onCommit={(v) => set(f.id, v)} />
  ) : (
    <TextFieldInput value={value} title={f.name} style={{ ...r, fontSize }} onCommit={(v) => set(f.id, v)} />
  );
}

function TextFieldInput({ value, onCommit, multiline, title, style }: { value: string; onCommit: (v: string) => void; multiline?: boolean; title: string; style: React.CSSProperties }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const props = {
    className: 'form-field',
    title,
    style,
    value: v,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV(e.target.value),
    onBlur: () => v !== value && onCommit(v),
    onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
  };
  return multiline ? <textarea {...props} /> : <input {...props} />;
}

function NumberPreview({ label, W, H }: { label: string; W: number; H: number }) {
  const { state } = useStore();
  const s = state.doc.settings.numbering;
  const st: React.CSSProperties = {
    fontSize: s.size,
    fontFamily: CSS_FONT[s.font],
    color: s.color,
    background: s.box ? 'rgba(255,255,255,.92)' : undefined,
    padding: s.box ? '0 4px' : undefined,
    top: s.position[0] === 't' ? s.margin : undefined,
    bottom: s.position[0] === 'b' ? s.margin : undefined,
  };
  if (s.position[1] === 'l') st.left = s.margin - (s.box ? 4 : 0);
  else if (s.position[1] === 'r') st.right = s.margin - (s.box ? 4 : 0);
  else {
    st.left = '50%';
    st.transform = 'translateX(-50%)';
  }
  void W;
  void H;
  return <div className="page-number-preview" style={st}>{label}</div>;
}

function WatermarkPreview({ W, H }: { W: number; H: number }) {
  const { state } = useStore();
  const wm = state.doc.settings.watermark;
  return (
    <div
      className="watermark-preview"
      style={{
        left: W / 2,
        top: H / 2,
        fontSize: wm.size,
        color: wm.color,
        opacity: wm.opacity,
        transform: `translate(-50%, -50%) rotate(${-wm.angle}deg)`,
        lineHeight: 1,
      }}
    >
      {wm.text}
    </div>
  );
}

export { intersects };
