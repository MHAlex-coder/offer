import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { uniqueArticles } from '../lib/components.js';
import { keysNeedingPrice, rowIncluded, rowQty } from '../lib/calc.js';
import {
  ALL_COLUMNS,
  buildArtNoIndex,
  buildCodeIndex,
  columnCount,
  countCodeHits,
  guessColumns,
  guessHeaderRow,
  matchExcelRows,
  readPriceSheets,
} from '../lib/priceImport.js';
import { guessPriceIndex, matchPdfLines, pickByStrategy } from '../lib/pdfParse.js';
import { detectOfferFormat, matchOfferRows, OFFER_TYPE_NAME, offersSelection, parseOfferRows } from '../lib/offerCompilation.js';
import { useLocalStorage } from '../lib/storage.js';
import { cleanStr, fmtKr2, fmtNum, naturalCompare, uid } from '../lib/utils.js';
import { FileDrop } from './common.jsx';
import OfferImport from './OfferImport.jsx';
import { ArticlePicker, articleLabel, CollapseButton, QtyCompare } from './priceShared.jsx';

const IMAGE_RE = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i;
const mappingsText = (n) => (n === 1 ? '1 ny koppling sparad' : `${n} nya kopplingar sparade`);

function initExcel(rows, index) {
  const headerIdx = guessHeaderRow(rows);
  const { artCol, priceCol, qtyCol, priceMode } = guessColumns(rows, headerIdx, index);
  return { headerIdx, artCol, priceCol, qtyCol, priceMode, manual: {}, excluded: {} };
}

