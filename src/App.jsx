import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalStorage } from './lib/storage.js';
import { DEFAULT_SETTINGS, keysNeedingPrice } from './lib/calc.js';
import { uid } from './lib/utils.js';
import ImportView from './components/ImportView.jsx';
import ArticlesView from './components/ArticlesView.jsx';
import PricesView from './components/PricesView.jsx';
import CabinetsView from './components/CabinetsView.jsx';
import QuoteView from './components/QuoteView.jsx';
import SettingsView from './components/SettingsView.jsx';
import { EmptyState } from './components/common.jsx';

const TABS = [
  { id: 'import', label: 'Underlag', needsProject: false },
  { id: 'articles', label: 'Artikellista', needsProject: true },
  { id: 'prices', label: 'Priser', needsProject: true },
  { id: 'cabinets', label: 'Skåp', needsProject: true },
  { id: 'quote', label: 'Offert', needsProject: false },
  { id: 'settings', label: 'Inställningar', needsProject: false },
];

// Fält som sparas för varje rad i ett genererat skåp.
const ROW_FIELDS = ['id', 'excelRow', 'a', 'b', 'name', 'qty', 'qtyUnknown', 'type', 'artNo', 'manufacturer', 'description', 'calNo', 'calDelivery', 'na', 'key'];
const slimRow = (r) => Object.fromEntries(ROW_FIELDS.map((f) => [f, r[f]]));

