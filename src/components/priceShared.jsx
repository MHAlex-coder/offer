// Små komponenter som delas av granskningsvyerna för prisfiler.
import { fmtNum } from '../lib/utils.js';

export const articleLabel = (a) => `${a.artNo || a.type || '(saknar nr)'} – ${a.description || a.manufacturer || ''}`.trim();

/** Sökfält för att koppla en rad i prisfilen till en artikel i underlaget. */
export function ArticlePicker({ value, byKey, labelToKey, onPick }) {
  const a = value ? byKey.get(value) : null;
  return (
    <input
      className={`input small-input ${value ? 'is-set' : ''}`}
      list="ov-article-list"
      placeholder="Koppla till artikel…"
      defaultValue={a ? articleLabel(a) : ''}
      onChange={(e) => {
        const key = labelToKey.get(e.target.value);
        if (key) onPick(key);
        else if (!e.target.value) onPick(null);
      }}
    />
  );
}

export function QtyCompare({ fileQty, need }) {
  if (fileQty === null || fileQty === undefined) return <span className="muted">–</span>;
  const short = need != null && fileQty < need - 1e-9;
  return (
    <span title={need != null ? `I filen: ${fmtNum(fileQty, 2)} st, behov enligt underlaget: ${fmtNum(need, 2)} st` : ''}>
      <span className={short ? 'warn-text' : ''}>{fmtNum(fileQty, 2)}</span>
      {need != null && <span className="muted"> / {fmtNum(Math.ceil(need - 1e-9))}</span>}
    </span>
  );
}

export function CollapseButton({ collapsed, onClick }) {
  return (
    <button className="icon-btn" onClick={onClick} aria-label={collapsed ? 'Visa detaljer' : 'Fäll ihop'} title={collapsed ? 'Visa detaljer' : 'Fäll ihop'}>
      {collapsed ? '▸' : '▾'}
    </button>
  );
}
