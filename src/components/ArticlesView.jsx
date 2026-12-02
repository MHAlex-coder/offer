import { Fragment, useMemo, useState } from 'react';
import { aggregateArticles, EXCLUSION_HINT, EXCLUSION_TEXT, filterRows, isManualTime, matchesSearch } from '../lib/calc.js';
import { FLAG_RULE } from '../lib/components.js';
import { exportArticleList } from '../lib/exporters.js';
import { fmtKr, fmtNum, naturalCompare } from '../lib/utils.js';
import { Badge, CabinetFilter, NumberInput, SortHeader, Toggle } from './common.jsx';

const SORTERS = {
  artNo: (a) => a.artNo || a.type,
  manufacturer: (a) => a.manufacturer,
  description: (a) => a.description,
  qty: (a) => a.qty,
  cabinets: (a) => a.cabinetCount,
  price: (a, p) => p[a.key]?.price ?? -1,
  total: (a, p) => (p[a.key]?.price ?? 0) * a.qty,
};

/**
 * "(77 rader)" efter en kryssruta – eller varför det inte finns några: kolumnen är tom, eller
 * underlaget lästes in på ett äldre sätt (stale) och behöver läsas in igen.
 */
function FlagCount({ n, total, info, stale }) {
  const text =
    total === 0 && stale
      ? 'inga i underlaget – läs in Excel-filen igen'
      : total === 0 && info?.filledRows === 0
        ? `kolumn ${info.letter} är tom`
        : total === 0
          ? 'inga i underlaget'
          : n === 0
            ? 'inga i valda skåp'
            : `${fmtNum(n)} ${n === 1 ? 'rad' : 'rader'}`;
  return <span className={`toggle-count ${total === 0 ? 'is-empty' : ''}`}>({text})</span>;
}

