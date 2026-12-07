import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalStorage } from './lib/storage.js';
import { DEFAULT_SETTINGS, keysNeedingPrice } from './lib/calc.js';
import { uid } from './lib/utils.js';
import { buildWorkFile, hasWork, mergePrices, parseWorkFile, workFileName, workSignature } from './lib/workfile.js';
import ImportView from './components/ImportView.jsx';
import ArticlesView from './components/ArticlesView.jsx';
import PricesView from './components/PricesView.jsx';
import CabinetsView from './components/CabinetsView.jsx';
import QuoteView from './components/QuoteView.jsx';
import SettingsView from './components/SettingsView.jsx';
import { EmptyState } from './components/common.jsx';
import { OpenWorkDialog, WorkActions } from './components/WorkFile.jsx';

const TABS = [
  { id: 'import', label: 'Underlag', needsProject: false },
  { id: 'prices', label: 'Priser', needsProject: true },
  { id: 'articles', label: 'Artikellista', needsProject: true },
  { id: 'cabinets', label: 'Skåp', needsProject: true },
  { id: 'quote', label: 'Offert', needsProject: false },
  { id: 'settings', label: 'Inställningar', needsProject: false },
];

// Fält som sparas för varje rad i ett genererat skåp.
const ROW_FIELDS = ['id', 'excelRow', 'a', 'b', 'name', 'qty', 'qtyUnknown', 'type', 'artNo', 'manufacturer', 'description', 'calNo', 'calDelivery', 'na', 'key'];
const slimRow = (r) => Object.fromEntries(ROW_FIELDS.map((f) => [f, r[f]]));

/** Leverantör, leverantörens och eget artikelnummer (från Sammanställning av offerter) – bara ifyllda fält. */
const purchaseInfo = (p) => Object.fromEntries(['supplier', 'supplierNo', 'ownNo'].filter((f) => p?.[f]).map((f) => [f, p[f]]));
const EMPTY_META = { number: '', customer: '', project: '', note: '' };

// Versionen är tiden då appen byggdes (vite.config.js), t.ex. "version 2026-12-02 17:05".
/* global __APP_BUILT__ */
const APP_VERSION = import.meta.env.DEV
  ? 'lokal utvecklingsversion'
  : typeof __APP_BUILT__ === 'string'
    ? `version ${new Date(__APP_BUILT__).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}`
    : 'okänd version';

