import { memo, useEffect, useRef, useState } from 'react';
import { Copy, FilePlus2, FileStack, RotateCcw, RotateCw, Trash2, X, ScanText } from 'lucide-react';
import { useStore } from '../store';
import { useActions } from '../actions';
import { renderPage } from '../lib/pdf';
import { dispSize, totalRot } from '../lib/geometry';
import type { PageRef, Source } from '../lib/types';
import { pickFiles } from './ui';

const THUMB_W = 150;
const thumbCache = new Map<string, string>();

const Thumb = memo(function Thumb({ page, src }: { page: PageRef; src?: Source }) {
  const rot = totalRot(page);
  const key = `${page.sourceId}:${page.index}:${rot}:${page.box.join(',')}:${page.removedImages?.map((r) => r.op).join('-') ?? ''}`;
  const [url, setUrl] = useState(thumbCache.get(key));
  const ref = useRef<HTMLDivElement>(null);
  const { w, h } = dispSize(page);
  const scale = THUMB_W / w;

  useEffect(() => {
    if (thumbCache.has(key)) {
      setUrl(thumbCache.get(key));
      return;
    }
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const io = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const c = await renderPage(src, page, scale * Math.min(2, devicePixelRatio || 1), rot);
      const u = c.toDataURL('image/jpeg', 0.8);
      thumbCache.set(key, u);
      if (alive) setUrl(u);
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <div className="img" ref={ref} style={{ width: THUMB_W, height: h * scale }}>
      {url && <img src={url} alt="" draggable={false} />}
    </div>
  );
});

export function PagesPanel({ onJump }: { onJump: (i: number) => void }) {
  const { state, dispatch, sources } = useStore();
  const act = useActions();
  const pages = state.doc.pages;
  const sel = state.selectedPages;
  const [dropAt, setDropAt] = useState<number | null>(null);
  const dragIds = useRef<string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const lastClick = useRef<number>(0);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-thumb="${state.currentPage}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [state.currentPage]);

  function click(e: React.MouseEvent, i: number) {
    const id = pages[i].id;
    if (e.shiftKey) {
      const [a, b] = [Math.min(lastClick.current, i), Math.max(lastClick.current, i)];
      dispatch({ type: 'ui', patch: { selectedPages: pages.slice(a, b + 1).map((p) => p.id) } });
    } else if (e.metaKey || e.ctrlKey) {
      dispatch({ type: 'ui', patch: { selectedPages: sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id] } });
      lastClick.current = i;
    } else {
      dispatch({ type: 'ui', patch: { selectedPages: [] } });
      lastClick.current = i;
      onJump(i);
    }
  }

  const annCount = (id: string) => state.doc.annotations.filter((a) => a.pageId === id).length;

  return (
    <aside className="panel">
      <div className="panel-head">
        <h3>
          Páginas<span className="count">{pages.length}</span>
        </h3>
        <button className="icon-btn" title="Ocultar panel" onClick={() => dispatch({ type: 'ui', patch: { panel: null } })}>
          <X size={16} />
        </button>
      </div>
      {sel.length > 0 && (
        <div className="sel-bar">
          <span style={{ flex: 1 }}>{sel.length} seleccionada{sel.length === 1 ? '' : 's'}</span>
          <button className="icon-btn" title="Girar a la izquierda" onClick={() => act.rotatePages(sel, -90)}>
            <RotateCcw size={15} />
          </button>
          <button className="icon-btn" title="Girar a la derecha" onClick={() => act.rotatePages(sel, 90)}>
            <RotateCw size={15} />
          </button>
          <button className="icon-btn" title="Duplicar" onClick={() => act.duplicatePages(sel)}>
            <Copy size={15} />
          </button>
          <button className="icon-btn" title="Eliminar" onClick={() => act.deletePages(sel)}>
            <Trash2 size={15} />
          </button>
          <button className="icon-btn" title="Quitar selección" onClick={() => dispatch({ type: 'ui', patch: { selectedPages: [] } })}>
            <X size={15} />
          </button>
        </div>
      )}
      <div
        className="thumbs"
        ref={listRef}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer.types.includes('Files')) e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropAt(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const at = dropAt ?? pages.length;
          setDropAt(null);
          if (e.dataTransfer.files.length) {
            act.openFiles(Array.from(e.dataTransfer.files), 'append', at);
          } else if (dragIds.current.length) {
            act.movePages(dragIds.current, at);
          }
          dragIds.current = [];
        }}
      >
        {pages.map((p, i) => {
          const isSel = sel.includes(p.id);
          return (
            <div key={p.id}>
              {dropAt === i && <div className="drop-line" />}
              <div
                className={`thumb ${i === state.currentPage ? 'current' : ''} ${isSel ? 'selected' : ''}`}
                data-thumb={i}
                draggable
                onDragStart={(e) => {
                  dragIds.current = isSel ? sel : [p.id];
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', p.id);
                }}
                onDragOver={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setDropAt(e.clientY < r.top + r.height / 2 ? i : i + 1);
                }}
                onClick={(e) => click(e, i)}
              >
                <Thumb page={p} src={p.sourceId ? sources.get(p.sourceId) : undefined} />
                <div className="acts" onClick={(e) => e.stopPropagation()}>
                  <button title="Girar" onClick={() => act.rotatePages([p.id], 90)}>
                    <RotateCw size={13} />
                  </button>
                  <button title="Duplicar" onClick={() => act.duplicatePages([p.id])}>
                    <Copy size={13} />
                  </button>
                  <button title="Eliminar" onClick={() => act.deletePages([p.id])}>
                    <Trash2 size={13} />
                  </button>
                </div>
                {(annCount(p.id) > 0 || p.ocr) && (
                  <span className="badge">
                    {p.ocr && <ScanText size={9} style={{ verticalAlign: -1, marginRight: annCount(p.id) ? 4 : 0 }} />}
                    {annCount(p.id) > 0 && `${annCount(p.id)} edic.`}
                  </span>
                )}
                <span className="num">{i + 1}</span>
              </div>
            </div>
          );
        })}
        {dropAt === pages.length && <div className="drop-line" />}
      </div>
      <div className="panel-foot">
        <button className="btn sm" onClick={() => act.insertBlank()} title="Insertar página en blanco después de la actual">
          <FilePlus2 size={14} /> En blanco
        </button>
        <button
          className="btn sm"
          title="Añadir otro PDF o imágenes al final (unir)"
          onClick={async () => act.openFiles(await pickFiles('application/pdf,image/*'), 'append')}
        >
          <FileStack size={14} /> Unir PDF
        </button>
      </div>
    </aside>
  );
}
