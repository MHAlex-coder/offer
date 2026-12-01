// Granskning av en prisfil av typen "Sammanställning av offerter".
import { useMemo, useState } from 'react';
import { OFFER_TYPE_NAME, offerSuppliers, offersSelection } from '../lib/offerCompilation.js';
import { fmtKr2, fmtNum, naturalCompare } from '../lib/utils.js';
import { ArticlePicker, CollapseButton } from './priceShared.jsx';

const unitPriceText = (o) => (o.unitPrice === null ? 'pris saknas' : `${fmtKr2(o.unitPrice)}/st`);

/** Slår ihop offerter med samma leverantör och styckpris till ett val. */
function chipGroups(offers) {
  const groups = new Map();
  for (const o of offers) {
    const id = `${o.supplier}|${o.unitPrice}`;
    if (!groups.has(id)) groups.set(id, { offer: o, rows: [] });
    groups.get(id).rows.push(o);
  }
  return [...groups.values()];
}

/** "rad 12" eller, när flera flikar lästs, "Solar rad 12". */
const rowLabel = (o, multiSheet) => (multiSheet && o.sheetName ? `${o.sheetName} rad ${o.excelRow}` : `rad ${o.excelRow}`);

function offerTitle(o, multiSheet) {
  return [
    `${rowLabel(o, multiSheet)}: ${o.supplier}`,
    o.name,
    o.qty !== null ? `${fmtNum(o.qty)} ${o.unit}` : '',
    o.unitPrice !== null
      ? `Styckpris (SEK) ${o.priceFormula ? `${o.priceFormula} = ` : ''}${fmtKr2(o.unitPrice)}`
      : `Inget pris: ${o.problemText}${o.priceFormula ? ` (${o.priceFormula})` : ''}`,
    o.netPriceText ? `Nettopris/enhet ${o.netPriceText}` : '',
    o.priceQtyText ? `Kvantitet ${o.priceQtyText}` : '',
    o.leadTime ? `ledtid ${o.leadTime}` : '',
    o.comment,
  ]
    .filter(Boolean)
    .join(' · ');
}

