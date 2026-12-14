import { useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  EyeOff,
  Highlighter,
  Image as ImageIcon,
  MessageSquareText,
  Minus,
  MousePointer2,
  PenLine,
  ScanText,
  Shapes,
  Signature,
  Square,
  Strikethrough,
  TextCursorInput,
  Type,
  Underline,
  X,
} from 'lucide-react';
import { useStore } from '../store';
import type { Tool } from '../lib/types';
import { HIGHLIGHT_COLORS, INK_COLORS, Swatches } from './ui';
import type { FontFamily } from '../lib/types';

type Item = { tool: Tool; label: string; key: string; icon: React.ReactNode };

const ICON = 19;
export const TOOL_META: Record<Tool, { label: string; key: string; hint: string; icon: React.ReactNode }> = {
  select: { label: 'Seleccionar', key: 'V', hint: 'Selecciona, mueve y ajusta elementos', icon: <MousePointer2 size={ICON} /> },
  text: { label: 'Añadir texto', key: 'T', hint: 'Haz clic donde quieras escribir', icon: <Type size={ICON} /> },
  edit: { label: 'Editar texto del PDF', key: 'E', hint: 'Haz clic en cualquier texto del documento para reescribirlo', icon: <TextCursorInput size={ICON} /> },
  highlight: { label: 'Resaltar', key: 'H', hint: 'Arrastra sobre el texto: el resaltado se ajusta solo', icon: <Highlighter size={ICON} /> },
  underline: { label: 'Subrayar', key: 'U', hint: 'Arrastra sobre el texto para subrayarlo', icon: <Underline size={ICON} /> },
  strike: { label: 'Tachar', key: 'K', hint: 'Arrastra sobre el texto para tacharlo', icon: <Strikethrough size={ICON} /> },
  draw: { label: 'Dibujar', key: 'D', hint: 'Dibuja a mano alzada', icon: <PenLine size={ICON} /> },
  rect: { label: 'Rectángulo', key: 'R', hint: 'Arrastra para dibujar · Mayús = cuadrado', icon: <Square size={ICON} /> },
  ellipse: { label: 'Elipse', key: 'O', hint: 'Arrastra para dibujar · Mayús = círculo', icon: <Circle size={ICON} /> },
  line: { label: 'Línea', key: 'L', hint: 'Arrastra · Mayús = ángulos de 45°', icon: <Minus size={ICON} /> },
  arrow: { label: 'Flecha', key: 'A', hint: 'Arrastra · Mayús = ángulos de 45°', icon: <ArrowUpRight size={ICON} /> },
  note: { label: 'Comentario', key: 'N', hint: 'Haz clic para dejar una nota adhesiva', icon: <MessageSquareText size={ICON} /> },
  whiteout: { label: 'Corrector', key: 'W', hint: 'Tapa contenido con el color del papel', icon: <Eraser size={ICON} /> },
  redact: { label: 'Censurar', key: 'X', hint: 'Elimina de forma permanente lo que cubras al descargar', icon: <EyeOff size={ICON} /> },
};

const item = (t: Tool): Item => ({ tool: t, label: TOOL_META[t].label, key: TOOL_META[t].key, icon: TOOL_META[t].icon });

const GROUPS: (Item | { group: string; items: Item[]; icon: React.ReactNode; label: string; key: string })[] = [
  item('select'),
  item('text'),
  item('edit'),
  { group: 'mark', items: [item('highlight'), item('underline'), item('strike')], icon: <Highlighter size={ICON} />, label: 'Resaltar', key: 'H' },
  item('draw'),
  { group: 'shapes', items: [item('rect'), item('ellipse'), item('line'), item('arrow')], icon: <Shapes size={ICON} />, label: 'Formas', key: 'R' },
  item('note'),
];