/** Laddar ner en textfil (används när webbläsaren inte kan visa en spara-dialog). */
function downloadText(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function App() {
  const [project, setProject] = useLocalStorage('ov.project', null);
  const [prices, setPrices] = useLocalStorage('ov.prices', {});
  const [aliases, setAliases] = useLocalStorage('ov.aliases', {});
  const [minuteOverrides, setMinuteOverrides] = useLocalStorage('ov.minuteOverrides', {});
  const [storedSettings, setSettings] = useLocalStorage('ov.settings', DEFAULT_SETTINGS);
  const [quoteItems, setQuoteItems] = useLocalStorage('ov.quoteItems', []);
  const [quoteMeta, setQuoteMeta] = useLocalStorage('ov.quoteMeta', EMPTY_META);
  const [lastSaved, setLastSaved] = useLocalStorage('ov.lastSaved', null); // { at, fileName, signature }
  const [pendingOpen, setPendingOpen] = useState(null); // fil som håller på att öppnas
  const openInputRef = useRef(null);
  const [tab, setTab] = useState(project ? 'cabinets' : 'import');
  const [articlesOnlyMissing, setArticlesOnlyMissing] = useState(false); // öppna Artikellistan filtrerad på saknade priser
  const [cabFA, setCabFA] = useState([]);
  const [cabFB, setCabFB] = useState([]);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  const settings = useMemo(() => ({ ...DEFAULT_SETTINGS, ...storedSettings }), [storedSettings]);

  const goTo = useCallback((id) => {
    setArticlesOnlyMissing(false);
    setTab(id);
  }, []);
  const showMissingPrices = useCallback(() => {
    setArticlesOnlyMissing(true);
    setTab('articles');
  }, []);
  const ctx = useMemo(() => ({ prices, minuteOverrides, settings }), [prices, minuteOverrides, settings]);

  // Hela arbetet – det som sparas till och öppnas från fil.
  const work = useMemo(
    () => ({ project, prices, aliases, minuteOverrides, settings, quoteItems, quoteMeta }),
    [project, prices, aliases, minuteOverrides, settings, quoteItems, quoteMeta],
  );
  const signature = useMemo(() => workSignature(work), [work]);
  const workExists = hasWork(work);
  const dirty = workExists && lastSaved?.signature !== signature;

  const notify = useCallback((msg, kind = 'ok') => {
    clearTimeout(toastTimer.current);
    setToast({ msg, kind });
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    const onErr = () => notify('Webbläsarens lagring är full – spara arbetet till fil och ta bort skåp ur offerten.', 'error');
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
        // Ett eget pris behåller leverantör och artikelnummer för inköp.
        else next[key] = { ...purchaseInfo(p[key]), price, source: 'Manuellt', updatedAt: new Date().toISOString() };
        return next;
      }),
    [setPrices],
  );

  const applyPrices = useCallback(
    (entries, source, newAliases) => {
      setPrices((p) => {
        const next = { ...p };
        const now = new Date().toISOString();
        for (const e of entries) next[e.key] = { price: e.price, source: e.source ?? source, updatedAt: now, ...purchaseInfo(e) };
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

  /** Sparar hela arbetet som JSON. Chrome/Edge: välj plats och namn. Övriga: laddas ner. */
  const saveWork = useCallback(async () => {
    if (!hasWork(work)) return false;
    const suggested = workFileName(work);
    const text = JSON.stringify(buildWorkFile(work));
    let savedName = suggested;
    try {
      let handle = null;
      if (typeof window.showSaveFilePicker === 'function') {
        try {
          handle = await window.showSaveFilePicker({
            suggestedName: suggested,
            types: [{ description: 'Offertarbete (JSON)', accept: { 'application/json': ['.json'] } }],
          });
        } catch (e) {
          if (e?.name === 'AbortError') return false; // användaren avbröt
          handle = null; // dialogen stöds inte här – ladda ner i stället
        }
      }
      if (handle) {
        const writable = await handle.createWritable();
        await writable.write(text);
        await writable.close();
        savedName = handle.name || suggested;
      } else {
        downloadText(text, suggested);
      }
      setLastSaved({ at: new Date().toISOString(), fileName: savedName, signature });
      notify(`Arbetet sparades som ${savedName}`);
      return true;
    } catch (e) {
      console.error(e);
      notify(`Kunde inte spara arbetet: ${e.message || e}`, 'error');
      return false;
    }
  }, [work, signature, notify, setLastSaved]);

  // Ctrl+S sparar arbetet i stället för webbsidan.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveWork();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saveWork]);

  /** Läser en sparad fil och visar vad den innehåller innan något ändras. */
  const openWorkFile = useCallback(
    async (file) => {
      try {
        const parsed = parseWorkFile(await file.text());
        setPendingOpen({ ...parsed, fileName: file.name });
      } catch (e) {
        notify(`${file.name}: ${e.message || e}`, 'error');
      }
    },
    [notify],
  );

  /** Ersätter hela arbetet med filens innehåll. */
  const replaceWithPending = useCallback(() => {
    if (!pendingOpen) return;
    const { data, savedAt, fileName } = pendingOpen;
    const loaded = {
      ...data,
      settings: { ...DEFAULT_SETTINGS, ...data.settings },
      quoteMeta: { ...EMPTY_META, ...data.quoteMeta },
    };
    setProject(loaded.project);
    setPrices(loaded.prices);
    setAliases(loaded.aliases);
    setMinuteOverrides(loaded.minuteOverrides);
    setSettings(loaded.settings);
    setQuoteItems(loaded.quoteItems);
    setQuoteMeta(loaded.quoteMeta);
    // Det öppnade arbetet är identiskt med filen – alltså sparat.
    setLastSaved({ at: savedAt || new Date().toISOString(), fileName, signature: workSignature(loaded) });
    setTab(loaded.quoteItems.length ? 'quote' : loaded.project ? 'cabinets' : 'import');
    setPendingOpen(null);
    notify(`Arbetet ${fileName} är öppnat`);
  }, [pendingOpen, setProject, setPrices, setAliases, setMinuteOverrides, setSettings, setQuoteItems, setQuoteMeta, setLastSaved, notify]);

  /** Lägger bara till filens priser och kopplingar i det nuvarande arbetet. */
  const mergePendingPrices = useCallback(() => {
    if (!pendingOpen) return;
    const { data, fileName } = pendingOpen;
    const { prices: merged, added, updated } = mergePrices(prices, data.prices);
    const newAliases = Object.fromEntries(Object.entries(data.aliases).filter(([code]) => !(code in aliases)));
    setPrices(merged);
    if (Object.keys(newAliases).length) setAliases((a) => ({ ...newAliases, ...a }));
    setPendingOpen(null);
    const aliasCount = Object.keys(newAliases).length;
    const parts = [added === 1 ? '1 nytt pris' : `${added} nya priser`, updated === 1 ? '1 uppdaterat' : `${updated} uppdaterade`];
    if (aliasCount) parts.push(aliasCount === 1 ? '1 ny koppling' : `${aliasCount} nya kopplingar`);
    notify(`Från ${fileName}: ${parts.join(', ')}`);
  }, [pendingOpen, prices, aliases, setPrices, setAliases, notify]);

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
              onClick={() => goTo(t.id)}
              disabled={t.needsProject && !project}
              aria-current={tab === t.id ? 'page' : undefined}
            >
              {t.label}
              {t.id === 'prices' && project && missingPrices > 0 && <span className="tab-badge warn" title="Artiklar utan pris">{missingPrices}</span>}
              {t.id === 'quote' && quoteItems.length > 0 && <span className="tab-badge">{quoteItems.length}</span>}
            </button>
          ))}
        </nav>
        <WorkActions hasWork={workExists} dirty={dirty} lastSaved={lastSaved} onSave={saveWork} onOpen={() => openInputRef.current?.click()} />
        <input
          ref={openInputRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) openWorkFile(f);
            e.target.value = '';
          }}
        />
      </header>

      <main className="content">
        {blocked ? (
          <section className="card">
            <EmptyState
              title="Inget underlag inläst"
              action={
                <button className="btn primary" onClick={() => goTo('import')}>
                  Importera Excel
                </button>
              }
            >
              Läs in komponentlistan först.
            </EmptyState>
          </section>
        ) : (
          <>
            {tab === 'import' && (
              <ImportView
                project={project}
                setProject={setProject}
                goTo={goTo}
                notify={notify}
                onOpenWork={openWorkFile}
                onPickWork={() => openInputRef.current?.click()}
              />
            )}
            {tab === 'articles' && (
              <ArticlesView
                project={project}
                prices={prices}
                setPrice={setPrice}
                minuteOverrides={minuteOverrides}
                setMinuteOverride={setMinuteOverride}
                settings={settings}
                notify={notify}
                initialOnlyMissing={articlesOnlyMissing}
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
                onShowMissing={showMissingPrices}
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
                goTo={goTo}
              />
            )}
            {tab === 'quote' && (
              <QuoteView
                items={quoteItems}
                setItems={setQuoteItems}
                ctx={ctx}
                settings={settings}
                meta={quoteMeta}
                setMeta={setQuoteMeta}
                goTo={goTo}
                notify={notify}
                setPrice={setPrice}
                dirty={dirty}
                onSaveWork={saveWork}
              />
            )}
            {tab === 'settings' && (
              <SettingsView
                settings={settings}
                setSettings={setSettings}
                onSaveWork={saveWork}
                onOpenWork={() => openInputRef.current?.click()}
                hasWork={workExists}
              />
            )}
          </>
        )}
      </main>

      <footer className="app-footer no-print">
        Offertverktyg · {APP_VERSION} · underlag, priser och inställningar sparas i den här webbläsaren
      </footer>

      {pendingOpen && (
        <OpenWorkDialog
          pending={pendingOpen}
          currentHasWork={workExists}
          dirty={dirty}
          onReplace={replaceWithPending}
          onMergePrices={mergePendingPrices}
          onSaveFirst={saveWork}
          onCancel={() => setPendingOpen(null)}
        />
      )}

      {toast && (
        <div className={`toast ${toast.kind}`} role="status">
          {toast.msg}
        </div>
      )}
    </div>
  );
}
