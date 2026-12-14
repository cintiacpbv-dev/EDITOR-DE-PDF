import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';

export interface Command {
  id: string;
  group: string;
  label: string;
  desc?: string;
  keys?: string;
  icon?: React.ReactNode;
  words?: string;
  run: () => void;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Tiny fuzzy scorer: all query words must appear; earlier and prefix matches rank higher. */
function score(c: Command, q: string) {
  const hay = fold(`${c.label} ${c.desc ?? ''} ${c.words ?? ''} ${c.group}`);
  let s = 0;
  for (const w of fold(q).split(/\s+/).filter(Boolean)) {
    const i = hay.indexOf(w);
    if (i < 0) return -1;
    s += i === 0 ? 30 : hay[i - 1] === ' ' ? 20 : 5;
    if (fold(c.label).includes(w)) s += 15;
  }
  return s;
}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => {
    if (!q.trim()) return commands;
    return commands
      .map((c) => ({ c, s: score(c, q) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
  }, [q, commands]);

  useEffect(() => setI(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('.cmdk-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  const run = (c?: Command) => {
    if (!c) return;
    onClose();
    setTimeout(c.run, 0);
  };

  let lastGroup = '';
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cmdk" role="dialog" aria-label="Paleta de comandos">
        <div className="cmdk-input">
          <Search size={18} color="var(--muted)" />
          <input
            autoFocus
            placeholder="¿Qué quieres hacer? Prueba «foliar», «unir», «firmar», «ocr»…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setI((x) => Math.min(results.length - 1, x + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setI((x) => Math.max(0, x - 1));
              } else if (e.key === 'Enter') run(results[i]);
              else if (e.key === 'Escape') onClose();
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmdk-list" ref={listRef}>
          {results.length === 0 && <div style={{ padding: 20, color: 'var(--muted)' }}>Nada coincide con «{q}».</div>}
          {results.map((c, k) => {
            const head = !q.trim() && c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {head && <div className="cmdk-group">{head}</div>}
                <button className={`cmdk-item ${k === i ? 'on' : ''}`} onMouseMove={() => setI(k)} onClick={() => run(c)}>
                  <span style={{ width: 18, display: 'grid', placeItems: 'center' }}>{c.icon}</span>
                  <span className="grow">
                    {c.label} {c.desc && <span className="desc">· {c.desc}</span>}
                  </span>
                  {c.keys && <kbd>{c.keys}</kbd>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