export function Dock({ onImage, onSignature, onOcr }: { onImage: () => void; onSignature: () => void; onOcr: () => void }) {
  const { state, dispatch } = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const setTool = (tool: Tool) => {
    dispatch({ type: 'ui', patch: { tool, selected: null, editing: null } });
    setOpen(null);
  };

  return (
    <div className="dock" onMouseLeave={() => setOpen(null)}>
      <div className="group">
        {GROUPS.map((g) => {
          if ('tool' in g) {
            return (
              <button key={g.tool} className={`tool-btn ${state.tool === g.tool ? 'on' : ''}`} onClick={() => setTool(g.tool)} aria-label={g.label}>
                {g.icon}
                <span className="tip">
                  {g.label} <kbd>{g.key}</kbd>
                </span>
              </button>
            );
          }
          const active = g.items.find((i) => i.tool === state.tool);
          return (
            <div key={g.group} style={{ position: 'relative' }}>
              <button
                className={`tool-btn ${active ? 'on' : ''}`}
                onClick={() => (active ? setOpen(open === g.group ? null : g.group) : setTool(g.items[0].tool))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setOpen(g.group);
                }}
                onMouseEnter={() => active && setOpen(g.group)}
                aria-label={g.label}
              >
                {active ? active.icon : g.icon}
                <span className="more" />
                {open !== g.group && (
                  <span className="tip">
                    {active?.label ?? g.label} <kbd>{active?.key ?? g.key}</kbd>
                  </span>
                )}
              </button>
              {open === g.group && (
                <div className="flyout">
                  {g.items.map((i) => (
                    <button key={i.tool} className={`tool-btn ${state.tool === i.tool ? 'on' : ''}`} onClick={() => setTool(i.tool)} title={`${i.label} (${i.key})`}>
                      {i.icon}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="divider" />
      <div className="group">
        <button className="tool-btn" onClick={onImage} aria-label="Imagen">
          <ImageIcon size={ICON} />
          <span className="tip">
            Insertar imagen <kbd>I</kbd>
          </span>
        </button>
        <button className="tool-btn" onClick={onSignature} aria-label="Firmar">
          <Signature size={ICON} />
          <span className="tip">
            Firmar <kbd>S</kbd>
          </span>
        </button>
        <button className={`tool-btn ${state.tool === 'whiteout' ? 'on' : ''}`} onClick={() => setTool('whiteout')} aria-label="Corrector">
          {TOOL_META.whiteout.icon}
          <span className="tip">
            Corrector <kbd>W</kbd>
          </span>
        </button>
        <button className={`tool-btn ${state.tool === 'redact' ? 'on' : ''}`} onClick={() => setTool('redact')} aria-label="Censurar">
          {TOOL_META.redact.icon}
          <span className="tip">
            Censurar <kbd>X</kbd>
          </span>
        </button>
      </div>
      <div className="divider" />
      <button className="tool-btn" onClick={onOcr} aria-label="OCR">
        <ScanText size={ICON} />
        <span className="tip">
          Reconocer texto (OCR) <kbd>Ctrl+Mayús+O</kbd>
        </span>
      </button>
    </div>
  );
}

/** Bottom pill: what the current tool does + its options. */
export function ToolPill() {
  const { state, dispatch } = useStore();
  const { tool, style } = state;
  if (tool === 'select') return null;
  const meta = TOOL_META[tool];
  const setStyle = (patch: Partial<typeof style>) => dispatch({ type: 'style', patch });
  const showColor = ['text', 'draw', 'rect', 'ellipse', 'line', 'arrow'].includes(tool);
  const showWidth = ['draw', 'rect', 'ellipse', 'line', 'arrow'].includes(tool);
  return (
    <div className="pill">
      <span style={{ display: 'grid', placeItems: 'center' }}>{meta.icon}</span>
      <span className="hint">{meta.hint}</span>
      {tool === 'highlight' && (
        <>
          <div className="sep" />
          <Swatches value={style.highlight} colors={HIGHLIGHT_COLORS} onChange={(c) => c && setStyle({ highlight: c })} />
        </>
      )}
      {showColor && (
        <>
          <div className="sep" />
          <Swatches value={style.color} colors={INK_COLORS.slice(0, 5)} onChange={(c) => c && setStyle({ color: c })} />
        </>
      )}
      {(tool === 'rect' || tool === 'ellipse') && (
        <>
          <div className="sep" />
          <span style={{ color: '#cfc9bc', fontSize: 12 }}>Relleno</span>
          <Swatches value={style.fill} colors={['#FFFFFF', '#FFE45C']} allowNone onChange={(c) => setStyle({ fill: c })} />
        </>
      )}
      {showWidth && (
        <>
          <div className="sep" />
          <label className="range">
            <input type="range" min={0.5} max={16} step={0.5} value={style.width} onChange={(e) => setStyle({ width: Number(e.target.value) })} />
            <span style={{ width: 34, fontSize: 12 }}>{style.width}pt</span>
          </label>
        </>
      )}
      {tool === 'text' && (
        <>
          <div className="sep" />
          <select
            value={style.font}
            onChange={(e) => setStyle({ font: e.target.value as FontFamily })}
            style={{ background: 'transparent', border: '1px solid rgba(255,255,255,.2)', borderRadius: 8, height: 28, color: 'inherit' }}
          >
            <option value="sans">Sans</option>
            <option value="serif">Serif</option>
            <option value="mono">Mono</option>
          </select>
          <input
            type="number"
            min={4}
            max={120}
            value={style.size}
            onChange={(e) => setStyle({ size: Number(e.target.value) || 12 })}
            style={{ width: 52, background: 'transparent', border: '1px solid rgba(255,255,255,.2)', borderRadius: 8, height: 28, padding: '0 6px' }}
          />
        </>
      )}
      <button className="icon-btn" onClick={() => dispatch({ type: 'ui', patch: { tool: 'select' } })} title="Terminar (Esc)">
        <X size={16} />
      </button>
    </div>
  );
}
