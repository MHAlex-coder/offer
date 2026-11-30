import { Fragment, useMemo, useState } from 'react';
import {
  aggregateArticles,
  calcRows,
  EXCLUSION_HINT,
  EXCLUSION_TEXT,
  exclusionCounts,
  isManualTime,
  priceExclusion,
  priceUp,
  rowQty,
} from '../lib/calc.js';
import { formatRowRanges } from '../lib/components.js';
import { exportQuote } from '../lib/exporters.js';
import { articlesText, fmtHours, fmtKr, fmtKr2, fmtNum, fmtPct, naturalCompare, todayStr } from '../lib/utils.js';
import { Badge, EmptyState, NumberInput, Toggle } from './common.jsx';
import { Modal } from './WorkFile.jsx';

export default function QuoteView({ items, setItems, ctx, settings, meta, setMeta, goTo, notify, setPrice, dirty, onSaveWork }) {
  const [open, setOpen] = useState(() => new Set());
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearMeta, setClearMeta] = useState(false);

  const computed = useMemo(
    () => items.map((it) => ({ ...it, calc: priceUp(calcRows(it.rows, ctx), settings, { multiplier: it.qty, hours: it.hours }) })),
    [items, ctx, settings],
  );
  // Skåp med print === false är bortvalda: de syns gråade men kommer inte med i utskrift, export eller summering.
  const selected = useMemo(() => computed.filter((it) => it.print !== false), [computed]);
  const totals = useMemo(() => {
    const t = { components: 0, minutes: 0, material: 0, labor: 0, cost: 0, sale: 0, margin: 0, missing: 0, hoursMissing: 0 };
    for (const it of selected) {
      for (const k of ['components', 'minutes', 'material', 'labor', 'cost', 'sale', 'margin']) t[k] += it.calc[k];
      t.missing += it.calc.missing.size;
      if (it.calc.hoursMissing) t.hoursMissing++;
    }
    return t;
  }, [selected]);

  const update = (id, patch) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  const setAllPrint = (on) => setItems((list) => list.map((it) => ({ ...it, print: on })));
  const allSelected = selected.length === computed.length;
  const noneSelected = selected.length === 0;
  const manual = isManualTime(settings);
  const remove = (id) => setItems((list) => list.filter((it) => it.id !== id));
  const move = (id, dir) =>
    setItems((list) => {
      const i = list.findIndex((it) => it.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const toggle = (id) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (!items.length) {
    return (
      <section className="card">
        <EmptyState
          title="Offerten är tom"
          action={
            <button className="btn primary" onClick={() => goTo('cabinets')}>
              Gå till Skåp
            </button>
          }
        >
          Filtrera fram ett skåp på kolumn A och B under Skåp och tryck på <strong>Generera skåp</strong>.
        </EmptyState>
      </section>
    );
  }

  const tg = totals.sale > 0 ? (totals.margin / totals.sale) * 100 : 0;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>Offert</h2>
          <div className="btn-row no-print">
            <button
              className="btn ghost danger"
              onClick={() => {
                setClearMeta(false);
                setConfirmClear(true);
              }}
              title="Ta bort alla skåp från offerten"
            >
              Töm offerten
            </button>
            <button className="btn ghost" disabled={noneSelected} onClick={() => window.print()}>
              Skriv ut / PDF
            </button>
            <button
              className="btn primary"
              disabled={noneSelected}
              onClick={() => {
                exportQuote(selected, totals, meta, settings, ctx);
                notify(`Offerten exporterades till Excel (${selected.length} skåp)`);
              }}
            >
              Exportera till Excel
            </button>
          </div>
        </div>
        <div className="meta-grid">
          <MetaField label="Offertnummer" value={meta.number} onChange={(v) => setMeta((m) => ({ ...m, number: v }))} />
          <MetaField label="Kund" value={meta.customer} onChange={(v) => setMeta((m) => ({ ...m, customer: v }))} />
          <MetaField label="Projekt" value={meta.project} onChange={(v) => setMeta((m) => ({ ...m, project: v }))} />
          <div className="field">
            <span className="field-label">Datum</span>
            <div className="static">{todayStr()}</div>
          </div>
        </div>

        <div className="kpis">
          <Kpi label="Försäljningspris" value={fmtKr(totals.sale)} strong />
          <Kpi label="Självkostnad" value={fmtKr(totals.cost)} />
          <Kpi label="Täckningsbidrag" value={fmtKr(totals.margin)} sub={`TG ${fmtPct(tg)}`} />
          <Kpi label="Monteringstid" value={fmtHours(totals.minutes)} sub={`${fmtNum(totals.components, 0)} komponenter`} />
        </div>
        {totals.hoursMissing > 0 && (
          <div className="alert warn small no-print">
            {totals.hoursMissing === 1 ? '1 skåp saknar' : `${totals.hoursMissing} skåp saknar`} timmar. Skriv in tiden i kolumnen Tim/skåp – annars räknas
            arbetet som 0 kr.
          </div>
        )}
        {totals.missing > 0 && (
          <div className="alert warn small no-print">
            Det finns artiklar utan pris i offerten. De räknas som 0 kr tills du lägger in ett pris. Öppna skåpet med ▸ och skriv in priset
            direkt i kolumnen Pris/st, eller{' '}
            <button className="link" onClick={() => goTo('prices')}>
              läs in priser
            </button>
            .
          </div>
        )}
        <p className="muted small no-print">
          Beloppen räknas om direkt när du ändrar priser eller kalkylinställningar.{' '}
          {manual ? 'Monteringstiden anges manuellt i timmar per skåp. ' : ''}Timkostnad {fmtKr(settings.hourlyRate)}/h, påslag material{' '}
          {fmtPct(settings.materialMarkup)}, påslag arbete {fmtPct(settings.laborMarkup)}.
        </p>
      </section>

      <section className="card flush">
        <div className="card-pad row-between wrap-gap no-print select-bar">
          <div className="small">
            <strong>
              {selected.length} av {computed.length} skåp
            </strong>{' '}
            med i utskrift och export. Summeringen ovan gäller de valda skåpen.
          </div>
          <div className="btn-row">
            <button className="btn ghost small" disabled={allSelected} onClick={() => setAllPrint(true)}>
              Välj alla
            </button>
            <button className="btn ghost small" disabled={noneSelected} onClick={() => setAllPrint(false)}>
              Välj inga
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table quote-table">
            <thead>
              <tr>
                <th className="no-print check-col" title="Med i utskrift och export">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={(el) => el && (el.indeterminate = !allSelected && !noneSelected)}
                    onChange={(e) => setAllPrint(e.target.checked)}
                    aria-label="Välj alla skåp"
                  />
                </th>
                <th>Skåp</th>
                <th className="num">Antal</th>
                <th className="num">Komp.</th>
                <th className="num" title={manual ? 'Timmar per skåp – anges manuellt' : 'Beräknad monteringstid'}>
                  {manual ? 'Tim/skåp' : 'Tid'}
                </th>
                <th className="num">Material</th>
                <th className="num">Arbete</th>
                <th className="num">Självkostnad</th>
                <th className="num">Försäljningspris</th>
                <th className="no-print" />
              </tr>
            </thead>
            <tbody>
              {computed.map((it, i) => (
                <Fragment key={it.id}>
                  <tr className={it.print === false ? 'is-excluded no-print' : ''}>
                    <td className="no-print check-col">
                      <input
                        type="checkbox"
                        checked={it.print !== false}
                        onChange={(e) => update(it.id, { print: e.target.checked })}
                        aria-label={`Ta med ${it.name} i utskrift`}
                        title="Med i utskrift och export"
                      />
                    </td>
                    <td>
                      <div className="row-gap item-title">
                        <button className="icon-btn no-print" onClick={() => toggle(it.id)} aria-label="Visa innehåll" title="Visa innehåll">
                          {open.has(it.id) ? '▾' : '▸'}
                        </button>
                        <input
                          className="input name-input"
                          value={it.name}
                          onChange={(e) => update(it.id, { name: e.target.value })}
                          aria-label="Skåpets namn"
                          title="Skåpets namn, t.ex. placering (=A10+A1)"
                        />
                        <input
                          className="input desc-input"
                          value={it.description || ''}
                          onChange={(e) => update(it.id, { description: e.target.value })}
                          placeholder="Skriv benämning i offerten…"
                          aria-label={`Benämning i offerten för ${it.name}`}
                          title="Benämning som visas i offerten, utskriften och Excel-exporten"
                        />
                        <span className="print-only">
                          {it.name}
                          {it.description && <span className="print-desc"> – {it.description}</span>}
                        </span>
                      </div>
                      {it.calc.hoursMissing && <div className="small warn-text indent no-print">Timmar saknas</div>}
                      {it.calc.missing.size > 0 && (
                        <div className="small warn-text indent no-print">{articlesText(it.calc.missing.size)} saknar pris</div>
                      )}
                    </td>
                    <td className="num">
                      <NumberInput value={it.qty} onCommit={(v) => update(it.id, { qty: Math.max(0, v ?? 1) })} allowEmpty={false} className="w-qty" ariaLabel="Antal skåp" />
                      <span className="print-only">{fmtNum(it.qty)}</span>
                    </td>
                    <td className="num">{fmtNum(it.calc.components, 0)}</td>
                    {manual ? (
                      <td className="num nowrap">
                        <NumberInput
                          value={it.hours ?? null}
                          onCommit={(v) => update(it.id, { hours: v === null ? null : Math.max(0, v) })}
                          placeholder="ange"
                          className={`w-qty ${it.calc.hoursMissing ? 'is-missing' : ''}`}
                          ariaLabel={`Timmar för ${it.name}`}
                        />
                        <span className="print-only">{fmtHours((it.hours ?? 0) * 60)}</span>
                        {it.qty > 1 && it.hours != null && <div className="muted small">{fmtHours(it.calc.minutes)} totalt</div>}
                      </td>
                    ) : (
                      <td className="num nowrap">{fmtHours(it.calc.minutes)}</td>
                    )}
                    <td className="num">{fmtKr(it.calc.material)}</td>
                    <td className="num">{fmtKr(it.calc.labor)}</td>
                    <td className="num">{fmtKr(it.calc.cost)}</td>
                    <td className="num">
                      <strong>{fmtKr(it.calc.sale)}</strong>
                      {it.qty > 1 && <div className="muted small">{fmtKr(it.calc.unitSale)}/st</div>}
                    </td>
                    <td className="no-print nowrap">
                      <button className="icon-btn" disabled={i === 0} onClick={() => move(it.id, -1)} title="Flytta upp" aria-label="Flytta upp">
                        ↑
                      </button>
                      <button className="icon-btn" disabled={i === computed.length - 1} onClick={() => move(it.id, 1)} title="Flytta ner" aria-label="Flytta ner">
                        ↓
                      </button>
                      <button
                        className="icon-btn danger"
                        onClick={() => window.confirm(`Ta bort ${it.name} från offerten?`) && remove(it.id)}
                        title="Ta bort"
                        aria-label="Ta bort"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                  {open.has(it.id) && (
                    <tr className={`detail-row ${it.print === false ? 'no-print' : ''}`}>
                      <td colSpan={10}>
                        <ItemDetails item={it} ctx={ctx} settings={settings} setPrice={setPrice} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="no-print" />
                <td>
                  Totalt
                  {selected.length < computed.length && (
                    <span className="muted small no-print">
                      {' '}
                      ({selected.length} av {computed.length} skåp)
                    </span>
                  )}
                </td>
                <td />
                <td className="num">{fmtNum(totals.components, 0)}</td>
                <td className="num nowrap">{fmtHours(totals.minutes)}</td>
                <td className="num">{fmtKr(totals.material)}</td>
                <td className="num">{fmtKr(totals.labor)}</td>
                <td className="num">{fmtKr(totals.cost)}</td>
                <td className="num">
                  <strong>{fmtKr(totals.sale)}</strong>
                </td>
                <td className="no-print" />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="card">
        <label className="field">
          <span className="field-label">Kommentar / villkor</span>
          <textarea className="input" rows={3} value={meta.note} onChange={(e) => setMeta((m) => ({ ...m, note: e.target.value }))} placeholder="T.ex. leveranstid, giltighetstid, undantag…" />
        </label>
      </section>

      {confirmClear && (
        <Modal
          title="Töm offerten"
          onClose={() => setConfirmClear(false)}
          actions={
            <>
              <button className="btn ghost" onClick={() => setConfirmClear(false)}>
                Avbryt
              </button>
              <button
                className="btn danger solid"
                onClick={() => {
                  const n = items.length;
                  setItems([]);
                  if (clearMeta) setMeta({ number: '', customer: '', project: '', note: '' });
                  setOpen(new Set());
                  setConfirmClear(false);
                  notify(`Offerten är tömd – ${n} skåp borttagna${clearMeta ? ' och offertuppgifterna rensade' : ''}`);
                }}
              >
                Töm offerten
              </button>
            </>
          }
        >
          <p>
            Alla <strong>{items.length} skåp</strong> tas bort från offerten. Underlaget, priserna och kalkylinställningarna påverkas inte, så du
            kan generera nya skåp direkt.
          </p>
          <Toggle checked={clearMeta} onChange={setClearMeta}>
            Töm även offertnummer, kund, projekt och kommentar
          </Toggle>
          {dirty && onSaveWork && (
            <div className="alert warn small">
              Arbetet har ändringar som inte är sparade till fil.{' '}
              <button className="link" onClick={onSaveWork}>
                Spara arbetet först
              </button>{' '}
              om du vill kunna gå tillbaka till den här offerten.
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

function shorten(text, max = 90) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Innehållet i ett genererat skåp: sammanslaget per artikel eller rad för rad som i Excel. */
function ItemDetails({ item, ctx, settings, setPrice }) {
  const [mode, setMode] = useState('articles');
  // Alla rader visas – de som inte ingår i offertpriset (CAL levererar / N/A) sist och utgråade.
  const arts = useMemo(
    () =>
      aggregateArticles(item.rows, settings, { includeNA: true }).sort(
        (x, y) =>
          (!!x.exclusion === !!y.exclusion ? 0 : x.exclusion ? 1 : -1) ||
          naturalCompare(x.exclusion || '', y.exclusion || '') ||
          naturalCompare(x.manufacturer, y.manufacturer) ||
          naturalCompare(x.artNo, y.artNo),
      ),
    [item.rows, settings],
  );
  const rows = useMemo(() => [...item.rows].sort((x, y) => (x.excelRow ?? x.id) - (y.excelRow ?? y.id)), [item.rows]);
  const hasRowNumbers = item.rows.some((r) => r.excelRow);

  const stats = useMemo(() => {
    const c = exclusionCounts(item.rows, settings);
    return {
      ...c,
      total: item.rows.length,
      excluded: c.cal + c.na,
      ranges: formatRowRanges(item.rows.map((r) => r.excelRow)),
      qty: item.rows.reduce((sum, r) => sum + rowQty(r, settings), 0),
    };
  }, [item.rows, settings]);
  const firstExcludedArt = arts.findIndex((a) => a.exclusion);
  const excludedArts = firstExcludedArt < 0 ? 0 : arts.length - firstExcludedArt;
  const excludedText = [stats.na > 0 && `${stats.na} N/A för panelbyggare`, stats.cal > 0 && `${stats.cal} levereras av CAL`]
    .filter(Boolean)
    .join(', ');

  // Pris/st kan skrivas in direkt. Priset sparas i prislistan och gäller artikeln i alla skåp.
  const priceCells = (key, exclusion, qty, label) => {
    if (exclusion) {
      return (
        <>
          <td className="num small muted" title={EXCLUSION_HINT[exclusion]}>
            ingår ej
          </td>
          <td />
        </>
      );
    }
    const entry = ctx.prices[key];
    const p = entry?.price;
    return (
      <>
        <td className="num small">
          <NumberInput
            value={p ?? null}
            onCommit={(v) => setPrice(key, v)}
            placeholder="–"
            className={`w-price ${p == null ? 'is-missing' : ''}`}
            ariaLabel={`Pris per styck för ${label}`}
            title={
              entry
                ? `Källa: ${entry.source}${entry.updatedAt ? ` · ${new Date(entry.updatedAt).toLocaleDateString('sv-SE')}` : ''}`
                : 'Skriv in pris per styck. Enter går till nästa pris.'
            }
          />
          <span className="print-only">{p != null ? fmtKr2(p) : '–'}</span>
        </td>
        <td className="num small">{p != null ? fmtKr(p * qty) : ''}</td>
      </>
    );
  };

  // Enter i ett prisfält sparar och hoppar till nästa prisfält i tabellen.
  const focusNextPrice = (e) => {
    if (e.key !== 'Enter' || !e.target.matches?.('input.w-price')) return;
    const all = [...e.currentTarget.querySelectorAll('input.w-price')];
    const next = all[all.indexOf(e.target) + 1];
    if (next) setTimeout(() => next.focus(), 0);
  };

  const exclusionBadge = (exclusion) =>
    exclusion && (
      <Badge kind={exclusion === 'cal' ? 'info' : 'muted'} title={EXCLUSION_HINT[exclusion]}>
        {EXCLUSION_TEXT[exclusion]}
      </Badge>
    );

  return (
    <div className="details">
      <div className="details-head">
        <div className="small">
          <strong>{stats.total} rader i underlaget</strong>
          {hasRowNumbers && <span className="muted" title={`Excel-rad ${stats.ranges}`}> (Excel-rad {shorten(stats.ranges)})</span>}
          {' · '}
          {stats.priced} i offertpriset
          {stats.excluded > 0 && (
            <span className="muted">
              {' '}
              · {stats.excluded} ingår ej ({excludedText})
            </span>
          )}
          {' · '}sammanslaget till {arts.length - excludedArts} artiklar
          {excludedArts > 0 && <span className="muted"> + {excludedArts} som ingår ej</span>}
          <div className="muted">
            Skapat {new Date(item.createdAt).toLocaleString('sv-SE')}
            {item.sourceFile ? ` från ${item.sourceFile}` : ''}. Pris/st kan skrivas in direkt – priset sparas i prislistan och gäller artikeln i
            alla skåp.
          </div>
        </div>
        <div className="segmented" role="group" aria-label="Visning">
          <button className={mode === 'articles' ? 'is-active' : ''} onClick={() => setMode('articles')}>
            Per artikel
          </button>
          <button className={mode === 'rows' ? 'is-active' : ''} onClick={() => setMode('rows')}>
            Rad för rad (som i Excel)
          </button>
        </div>
      </div>
      {!hasRowNumbers && (
        <div className="alert warn small">
          Radnummer saknas eftersom skåpet genererades före den här uppdateringen. Importera underlaget igen och generera skåpet på nytt för att se
          Excel-radnummer.
        </div>
      )}

      {mode === 'articles' ? (
        <table className="table compact" onKeyDown={focusNextPrice}>
          <thead>
            <tr>
              <th className="num">#</th>
              <th>Artikelnr</th>
              <th>Tillverkare</th>
              <th>Beskrivning</th>
              <th title="Raderna i Excel som slagits ihop till artikeln">Excel-rader</th>
              <th className="num">Antal</th>
              <th className="num">Pris/st</th>
              <th className="num">Summa</th>
            </tr>
          </thead>
          <tbody>
            {arts.map((a, i) => (
              <Fragment key={a.groupKey}>
                {i === firstExcludedArt && (
                  <tr className="group-sep">
                    <td colSpan={8}>
                      Ingår ej i offertpriset ({excludedArts} artiklar, {stats.excluded} rader) – räknas inte som ”saknar pris”.
                      {stats.cal > 0 && ' CAL levererar materialet, men monteringstiden räknas.'}
                    </td>
                  </tr>
                )}
                <tr className={a.exclusion ? 'is-excluded' : ''} title={a.exclusion ? EXCLUSION_HINT[a.exclusion] : undefined}>
                  <td className="num small muted">{i + 1}</td>
                  <td className="mono small">{a.artNo || a.type}</td>
                  <td className="small">{a.manufacturer}</td>
                  <td className="desc small">
                    {a.description} {exclusionBadge(a.exclusion)}
                  </td>
                  <td className="small mono nowrap" title={`${a.rowCount} rader: ${formatRowRanges(a.excelRows)}`}>
                    {a.excelRows.length ? shorten(formatRowRanges(a.excelRows), 24) : '–'}
                    {a.rowCount > 1 && <span className="muted"> ({a.rowCount})</span>}
                  </td>
                  <td className="num small">{fmtNum(a.qty, 2)}</td>
                  {priceCells(a.key, a.exclusion, a.qty, a.artNo || a.type)}
                </tr>
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td colSpan={3} className="small">
                {arts.length} artikelrader
                {excludedArts > 0 && (
                  <span className="muted">
                    {' '}
                    ({arts.length - excludedArts} i offertpriset, {excludedArts} ingår ej)
                  </span>
                )}
              </td>
              <td className="small">{arts.reduce((s, a) => s + a.rowCount, 0)} rader</td>
              <td className="num small">{fmtNum(stats.qty, 2)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      ) : (
        <table className="table compact" onKeyDown={focusNextPrice}>
          <thead>
            <tr>
              <th className="num">#</th>
              <th className="num">Excel-rad</th>
              <th>Skåp</th>
              <th>Namn</th>
              <th className="num">Antal</th>
              <th>Artikelnr</th>
              <th>Tillverkare</th>
              <th>Beskrivning</th>
              <th className="num">Pris/st</th>
              <th className="num">Summa</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const ex = priceExclusion(r, settings);
              const q = rowQty(r, settings);
              return (
                <tr key={r.id} className={ex ? 'is-excluded' : ''} title={ex ? EXCLUSION_HINT[ex] : undefined}>
                  <td className="num small muted">{i + 1}</td>
                  <td className="num small mono">{r.excelRow ?? '–'}</td>
                  <td className="mono small nowrap">{`${r.a || ''}${r.b || ''}`}</td>
                  <td className="mono small">{r.name}</td>
                  <td className="num small">{r.qtyUnknown ? `– (${fmtNum(q)})` : fmtNum(q, 2)}</td>
                  <td className="mono small">{r.artNo || r.type}</td>
                  <td className="small">{r.manufacturer}</td>
                  <td className="desc small">
                    {r.description} {exclusionBadge(ex)}
                  </td>
                  {priceCells(r.key, ex, q, r.artNo || r.type)}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <td colSpan={3} className="small">
                {stats.total} rader
                {stats.excluded > 0 && (
                  <span className="muted">
                    {' '}
                    ({stats.priced} i offertpriset, {stats.excluded} ingår ej)
                  </span>
                )}
              </td>
              <td className="num small">{fmtNum(stats.qty, 2)}</td>
              <td colSpan={5} />
            </tr>
          </tfoot>
        </table>
      )}
    </div>
  );
}

function MetaField({ label, value, onChange }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input className="input" value={value || ''} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Kpi({ label, value, sub, strong }) {
  return (
    <div className={`kpi ${strong ? 'strong' : ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}
