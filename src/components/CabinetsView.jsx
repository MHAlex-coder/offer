import { useMemo, useState } from 'react';
import {
  calcRows,
  EXCLUSION_HINT,
  EXCLUSION_TEXT,
  exclusionCounts,
  filterRows,
  groupByCabinet,
  isManualTime,
  matchesSearch,
  minutesFor,
  priceExclusion,
  priceUp,
  rowQty,
} from '../lib/calc.js';
import { cabinetLabel, formatRowRanges } from '../lib/components.js';
import { articlesText, fmtHours, fmtKr, fmtNum } from '../lib/utils.js';
import { Badge, CabinetFilter, NumberInput } from './common.jsx';
import SettingsForm from './SettingsForm.jsx';

function suggestName(groups) {
  if (groups.length === 0) return '';
  if (groups.length === 1) return groups[0].label;
  const as = [...new Set(groups.map((g) => g.a))];
  if (as.length === 1) return `${as[0] || ''} (${groups.length} delar)`;
  return `${groups.slice(0, 2).map((g) => g.label).join(', ')}${groups.length > 2 ? ` m.fl. (${groups.length})` : ''}`;
}

export default function CabinetsView({ project, ctx, settings, setSettings, fA, fB, setFA, setFB, onGenerate, quoteCount, goTo }) {
  const rows = project.rows;
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [showRows, setShowRows] = useState(true);
  const [hours, setHours] = useState(null); // timmar för skåpet när tiden anges manuellt
  const manual = isManualTime(settings);

  const selected = useMemo(() => filterRows(rows, fA, fB), [rows, fA, fB]);
  const groups = useMemo(
    () => groupByCabinet(selected).map((g) => ({ ...g, calc: priceUp(calcRows(g.rows, ctx), settings) })),
    [selected, ctx, settings],
  );
  const total = useMemo(() => priceUp(calcRows(selected, ctx), settings, { hours }), [selected, ctx, settings, hours]);
  const counts = useMemo(() => exclusionCounts(selected, settings), [selected, settings]);
  const visibleRows = useMemo(() => selected.filter((r) => matchesSearch(r, q)), [selected, q]);
  const suggested = suggestName(groups);
  const hasFilter = fA.length > 0 || fB.length > 0;

  const generateOne = () => {
    onGenerate([{ name: name.trim() || suggested, rows: selected, filter: { a: fA, b: fB }, hours: manual ? hours : null }]);
    setName('');
    setHours(null);
  };
  const generateEach = () => {
    onGenerate(groups.map((g) => ({ name: g.label, rows: g.rows, filter: { a: [g.a], b: [g.b] }, hours: null })));
    setName('');
    setHours(null);
  };

  return (
    <div className="split">
      <div className="stack main-col">
        <section className="card">
          <h2>Skåp</h2>
          <p className="muted small">
            Filtrera på kolumn A och B för att plocka ut ett skåp. Klicka på en rad i listan för att välja just det skåpet.
          </p>
          <CabinetFilter rows={rows} fA={fA} fB={fB} setFA={setFA} setFB={setFB} />
        </section>

        <section className="card flush">
          <div className="card-pad row-between">
            <h3>
              {hasFilter ? 'Skåp i urvalet' : 'Alla skåp'} <span className="muted">({groups.length})</span>
            </h3>
          </div>
          <div className="table-wrap mid">
            <table className="table">
              <thead>
                <tr>
                  <th>A</th>
                  <th>B</th>
                  <th className="num">Rader</th>
                  <th className="num">Komponenter</th>
                  <th className="num">Tid</th>
                  <th className="num">Material</th>
                  <th className="num" title={manual ? 'Utan arbete – timmarna anges per skåp' : ''}>
                    Försäljningspris{manual && <span className="muted small normal"> (material)</span>}
                  </th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const isOnly = fA.length === 1 && fB.length === 1 && fA[0] === g.a && fB[0] === g.b;
                  return (
                    <tr
                      key={g.id}
                      className={`clickable ${isOnly ? 'is-current' : ''}`}
                      onClick={() => {
                        setFA([g.a]);
                        setFB([g.b]);
                      }}
                    >
                      <td className="mono">{g.a || <span className="muted">(tom)</span>}</td>
                      <td className="mono">{g.b || <span className="muted">(tom)</span>}</td>
                      <td className="num">{g.calc.lineCount}</td>
                      <td className="num">{fmtNum(g.calc.components, 1)}</td>
                      <td className="num">{manual ? <span className="muted" title="Timmar anges manuellt per skåp">–</span> : fmtHours(g.calc.minutes)}</td>
                      <td className="num">
                        {fmtKr(g.calc.material)}
                        {g.calc.missing.size > 0 && (
                          <span className="warn-dot" title={`${articlesText(g.calc.missing.size)} saknar pris`}>
                            {' '}
                            ●
                          </span>
                        )}
                      </td>
                      <td className="num">
                        <strong>{fmtKr(g.calc.sale)}</strong>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card flush">
          <div className="card-pad row-between wrap-gap">
            <h3>
              Komponenter i urvalet <span className="muted">({visibleRows.length} rader)</span>
              {visibleRows.some((r) => r.excelRow) && (
                <span className="muted small normal" title={`Excel-rad ${formatRowRanges(visibleRows.map((r) => r.excelRow))}`}>
                  {' '}
                  · Excel-rad {(() => {
                    const t = formatRowRanges(visibleRows.map((r) => r.excelRow));
                    return t.length > 60 ? `${t.slice(0, 59)}…` : t;
                  })()}
                </span>
              )}
            </h3>
            <div className="row-gap">
              <input className="input" placeholder="Sök i listan…" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn ghost small" onClick={() => setShowRows((v) => !v)}>
                {showRows ? 'Dölj' : 'Visa'}
              </button>
            </div>
          </div>
          {showRows && (
            <div className="table-wrap tall">
              <table className="table compact">
                <thead>
                  <tr>
                    <th className="num" title="Radnummer i Excel-filen">
                      Excel-rad
                    </th>
                    <th>Skåp</th>
                    <th>Namn</th>
                    <th className="num">Antal</th>
                    <th>Artikelnr</th>
                    <th>Tillverkare</th>
                    <th>Beskrivning</th>
                    <th className="num">Pris/st</th>
                    <th className="num">Summa</th>
                    {!manual && <th className="num">Tid</th>}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((r) => {
                    const ex = priceExclusion(r, settings);
                    const p = ctx.prices[r.key]?.price;
                    const qty = rowQty(r, settings);
                    const countQty = settings.countMode === 'rows' ? 1 : qty;
                    return (
                      <tr key={r.id} className={ex ? 'is-excluded' : ''} title={ex ? EXCLUSION_HINT[ex] : undefined}>
                        <td className="num mono small muted">{r.excelRow ?? '–'}</td>
                        <td className="mono small nowrap">{cabinetLabel(r.a, r.b)}</td>
                        <td className="mono small">{r.name}</td>
                        <td className="num">
                          {r.qtyUnknown ? <span title={`Antal ”-” räknas som ${settings.dashQty}`}>– ({fmtNum(qty)})</span> : fmtNum(qty, 2)}
                        </td>
                        <td className="mono small">{r.artNo || <span className="muted">{r.type}</span>}</td>
                        <td className="small">{r.manufacturer}</td>
                        <td className="desc small">
                          {r.description}
                          {ex && (
                            <>
                              {' '}
                              <Badge kind={ex === 'cal' ? 'info' : 'muted'} title={EXCLUSION_HINT[ex]}>
                                {EXCLUSION_TEXT[ex]}
                              </Badge>
                            </>
                          )}
                        </td>
                        <td className="num small">
                          {ex ? <span className="muted">ingår ej</span> : p != null ? fmtKr(p) : <span className="warn-text">saknas</span>}
                        </td>
                        <td className="num small">{!ex && p != null ? fmtKr(p * qty) : ''}</td>
                        {!manual && (
                          <td className="num small" title={ex === 'cal' ? 'CAL levererar materialet, men monteringstiden räknas' : undefined}>
                            {ex === 'na' ? '' : `${fmtNum(countQty * minutesFor(r.key, ctx), 1)} min`}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <aside className="side-col">
        <section className="card sticky">
          <h3>Sammanställning av urvalet</h3>
          <div className="muted small">
            {hasFilter ? `${groups.length} skåp` : `Hela underlaget · ${groups.length} skåp`} · {selected.length} rader
            {counts.cal + counts.na > 0 && (
              <div title="Visas utgråade i listan och räknas inte som ”saknar pris”. Kan ändras under Inställningar.">
                Ingår ej i offertpriset: {[counts.na > 0 && `${counts.na} rader N/A för panelbyggare`, counts.cal > 0 && `${counts.cal} rader som CAL levererar (monteringstid räknas)`]
                  .filter(Boolean)
                  .join(', ')}
              </div>
            )}
          </div>
          <dl className="calc">
            <dt>Komponenter</dt>
            <dd>{fmtNum(total.components, 1)} st</dd>
            <dt>Monteringstid</dt>
            {manual ? (
              <dd>
                <span className="input-group hours-input">
                  <NumberInput value={hours} onCommit={setHours} placeholder="ange" ariaLabel="Timmar för skåpet" />
                  <span className="suffix">h</span>
                </span>
              </dd>
            ) : (
              <dd>
                {fmtHours(total.minutes)}
                {Number(settings.fixedMinutesPerCabinet) > 0 && <span className="muted small"> inkl. fast tid</span>}
              </dd>
            )}
            <dt>Materialkostnad</dt>
            <dd>{fmtKr(total.material)}</dd>
            <dt>Arbetskostnad</dt>
            <dd>{fmtKr(total.labor)}</dd>
            <dt className="sep">Självkostnad</dt>
            <dd className="sep">{fmtKr(total.cost)}</dd>
            <dt>Täckningsbidrag</dt>
            <dd>{fmtKr(total.margin)}</dd>
          </dl>
          <div className="sale-box">
            <span>Försäljningspris</span>
            <strong>{fmtKr(total.sale)}</strong>
          </div>
          {total.hoursMissing && (
            <div className="alert small">
              Skriv in hur många timmar skåpet tar att bygga. Du kan också ange timmarna senare i offerten.
            </div>
          )}
          {total.missing.size > 0 && (
            <div className="alert warn small">
              {articlesText(total.missing.size)} saknar pris och räknas som 0 kr.{' '}
              <button className="link" onClick={() => goTo('prices')}>
                Läs in priser
              </button>
            </div>
          )}

          <label className="field">
            <span className="field-label">Namn på skåpet i offerten</span>
            <input className="input" placeholder={suggested} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn primary block big" disabled={!selected.length} onClick={generateOne}>
            Generera skåp
          </button>
          {groups.length > 1 && (
            <button className="btn ghost block" onClick={generateEach}>
              Generera {groups.length} skåp, ett per A + B
            </button>
          )}
          {quoteCount > 0 && (
            <button className="link small center" onClick={() => goTo('quote')}>
              {quoteCount} skåp i offerten →
            </button>
          )}
        </section>

        <section className="card">
          <h3>Kalkylinställningar</h3>
          <SettingsForm settings={settings} setSettings={setSettings} compact />
          <button className="link small" onClick={() => goTo('settings')}>
            Fler inställningar →
          </button>
        </section>
      </aside>
    </div>
  );
}
