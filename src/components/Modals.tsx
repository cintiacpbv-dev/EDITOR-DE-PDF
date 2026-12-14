import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FileArchive, Images, ScanText, Trash2, Upload } from 'lucide-react';
import { useStore } from '../store';
import { useActions } from '../actions';
import { formatBytes, numberingMap } from '../lib/export';
import { OCR_LANGS } from '../lib/ocr';
import { dispSize, uid } from '../lib/geometry';
import type { NumberingSettings, Position, WatermarkSettings } from '../lib/types';
import { MOD, Modal, Seg, Spinner, Swatches, pickFiles } from './ui';

/* ====================================================================== Foliar / numerar */

const PRESETS: { label: string; template: string; digits?: number; position?: Position }[] = [
  { label: '1', template: '{n}' },
  { label: 'Página 1', template: 'Página {n}' },
  { label: 'Página 1 de 9', template: 'Página {n} de {total}' },
  { label: '1 / 9', template: '{n} / {total}' },
  { label: 'Folio 001', template: 'Folio {n}', digits: 3, position: 'tr' },
  { label: '— 1 —', template: '— {n} —', position: 'bc' },
];

export function NumberingModal({ onClose }: { onClose: () => void }) {
  const { state, commit } = useStore();
  const [s, setS] = useState<NumberingSettings>({ ...state.doc.settings.numbering, enabled: true });
  const [bates, setBates] = useState('');
  const set = (p: Partial<NumberingSettings>) => setS((x) => ({ ...x, ...p }));
  const pages = state.doc.pages;
  const labels = numberingMap(pages, s);
  const sample = pages.slice(0, 5);

  const apply = (enabled: boolean) => {
    commit((d) => ({ ...d, settings: { ...d.settings, numbering: { ...s, enabled } } }));
    onClose();
  };

  return (
    <Modal
      title="Foliar y numerar"
      subtitle="Añade folios o números de página. Se ven en vivo sobre el documento y quedan fijados al descargar."
      onClose={onClose}
      wide
      footer={
        <>
          {state.doc.settings.numbering.enabled && (
            <button className="btn ghost" onClick={() => apply(false)}>
              Quitar numeración
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={() => apply(true)}>
            <Check size={16} /> Aplicar
          </button>
        </>
      }
    >
      <div className="field">
        <span className="field-label">Formato</span>
        <div className="preset-row">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              className={`chip ${s.template === p.template ? 'on' : ''}`}
              onClick={() => set({ template: p.template, digits: p.digits ?? 1, ...(p.position ? { position: p.position } : {}) })}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        <div className="field">
          <label>Plantilla personalizada</label>
          <input className="input" value={s.template} onChange={(e) => set({ template: e.target.value })} />
          <small style={{ color: 'var(--muted)' }}>
            Usa <code>{'{n}'}</code> para el número y <code>{'{total}'}</code> para el total.
          </small>
        </div>
        <div className="field" style={{ maxWidth: 220 }}>
          <label>Estilo Bates (prefijo)</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="input" placeholder="EXP-2026-" value={bates} onChange={(e) => setBates(e.target.value)} />
            <button className="btn sm" style={{ height: 38 }} onClick={() => set({ template: `${bates}{n}`, digits: 6 })} disabled={!bates}>
              Usar
            </button>
          </div>
        </div>
      </div>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="field" style={{ flex: 'none' }}>
          <span className="field-label">Posición</span>
          <div className="pos-grid">
            {(['tl', 'tc', 'tr'] as Position[]).map((p) => (
              <button key={p} className={s.position === p ? 'on' : ''} onClick={() => set({ position: p })} aria-label={p} />
            ))}
            <div className="mid" />
            {(['bl', 'bc', 'br'] as Position[]).map((p) => (
              <button key={p} className={s.position === p ? 'on' : ''} onClick={() => set({ position: p })} aria-label={p} />
            ))}
          </div>
        </div>
        <div style={{ flex: 1, display: 'grid', gap: 12 }}>
          <div className="row">
            <div className="field">
              <label>Empieza en</label>
              <input className="input" type="number" min={0} value={s.start} onChange={(e) => set({ start: Math.max(0, Number(e.target.value) || 0) })} />
            </div>
            <div className="field">
              <label>Dígitos</label>
              <input className="input" type="number" min={1} max={10} value={s.digits} onChange={(e) => set({ digits: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })} />
            </div>
            <div className="field">
              <label>Tamaño</label>
              <input className="input" type="number" min={6} max={48} value={s.size} onChange={(e) => set({ size: Number(e.target.value) || 10 })} />
            </div>
            <div className="field">
              <label>Margen</label>
              <input className="input" type="number" min={4} max={120} value={s.margin} onChange={(e) => set({ margin: Number(e.target.value) || 24 })} />
            </div>
          </div>
          <div className="row" style={{ alignItems: 'center' }}>
            <Seg value={s.font} onChange={(font) => set({ font })} options={[{ value: 'sans', label: 'Sans' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Mono' }]} />
            <Swatches value={s.color} colors={['#1B1A17', '#E8412C', '#2F5BFF']} onChange={(c) => c && set({ color: c })} />
          </div>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={s.skipFirst} onChange={(e) => set({ skipFirst: e.target.checked })} /> No numerar la primera página (portada)
            </label>
            <label className="check">
              <input type="checkbox" checked={s.box} onChange={(e) => set({ box: e.target.checked })} /> Fondo blanco (útil en escaneos)
            </label>
          </div>
        </div>
      </div>
      <div className="field">
        <span className="field-label">Vista previa</span>
        <div className="preview-strip">
          {sample.map((p) => {
            const label = labels.get(p.id);
            const { w, h } = dispSize(p);
            const k = 74 / w;
            return (
              <div key={p.id} className="mini-page" style={{ height: h * k }}>
                {[20, 28, 36, 44, 52, 60].map((t) => (
                  <div key={t} className="ln" style={{ top: `${t}%` }} />
                ))}
                {label && (
                  <span
                    style={{
                      fontSize: Math.max(5, s.size * k),
                      color: s.color,
                      [s.position[0] === 't' ? 'top' : 'bottom']: s.margin * k,
                      ...(s.position[1] === 'l' ? { left: s.margin * k } : s.position[1] === 'r' ? { right: s.margin * k } : { left: '50%', transform: 'translateX(-50%)' }),
                    }}
                  >
                    {label}
                  </span>
                )}
              </div>
            );
          })}
          {pages.length > 5 && <span style={{ color: 'var(--muted)', fontSize: 12 }}>… {pages.length - 5} más</span>}
        </div>
      </div>
    </Modal>
  );
}

/* ====================================================================== Marca de agua */

export function WatermarkModal({ onClose }: { onClose: () => void }) {
  const { state, commit } = useStore();
  const [s, setS] = useState<WatermarkSettings>({ ...state.doc.settings.watermark, enabled: true });
  const set = (p: Partial<WatermarkSettings>) => setS((x) => ({ ...x, ...p }));
  const apply = (enabled: boolean) => {
    commit((d) => ({ ...d, settings: { ...d.settings, watermark: { ...s, enabled } } }));
    onClose();
  };
  return (
    <Modal
      title="Marca de agua"
      subtitle="Un texto diagonal sobre todas las páginas."
      onClose={onClose}
      footer={
        <>
          {state.doc.settings.watermark.enabled && (
            <button className="btn ghost" onClick={() => apply(false)}>
              Quitar
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={() => apply(true)} disabled={!s.text.trim()}>
            <Check size={16} /> Aplicar
          </button>
        </>
      }
    >
      <div className="preset-row">
        {['CONFIDENCIAL', 'BORRADOR', 'COPIA', 'NO VÁLIDO', 'PAGADO'].map((t) => (
          <button key={t} className={`chip ${s.text === t ? 'on' : ''}`} onClick={() => set({ text: t })}>
            {t}
          </button>
        ))}
      </div>
      <div className="field">
        <label>Texto</label>
        <input className="input" value={s.text} onChange={(e) => set({ text: e.target.value })} />
      </div>
      <div className="row">
        <div className="field">
          <label>Tamaño · {s.size}pt</label>
          <input type="range" min={16} max={160} value={s.size} onChange={(e) => set({ size: Number(e.target.value) })} />
        </div>
        <div className="field">
          <label>Opacidad · {Math.round(s.opacity * 100)}%</label>
          <input type="range" min={0.04} max={0.8} step={0.02} value={s.opacity} onChange={(e) => set({ opacity: Number(e.target.value) })} />
        </div>
        <div className="field">
          <label>Ángulo · {s.angle}°</label>
          <input type="range" min={-90} max={90} value={s.angle} onChange={(e) => set({ angle: Number(e.target.value) })} />
        </div>
      </div>
      <Swatches value={s.color} colors={['#C0392B', '#1B1A17', '#2F5BFF', '#8A8477']} onChange={(c) => c && set({ color: c })} />
    </Modal>
  );
}

/* ====================================================================== Dividir / extraer */

export function parseRanges(input: string, max: number): number[][] | null {
  const groups: number[][] = [];
  for (const part of input.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*(?:-\s*(\d+|fin|final|end)?)?$/i);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? (part.includes('-') ? max : a) : /\d/.test(m[2]) ? Number(m[2]) : max;
    if (a < 1 || a > max || b < 1 || b > max) return null;
    const g: number[] = [];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) g.push(i - 1);
    groups.push(a > b ? g.reverse() : g);
  }
  return groups.length ? groups : null;
}

export function SplitModal({ onClose }: { onClose: () => void }) {
  const { state } = useStore();
  const act = useActions();
  const n = state.doc.pages.length;
  const hasSel = state.selectedPages.length > 0;
  const [mode, setMode] = useState<'ranges' | 'every' | 'chunks' | 'selected'>(hasSel ? 'selected' : 'ranges');
  const [ranges, setRanges] = useState(n > 1 ? `1-${Math.ceil(n / 2)}, ${Math.ceil(n / 2) + 1}-${n}` : '1');
  const [chunk, setChunk] = useState(2);
  const [busy, setBusy] = useState(false);

  const groups = useMemo<number[][] | null>(() => {
    if (mode === 'every') return state.doc.pages.map((_, i) => [i]);
    if (mode === 'chunks') {
      const g: number[][] = [];
      for (let i = 0; i < n; i += chunk) g.push(Array.from({ length: Math.min(chunk, n - i) }, (_, k) => i + k));
      return g;
    }
    if (mode === 'selected') {
      const idx = state.doc.pages.map((p, i) => (state.selectedPages.includes(p.id) ? i : -1)).filter((i) => i >= 0);
      return idx.length ? [idx] : null;
    }
    return parseRanges(ranges, n);
  }, [mode, ranges, chunk, n, state.doc.pages, state.selectedPages]);

  async function go() {
    if (!groups) return;
    setBusy(true);
    try {
      await act.split(
        groups.map((g) => g.map((i) => state.doc.pages[i].id)),
        state.fileName,
      );
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Dividir y extraer"
      subtitle="Crea varios PDF a partir de este documento, con todas tus ediciones incluidas."
      onClose={onClose}
      footer={
        <>
          <span className="note">{groups ? `${groups.length} archivo${groups.length === 1 ? '' : 's'}${groups.length > 1 ? ' en un .zip' : ''}` : 'Revisa los rangos'}</span>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={go} disabled={!groups || busy}>
            {busy ? <Spinner /> : groups && groups.length > 1 ? <FileArchive size={16} /> : <Download size={16} />} Descargar
          </button>
        </>
      }
    >
      <Seg
        value={mode}
        onChange={setMode}
        options={[
          { value: 'ranges', label: 'Por rangos' },
          { value: 'every', label: 'Cada página' },
          { value: 'chunks', label: 'Cada N páginas' },
          ...(hasSel ? [{ value: 'selected' as const, label: `Seleccionadas (${state.selectedPages.length})` }] : []),
        ]}
      />
      {mode === 'ranges' && (
        <div className="field">
          <label>Rangos (uno por archivo)</label>
          <input className="input" value={ranges} onChange={(e) => setRanges(e.target.value)} placeholder="1-3, 4, 5-fin" autoFocus />
          <small style={{ color: 'var(--muted)' }}>Ejemplo: «1-3, 4, 7-fin». Para extraer páginas sueltas en un solo PDF, selecciónalas en el panel y usa «Seleccionadas».</small>
        </div>
      )}
      {mode === 'chunks' && (
        <div className="field" style={{ maxWidth: 200 }}>
          <label>Páginas por archivo</label>
          <input className="input" type="number" min={1} max={n} value={chunk} onChange={(e) => setChunk(Math.max(1, Number(e.target.value) || 1))} />
        </div>
      )}
      {groups && (
        <div className="preset-row">
          {groups.slice(0, 12).map((g, i) => (
            <span key={i} className="chip">
              {state.fileName}-{String(i + 1).padStart(2, '0')}.pdf · {g.length === 1 ? `p. ${g[0] + 1}` : `pp. ${g[0] + 1}–${g[g.length - 1] + 1}`}
            </span>
          ))}
          {groups.length > 12 && <span className="chip">+{groups.length - 12}</span>}
        </div>
      )}
    </Modal>
  );
}

/* ====================================================================== Descargar / comprimir */

export function DownloadModal({ onClose, initialCompress = 'none' }: { onClose: () => void; initialCompress?: 'none' | 'balanced' | 'strong' }) {
  const { state, dispatch, sources } = useStore();
  const act = useActions();
  const [name, setName] = useState(state.fileName);
  const [compress, setCompress] = useState(initialCompress);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState<number | null>(null);
  const original = useMemo(() => [...sources.values()].reduce((s, x) => s + x.bytes.length, 0), [sources]);
  const redactions = state.doc.annotations.filter((a) => a.type === 'redact').length;

  async function go() {
    setBusy(true);
    setDone(null);
    try {
      dispatch({ type: 'ui', patch: { fileName: name } });
      const size = await act.download({ compress, name, onProgress: (d, t) => setProgress(d / t) });
      setDone(size);
    } catch (e) {
      console.error(e);
      alertError(e);
    } finally {
      setBusy(false);
    }
  }

  async function images() {
    setBusy(true);
    try {
      await act.exportImages(state.selectedPages.length ? state.selectedPages : state.doc.pages.map((p) => p.id));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Descargar"
      subtitle="Todo se genera en tu navegador. Nada se sube a ningún servidor."
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={images} disabled={busy} title="Exporta cada página como imagen JPG">
            <Images size={16} /> {state.selectedPages.length ? `JPG (${state.selectedPages.length})` : 'Como imágenes JPG'}
          </button>
          <span style={{ flex: 1 }} />
          <button className="btn accent" onClick={go} disabled={busy || !name.trim()}>
            {busy ? <Spinner /> : <Download size={16} />} Descargar PDF
          </button>
        </>
      }
    >
      <div className="field">
        <label>Nombre del archivo</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && go()} />
          <span style={{ color: 'var(--muted)' }}>.pdf</span>
        </div>
      </div>
      <div className="field">
        <span className="field-label">Tamaño del archivo</span>
        <div className="opt-cards">
          {(
            [
              ['none', 'Calidad original', 'Texto vectorial y seleccionable. Recomendado.'],
              ['balanced', 'Comprimido', '150 ppp. Ideal para enviar por correo.'],
              ['strong', 'Máxima compresión', '100 ppp. El archivo más ligero posible.'],
            ] as const
          ).map(([v, t, d]) => (
            <button key={v} className={`opt-card ${compress === v ? 'on' : ''}`} onClick={() => setCompress(v)}>
              <b>{t}</b>
              <span>{d}</span>
            </button>
          ))}
        </div>
        {compress !== 'none' && (
          <small style={{ color: 'var(--muted)' }}>
            La compresión convierte las páginas en imágenes optimizadas: el texto deja de ser seleccionable. Si el resultado no es más pequeño, se conserva el original.
          </small>
        )}
      </div>
      {redactions > 0 && (
        <small style={{ color: 'var(--ink-2)' }}>
          🔒 Hay {redactions} zona{redactions === 1 ? '' : 's'} censurada{redactions === 1 ? '' : 's'}: esas páginas se convierten en imagen para que el contenido oculto no pueda recuperarse.
        </small>
      )}
      {busy && compress !== 'none' && (
        <div className="progress">
          <div style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {done !== null && (
        <div className="result-box" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Check size={18} color="var(--ok)" />
          <span>
            Listo: <b>{formatBytes(done)}</b>
            {original > 0 && done < original && ` · ${Math.round((1 - done / original) * 100)}% más ligero que el original (${formatBytes(original)})`}
          </span>
        </div>
      )}
    </Modal>
  );
}

function alertError(e: unknown) {
  // eslint-disable-next-line no-alert
  console.error('Error al generar el PDF', e);
}

/* ====================================================================== OCR */

export function OcrModal({ onClose }: { onClose: () => void }) {
  const { state, toast } = useStore();
  const act = useActions();
  const [scope, setScope] = useState<'all' | 'current' | 'scanned'>('scanned');
  const [langs, setLangs] = useState(['spa', 'eng']);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState({ page: 0, total: 0, p: 0, status: '' });
  const [text, setText] = useState<string | null>(null);
  const [scannedIds, setScannedIds] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const ids: string[] = [];
      for (const p of state.doc.pages) if (await act.isScanned(p)) ids.push(p.id);
      if (alive) {
        setScannedIds(ids);
        if (!ids.length) setScope('all');
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ids =
    scope === 'all'
      ? state.doc.pages.map((p) => p.id)
      : scope === 'current'
        ? [state.doc.pages[state.currentPage]?.id].filter(Boolean)
        : scannedIds ?? [];
  const usable = ids.filter((id) => state.doc.pages.find((p) => p.id === id)?.sourceId);

  async function go() {
    setBusy(true);
    setText(null);
    try {
      const res = await act.runOcr(usable, langs, (page, total, p, status) => setProg({ page, total, p, status }));
      const order = state.doc.pages.filter((p) => res.has(p.id));
      setText(order.map((p) => `— Página ${state.doc.pages.indexOf(p) + 1} —\n${res.get(p.id)!.text.trim()}`).join('\n\n'));
      const conf = [...res.values()].reduce((s, r) => s + (r?.confidence || 0), 0) / Math.max(1, res.size);
      toast(`OCR terminado · confianza media ${Math.round(conf)}%`, 'ok');
    } catch (e) {
      console.error(e);
      toast('No se pudo completar el OCR. Revisa tu conexión (la primera vez descarga el modelo de idioma).', 'err');
    } finally {
      setBusy(false);
    }
  }

  const statusEs = (s: string) =>
    s.includes('loading') || s.includes('load')
      ? 'Descargando el modelo de idioma (solo la primera vez)…'
      : s.includes('initializ')
        ? 'Preparando el motor…'
        : s.includes('recogniz')
          ? 'Reconociendo texto…'
          : 'Procesando…';

  return (
    <Modal
      title="Reconocer texto (OCR)"
      subtitle={
        <>
          Convierte escaneos y fotos en texto que se puede buscar, copiar y editar. Usa Tesseract 5 con su red neuronal LSTM (modelos «best»), directamente en tu navegador.
        </>
      }
      onClose={onClose}
      wide
      footer={
        text !== null ? (
          <>
            <button
              className="btn"
              onClick={() => {
                navigator.clipboard.writeText(text);
                toast('Texto copiado', 'ok');
              }}
            >
              <Copy size={16} /> Copiar texto
            </button>
            <button
              className="btn"
              onClick={() => {
                const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `${state.fileName}-ocr.txt`;
                a.click();
              }}
            >
              <Download size={16} /> .txt
            </button>
            <button className="btn primary" onClick={onClose}>
              Listo
            </button>
          </>
        ) : (
          <>
            <span className="note">{usable.length} página{usable.length === 1 ? '' : 's'}</span>
            <button className="btn" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
            <button className="btn primary" onClick={go} disabled={busy || !usable.length || !langs.length}>
              {busy ? <Spinner /> : <ScanText size={16} />} Reconocer
            </button>
          </>
        )
      }
    >
      {text === null ? (
        <>
          <div className="field">
            <span className="field-label">Páginas</span>
            <Seg
              value={scope}
              onChange={setScope}
              options={[
                { value: 'scanned', label: scannedIds === null ? 'Escaneadas…' : `Escaneadas (${scannedIds.length})` },
                { value: 'current', label: 'Página actual' },
                { value: 'all', label: 'Todas' },
              ]}
            />
          </div>
          <div className="field">
            <span className="field-label">Idiomas del documento</span>
            <div className="preset-row">
              {OCR_LANGS.map((l) => (
                <button
                  key={l.code}
                  className={`chip ${langs.includes(l.code) ? 'on' : ''}`}
                  onClick={() => setLangs((x) => (x.includes(l.code) ? x.filter((c) => c !== l.code) : [...x, l.code]))}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
          {busy ? (
            <div className="field">
              <span className="field-label">
                Página {prog.page + 1} de {prog.total} · {statusEs(prog.status)}
              </span>
              <div className="progress">
                <div style={{ width: `${((prog.page + (prog.status.includes('recogniz') ? prog.p : 0)) / Math.max(1, prog.total)) * 100}%` }} />
              </div>
            </div>
          ) : (
            <small style={{ color: 'var(--muted)', lineHeight: 1.5 }}>
              Al descargar, el PDF incluirá una capa de texto invisible sobre cada página reconocida: se verá igual, pero podrás buscar y copiar. Después de reconocer, usa la herramienta «Editar texto» (E) para corregir cualquier línea.
            </small>
          )}
        </>
      ) : (
        <div className="result-box">{text || 'No se encontró texto.'}</div>
      )}
    </Modal>
  );
}

/* ====================================================================== Firma */

const SIG_KEY = 'folio.signatures';
const loadSigs = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(SIG_KEY) || '[]');
  } catch {
    return [];
  }
};

function trimCanvas(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d')!;
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width;
  let y0 = height;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 8) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  if (x1 <= x0 || y1 <= y0) return null;
  const pad = 6;
  const out = document.createElement('canvas');
  out.width = x1 - x0 + pad * 2;
  out.height = y1 - y0 + pad * 2;
  out.getContext('2d')!.drawImage(c, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

export function SignatureModal({ onClose, onInsert }: { onClose: () => void; onInsert: (dataUrl: string) => void }) {
  const [mode, setMode] = useState<'draw' | 'type' | 'upload'>('draw');
  const [saved, setSaved] = useState(loadSigs);
  const [color, setColor] = useState('#1B1A17');
  const [typed, setTyped] = useState('');
  const [remember, setRemember] = useState(true);
  const [empty, setEmpty] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<[number, number] | null>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.width = r.width * 2;
    c.height = r.height * 2;
    setEmpty(true);
  }, [mode]);

  const persist = (list: string[]) => {
    setSaved(list);
    try {
      localStorage.setItem(SIG_KEY, JSON.stringify(list.slice(0, 6)));
    } catch {
      /* storage full */
    }
  };

  function finish(url: string) {
    if (remember && !saved.includes(url)) persist([url, ...saved]);
    onInsert(url);
  }

  function create() {
    if (mode === 'draw') {
      const t = trimCanvas(canvas.current!);
      if (t) finish(t.toDataURL('image/png'));
    } else if (mode === 'type') {
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d')!;
      const font = `italic 120px 'Instrument Serif', 'Brush Script MT', cursive`;
      ctx.font = font;
      c.width = Math.ceil(ctx.measureText(typed).width) + 40;
      c.height = 170;
      ctx.font = font;
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      ctx.fillText(typed, 20, 85);
      const t = trimCanvas(c);
      if (t) finish(t.toDataURL('image/png'));
    }
  }

  async function upload() {
    const [f] = await pickFiles('image/*', false);
    if (!f) return;
    const bmp = await createImageBitmap(f);
    const c = document.createElement('canvas');
    const k = Math.min(1, 1200 / bmp.width);
    c.width = bmp.width * k;
    c.height = bmp.height * k;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    // Smart: remove the paper background so the signature sits on the document.
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (lum > 200) d[i + 3] = 0;
      else if (lum > 150) d[i + 3] = Math.round(((200 - lum) / 50) * 255);
    }
    ctx.putImageData(img, 0, 0);
    const t = trimCanvas(c);
    if (t) finish(t.toDataURL('image/png'));
  }

  const pt = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - r.left) * 2, (e.clientY - r.top) * 2];
  };

  return (
    <Modal
      title="Firmar"
      subtitle="Tus firmas se guardan solo en este navegador."
      onClose={onClose}
      footer={
        mode !== 'upload' && (
          <>
            <label className="check note">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Recordar esta firma
            </label>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn primary" onClick={create} disabled={mode === 'draw' ? empty : !typed.trim()}>
              <Check size={16} /> Insertar firma
            </button>
          </>
        )
      }
    >
      {saved.length > 0 && (
        <div className="field">
          <span className="field-label">Firmas guardadas</span>
          <div className="sig-saved">
            {saved.map((s, i) => (
              <button key={i} onClick={() => onInsert(s)} title="Insertar">
                <img src={s} alt="Firma" />
                <span
                  className="del"
                  role="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    persist(saved.filter((x) => x !== s));
                  }}
                >
                  <Trash2 size={11} />
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Seg value={mode} onChange={setMode} options={[{ value: 'draw', label: 'Dibujar' }, { value: 'type', label: 'Escribir' }, { value: 'upload', label: 'Subir imagen' }]} />
        {mode !== 'upload' && <Swatches value={color} colors={['#1B1A17', '#1D3A8A', '#2F5BFF']} onChange={(c) => c && setColor(c)} />}
      </div>
      {mode === 'draw' && (
        <div style={{ position: 'relative' }}>
          <canvas
            ref={canvas}
            className="sig-pad"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              last.current = pt(e);
            }}
            onPointerMove={(e) => {
              if (!last.current) return;
              const p = pt(e);
              const ctx = e.currentTarget.getContext('2d')!;
              ctx.strokeStyle = color;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              const speed = Math.hypot(p[0] - last.current[0], p[1] - last.current[1]);
              ctx.lineWidth = Math.max(2.2, 6 - speed * 0.08) * (e.pressure && e.pointerType === 'pen' ? e.pressure * 1.6 : 1);
              ctx.beginPath();
              ctx.moveTo(...last.current);
              ctx.lineTo(...p);
              ctx.stroke();
              last.current = p;
              setEmpty(false);
            }}
            onPointerUp={() => (last.current = null)}
          />
          <div style={{ position: 'absolute', left: 24, right: 24, bottom: 46, borderBottom: '1px solid var(--line-2)', pointerEvents: 'none' }} />
          {!empty && (
            <button
              className="btn sm ghost"
              style={{ position: 'absolute', top: 8, right: 8 }}
              onClick={() => {
                const c = canvas.current!;
                c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
                setEmpty(true);
              }}
            >
              Borrar
            </button>
          )}
        </div>
      )}
      {mode === 'type' && (
        <input className="input sig-type" style={{ fontFamily: "'Instrument Serif', serif", fontStyle: 'italic', color }} placeholder="Tu nombre" value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
      )}
      {mode === 'upload' && (
        <button className="btn" style={{ height: 120, justifyContent: 'center', borderStyle: 'dashed', borderRadius: 14 }} onClick={upload}>
          <Upload size={18} /> Elegir foto o escaneo de tu firma · el fondo blanco se quita solo
        </button>
      )}
    </Modal>
  );
}

/* ====================================================================== Atajos */

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    [`${MOD} K`, 'Paleta de comandos'],
    [`${MOD} F`, 'Buscar en el documento'],
    [`${MOD} S`, 'Descargar'],
    [`${MOD} Z / ${MOD} Mayús Z`, 'Deshacer / rehacer'],
    [`${MOD} D`, 'Duplicar elemento'],
    [`${MOD} + / ${MOD} −`, 'Acercar / alejar'],
    [`${MOD} 0`, 'Ajustar al ancho'],
    ['V · T · E', 'Seleccionar · Texto · Editar texto'],
    ['H · U · K', 'Resaltar · Subrayar · Tachar'],
    ['D · R · O · L · A', 'Dibujar · Rectángulo · Elipse · Línea · Flecha'],
    ['N · I · S', 'Comentario · Imagen · Firma'],
    ['W · X', 'Corrector · Censurar'],
    ['Supr', 'Eliminar elemento'],
    ['Flechas', 'Mover elemento (Mayús = 10pt)'],
    ['Esc', 'Volver a seleccionar'],
  ];
  return (
    <Modal title="Atajos de teclado" onClose={onClose}>
      <div style={{ display: 'grid', gap: 2 }}>
        {rows.map(([k, d]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
            <span>{d}</span>
            <kbd>{k}</kbd>
          </div>
        ))}
      </div>
    </Modal>
  );
}

export const newId = uid;