export default function OfferImport({ state, setState, byKey, labelToKey, prices, qtyByKey, onApply, onCancel }) {
  const sel = useMemo(() => offersSelection(state), [state]);
  const suppliers = useMemo(() => offerSuppliers(state.rows), [state.rows]);
  const [showUnmatched, setShowUnmatched] = useState(false);
  const [unmatchedQuery, setUnmatchedQuery] = useState('');
  const update = (patch) => setState((s) => ({ ...s, ...(typeof patch === 'function' ? patch(s) : patch) }));

  const groups = useMemo(
    () =>
      [...sel.groups.entries()]
        .map(([key, offers]) => ({ key, offers, pick: sel.picks.get(key), article: byKey.get(key) }))
        .sort(
          (x, y) =>
            naturalCompare(x.article?.manufacturer, y.article?.manufacturer) || naturalCompare(x.article?.artNo, y.article?.artNo),
        ),
    [sel, byKey],
  );
  const unmatched = sel.rows.filter((r) => !r.key);
  const noPrice = sel.rows.filter((r) => r.unitPrice === null);
  const noMfrNo = sel.rows.filter((r) => !r.mfrNo).length;
  const multi = groups.filter((g) => chipGroups(g.offers.filter((o) => o.unitPrice !== null)).length > 1).length;
  const q = unmatchedQuery.trim().toLowerCase();
  const unmatchedShown = q
    ? unmatched.filter((r) => [r.supplier, r.name, r.mfrNo, r.supplierNo, r.brand].some((v) => String(v || '').toLowerCase().includes(q)))
    : unmatched;

  const setManual = (row, key) =>
    update((s) => {
      const manual = { ...s.manual };
      if (key) manual[row] = key;
      else delete manual[row];
      return { manual };
    });
  const choose = (key, row) => update((s) => ({ choice: { ...s.choice, [key]: row } }));
  const toggle = (key, on) => update((s) => ({ excluded: { ...s.excluded, [key]: !on } }));

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="row-gap">
            <CollapseButton collapsed={state.collapsed} onClick={() => update({ collapsed: !state.collapsed })} />
            {OFFER_TYPE_NAME}: {state.fileName}
          </h2>
          {!state.collapsed && (
            <p className="muted small">
              Läst som typen ”{OFFER_TYPE_NAME}” (flik {state.sheetName}, {state.rows.length} rader). Matchning sker bara på tillverkarens
              artikelnummer: kolumnen Tillverkarens art.nr mot underlagets ManufacturersArticleNumber. Priset hämtas från kolumnen Styckpris (SEK)
              – formel eller fast värde – och gäller 1 st. Finns artikeln hos flera leverantörer väljs lägsta styckpris – klicka på en annan offert
              för att välja den.
            </p>
          )}
        </div>
        <div className="btn-row">
          <button className="btn ghost" onClick={onCancel}>
            Avbryt
          </button>
          <button className="btn primary" disabled={!sel.entries.length} onClick={() => onApply(sel.entries, sel.aliases)}>
            Läs in {sel.entries.length} priser
          </button>
        </div>
      </div>

      <div className="summary-line">
        <span className="pill ok">
          {groups.length} artiklar matchade ({sel.rows.filter((r) => r.key).length} rader)
        </span>
        {multi > 0 && <span className="pill">{multi} med flera leverantörer</span>}
        {unmatched.length > 0 && <span className="pill muted">{unmatched.length} rader utan känd artikel</span>}
        {noMfrNo > 0 && (
          <span className="pill muted" title="Utan tillverkarens art.nr kan raden inte matchas automatiskt">
            {noMfrNo} rader saknar tillverkarens art.nr
          </span>
        )}
        {noPrice.length > 0 && <span className="pill warn">{noPrice.length} rader utan pris</span>}
      </div>

      {!state.collapsed && (
        <>
          <div className="mapping">
            <label className="field">
              <span className="field-label">Samma artikel hos flera leverantörer</span>
              <select className="input" value={state.rule} onChange={(e) => update({ rule: e.target.value, choice: {} })}>
                <option value="lowest">Välj lägsta styckpris</option>
                {suppliers.map((s) => (
                  <option key={s} value={s}>
                    Föredra {s} (annars lägsta)
                  </option>
                ))}
              </select>
            </label>
          </div>

          <h3 className="section-title">Matchade artiklar ({groups.length})</h3>
          {groups.length === 0 ? (
            <div className="alert">Inga artiklar i filen finns i underlaget. Koppla rader manuellt nedan om de ska användas.</div>
          ) : (
            <div className="table-wrap">
              <table className="table compact offer-table">
                <thead>
                  <tr>
                    <th />
                    <th>Artikel i underlaget</th>
                    <th>Offerter i filen</th>
                    <th className="num" title="Antal i filen / behov enligt underlaget">
                      Antal fil / behov
                    </th>
                    <th className="num">Nuvarande</th>
                    <th className="num">Nytt pris/st</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map(({ key, offers, pick, article }) => {
                    const on = !state.excluded[key] && !!pick;
                    const cur = prices[key]?.price;
                    const need = qtyByKey.get(key);
                    const manualRows = offers.filter((o) => o.matchedBy === 'manual');
                    const via = [...new Set(offers.map((o) => o.via))].filter((v) => v !== 'tillverkarens art.nr');
                    return (
                      <tr key={key} className={on ? '' : 'is-disabled'}>
                        <td>
                          <input type="checkbox" checked={on} disabled={!pick} onChange={(e) => toggle(key, e.target.checked)} aria-label="Ta med" />
                        </td>
                        <td>
                          <div className="mono small">{article?.artNo || article?.type}</div>
                          <div className="muted small">{article?.description}</div>
                          {via.length > 0 && <div className="small muted">matchad på {via.join(', ')}</div>}
                          {manualRows.map((o) => (
                            <button key={o.row} className="link small" onClick={() => setManual(o.row, null)} title="Ta bort den manuella kopplingen">
                              Ångra koppling ({rowLabel(o, state.multiSheet)})
                            </button>
                          ))}
                        </td>
                        <td>
                          <div className="chips offer-chips">
                            {(() => {
                              const chips = chipGroups(offers);
                              return chips.map(({ offer: o, rows: same }) => {
                                const selected = pick && same.some((x) => x.row === pick.row);
                                const title = same.map((x) => offerTitle(x, state.multiSheet)).join('\n');
                                const content = (
                                  <>
                                    <span className="offer-supplier">
                                      {o.supplier}
                                      {same.length > 1 && <span className="muted"> ({same.length} rader)</span>}
                                    </span>
                                    <span>{unitPriceText(o)}</span>
                                  </>
                                );
                                return chips.length > 1 && o.unitPrice !== null ? (
                                  <button key={o.row} className={`chip offer-chip ${selected ? 'is-selected' : ''}`} title={title} onClick={() => choose(key, o.row)}>
                                    {content}
                                  </button>
                                ) : (
                                  <span key={o.row} className={`chip static offer-chip ${selected && chips.length > 1 ? 'is-selected' : ''}`} title={title}>
                                    {content}
                                  </span>
                                );
                              });
                            })()}
                          </div>
                        </td>
                        <td className="num small">
                          {pick?.qty !== null && pick?.qty !== undefined ? (
                            <>
                              {fmtNum(pick.qty)} {pick.unit}
                              {need != null && <span className="muted"> / {fmtNum(Math.ceil(need - 1e-9))}</span>}
                            </>
                          ) : (
                            '–'
                          )}
                        </td>
                        <td className="num muted">{cur != null ? fmtKr2(cur) : '–'}</td>
                        <td className="num">{pick ? <strong>{fmtKr2(pick.unitPrice)}</strong> : <span className="warn-text">saknas</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {unmatched.length > 0 && (
            <>
              <h3 className="section-title row-gap">
                Rader utan känd artikel ({unmatched.length})
                <button className="link small" onClick={() => setShowUnmatched((v) => !v)}>
                  {showUnmatched ? 'Dölj' : 'Visa'}
                </button>
              </h3>
              <p className="muted small">
                Tillverkarens art.nr finns inte i underlagets ManufacturersArticleNumber (eller saknas på raden) – oftast artiklar till andra skåp
                eller projekt. Koppla en rad till en artikel om den ska användas. Kopplingen sparas på tillverkarens art.nr till nästa gång.
              </p>
              {showUnmatched && (
                <>
                  <input
                    className="input unmatched-search"
                    placeholder="Sök bland raderna (leverantör, artikelnr, benämning)…"
                    value={unmatchedQuery}
                    onChange={(e) => setUnmatchedQuery(e.target.value)}
                  />
                  <div className="table-wrap short tall-ish">
                    <table className="table compact">
                      <thead>
                        <tr>
                          <th>Rad</th>
                          <th>Leverantör</th>
                          <th>Tillverkarens art.nr</th>
                          <th>Leverantörens art nr</th>
                          <th>Typ / benämning</th>
                          <th className="num">Pris/st</th>
                          <th>Koppla till artikel</th>
                        </tr>
                      </thead>
                      <tbody>
                        {unmatchedShown.map((r) => (
                          <tr key={r.row}>
                            <td className="muted small nowrap">{state.multiSheet ? rowLabel(r, true) : r.excelRow}</td>
                            <td className="small">{r.supplier}</td>
                            <td className="mono small">{r.mfrNo || <span className="muted">–</span>}</td>
                            <td className="mono small">{r.supplierNo}</td>
                            <td className="small desc">{r.name}</td>
                            <td className="num small">
                              {r.unitPrice !== null ? fmtKr2(r.unitPrice) : <span className="warn-text">saknas</span>}
                            </td>
                            <td className="pdf-article">
                              <ArticlePicker value={null} byKey={byKey} labelToKey={labelToKey} onPick={(k) => setManual(r.row, k)} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}

          {noPrice.length > 0 && (
            <div className="alert warn small">
              <strong>{noPrice.length} rader saknar giltigt styckpris</strong> i kolumnen Styckpris (SEK) och läses inte in:
              <ul className="problem-list">
                {noPrice.slice(0, 25).map((r) => (
                  <li key={r.row}>
                    {rowLabel(r, state.multiSheet)}
                    {r.mfrNo ? ` (${r.mfrNo})` : ''}: {r.problemText}
                    {r.priceFormula ? ` – formel ${r.priceFormula}` : ''}
                  </li>
                ))}
                {noPrice.length > 25 && <li>… och {noPrice.length - 25} till</li>}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
