import { useEffect, useRef, useState } from 'react';
import { naturalCompare, parseNumber } from '../lib/utils.js';

/** Rullgardin med kryssrutor för filter på kolumn A och B. */
export function MultiSelect({ label, options, selected, onChange, placeholder = 'Alla' }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const filtered = options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  const toggle = (v) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  const summary =
    selected.length === 0
      ? placeholder
      : selected.length === 1
        ? options.find((o) => o.value === selected[0])?.label ?? selected[0]
        : `${selected.length} valda`;

  return (
    <div className="ms" ref={ref}>
      <span className="field-label">{label}</span>
      <button
        type="button"
        className={`ms-button ${selected.length ? 'is-active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <span className="ms-summary">{summary}</span>
        <span className="caret" aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className="ms-pop">
          <input className="input" autoFocus placeholder="Sök…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ms-actions">
            <button type="button" className="link" onClick={() => onChange([...new Set([...selected, ...filtered.map((o) => o.value)])])}>
              Markera {q ? 'träffar' : 'alla'}
            </button>
            <button type="button" className="link" onClick={() => onChange([])}>
              Rensa
            </button>
          </div>
          <div className="ms-list">
            {filtered.length === 0 && <div className="muted small pad">Inga träffar</div>}
            {filtered.map((o) => (
              <label key={o.value} className="ms-item">
                <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
                <span className="ms-item-label">{o.label}</span>
                {o.count != null && <span className="muted small">{o.count}</span>}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function buildOptions(rows, field) {
  const m = new Map();
  for (const r of rows) m.set(r[field], (m.get(r[field]) || 0) + 1);
  return [...m.entries()]
    .sort((x, y) => naturalCompare(x[0], y[0]))
    .map(([value, count]) => ({ value, label: value || '(tom)', count }));
}

/** Filter på kolumn A och B. B-listan visar bara värden som finns under valda A. */
export function CabinetFilter({ rows, fA, fB, setFA, setFB, children }) {
  const optionsA = buildOptions(rows, 'a');
  const rowsForB = fA.length ? rows.filter((r) => fA.includes(r.a)) : rows;
  const optionsB = buildOptions(rowsForB, 'b');

  const changeA = (next) => {
    setFA(next);
    if (fB.length) {
      const allowed = new Set((next.length ? rows.filter((r) => next.includes(r.a)) : rows).map((r) => r.b));
      setFB(fB.filter((b) => allowed.has(b)));
    }
  };

  return (
    <div className="filterbar">
      <MultiSelect label='Kolumn A  (=)' options={optionsA} selected={fA} onChange={changeA} />
      <MultiSelect label='Kolumn B  (+)' options={optionsB} selected={fB} onChange={setFB} />
      {(fA.length > 0 || fB.length > 0) && (
        <button
          type="button"
          className="btn ghost small align-end"
          onClick={() => {
            setFA([]);
            setFB([]);
          }}
        >
          Rensa filter
        </button>
      )}
      {children}
    </div>
  );
}

const toText = (v) => (v === null || v === undefined || v === '' ? '' : String(v).replace('.', ','));

/** Textfält för tal som accepterar både komma och punkt. Sparar vid Enter eller när fältet lämnas. */
export function NumberInput({ value, onCommit, placeholder, className = '', allowEmpty = true, ariaLabel, title }) {
  const [text, setText] = useState(toText(value));
  useEffect(() => setText(toText(value)), [value]);

  const commit = () => {
    const t = text.trim();
    if (t === '') {
      if (allowEmpty) {
        if (value !== null && value !== undefined && value !== '') onCommit(null);
      } else setText(toText(value));
      return;
    }
    const n = parseNumber(t);
    if (n === null) {
      setText(toText(value));
      return;
    }
    if (n !== value) onCommit(n);
    setText(toText(n));
  };

  return (
    <input
      className={`input num ${className}`}
      value={text}
      placeholder={placeholder}
      inputMode="decimal"
      aria-label={ariaLabel}
      title={title}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(toText(value));
          setTimeout(() => e.target.blur());
        }
      }}
    />
  );
}

export function Toggle({ checked, onChange, children }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function SortHeader({ id, sort, setSort, children, className = '' }) {
  const active = sort.key === id;
  return (
    <th className={`sortable ${className} ${active ? 'is-sorted' : ''}`} onClick={() => setSort({ key: id, dir: active ? -sort.dir : 1 })}>
      {children}
      <span className="sort-ind">{active ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
    </th>
  );
}

export function Badge({ kind = 'neutral', children, title }) {
  return (
    <span className={`badge ${kind}`} title={title}>
      {children}
    </span>
  );
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** Släppyta för filer. multiple = flera filer åt gången (onFiles får en lista), annars onFile. */
export function FileDrop({ accept, onFile, onFiles, multiple = false, title, hint, busy, busyText }) {
  const deliver = (list) => {
    const files = Array.from(list || []);
    if (!files.length) return;
    if (multiple) onFiles(files);
    else onFile(files[0]);
  };
  const [over, setOver] = useState(false);
  const inputRef = useRef(null);
  return (
    <div
      className={`drop ${over ? 'is-over' : ''} ${busy ? 'is-busy' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        deliver(e.dataTransfer.files);
      }}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          deliver(e.target.files);
          e.target.value = '';
        }}
      />
      <div className="drop-icon" aria-hidden>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 16V4" />
          <path d="m7 9 5-5 5 5" />
          <path d="M20 16v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3" />
        </svg>
      </div>
      <div className="drop-title">{busy ? busyText || 'Läser in…' : title}</div>
      {busy ? <div className="spinner" aria-hidden /> : hint && <div className="muted small">{hint}</div>}
    </div>
  );
}