function progressText(p) {
  if (!p) return null;
  const filePrefix = p.files > 1 ? `Fil ${p.file} av ${p.files} (${p.name}): ` : '';
  const pageInfo = p.pages > 1 ? ` sida ${p.page} av ${p.pages}` : '';
  let text = 'läser in…';
  if (p.status === 'read') text = 'läser PDF…';
  else if (p.status === 'load') text = 'startar textigenkänning…';
  else if (p.status === 'render') text = `textigenkänning${pageInfo}…`;
  else if (p.status === 'ocr') text = `textigenkänning${pageInfo} (${Math.round((p.progress || 0) * 100)} %)`;
  const out = filePrefix + text;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/* ------------------------- Urval ur en inläst fil ------------------------- */

function excelRows(state, index) {
  const sheet = state.sheets[state.sheetIdx];
  const base = matchExcelRows(
    sheet.rows,
    { headerIdx: state.headerIdx, artCol: state.artCol, priceCol: state.priceCol, qtyCol: state.qtyCol, priceMode: state.priceMode },
    index,
  );
  return base.map((m) => {
    const manualKey = state.manual[m.row];
    if (manualKey) return { ...m, key: manualKey, matchedBy: 'manual' };
    return { ...m, matchedBy: m.key ? 'auto' : null };
  });
}

/** Valda priser och nya alias i en Excel-fil. */
function excelSelection(state, index) {
  const rows = excelRows(state, index);
  const isOn = (m) => !state.excluded[m.row];
  const auto = rows.filter((m) => m.matchedBy === 'auto');
  const usable = auto.filter((m) => m.price !== null);
  const noPrice = auto.filter((m) => m.price === null);
  const other = rows.filter((m) => m.matchedBy !== 'auto' && m.rawPrice !== null);
  const chosen = [...usable, ...other.filter((m) => m.key && m.price !== null)].filter(isOn);
  const aliases = {};
  for (const m of chosen) if (m.matchedBy === 'manual') for (const t of m.aliasTokens) aliases[t] = m.key;
  return { rows, usable, noPrice, other, chosen, isOn, entries: chosen.map((m) => ({ key: m.key, price: m.price })), aliases };
}

/** Valda priser och nya alias i en PDF/bild. */
function pdfSelection(state) {
  const chosen = state.results.filter((r) => r.enabled && r.key && r.choice >= 0);
  const aliases = {};
  for (const r of chosen) if (r.matchedBy === 'manual') for (const t of r.aliasTokens) aliases[t] = r.key;
  return { chosen, entries: chosen.map((r) => ({ key: r.key, price: r.nums[r.choice].value })), aliases };
}

const selectionOf = (imp, index) =>
  imp.kind === 'excel' ? excelSelection(imp, index) : imp.kind === 'offers' ? offersSelection(imp) : pdfSelection(imp);

/**
 * Slår ihop valda priser från flera filer. Inom en fil gäller sista raden.
 * Mellan filer: lägsta priset eller senaste filen (längst ner i listan).
 */
function combineSelections(imports, index, rule) {
  const perKey = new Map();
  for (const imp of imports) {
    const sel = selectionOf(imp, index);
    const own = new Map();
    for (const e of sel.entries) own.set(e.key, e);
    for (const [key, e] of own) {
      if (!perKey.has(key)) perKey.set(key, []);
      // Leverantör och artikelnummer för inköp följer med priset (finns för Sammanställning av offerter).
      perKey.get(key).push({ ...e, source: e.source ?? imp.fileName, id: imp.id });
    }
  }
  const entries = [];
  const conflicts = [];
  for (const [key, list] of perKey) {
    const pick = rule === 'lowest' ? list.reduce((a, b) => (b.price < a.price ? b : a)) : list[list.length - 1];
    const { id: _id, ...entry } = pick;
    entries.push({ ...entry, key });
    if (list.length > 1 && new Set(list.map((x) => x.price)).size > 1) conflicts.push({ key, list, pick });
  }
  const aliases = Object.assign({}, ...imports.map((imp) => selectionOf(imp, index).aliases));
  return { entries, conflicts, aliases };
}

const isPdfOrImage = (file) =>
  /\.pdf$/i.test(file.name) || file.type === 'application/pdf' || IMAGE_RE.test(file.name) || (file.type || '').startsWith('image/');

export default function PricesView({ project, prices, applyPrices, clearPrices, aliases, clearAliases, settings, notify, onShowMissing }) {
  const rows = project.rows;
  const articles = useMemo(() => uniqueArticles(rows), [rows]);
  const index = useMemo(() => buildCodeIndex(articles, aliases), [articles, aliases]);
  // Sammanställning av offerter: matchning bara på tillverkarens artikelnummer.
  const artNoIndex = useMemo(() => buildArtNoIndex(articles, aliases), [articles, aliases]);
  const byKey = useMemo(() => new Map(articles.map((a) => [a.key, a])), [articles]);
  const qtyByKey = useMemo(() => {
    const m = new Map();
    for (const r of rows) if (rowIncluded(r, settings)) m.set(r.key, (m.get(r.key) || 0) + rowQty(r, settings));
    return m;
  }, [rows, settings]);

  const sortedArticles = useMemo(() => [...articles].sort((x, y) => naturalCompare(articleLabel(x), articleLabel(y))), [articles]);
  const labelToKey = useMemo(() => new Map(sortedArticles.map((a) => [articleLabel(a), a.key])), [sortedArticles]);

  const [imports, setImports] = useState([]);
  // Typ av Excel-prisfil: känn igen automatiskt, Sammanställning av offerter eller valfri Excel.
  const [fileType, setFileType] = useLocalStorage('ov.priceFileType', 'auto');
  const [progress, setProgress] = useState(null);
  const [errors, setErrors] = useState([]);

  const needed = useMemo(() => keysNeedingPrice(rows, settings), [rows, settings]);
  const missingCount = useMemo(() => [...needed].filter((k) => prices[k] == null).length, [needed, prices]);

  /** Läser en fil och returnerar ett granskningsobjekt (Excel eller PDF/bild). */
  async function parseFile(file, forceOcr, onProgress) {
    if (isPdfOrImage(file)) {
      const lib = await import('../lib/pdf.js');
      let lines;
      let ocr = false;
      let pages = 1;
      if (IMAGE_RE.test(file.name) || (file.type || '').startsWith('image/')) {
        lines = await lib.ocrImageLines(file, onProgress);
        ocr = true;
      } else {
        onProgress({ status: 'read' });
        const doc = await lib.openPdf(file);
        pages = doc.numPages;
        lines = forceOcr ? [] : await lib.extractPdfLines(doc);
        // Lite eller ingen text: PDF:en är inskannad eller utskriven som bild -> OCR.
        if (forceOcr || lib.textAmount(lines) < 40 * doc.numPages) {
          lines = await lib.ocrPdfLines(doc, onProgress);
          ocr = true;
        }
      }
      if (!lines.length) throw new Error('ingen text kunde läsas ur filen');
      const results = matchPdfLines(lines, index, qtyByKey).map((r) => ({ ...r, enabled: !!r.key && r.choice >= 0 }));
      return { kind: 'pdf', file, fileName: file.name, totalLines: lines.length, pages, ocr, results, strategy: 'auto' };
    }
    const sheets = await readPriceSheets(file);

    // Sammanställning av offerter: fasta rubriker och regler (se offerCompilation.js).
    if (fileType !== 'excel') {
      // Alla flikar med formatets rubriker läses (t.ex. en flik per leverantör).
      let closest = null;
      const offerRows = [];
      const offerSheets = [];
      sheets.forEach((sheet, sheetIndex) => {
        const det = detectOfferFormat(sheet.rows);
        if (det.map) {
          offerRows.push(...parseOfferRows(sheet.rows, det, sheet.rowOffset, { index: sheetIndex, name: sheet.name }, sheet.cellAt));
          offerSheets.push(sheet.name);
        } else if (!closest || det.missing.length < closest.length) closest = det.missing;
      });
      if (offerSheets.length) {
        return {
          kind: 'offers',
          file,
          fileName: file.name,
          sheetName: offerSheets.join(', '),
          multiSheet: offerSheets.length > 1,
          rows: matchOfferRows(offerRows, artNoIndex),
          rule: 'lowest',
          choice: {},
          excluded: {},
          manual: {},
        };
      }
      if (fileType === 'offers') {
        throw new Error(`filen är inte en ”${OFFER_TYPE_NAME}”. Hittar inte kolumnerna: ${closest.join(', ')}.`);
      }
    }

    // Valfri Excel: välj fliken med flest träffar på kända artikelnummer.
    let sheetIdx = 0;
    let bestHits = -1;
    sheets.forEach((s, i) => {
      const n = columnCount(s.rows);
      let hits = 0;
      for (let c = 0; c < n; c++) hits = Math.max(hits, countCodeHits(s.rows, 0, c, index));
      if (hits > bestHits) {
        bestHits = hits;
        sheetIdx = i;
      }
    });
    return { kind: 'excel', file, fileName: file.name, sheets, sheetIdx, ...initExcel(sheets[sheetIdx].rows, index) };
  }

  const errorText = (file, e) => {
    const offline = /fetch|network|failed to load/i.test(String(e?.message || e));
    return `${file.name}: ${e.message || e}${offline ? ' (textigenkänningen behöver internet första gången för att hämta språkdata)' : ''}`;
  };

  async function handleFiles(files) {
    if (!files.length) return;
    setErrors([]);
    const batch = files.length;
    const newErrors = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const info = { file: i + 1, files: batch, name: file.name };
      setProgress({ ...info, status: 'start' });
      try {
        const imp = await parseFile(file, false, (p) => setProgress({ ...p, ...info }));
        // Flera filer: fäll ihop korten så att sidan inte blir för lång.
        setImports((list) => [...list, { ...imp, id: uid(), collapsed: batch > 1 }]);
      } catch (e) {
        console.error(e);
        newErrors.push(errorText(file, e));
      }
    }
    setErrors(newErrors);
    setProgress(null);
  }

  async function retryOcr(id) {
    const imp = imports.find((x) => x.id === id);
    if (!imp) return;
    const info = { file: 1, files: 1, name: imp.fileName };
    setProgress({ ...info, status: 'start' });
    try {
      const next = await parseFile(imp.file, true, (p) => setProgress({ ...p, ...info }));
      setImports((list) => list.map((x) => (x.id === id ? { ...next, id, collapsed: false } : x)));
    } catch (e) {
      setErrors([errorText(imp.file, e)]);
    } finally {
      setProgress(null);
    }
  }

  const updateImport = (id) => (patch) =>
    setImports((list) => list.map((x) => (x.id === id ? { ...x, ...(typeof patch === 'function' ? patch(x) : patch) } : x)));
  const removeImport = (id) => setImports((list) => list.filter((x) => x.id !== id));

  const applyOne = (imp) => (entries, newAliases) => {
    applyPrices(entries, imp.fileName, newAliases);
    const n = Object.keys(newAliases).length;
    notify(`${entries.length} priser inlästa från ${imp.fileName}${n ? ` · ${mappingsText(n)}` : ''}`);
    removeImport(imp.id);
  };

  const busy = progress !== null;

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Läs in priser</h2>
            <p className="muted small">
              Läs in grossisternas prisfiler som Excel, PDF eller bild – en eller flera samtidigt. Artiklarna matchas mot tillverkarens
              artikelnummer, typbeteckning och CAL-nummer. PDF:er utan text (inskannade eller utskrivna med ”Microsoft Print to PDF”) läses med
              textigenkänning. Priserna sparas per artikel och följer med till nästa projekt.
            </p>
          </div>
          <PriceStatus
            needed={needed.size}
            missing={missingCount}
            total={Object.keys(prices).length}
            aliasCount={Object.keys(aliases).length}
            onClear={clearPrices}
            onClearAliases={clearAliases}
            onShowMissing={onShowMissing}
          />
        </div>
        <div className="mapping file-type">
          <label className="field">
            <span className="field-label">Typ av Excel-prisfil</span>
            <select className="input" value={fileType} onChange={(e) => setFileType(e.target.value)}>
              <option value="auto">Känn igen automatiskt</option>
              <option value="offers">{OFFER_TYPE_NAME}</option>
              <option value="excel">Annan Excel – välj kolumner själv</option>
            </select>
          </label>
          <p className="muted small align-end">
            {fileType === 'offers'
              ? `Excel-filer läses alltid som ”${OFFER_TYPE_NAME}”. Filer med andra kolumner avvisas. PDF och bilder läses som vanligt.`
              : fileType === 'excel'
                ? 'Kolumnerna för artikelnummer, pris och antal gissas och kan ändras för varje fil.'
                : `En ”${OFFER_TYPE_NAME}” känns igen på sina kolumnrubriker. Andra Excel-filer läses med gissade kolumner.`}
          </p>
        </div>
        <FileDrop
          multiple
          accept=".xlsx,.xls,.xlsm,.csv,.pdf,.png,.jpg,.jpeg"
          onFiles={handleFiles}
          busy={busy}
          busyText={progressText(progress)}
          title="Släpp en eller flera prisfiler här eller klicka för att välja"
          hint="Excel (.xlsx, .xls, .csv), PDF eller bild (.png, .jpg) – t.ex. offerter eller orderbekräftelser"
        />
        {errors.map((e) => (
          <div key={e} className="alert error">
            Kunde inte läsa {e}
          </div>
        ))}
      </section>

      {imports.length > 0 && (
        <datalist id="ov-article-list">
          {sortedArticles.map((a) => (
            <option key={a.key} value={articleLabel(a)} />
          ))}
        </datalist>
      )}

      {imports.length > 1 && (
        <BatchSummary
          imports={imports}
          index={index}
          byKey={byKey}
          prices={prices}
          busy={busy}
          onExpandAll={(collapsed) => setImports((list) => list.map((x) => ({ ...x, collapsed })))}
          onApplyAll={(entries, newAliases, fileCount) => {
            applyPrices(entries, null, newAliases);
            const n = Object.keys(newAliases).length;
            notify(`${entries.length} priser inlästa från ${fileCount} filer${n ? ` · ${mappingsText(n)}` : ''}`);
            setImports([]);
          }}
          onCancelAll={() => setImports([])}
        />
      )}

      {imports.map((imp) =>
        imp.kind === 'offers' ? (
          <OfferImport
            key={imp.id}
            state={imp}
            setState={updateImport(imp.id)}
            byKey={byKey}
            labelToKey={labelToKey}
            prices={prices}
            qtyByKey={qtyByKey}
            onApply={applyOne(imp)}
            onCancel={() => removeImport(imp.id)}
          />
        ) : imp.kind === 'excel' ? (
          <ExcelImport
            key={imp.id}
            state={imp}
            setState={updateImport(imp.id)}
            index={index}
            byKey={byKey}
            labelToKey={labelToKey}
            prices={prices}
            qtyByKey={qtyByKey}
            onApply={applyOne(imp)}
            onCancel={() => removeImport(imp.id)}
          />
        ) : (
          <PdfImport
            key={imp.id}
            state={imp}
            setState={updateImport(imp.id)}
            byKey={byKey}
            labelToKey={labelToKey}
            prices={prices}
            qtyByKey={qtyByKey}
            busy={busy}
            onRetryOcr={() => retryOcr(imp.id)}
            onApply={applyOne(imp)}
            onCancel={() => removeImport(imp.id)}
          />
        ),
      )}

    </div>
  );
}

