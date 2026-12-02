import { useMemo, useState } from 'react';
import { FLAG_COLUMNS, parseComponentsFile, uniqueArticles } from '../lib/components.js';
import { groupByCabinet } from '../lib/calc.js';
import { FileDrop } from './common.jsx';
import { fmtNum } from '../lib/utils.js';

export default function ImportView({ project, setProject, goTo, notify, onOpenWork, onPickWork }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleFile(file) {
    // Ett sparat arbete (.json) öppnas via dialogen för sparade arbeten.
    if (/\.json$/i.test(file.name)) {
      onOpenWork(file);
      return;
    }
    if (project && !window.confirm(`Ersätta nuvarande underlag (${project.fileName}) med ${file.name}?\n\nPriser, egna tider och offerten sparas.`)) return;
    setBusy(true);
    setError('');
    try {
      const parsed = await parseComponentsFile(file);
      if (!parsed.rows.length) throw new Error('Filen innehåller inga komponentrader.');
      setProject(parsed);
      notify(`${parsed.rows.length} rader inlästa från ${file.name}`);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy(false);
    }
  }

  const stats = useMemo(() => {
    if (!project) return null;
    const rows = project.rows;
    return {
      rows: rows.length,
      cabinets: groupByCabinet(rows).length,
      functions: new Set(rows.map((r) => r.a)).size,
      articles: uniqueArticles(rows).length,
      noArtNo: rows.filter((r) => !r.artNo).length,
      unknownQty: rows.filter((r) => r.qtyUnknown).length,
      cal: rows.filter((r) => r.calDelivery).length,
      na: rows.filter((r) => r.na).length,
      hasRowNumbers: rows.some((r) => r.excelRow),
      firstRow: Math.min(...rows.map((r) => r.excelRow ?? Infinity)),
      lastRow: Math.max(...rows.map((r) => r.excelRow ?? -Infinity)),
    };
  }, [project]);

  return (
    <div className="stack">
      <section className="card">
        <h2>Importera komponentlista</h2>
        <p className="muted">
          Läs in Excel-filen från ritningsprogrammet (samma format som <em>Components list.xlsx</em>). Kolumn A och B används för att skilja
          skåpen åt, och artiklar slås ihop på tillverkarens artikelnummer.
        </p>
        <FileDrop
          accept=".xlsx,.xls,.xlsm,.csv,.json"
          onFile={handleFile}
          busy={busy}
          title="Släpp Excel-filen här eller klicka för att välja"
          hint=".xlsx, .xls eller .csv – eller ett sparat arbete (.json)"
        />
        <p className="small muted open-work-hint">
          Har du ett sparat arbete, eller fått ett från en kollega?{' '}
          <button className="link" onClick={onPickWork}>
            Öppna sparat arbete (.json)
          </button>
        </p>
        {error && <div className="alert error">{error}</div>}
      </section>

      {stats && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>{project.fileName}</h2>
              <div className="muted small">
                Inläst {new Date(project.importedAt).toLocaleString('sv-SE')} · flik ”{project.sheetName}”
              </div>
            </div>
            <button
              className="btn ghost danger"
              onClick={() => {
                if (window.confirm('Ta bort det inlästa underlaget? Priser och offert sparas.')) setProject(null);
              }}
            >
              Ta bort underlag
            </button>
          </div>
          <div className="stat-grid">
            <Stat label="Rader" value={fmtNum(stats.rows)} />
            <Stat label="Skåp (A + B)" value={fmtNum(stats.cabinets)} />
            <Stat label="Värden i kolumn A" value={fmtNum(stats.functions)} />
            <Stat label="Unika artiklar" value={fmtNum(stats.articles)} />
          </div>
          {stats.hasRowNumbers ? (
            <p className="small muted">
              Komponentraderna ligger på Excel-rad {stats.firstRow}–{stats.lastRow}.
            </p>
          ) : (
            <div className="alert warn small">
              Underlaget lästes in före uppdateringen med radnummer. Importera Excel-filen igen för att se Excel-radnummer i skåp och offert.
            </div>
          )}
          <ul className="notes">
            <li>
              <strong>{stats.cal}</strong> rader levereras av CAL ({colName(project.flagColumns, 'calDelivery')}, {colWhere(project.flagColumns, 'calDelivery', 'J')}): ingen
              materialkostnad, men monteringstid räknas. Visas utgråade och räknas inte som ”saknar pris”.
            </li>
            <li>
              <strong>{stats.na}</strong> rader är markerade {colName(project.flagColumns, 'na')} ({colWhere(project.flagColumns, 'na', 'K')}) och tas inte med i
              offertpriset. Visas utgråade (kan ändras under Inställningar).
            </li>
            {stats.unknownQty > 0 && (
              <li>
                <strong>{stats.unknownQty}</strong> rader har antal ”-” (oftast kabel) och räknas som 1 st om du inte ändrar det.
              </li>
            )}
            {stats.noArtNo > 0 && (
              <li>
                <strong>{stats.noArtNo}</strong> rader saknar artikelnummer och grupperas på typ och namn.
              </li>
            )}
          </ul>
          <FlagWarnings flagColumns={project.flagColumns} />
          <div className="next-steps">
            <Step n="1" title="Priser" text="Läs in grossisternas prisfiler som Excel, PDF eller bild." onClick={() => goTo('prices')} />
            <Step n="2" title="Artikellista" text="Alla artiklar med antal och pris – exportera listan till grossisten." onClick={() => goTo('articles')} />
            <Step n="3" title="Skåp" text="Filtrera på A och B och generera skåp." onClick={() => goTo('cabinets')} />
            <Step n="4" title="Offert" text="Sammanställ, justera och exportera." onClick={() => goTo('quote')} />
          </div>
        </section>
      )}
    </div>
  );
}

