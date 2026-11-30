import { useEffect, useRef } from 'react';
import { fmtNum } from '../lib/utils.js';

function fmtWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
  const sameDay = d.toDateString() === new Date().toDateString();
  if (sameDay) return `i dag ${time}`;
  return `${d.toLocaleDateString('sv-SE', { day: 'numeric', month: 'short', year: 'numeric' })} ${time}`;
}

/** Knapparna Öppna/Spara arbete i toppfältet, med status för senaste sparning. */
export function WorkActions({ hasWork, dirty, lastSaved, onSave, onOpen }) {
  let status = null;
  if (hasWork && lastSaved && !dirty) status = { text: `Sparat ${fmtWhen(lastSaved.at)}`, kind: 'ok' };
  else if (hasWork && lastSaved && dirty) status = { text: 'Ändrat sedan senaste sparning', kind: 'warn' };
  else if (hasWork) status = { text: 'Inte sparat till fil', kind: 'warn' };

  const saveTitle = [
    'Spara hela arbetet som en JSON-fil (Ctrl+S): underlag, priser, inställningar och offert.',
    lastSaved ? `Senast sparad ${fmtWhen(lastSaved.at)} som ${lastSaved.fileName}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="work-actions">
      {status && (
        <span className={`work-status ${status.kind}`} title={lastSaved ? `Senast sparad som ${lastSaved.fileName}` : undefined}>
          {status.text}
        </span>
      )}
      <button className="btn ghost small" onClick={onOpen} title="Öppna ett sparat arbete (.json), t.ex. från en annan dator eller en kollega">
        Öppna arbete
      </button>
      <button className={`btn small ${dirty ? 'primary' : 'ghost'}`} onClick={onSave} disabled={!hasWork} title={saveTitle}>
        Spara arbete
      </button>
    </div>
  );
}

/** Enkel dialogruta ovanpå sidan. */
export function Modal({ title, children, actions, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('button.primary')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref}>
        <h2 id="modal-title">{title}</h2>
        {children}
        <div className="modal-actions">{actions}</div>
      </div>
    </div>
  );
}

/** Visar vad en sparad fil innehåller och låter användaren välja hur den ska öppnas. */
export function OpenWorkDialog({ pending, currentHasWork, dirty, onReplace, onMergePrices, onSaveFirst, onCancel }) {
  const s = pending.summary;
  const meta = [s.number && `Offertnr ${s.number}`, s.customer && `Kund: ${s.customer}`, s.project && `Projekt: ${s.project}`].filter(Boolean);

  return (
    <Modal
      title="Öppna arbete"
      onClose={onCancel}
      actions={
        <>
          <button className="btn ghost" onClick={onCancel}>
            Avbryt
          </button>
          {currentHasWork && s.prices > 0 && (
            <button className="btn ghost" onClick={onMergePrices} title="Lägg till filens priser och kopplingar i din prislista. Ditt underlag och din offert ändras inte.">
              Hämta bara priserna
            </button>
          )}
          <button className="btn primary" onClick={onReplace}>
            {currentHasWork ? 'Öppna och ersätt mitt arbete' : 'Öppna arbetet'}
          </button>
        </>
      }
    >
      <p className="muted small">
        <strong>{pending.fileName}</strong>
        {pending.savedAt && <> · sparad {fmtWhen(pending.savedAt)}</>}
        {pending.legacy && <> · äldre säkerhetskopia</>}
      </p>
      <dl className="work-summary">
        <dt>Underlag</dt>
        <dd>{s.projectFile ? `${s.projectFile} (${fmtNum(s.rows)} rader)` : <span className="muted">inget</span>}</dd>
        <dt>Offert</dt>
        <dd>
          {s.cabinets > 0 ? `${s.cabinets} skåp` : <span className="muted">inga skåp</span>}
          {meta.length > 0 && <div className="muted small">{meta.join(' · ')}</div>}
        </dd>
        <dt>Priser</dt>
        <dd>
          {fmtNum(s.prices)} artiklar med pris
          {s.aliases > 0 && <span className="muted"> · {s.aliases} kopplingar av grossistnummer</span>}
        </dd>
        <dt>Inställningar</dt>
        <dd className="muted">Timkostnad, påslag och tidsberäkning följer med filen.</dd>
      </dl>

      {currentHasWork && (
        <div className={`alert small ${dirty ? 'warn' : ''}`}>
          <strong>Öppna och ersätt</strong> byter ut det arbete du har i appen nu mot filens innehåll.
          {dirty ? (
            <>
              {' '}
              Ditt nuvarande arbete har ändringar som inte är sparade till fil.{' '}
              <button className="link" onClick={onSaveFirst}>
                Spara mitt nuvarande arbete först
              </button>
            </>
          ) : (
            ' Ditt nuvarande arbete är sparat till fil.'
          )}
          {s.prices > 0 && (
            <div className="muted">
              Vill du bara använda filens priser i ditt eget arbete, välj <strong>Hämta bara priserna</strong>.
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
