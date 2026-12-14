import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.value)} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} role="radio" aria-checked={o.value === value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const INK_COLORS = ['#1B1A17', '#E8412C', '#2F5BFF', '#1F8A4C', '#8E44AD', '#FFFFFF'];
export const HIGHLIGHT_COLORS = ['#FFE45C', '#A6F2A2', '#9BD9FF', '#FFB3D1', '#FFC58A'];

export function Swatches({
  value,
  colors,
  onChange,
  allowNone,
}: {
  value: string | null;
  colors: string[];
  onChange: (c: string | null) => void;
  allowNone?: boolean;
}) {
  const custom = value && !colors.map((c) => c.toLowerCase()).includes(value.toLowerCase());
  return (
    <div className="swatches">
      {allowNone && (
        <button className={`swatch none ${value === null ? 'on' : ''}`} title="Sin relleno" onClick={() => onChange(null)} />
      )}
      {colors.map((c) => (
        <button
          key={c}
          className={`swatch ${value?.toLowerCase() === c.toLowerCase() ? 'on' : ''}`}
          style={{ background: c }}
          title={c}
          onClick={() => onChange(c)}
        />
      ))}
      <label className={`swatch custom ${custom ? 'on' : ''}`} title="Otro color">
        <input type="color" value={value || '#000000'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

export function Spinner() {
  return <div className="spinner" />;
}

export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files || []));
    input.click();
  });
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';
