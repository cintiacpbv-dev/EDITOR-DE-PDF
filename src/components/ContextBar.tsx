import { Bold, Copy, Italic, PaintBucket, TextAlignCenter, TextAlignEnd, TextAlignStart, Trash2, ShieldAlert } from 'lucide-react';
import { useStore } from '../store';
import type { Annotation, FontFamily } from '../lib/types';
import { bounds, translate, uid } from '../lib/geometry';
import { HIGHLIGHT_COLORS, INK_COLORS, Swatches } from './ui';

export function ContextBar({ a, zoom, pageW }: { a: Annotation; zoom: number; pageW: number }) {
  const { updateAnn, removeAnn, addAnn, state } = useStore();
  if (state.editing === a.id && a.type === 'note') return null;
  const b = bounds(a);
  const left = Math.min(Math.max((b.x + b.w / 2) * zoom, 160), pageW * zoom - 160);
  const top = Math.max(b.y * zoom - 4, 46);
  const set = (p: Partial<Annotation>) => updateAnn(a.id, p);
  const dup = () => addAnn({ ...translate(a, 12, 12), id: uid() } as Annotation);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  let body: React.ReactNode = null;
  switch (a.type) {
    case 'text':
      body = (
        <>
          <select value={a.font} onChange={(e) => set({ font: e.target.value as FontFamily })} title="Fuente">
            <option value="sans">Sans (Helvetica)</option>
            <option value="serif">Serif (Times)</option>
            <option value="mono">Mono (Courier)</option>
          </select>
          <input type="number" min={4} max={200} step={0.5} value={a.size} onChange={(e) => set({ size: Math.max(4, Number(e.target.value) || 12) })} title="Tamaño" />
          <button className={`icon-btn ${a.bold ? 'on' : ''}`} onClick={() => set({ bold: !a.bold })} title="Negrita">
            <Bold size={15} />
          </button>
          <button className={`icon-btn ${a.italic ? 'on' : ''}`} onClick={() => set({ italic: !a.italic })} title="Cursiva">
            <Italic size={15} />
          </button>
          <button
            className="icon-btn"
            onClick={() => set({ align: a.align === 'left' ? 'center' : a.align === 'center' ? 'right' : 'left' })}
            title="Alineación"
          >
            {a.align === 'left' ? <TextAlignStart size={15} /> : a.align === 'center' ? <TextAlignCenter size={15} /> : <TextAlignEnd size={15} />}
          </button>
          <div className="sep" />
          <Swatches value={a.color} colors={INK_COLORS.slice(0, 5)} onChange={(c) => c && set({ color: c })} />
          <div className="sep" />
          <button className={`icon-btn ${a.bg ? 'on' : ''}`} onClick={() => set({ bg: a.bg ? null : '#ffffff' })} title="Fondo (tapa lo que hay debajo)">
            <PaintBucket size={15} />
          </button>
        </>
      );
      break;
    case 'rect':
    case 'ellipse':
      body = (
        <>
          <span className="field-label" style={{ padding: '0 4px' }}>Borde</span>
          <Swatches value={a.stroke} colors={INK_COLORS.slice(0, 5)} onChange={(c) => c && set({ stroke: c })} />
          <div className="sep" />
          <span className="field-label" style={{ padding: '0 4px' }}>Relleno</span>
          <Swatches value={a.fill} colors={['#FFFFFF', '#FFE45C', '#9BD9FF']} allowNone onChange={(c) => set({ fill: c })} />
          <div className="sep" />
          <WidthInput value={a.width} onChange={(width) => set({ width })} />
        </>
      );
      break;
    case 'line':
    case 'arrow':
    case 'ink':
      body = (
        <>
          <Swatches value={a.stroke} colors={INK_COLORS.slice(0, 5)} onChange={(c) => c && set({ stroke: c })} />
          <div className="sep" />
          <WidthInput value={a.width} onChange={(width) => set({ width })} />
          <OpacityInput value={a.opacity} onChange={(opacity) => set({ opacity })} />
        </>
      );
      break;
    case 'highlight':
      body = <Swatches value={a.color} colors={a.style === 'highlight' ? HIGHLIGHT_COLORS : INK_COLORS.slice(0, 5)} onChange={(c) => c && set({ color: c })} />;
      break;
    case 'whiteout':
      body = (
        <>
          <span className="field-label" style={{ padding: '0 4px' }}>Corrector</span>
          <Swatches value={a.color} colors={['#FFFFFF', '#F7F3E8', '#000000']} onChange={(c) => c && set({ color: c })} />
        </>
      );
      break;
    case 'redact':
      body = (
        <span className="field-label" style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '0 6px' }}>
          <ShieldAlert size={14} /> Se borrará de verdad al descargar
        </span>
      );
      break;
    case 'note':
      body = <Swatches value={a.color} colors={['#FFD84D', '#A6F2A2', '#9BD9FF', '#FFB3D1']} onChange={(c) => c && set({ color: c })} />;
      break;
    case 'image':
      body = <span className="field-label" style={{ padding: '0 6px' }}>{a.signature ? 'Firma' : a.fromPdf ? 'Imagen del documento' : 'Imagen'} · Mayús para deformar</span>;
      break;
  }

  return (
    <div className="ctx" style={{ left, top }} onPointerDown={stop} onMouseDown={stop}>
      {body}
      <div className="sep" />
      {a.type !== 'highlight' && (
        <button className="icon-btn" onClick={dup} title="Duplicar (Ctrl+D)">
          <Copy size={15} />
        </button>
      )}
      <button className="icon-btn danger" onClick={() => removeAnn(a.id)} title="Eliminar (Supr)">
        <Trash2 size={15} />
      </button>
    </div>
  );
}

function WidthInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="range" title="Grosor">
      <input type="range" min={0.5} max={16} step={0.5} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span style={{ width: 28, fontSize: 12 }}>{value}pt</span>
    </label>
  );
}

function OpacityInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="range" title="Opacidad">
      <input type="range" min={0.1} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: 60 }} />
      <span style={{ width: 32, fontSize: 12 }}>{Math.round(value * 100)}%</span>
    </label>
  );
}