export default function App() {
  const [project, setProject] = useLocalStorage('ov.project', null);
  const [prices, setPrices] = useLocalStorage('ov.prices', {});
  const [aliases, setAliases] = useLocalStorage('ov.aliases', {});
  const [minuteOverrides, setMinuteOverrides] = useLocalStorage('ov.minuteOverrides', {});
  const [storedSettings, setSettings] = useLocalStorage('ov.settings', DEFAULT_SETTINGS);
  const [quoteItems, setQuoteItems] = useLocalStorage('ov.quoteItems', []);
  const [quoteMeta, setQuoteMeta] = useLocalStorage('ov.quoteMeta', { number: '', customer: '', project: '', note: '' });
  const [tab, setTab] = useState(project ? 'cabinets' : 'import');
  const [cabFA, setCabFA] = useState([]);
  const [cabFB, setCabFB] = useState([]);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  const settings = useMemo(() => ({ ...DEFAULT_SETTINGS, ...storedSettings }), [storedSettings]);
  const ctx = useMemo(() => ({ prices, minuteOverrides, settings }), [prices, minuteOverrides, settings]);

  const notify = useCallback((msg, kind = 'ok') => {
    clearTimeout(toastTimer.current);
    setToast({ msg, kind });
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    const onErr = () => notify('Webbläsarens lagring är full – ta bort skåp ur offerten eller spara en säkerhetskopia.', 'error');
    window.addEventListener('ov-storage-error', onErr);
    return () => window.removeEventListener('ov-storage-error', onErr);
  }, [notify]);

  // Nytt underlag: nollställ skåpfiltret.
  useEffect(() => {
    setCabFA([]);
    setCabFB([]);
  }, [project?.importedAt]);

  const setPrice = useCallback(
    (key, price) =>
      setPrices((p) => {
        const next = { ...p };
        if (price === null || price === undefined) delete next[key];
        else next[key] = { price, source: 'Manuellt', updatedAt: new Date().toISOString() };
        return next;
      }),
    [setPrices],
  );

  const applyPrices = useCallback(
    (entries, source, newAliases) => {
      setPrices((p) => {
        const next = { ...p };
        const now = new Date().toISOString();
        for (const e of entries) next[e.key] = { price: e.price, source: e.source ?? source, updatedAt: now };
        return next;
      });
      if (newAliases && Object.keys(newAliases).length) setAliases((a) => ({ ...a, ...newAliases }));
    },
    [setPrices, setAliases],
  );

  const setMinuteOverride = useCallback(
    (key, minutes) =>
      setMinuteOverrides((m) => {
        const next = { ...m };
        if (minutes === null || minutes === undefined) delete next[key];
        else next[key] = minutes;
        return next;
      }),
    [setMinuteOverrides],
  );

  const generate = useCallback(
    (list) => {
      const now = new Date().toISOString();
      const items = list.map((x) => ({
        id: uid(),
        name: x.name,
        qty: 1,
        rows: x.rows.map(slimRow),
        filter: x.filter,
        hours: x.hours ?? null, // timmar per skåp när tiden anges manuellt
        createdAt: now,
        sourceFile: project?.fileName,
      }));
      setQuoteItems((prev) => [...prev, ...items]);
      notify(items.length === 1 ? `”${items[0].name}” har lagts till i offerten` : `${items.length} skåp har lagts till i offerten`);
    },
    [project?.fileName, setQuoteItems, notify],
  );

  const missingPrices = useMemo(() => {
    if (!project) return 0;
    let n = 0;
    for (const k of keysNeedingPrice(project.rows, settings)) if (prices[k] == null) n++;
    return n;
  }, [project, prices, settings]);

  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  const blocked = current.needsProject && !project;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            <svg width="22" height="22" viewBox="0 0 32 32">
              <rect x="5" y="3" width="22" height="26" rx="3" fill="currentColor" />
              <rect x="9" y="8" width="14" height="3" rx="1" fill="#fff" />
              <rect x="9" y="14" width="14" height="3" rx="1" fill="#fff" />
              <rect x="9" y="20" width="8" height="3" rx="1" fill="#fff" />
            </svg>
          </span>
          <div>
            <div className="brand-title">Offertverktyg</div>
            <div className="brand-sub">{project ? project.fileName : 'Inget underlag inläst'}</div>
          </div>
        </div>
        <nav className="tabs" aria-label="Huvudmeny">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`tab ${tab === t.id ? 'is-active' : ''}`}
              onClick={() => setTab(t.id)}
              disabled={t.needsProject && !project}
              aria-current={tab === t.id ? 'page' : undefined}
            >
              {t.label}
              {t.id === 'prices' && project && missingPrices > 0 && <span className="tab-badge warn" title="Artiklar utan pris">{missingPrices}</span>}
              {t.id === 'quote' && quoteItems.length > 0 && <span className="tab-badge">{quoteItems.length}</span>}
            </button>
          ))}
        </nav>
      </header>

      <main className="content">
        {blocked ? (
          <section className="card">
            <EmptyState
              title="Inget underlag inläst"
              action={
                <button className="btn primary" onClick={() => setTab('import')}>
                  Importera Excel
                </button>
              }
            >
              Läs in komponentlistan först.
            </EmptyState>
          </section>
        ) : (
          <>
            {tab === 'import' && <ImportView project={project} setProject={setProject} goTo={setTab} notify={notify} />}
            {tab === 'articles' && (
              <ArticlesView
                project={project}
                prices={prices}
                setPrice={setPrice}
                minuteOverrides={minuteOverrides}
                setMinuteOverride={setMinuteOverride}
                settings={settings}
                notify={notify}
              />
            )}
            {tab === 'prices' && (
              <PricesView
                project={project}
                prices={prices}
                applyPrices={applyPrices}
                clearPrices={() => setPrices({})}
                aliases={aliases}
                clearAliases={() => setAliases({})}
                settings={settings}
                notify={notify}
              />
            )}
            {tab === 'cabinets' && (
              <CabinetsView
                project={project}
                ctx={ctx}
                settings={settings}
                setSettings={setSettings}
                fA={cabFA}
                fB={cabFB}
                setFA={setCabFA}
                setFB={setCabFB}
                onGenerate={generate}
                quoteCount={quoteItems.length}
                goTo={setTab}
              />
            )}
            {tab === 'quote' && (
              <QuoteView items={quoteItems} setItems={setQuoteItems} ctx={ctx} settings={settings} meta={quoteMeta} setMeta={setQuoteMeta} goTo={setTab} notify={notify} />
            )}
            {tab === 'settings' && <SettingsView settings={settings} setSettings={setSettings} notify={notify} />}
          </>
        )}
      </main>

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
