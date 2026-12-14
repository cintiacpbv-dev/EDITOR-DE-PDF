import { useState } from 'react';
import { ArrowDown, FilePlus2, FileStack, Images, Lock } from 'lucide-react';
import { useActions } from '../actions';
import { pickFiles } from './ui';

const TOC = [
  ['Editar texto', 'Haz clic en cualquier línea y reescríbela con su misma letra.'],
  ['Anotar', 'Resaltado que se ajusta al texto, notas, formas y dibujo.'],
  ['Firmar', 'Dibuja, escribe o sube tu firma. Se recuerda en tu equipo.'],
  ['OCR', 'Convierte escaneos en texto buscable con Tesseract 5.'],
  ['Organizar', 'Ordena, gira, duplica y elimina páginas arrastrando.'],
  ['Unir y dividir', 'Junta varios PDF o sepáralos por rangos.'],
  ['Foliar', 'Números de página, folios y estilo Bates.'],
  ['Comprimir', 'Reduce el peso para enviarlo por correo.'],
];

export function Landing() {
  const act = useActions();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const open = async (files: File[], mode: 'replace' = 'replace') => {
    if (!files.length) return;
    setBusy(true);
    try {
      await act.openFiles(files, mode);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="landing"
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        open(Array.from(e.dataTransfer.files));
      }}
    >
      <nav className="landing-nav">
        <div className="brand">
          <span className="brand-name">MI PDF</span>
          <span className="dot" />
          <small>editor de PDF en línea</small>
        </div>
        <span style={{ color: 'var(--muted)', fontSize: 13 }}>
          Atajo para todo: <kbd>Ctrl</kbd> <kbd>K</kbd>
        </span>
      </nav>

      <main className="landing-main">
        <section className="hero">
          <h1>
            Edita tus PDF
            <br />
            <em>sin fricción.</em>
          </h1>
          <p className="lead">
            Corrige texto, firma, resalta, une, divide, folia y reconoce texto escaneado. Una sola mesa de trabajo, sin menús infinitos y sin
            subir tus documentos a ningún sitio.
          </p>
          <div className="hero-actions">
            <button className="btn primary" onClick={async () => open(await pickFiles('application/pdf,image/*'))}>
              Abrir PDF
            </button>
            <button className="btn" onClick={async () => open(await pickFiles('application/pdf'))} title="Selecciona varios PDF y se unen en uno">
              <FileStack size={16} /> Unir varios PDF
            </button>
            <button className="btn" onClick={async () => open(await pickFiles('image/*'))}>
              <Images size={16} /> Imágenes a PDF
            </button>
            <button className="btn ghost" onClick={act.newBlankDocument}>
              <FilePlus2 size={16} /> En blanco
            </button>
          </div>
          <div className="privacy">
            <Lock size={14} /> Todo ocurre en tu navegador. Tus archivos nunca salen de tu equipo.
          </div>
        </section>

        <div
          className={`dropzone ${over ? 'over' : ''}`}
          onClick={async () => !busy && open(await pickFiles('application/pdf,image/*'))}
          role="button"
          tabIndex={0}
          onKeyDown={async (e) => e.key === 'Enter' && open(await pickFiles('application/pdf,image/*'))}
        >
          <div className="sheet s3" />
          <div className="sheet s2" />
          <div className="sheet s1">
            <div className="fold" />
            <div className="lines">
              {Array.from({ length: 14 }).map((_, i) => (
                <span key={i} />
              ))}
            </div>
            <div className="drop-cta">
              <div className="drop-icon">{busy ? <div className="spinner" /> : <ArrowDown size={22} />}</div>
              <div className="big">{busy ? 'Abriendo…' : over ? 'Suéltalo aquí' : 'Arrastra tu PDF'}</div>
              <div className="sub">o haz clic para elegirlo · también JPG y PNG · varios a la vez para unirlos</div>
            </div>
          </div>
        </div>
      </main>

      <section className="toc">
        {TOC.map(([t, d], i) => (
          <div key={t} className="toc-item">
            <span className="n">{String(i + 1).padStart(2, '0')}</span>
            <div>
              <b>{t}</b>
              <span>{d}</span>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