/** Sammanställning när flera filer är inlästa: läs in alla på en gång och visa krockar. */
function BatchSummary({ imports, index, byKey, prices, busy, onExpandAll, onApplyAll, onCancelAll }) {
  const [rule, setRule] = useState('lowest');
  const [showConflicts, setShowConflicts] = useState(false);
  const { entries, conflicts, aliases } = useMemo(() => combineSelections(imports, index, rule), [imports, index, rule]);
  const allCollapsed = imports.every((x) => x.collapsed);
  const shortName = (name) => (name.length > 28 ? `${name.slice(0, 25)}…` : name);

  return (
    <section className="card batch">
      <div className="card-head">
        <div>
          <h2>{imports.length} filer inlästa</h2>
          <p className="muted small">
            Granska filerna nedan vid behov, eller läs in alla på en gång. Totalt <strong>{entries.length}</strong> artiklar får pris
            {conflicts.length > 0 && (
              <>
                {' '}
                · <strong>{conflicts.length}</strong> artiklar har olika pris i olika filer
              </>
            )}
            .
          </p>
        </div>
        <div className="btn-row">
          <button className="btn ghost small" onClick={() => onExpandAll(!allCollapsed)}>
            {allCollapsed ? 'Visa alla' : 'Fäll ihop alla'}
          </button>
          <button className="btn ghost" onClick={() => window.confirm('Avbryta inläsningen av alla filer?') && onCancelAll()}>
            Avbryt alla
          </button>
          <button className="btn primary" disabled={!entries.length || busy} onClick={() => onApplyAll(entries, aliases, imports.length)}>
            Läs in alla ({entries.length} priser)
          </button>
        </div>
      </div>

      <div className="mapping">
        <label className="field">
          <span className="field-label">Samma artikel i flera filer</span>
          <select className="input" value={rule} onChange={(e) => setRule(e.target.value)}>
            <option value="lowest">Använd lägsta priset</option>
            <option value="last">Använd filen längst ner i listan</option>
          </select>
        </label>
        {conflicts.length > 0 && (
          <button className="link small align-end" onClick={() => setShowConflicts((v) => !v)}>
            {showConflicts ? 'Dölj' : 'Visa'} prisskillnader ({conflicts.length})
          </button>
        )}
      </div>

      {showConflicts && conflicts.length > 0 && (
        <div className="table-wrap short">
          <table className="table compact">
            <thead>
              <tr>
                <th>Artikel</th>
                <th>Pris per fil</th>
                <th className="num">Nuvarande</th>
                <th className="num">Används</th>
              </tr>
            </thead>
            <tbody>
              {conflicts.map((c) => {
                const a = byKey.get(c.key);
                const cur = prices[c.key]?.price;
                return (
                  <tr key={c.key}>
                    <td>
                      <div className="mono small">{a?.artNo || a?.type}</div>
                      <div className="muted small">{a?.description}</div>
                    </td>
                    <td>
                      <div className="chips">
                        {c.list.map((x, i) => (
                          <span key={i} className={`chip static ${x === c.pick ? 'is-selected' : ''}`} title={x.source}>
                            {shortName(x.source)}: {fmtKr2(x.price)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="num muted">{cur != null ? fmtKr2(cur) : '–'}</td>
                    <td className="num">
                      <strong>{fmtKr2(c.pick.price)}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PriceStatus({ needed, missing, total, aliasCount, onClear, onClearAliases, onShowMissing }) {
  const done = needed - missing;
  const pct = needed ? Math.round((done / needed) * 100) : 0;
  return (
    <div className="price-status">
      <div className="progress" aria-label={`${pct} procent prissatt`}>
        <div className="progress-bar" style={{ width: `${pct}%` }} />
      </div>
      <div className="small">
        <strong>
          {done} av {needed}
        </strong>{' '}
        artiklar har pris
      </div>
      {missing > 0 && onShowMissing && (
        <button className="link small" onClick={onShowMissing}>
          Visa de {missing} som saknar pris i Artikellistan →
        </button>
      )}
      {total > 0 && (
        <button
          className="link danger small"
          onClick={() => {
            if (window.confirm(`Radera alla ${total} sparade priser?`)) onClear();
          }}
        >
          Radera alla priser
        </button>
      )}
      {aliasCount > 0 && (
        <button
          className="link danger small"
          title="Kopplingar mellan grossistens nummer och dina artiklar, som sparats vid manuell koppling."
          onClick={() => {
            if (window.confirm(`Radera ${aliasCount} sparade kopplingar av grossistnummer?`)) onClearAliases();
          }}
        >
          Radera {aliasCount} sparade kopplingar
        </button>
      )}
    </div>
  );
}

const colName = (c) => XLSX.utils.encode_col(c);

function ExcelImport({ state, setState, index, byKey, labelToKey, prices, qtyByKey, onApply, onCancel }) {
  const sheet = state.sheets[state.sheetIdx];
  const excelRow = (i) => i + 1 + (sheet.rowOffset || 0);
  const aoa = sheet.rows;
  const nCols = columnCount(aoa);
  const header = state.headerIdx >= 0 ? aoa[state.headerIdx] || [] : [];
  const colLabel = (c) => `${colName(c)}${header[c] != null && header[c] !== '' ? ` – ${cleanStr(header[c]).slice(0, 30)}` : ''}`;
  const [showUnmatched, setShowUnmatched] = useState(true);

  const sel = useMemo(() => excelSelection(state, index), [state, index]);
  const { usable, noPrice, other, chosen, isOn } = sel;

  const update = (patch) => setState((s) => ({ ...s, ...patch }));
  const setManual = (row, key) =>
    setState((s) => {
      const manual = { ...s.manual };
      if (key) manual[row] = key;
      else delete manual[row];
      return { ...s, manual };
    });
  const toggle = (row, on) => setState((s) => ({ ...s, excluded: { ...s.excluded, [row]: !on } }));
  const apply = () => onApply(sel.entries, sel.aliases);

  const priceHead = state.priceMode === 'total' ? 'Styckpris (summa ÷ antal)' : 'Nytt pris';

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="row-gap">
            <CollapseButton collapsed={state.collapsed} onClick={() => update({ collapsed: !state.collapsed })} />
            Excel: {state.fileName}
          </h2>
          {!state.collapsed && (
            <p className="muted small">
              Kolumnerna har gissats automatiskt. Kontrollera dem och ändra vid behov. Övriga kolumner ignoreras. Förhandsvisningen uppdateras
              direkt.
            </p>
          )}
        </div>
        <div className="btn-row">
          <button className="btn ghost" onClick={onCancel}>
            Avbryt
          </button>
          <button className="btn primary" disabled={!chosen.length} onClick={apply}>
            Läs in {chosen.length} priser
          </button>
        </div>
      </div>

      <div className="summary-line">
        <span className="pill ok">{usable.length} matchade med pris</span>
        {noPrice.length > 0 && <span className="pill warn">{noPrice.length} matchade utan pris</span>}
        {other.length > 0 && <span className="pill muted">{other.length} rader med pris utan känd artikel</span>}
      </div>

      {!state.collapsed && (
        <>
      <div className="mapping">
        {state.sheets.length > 1 && (
          <label className="field">
            <span className="field-label">Flik</span>
            <select
              className="input"
              value={state.sheetIdx}
              onChange={(e) => {
                const i = Number(e.target.value);
                update({ sheetIdx: i, ...initExcel(state.sheets[i].rows, index) });
              }}
            >
              {state.sheets.map((s, i) => (
                <option key={s.name} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span className="field-label">Rubrikrad</span>
          <select className="input" value={state.headerIdx} onChange={(e) => update({ headerIdx: Number(e.target.value), manual: {} })}>
            <option value={-1}>Ingen rubrikrad</option>
            {aoa.slice(0, 40).map((r, i) => (
              <option key={i} value={i}>
                Rad {excelRow(i)}: {(r || []).filter((c) => c != null && c !== '').slice(0, 4).join(' | ').slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Artikelnummer</span>
          <select className="input" value={state.artCol} onChange={(e) => update({ artCol: Number(e.target.value) })}>
            <option value={ALL_COLUMNS}>Sök i alla kolumner</option>
            {Array.from({ length: nCols }, (_, c) => (
              <option key={c} value={c}>
                {colLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Pris</span>
          <select className="input" value={state.priceCol} onChange={(e) => update({ priceCol: Number(e.target.value) })}>
            <option value={-1}>Välj…</option>
            {Array.from({ length: nCols }, (_, c) => (
              <option key={c} value={c}>
                {colLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Antal (valfritt)</span>
          <select
            className="input"
            value={state.qtyCol}
            onChange={(e) => {
              const qtyCol = Number(e.target.value);
              update({ qtyCol, priceMode: qtyCol === -1 ? 'unit' : state.priceMode });
            }}
          >
            <option value={-1}>Ingen</option>
            {Array.from({ length: nCols }, (_, c) => (
              <option key={c} value={c}>
                {colLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Priset i kolumnen är</span>
          <select className="input" value={state.priceMode} onChange={(e) => update({ priceMode: e.target.value })}>
            <option value="unit">Pris per styck</option>
            <option value="total" disabled={state.qtyCol === -1}>
              Radsumma (delas med antal)
            </option>
          </select>
        </label>
      </div>


      {usable.length + noPrice.length === 0 && (
        <div className="alert">Inga artiklar matchades. Prova att välja en annan kolumn för artikelnummer, eller ”Sök i alla kolumner”.</div>
      )}

      {usable.length + noPrice.length > 0 && (
        <>
          <h3 className="section-title">Matchade automatiskt ({usable.length + noPrice.length})</h3>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th />
                  <th>Rad</th>
                  <th>Kod i filen</th>
                  <th>Artikel</th>
                  <th className="num" title="Antal i filen / behov enligt underlaget">
                    Antal fil / behov
                  </th>
                  <th className="num">Nuvarande pris</th>
                  <th className="num">{priceHead}</th>
                </tr>
              </thead>
              <tbody>
                {[...usable, ...noPrice].map((m) => {
                  const a = byKey.get(m.key);
                  const cur = prices[m.key]?.price;
                  const changed = cur != null && m.price != null && Math.abs(cur - m.price) > 0.005;
                  return (
                    <tr key={m.row} className={isOn(m) && m.price !== null ? '' : 'is-disabled'}>
                      <td>
                        <input
                          type="checkbox"
                          checked={isOn(m) && m.price !== null}
                          disabled={m.price === null}
                          onChange={(e) => toggle(m.row, e.target.checked)}
                          aria-label="Ta med"
                        />
                      </td>
                      <td className="muted small">{excelRow(m.row)}</td>
                      <td className="mono">{m.code}</td>
                      <td>
                        <div className="mono small">{a?.artNo || a?.type}</div>
                        <div className="muted small">{a?.description}</div>
                      </td>
                      <td className="num small">
                        <QtyCompare fileQty={m.qty} need={qtyByKey.get(m.key)} />
                      </td>
                      <td className="num muted">{cur != null ? fmtKr2(cur) : '–'}</td>
                      <td className={`num ${changed ? 'changed' : ''}`}>
                        {m.price != null ? <strong>{fmtKr2(m.price)}</strong> : <span className="warn-text">saknas</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {other.length > 0 && (
        <>
          <h3 className="section-title row-gap">
            Rader utan känd artikel ({other.length})
            <button className="link small" onClick={() => setShowUnmatched((v) => !v)}>
              {showUnmatched ? 'Dölj' : 'Visa'}
            </button>
          </h3>
          <p className="muted small">
            Artikelnumret finns inte i underlaget (t.ex. en ersättningsartikel, frakt eller en summarad). Sök och koppla de rader som ska med.
            Kopplingen sparas, så att grossistens nummer känns igen automatiskt nästa gång.
          </p>
          {showUnmatched && (
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th />
                    <th>Rad</th>
                    <th>Rad i filen</th>
                    <th>Koppla till artikel</th>
                    <th className="num">Antal</th>
                    <th className="num">{priceHead}</th>
                  </tr>
                </thead>
                <tbody>
                  {other.map((m) => (
                    <tr key={m.row} className={m.key && isOn(m) ? '' : 'is-disabled'}>
                      <td>
                        <input
                          type="checkbox"
                          checked={!!m.key && isOn(m) && m.price !== null}
                          disabled={!m.key || m.price === null}
                          onChange={(e) => toggle(m.row, e.target.checked)}
                          aria-label="Ta med"
                        />
                      </td>
                      <td className="muted small">{excelRow(m.row)}</td>
                      <td className="pdf-src">
                        <div className="mono small">{m.preview}</div>
                      </td>
                      <td className="pdf-article">
                        <ArticlePicker value={m.key} byKey={byKey} labelToKey={labelToKey} onPick={(key) => setManual(m.row, key)} />
                      </td>
                      <td className="num small">
                        <QtyCompare fileQty={m.qty} need={m.key ? qtyByKey.get(m.key) : null} />
                      </td>
                      <td className="num">{m.price != null ? fmtKr2(m.price) : <span className="warn-text">saknas</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
        </>
      )}
    </section>
  );
}

const STRATEGIES = [
  { id: 'auto', label: 'Automatiskt (styckpris × antal = summa)' },
  { id: 'secondLastDec', label: 'Näst sista beloppet på raden' },
  { id: 'last', label: 'Sista talet på raden' },
  { id: 'secondLast', label: 'Näst sista talet på raden' },
  { id: 'firstDec', label: 'Första beloppet med decimaler' },
];

function PdfImport({ state, setState, byKey, labelToKey, prices, qtyByKey, busy, onRetryOcr, onApply, onCancel }) {
  const { results } = state;
  const [showSkipped, setShowSkipped] = useState(true);

  const setResult = (id, patch) => setState((s) => ({ ...s, results: s.results.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const applyStrategy = (strategy) =>
    setState((s) => ({
      ...s,
      strategy,
      results: s.results.map((r) => {
        const choice = strategy === 'auto' ? guessPriceIndex(r.nums, qtyByKey.get(r.key)) : pickByStrategy(r.nums, strategy);
        return { ...r, choice, enabled: r.enabled && choice >= 0 };
      }),
    }));

  const auto = results.filter((r) => r.matchedBy === 'auto');
  const other = results.filter((r) => r.matchedBy !== 'auto');
  const chosen = results.filter((r) => r.enabled && r.key && r.choice >= 0);
  const dupKeys = useMemo(() => {
    const seen = new Map();
    for (const r of results) if (r.key) seen.set(r.key, (seen.get(r.key) || 0) + 1);
    return new Set([...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k));
  }, [results]);

  const apply = () => {
    const sel = pdfSelection(state);
    onApply(sel.entries, sel.aliases);
  };

  const renderRow = (r, manualSection) => {
    const a = r.key ? byKey.get(r.key) : null;
    const cur = r.key ? prices[r.key]?.price : undefined;
    return (
      <tr key={r.id} className={r.enabled ? '' : 'is-disabled'}>
        <td>
          <input
            type="checkbox"
            checked={r.enabled}
            disabled={r.choice < 0 || !r.key}
            onChange={(e) => setResult(r.id, { enabled: e.target.checked })}
            aria-label="Ta med"
          />
        </td>
        <td className="muted small">{r.page}</td>
        <td className="pdf-src">
          {r.lines.slice(0, 3).map((t, i) => (
            <div key={i} className={`mono small ${i ? 'muted' : ''}`}>
              {t}
            </div>
          ))}
        </td>
        <td className="pdf-article">
          {manualSection ? (
            <ArticlePicker
              value={r.key}
              byKey={byKey}
              labelToKey={labelToKey}
              onPick={(key) =>
                setResult(r.id, key ? { key, matchedBy: 'manual', enabled: r.choice >= 0 } : { key: null, matchedBy: null, enabled: false })
              }
            />
          ) : (
            <>
              <div className="mono small">
                {a?.artNo || a?.type}
                {dupKeys.has(r.key) && (
                  <span className="warn-text" title="Artikeln finns på flera positioner. Den sista valda används.">
                    {' '}
                    · flera positioner
                  </span>
                )}
              </div>
              <div className="muted small">{a?.description}</div>
            </>
          )}
        </td>
        <td>
          <div className="chips">
            {r.nums.length === 0 && <span className="muted small">Inga tal hittades</span>}
            {r.nums.map((n, i) => (
              <button
                key={i}
                className={`chip ${i === r.choice ? 'is-selected' : ''} ${n.derived ? 'derived' : ''}`}
                title={n.derived ? 'Priset gäller per 100 (eller 1000) st och har räknats om till styckpris' : ''}
                onClick={() => setResult(r.id, { choice: i, enabled: !!r.key })}
              >
                {n.text}
              </button>
            ))}
          </div>
        </td>
        <td className="num muted">{cur != null ? fmtKr2(cur) : '–'}</td>
      </tr>
    );
  };

  const head = (
    <thead>
      <tr>
        <th />
        <th>Sida</th>
        <th>Rad i filen</th>
        <th>Artikel</th>
        <th>Pris (klicka för att välja)</th>
        <th className="num">Nuvarande</th>
      </tr>
    </thead>
  );

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="row-gap">
            <CollapseButton collapsed={state.collapsed} onClick={() => setState({ collapsed: !state.collapsed })} />
            {/\.pdf$/i.test(state.fileName) ? 'PDF' : 'Bild'}: {state.fileName}
          </h2>
          <p className="muted small">
            {state.ocr ? 'Texten lästes med textigenkänning (OCR). ' : ''}
            {results.length} positioner med pris hittades. <strong>{auto.length}</strong> matchades automatiskt
            {other.length > 0 && (
              <>
                , <strong>{other.length}</strong> behöver kopplas
              </>
            )}
            . Kontrollera det valda priset och klicka på ett annat belopp om det blev fel.
          </p>
        </div>
        <div className="btn-row">
          {!state.ocr && /\.pdf$/i.test(state.fileName) && (
            <button className="btn ghost small" disabled={busy} onClick={onRetryOcr} title="Använd om texten i PDF:en verkar trasig eller saknas">
              Läs med textigenkänning
            </button>
          )}
          <button className="btn ghost" onClick={onCancel}>
            Avbryt
          </button>
          <button className="btn primary" disabled={!chosen.length} onClick={apply}>
            Läs in {chosen.length} priser
          </button>
        </div>
      </div>

      {!state.collapsed && (
        <>
      <div className="mapping">
        <label className="field">
          <span className="field-label">Välj pris på varje rad</span>
          <select className="input" value={state.strategy} onChange={(e) => applyStrategy(e.target.value)}>
            {STRATEGIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {results.length === 0 && (
        <div className="alert">
          Inga positioner med pris hittades i filen.
          {!state.ocr && ' Prova knappen ”Läs med textigenkänning”.'}
        </div>
      )}

      {auto.length > 0 && (
        <>
          <h3 className="section-title">Matchade automatiskt ({auto.length})</h3>
          <div className="table-wrap">
            <table className="table compact">
              {head}
              <tbody>{auto.map((r) => renderRow(r, false))}</tbody>
            </table>
          </div>
        </>
      )}

      {other.length > 0 && (
        <>
          <h3 className="section-title row-gap">
            Positioner utan känd artikel ({other.length})
            <button className="link small" onClick={() => setShowSkipped((v) => !v)}>
              {showSkipped ? 'Dölj' : 'Visa'}
            </button>
          </h3>
          <p className="muted small">
            Artikelnumret finns inte i underlaget (grossisten kan ha föreslagit en ersättare). Skriv i fältet för att söka och koppla till rätt
            artikel. Kopplingen sparas, så att grossistens nummer känns igen automatiskt nästa gång.
          </p>
          {showSkipped && (
            <div className="table-wrap">
              <table className="table compact">
                {head}
                <tbody>{other.map((r) => renderRow(r, true))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
        </>
      )}
    </section>
  );
}