/** Grossistlistan: alla artiklar sammanslagna med totalt antal över valda skåp. */
export default function ArticlesView({ project, prices, setPrice, minuteOverrides, setMinuteOverride, settings, notify, initialOnlyMissing = false }) {
  const rows = project.rows;
  const [fA, setFA] = useState([]);
  const [fB, setFB] = useState([]);
  const [q, setQ] = useState('');
  const [includeCal, setIncludeCal] = useState(false);
  const [includeNA, setIncludeNA] = useState(settings.includeNA);
  const [onlyMissing, setOnlyMissing] = useState(initialOnlyMissing);
  const [sort, setSort] = useState({ key: 'manufacturer', dir: 1 });
  const manualTime = isManualTime(settings);

  const articles = useMemo(() => {
    const selected = filterRows(rows, fA, fB);
    let list = aggregateArticles(selected, settings, { includeCal, includeNA });
    if (q) list = list.filter((a) => matchesSearch(a, q) || a.names.some((n) => n.toLowerCase().includes(q.toLowerCase())));
    // Artiklar som inte ingår i offertpriset (CAL levererar / N/A) saknar aldrig pris.
    if (onlyMissing) list = list.filter((a) => !a.exclusion && prices[a.key] == null);
    const get = SORTERS[sort.key];
    return list.sort((x, y) => {
      // Artiklar som inte ingår i offertpriset hamnar alltid sist, utgråade.
      if (!!x.exclusion !== !!y.exclusion) return x.exclusion ? 1 : -1;
      const vx = get(x, prices);
      const vy = get(y, prices);
      // Tomma värden hamnar alltid sist.
      if (!vx && vx !== 0 && (vy || vy === 0)) return 1;
      if (!vy && vy !== 0 && (vx || vx === 0)) return -1;
      const c = typeof vx === 'number' && typeof vy === 'number' ? vx - vy : naturalCompare(vx, vy);
      return (c || naturalCompare(x.artNo, y.artNo)) * sort.dir;
    });
  }, [rows, fA, fB, q, includeCal, includeNA, onlyMissing, sort, prices, settings]);

  const totals = useMemo(() => {
    let value = 0;
    let missing = 0;
    let excluded = 0;
    for (const a of articles) {
      if (a.exclusion) {
        excluded++;
        continue;
      }
      const p = prices[a.key]?.price;
      if (p == null) missing++;
      else value += p * a.qty;
    }
    return { value, missing, excluded, rowsCollapsed: articles.reduce((s, a) => s + a.rowCount, 0) };
  }, [articles, prices]);
  // Hur många rader kryssrutorna lägger till – visar direkt om underlaget har några CAL-/N/A-rader alls.
  const flagCounts = useMemo(() => {
    const c = { cal: 0, na: 0, calTotal: 0, naTotal: 0 };
    for (const r of rows) {
      if (r.calDelivery) c.calTotal++;
      if (r.na) c.naTotal++;
    }
    for (const r of filterRows(rows, fA, fB)) {
      if (r.calDelivery && (!r.na || includeNA)) c.cal++;
      if (r.na && (!r.calDelivery || includeCal)) c.na++;
    }
    return c;
  }, [rows, fA, fB, includeCal, includeNA]);
  const flagsFresh = project.flagRule === FLAG_RULE; // inläst med nuvarande regel (kolumn J och K)
  const firstExcluded = articles.findIndex((a) => a.exclusion);
  const colCount = manualTime ? 7 : 8;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Artikellista till grossist</h2>
            <p className="muted small">
              {fmtNum(totals.rowsCollapsed)} rader i underlaget har slagits ihop till <strong>{fmtNum(articles.length)} artiklar</strong>. Antal i
              exporten avrundas uppåt till hela styck.
            </p>
          </div>
          <button
            className="btn primary"
            disabled={!articles.length}
            onClick={() => {
              exportArticleList(articles, prices, project.fileName.replace(/\.[^.]+$/, ''));
              notify(`Exporterade ${articles.length} artiklar till Excel`);
            }}
          >
            Exportera till Excel
          </button>
        </div>
        <CabinetFilter rows={rows} fA={fA} fB={fB} setFA={setFA} setFB={setFB}>
          <label className="field grow">
            <span className="field-label">Sök</span>
            <input className="input" placeholder="Artikelnr, tillverkare, beskrivning, namn…" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </CabinetFilter>
        <div className="toggles">
          <Toggle checked={includeCal} onChange={setIncludeCal}>
            Visa material som CAL levererar{' '}
            <FlagCount n={flagCounts.cal} total={flagCounts.calTotal} info={flagsFresh ? project.flagColumns.calDelivery : null} stale={!flagsFresh} />
          </Toggle>
          <Toggle checked={includeNA} onChange={setIncludeNA}>
            Visa N/A för panelbyggare{' '}
            <FlagCount n={flagCounts.na} total={flagCounts.naTotal} info={flagsFresh ? project.flagColumns.na : null} stale={!flagsFresh} />
          </Toggle>
          <Toggle checked={onlyMissing} onChange={setOnlyMissing}>
            Bara artiklar utan pris
          </Toggle>
        </div>
        {(settings.priceCalDelivery || settings.includeNA) && (
          <p className="toggle-note">
            Enligt Inställningar tas {[settings.priceCalDelivery && 'material som CAL levererar', settings.includeNA && 'N/A-rader'].filter(Boolean).join(' och ')} med
            i offertpriset. När de visas hamnar de därför bland övriga artiklar och behöver pris – de grås inte ut.
          </p>
        )}
      </section>

      <section className="card flush">
        <div className="table-wrap tall">
          <table className="table">
            <thead>
              <tr>
                <SortHeader id="artNo" sort={sort} setSort={setSort}>
                  Artikelnr / typ
                </SortHeader>
                <SortHeader id="manufacturer" sort={sort} setSort={setSort}>
                  Tillverkare
                </SortHeader>
                <SortHeader id="description" sort={sort} setSort={setSort}>
                  Beskrivning
                </SortHeader>
                <SortHeader id="qty" sort={sort} setSort={setSort} className="num">
                  Antal
                </SortHeader>
                <SortHeader id="cabinets" sort={sort} setSort={setSort} className="num">
                  Skåp
                </SortHeader>
                <SortHeader id="price" sort={sort} setSort={setSort} className="num">
                  Pris/st
                </SortHeader>
                <SortHeader id="total" sort={sort} setSort={setSort} className="num">
                  Summa
                </SortHeader>
                {!manualTime && (
                  <th className="num" title="Egen monteringstid per styck. Tomt = standardtiden.">
                    Min/st
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {articles.map((a, i) => {
                const price = prices[a.key];
                const ex = a.exclusion;
                return (
                  <Fragment key={a.groupKey}>
                  {i === firstExcluded && (
                    <tr className="group-sep">
                      <td colSpan={colCount}>
                        Ingår ej i offertpriset ({totals.excluded}) – CAL levererar materialet eller raden är N/A för panelbyggare. Räknas inte som
                        ”saknar pris”.
                      </td>
                    </tr>
                  )}
                  <tr className={ex ? 'is-excluded' : ''} title={ex ? EXCLUSION_HINT[ex] : undefined}>
                    <td>
                      <div className="mono">{a.artNo || <span className="muted">(saknar artikelnr)</span>}</div>
                      {a.type && a.type !== a.artNo && <div className="muted small">{a.type}</div>}
                      {!a.artNo && a.names.length > 0 && (
                        <div className="muted small" title={a.cabinetList.join(', ')}>
                          {[...new Set(a.names)].slice(0, 4).join(', ')} i {a.cabinetList.slice(0, 2).join(', ')}
                          {a.cabinetList.length > 2 ? ' …' : ''}
                        </div>
                      )}
                    </td>
                    <td>{a.manufacturer}</td>
                    <td className="desc">
                      {a.description}
                      <div className="badges">
                        {ex && (
                          <Badge kind={ex === 'cal' ? 'info' : 'muted'} title={EXCLUSION_HINT[ex]}>
                            {EXCLUSION_TEXT[ex]} – ingår ej i offertpriset
                          </Badge>
                        )}
                        {!ex && a.calDelivery && (
                          <Badge kind="info" title="Levereras av CAL men tas med i priset enligt inställningarna">
                            CAL levererar
                          </Badge>
                        )}
                        {!ex && a.na && <Badge kind="muted">N/A panelbyggare</Badge>}
                        {a.unknownQty && <Badge kind="warn" title="Antal ”-” i underlaget">antal ”-”</Badge>}
                      </div>
                    </td>
                    <td className="num">
                      <strong>{fmtNum(a.orderQty)}</strong>
                      {a.qty !== a.orderQty && <div className="muted small">behov {fmtNum(a.qty, 2)}</div>}
                    </td>
                    <td className="num" title={a.cabinetList.join(', ')}>
                      {a.cabinetCount}
                    </td>
                    <td className="num">
                      {ex ? (
                        <span className="muted small" title={EXCLUSION_HINT[ex]}>
                          ingår ej
                        </span>
                      ) : (
                        <NumberInput
                          value={price?.price ?? null}
                          onCommit={(v) => setPrice(a.key, v)}
                          placeholder="–"
                          className={`w-price ${price == null ? 'is-missing' : ''}`}
                          ariaLabel={`Pris för ${a.artNo}`}
                          title={price ? `Källa: ${price.source}${price.updatedAt ? ` · ${new Date(price.updatedAt).toLocaleDateString('sv-SE')}` : ''}` : ''}
                        />
                      )}
                    </td>
                    <td className="num">{!ex && price ? fmtKr(price.price * a.qty) : ''}</td>
                    {!manualTime && (
                      <td className="num">
                        {ex === 'na' ? (
                          <span className="muted small">–</span>
                        ) : (
                          <NumberInput
                            value={minuteOverrides[a.key] ?? null}
                            onCommit={(v) => setMinuteOverride(a.key, v)}
                            placeholder={fmtNum(settings.minutesPerComponent)}
                            className="w-min"
                            ariaLabel={`Minuter per styck för ${a.artNo}`}
                          />
                        )}
                      </td>
                    )}
                  </tr>
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={6}>
                  {fmtNum(articles.length)} artiklar
                  {totals.missing > 0 && <span className="warn-text"> · {totals.missing} saknar pris</span>}
                  {totals.excluded > 0 && <span className="muted"> · {totals.excluded} ingår ej i offertpriset</span>}
                </td>
                <td className="num">
                  <strong>{fmtKr(totals.value)}</strong>
                </td>
                {!manualTime && <td />}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