/** Rubriken som faktiskt användes vid inläsningen, t.ex. CAL_DELIVERY. */
const colName = (flagColumns, field) => <code>{flagColumns?.[field]?.header || FLAG_COLUMNS[field]}</code>;

/** "kolumn J" – eller att kolumnen saknas. Äldre inläsningar vet inte vilken kolumn som användes. */
function colWhere(flagColumns, field, usualLetter) {
  if (!flagColumns) return `kolumn ${usualLetter}`;
  return flagColumns[field] ? `kolumn ${flagColumns[field].letter}` : 'kolumnen saknas i filen';
}

/** Varnar om CAL_DELIVERY / N/A_FOR_PANEL_BUILDER saknas eller har värden som inte går att tolka. */
function FlagWarnings({ flagColumns }) {
  if (!flagColumns) {
    return (
      <p className="small muted">
        Underlaget lästes in med en äldre version av appen. Läs in Excel-filen igen för att se vilka kolumner som används för{' '}
        <code>CAL_DELIVERY</code> och <code>N/A_FOR_PANEL_BUILDER</code>.
      </p>
    );
  }
  const items = [];
  for (const [field, name] of Object.entries(FLAG_COLUMNS)) {
    const info = flagColumns[field];
    if (!info) {
      items.push(
        <li key={field}>
          Hittade ingen kolumn med rubriken <code>{name}</code> i filen. Ingen rad räknas därför som {field === 'calDelivery' ? 'levererad av CAL' : 'N/A för panelbyggare'}, och
          filtret för dem i Artikellistan har inget att visa. Kontrollera rubriken i Excel-filen och läs in den igen.
        </li>,
      );
    } else if (info.unknownRows > 0) {
      items.push(
        <li key={field}>
          Kolumn {info.letter} (<code>{info.header}</code>) har {info.unknownRows} {info.unknownRows === 1 ? 'rad' : 'rader'} med värden som inte går att tolka som
          Sant/Falskt: {info.unknown.map((u) => `”${u.value}” (${u.count})`).join(', ')}. De räknas som Falskt.
        </li>,
      );
    }
  }
  if (!items.length) return null;
  return (
    <div className="alert warn small flag-warn">
      <ul className="plain-list">{items}</ul>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function Step({ n, title, text, onClick }) {
  return (
    <button className="step" onClick={onClick}>
      <span className="step-n">{n}</span>
      <span>
        <strong>{title}</strong>
        <span className="muted small block">{text}</span>
      </span>
    </button>
  );
}
