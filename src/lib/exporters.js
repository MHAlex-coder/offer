// Export till Excel: grossistlista och offert.
import * as XLSX from 'xlsx';
import { aggregateArticles, EXCLUSION_TEXT, isManualTime, manualHours } from './calc.js';
import { formatRowRanges } from './components.js';
import { naturalCompare, safeFileName, todayStr } from './utils.js';

function setCols(ws, widths) {
  ws['!cols'] = widths.map((wch) => ({ wch }));
}

/** Grossistlista: en rad per artikel med totalt antal och tom priskolumn att fylla i. */
export function exportArticleList(articles, prices, projectName) {
  const header = ['Artikelnr', 'Typ', 'Tillverkare', 'Beskrivning', 'CAL-nr', 'Antal', 'Pris/st (SEK)', 'Summa (SEK)', 'Anm.'];
  const data = articles.map((a) => [
    a.artNo || '',
    a.type || '',
    a.manufacturer || '',
    a.description || '',
    a.calNo || '',
    a.orderQty,
    prices[a.key]?.price ?? null,
    null,
    [
      a.exclusion ? `${EXCLUSION_TEXT[a.exclusion]} – ingår ej i offertpriset` : a.calDelivery ? 'Levereras av CAL' : '',
      a.unknownQty ? "Antal saknas i underlaget ('-')" : a.qty !== a.orderQty ? `Exakt behov ${a.qty}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...data]);
  data.forEach((_, i) => {
    const r = i + 2;
    ws[`H${r}`] = { t: 'n', f: `IF(G${r}="","",F${r}*G${r})` };
  });
  setCols(ws, [20, 22, 20, 60, 10, 8, 14, 14, 26]);
  ws['!autofilter'] = { ref: `A1:I${data.length + 1}` };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Artiklar');
  XLSX.writeFile(wb, `Grossistlista ${safeFileName(projectName)} ${todayStr()}.xlsx`);
}

/* --------------------------- Offert med formler --------------------------- */
//
// Offerten exporteras som en arbetsbok som räknar själv:
//  - Offert: kalkylförutsättningar (inmatning) och en rad per skåp med formler för
//    material, arbete, självkostnad, försäljningspris, TB och TG.
//  - Priser: en rad per artikel. Ändras ett pris här slår det igenom i alla skåp.
//  - Materialunderlag: artiklarna per skåp. Pris/st hämtas från Priser via artikel-ID
//    (INDEX/MATCH), så att flikarna kan sorteras utan att formlerna går sönder.
// Varje formelcell får även ett färdigräknat värde, så att filen visar rätt siffror
// även i program som inte räknar om vid öppning.

const FMT = {
  kr: '#,##0 "kr"',
  kr2: '#,##0.00 "kr"',
  h: '0.0 "h"',
  pct: '0.0%',
};

const enc = (r, c) => XLSX.utils.encode_cell({ r, c });
const col = (c) => XLSX.utils.encode_col(c);
/** Cellreferens med 1-baserat Excel-radnummer, t.ex. ref(4, 2) -> "C5". */
const ref = (r, c) => `${col(c)}${r + 1}`;
const absRef = (r, c) => `$${col(c)}$${r + 1}`;

function sheetWriter() {
  const ws = {};
  let maxR = 0;
  let maxC = 0;
  const set = (r, c, cell) => {
    if (!cell) return;
    ws[enc(r, c)] = cell;
    maxR = Math.max(maxR, r);
    maxC = Math.max(maxC, c);
  };
  const finish = (widths) => {
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
    if (widths) ws['!cols'] = widths.map((wch) => ({ wch }));
    return ws;
  };
  return { ws, set, finish };
}

const num = (v, z) => (typeof v === 'number' && Number.isFinite(v) ? { t: 'n', v, ...(z ? { z } : {}) } : null);
const txt = (v) => (v === null || v === undefined || v === '' ? null : { t: 's', v: String(v) });
/** Formelcell med färdigräknat värde (tal eller text). */
const fx = (f, v, z) => (typeof v === 'number' ? { t: 'n', f, v, ...(z ? { z } : {}) } : { t: 's', f, v: v ?? '' });

/** Artikelnummer att visa – artiklar utan nummer visas som i Artikellistan. */
const shownArtNo = (a) => a.artNo || a.type || '(saknar artikelnr)';
/** Beskrivning att visa – saknas den används namnen (BMK) från underlaget. */
const shownDescription = (a) => a.description || (a.names?.length ? `Namn: ${[...new Set(a.names)].slice(0, 6).join(', ')}` : '');

/** Bygger offertens arbetsbok (används av exportQuote och i tester). */
export function buildQuoteWorkbook(items, meta, settings, ctx) {
  const manual = isManualTime(settings);
  const rowsMode = settings.countMode === 'rows';
  const rate = Number(settings.hourlyRate) || 0;
  const pm = Number(settings.materialMarkup) || 0;
  const pa = Number(settings.laborMarkup) || 0;
  const defaultMin = Number(settings.minutesPerComponent) || 0;
  const fixedMin = Number(settings.fixedMinutesPerCabinet) || 0;
  const priceOf = (key) => {
    const p = ctx.prices?.[key]?.price;
    return typeof p === 'number' && Number.isFinite(p) ? p : null;
  };
  const override = (key) => {
    const ov = ctx.minuteOverrides?.[key];
    return ov === undefined || ov === null || ov === '' ? null : Number(ov) || 0;
  };

  // Artikelrader per skåp: först de som ingår i offertpriset, sist CAL/N/A.
  const itemLines = items.map((it) =>
    aggregateArticles(it.rows, settings, { includeNA: true }).sort(
      (x, y) =>
        (!!x.exclusion === !!y.exclusion ? 0 : x.exclusion ? 1 : -1) ||
        naturalCompare(x.manufacturer, y.manufacturer) ||
        naturalCompare(x.artNo, y.artNo),
    ),
  );

  // En rad per artikel på fliken Priser, med ett enkelt ID (A001 …) som koppling.
  const articleMap = new Map();
  for (const lines of itemLines) for (const a of lines) if (!a.exclusion && !articleMap.has(a.key)) articleMap.set(a.key, a);
  const priceArticles = [...articleMap.values()].sort(
    (x, y) => naturalCompare(x.manufacturer, y.manufacturer) || naturalCompare(x.artNo || x.type, y.artNo || y.type),
  );
  const idOf = new Map(priceArticles.map((a, i) => [a.key, `A${String(i + 1).padStart(3, '0')}`]));

  /* ----------------------------- Offert: layout ---------------------------- */
  const off = sheetWriter();
  off.set(0, 0, txt('Offert'));
  off.set(0, 1, txt(meta.number));
  off.set(1, 0, txt('Kund'));
  off.set(1, 1, txt(meta.customer));
  off.set(2, 0, txt('Projekt'));
  off.set(2, 1, txt(meta.project));
  off.set(3, 0, txt('Datum'));
  off.set(3, 1, txt(todayStr()));

  off.set(5, 0, txt('Kalkylförutsättningar – ändra värdena i kolumn B så räknas offerten om'));
  const S = { rate: 6, pm: 7, pa: 8 };
  off.set(S.rate, 0, txt('Timkostnad (kr/h)'));
  off.set(S.rate, 1, num(rate, FMT.kr));
  off.set(S.pm, 0, txt('Påslag material (%)'));
  off.set(S.pm, 1, num(pm));
  off.set(S.pa, 0, txt('Påslag arbete (%)'));
  off.set(S.pa, 1, num(pa));
  let r = 9;
  if (manual) {
    off.set(r, 0, txt('Monteringstid'));
    off.set(r, 1, txt('Anges i kolumnen ”Timmar per skåp”'));
    r++;
  } else {
    S.min = r;
    off.set(r, 0, txt('Tid per komponent (min)'));
    off.set(r, 1, num(defaultMin));
    r++;
    S.fix = r;
    off.set(r, 0, txt('Fast tid per skåp (min)'));
    off.set(r, 1, num(fixedMin));
    r++;
  }
  r++;
  off.set(
    r,
    0,
    txt(
      manual
        ? 'Ändra priser på fliken Priser och timmar i kolumnen ”Timmar per skåp” – material, arbete och försäljningspris räknas om automatiskt.'
        : 'Ändra priser på fliken Priser. Timmar per skåp räknas från komponenter × minuter (fliken Materialunderlag) och kan skrivas över med ett eget värde.',
    ),
  );
  r += 2;

  const O = { nr: 0, skap: 1, ben: 2, antal: 3, komp: 4, tim: 5, matSt: 6, tid: 7, mat: 8, arb: 9, sjalv: 10, salj: 11, tb: 12, tg: 13, saknar: 14 };
  if (manual) O.anm = 15;
  const headerRow = r;
  const headers = [
    'Nr',
    'Skåp',
    'Benämning',
    'Antal',
    'Komponenter per skåp',
    'Timmar per skåp',
    'Material per skåp',
    'Tid totalt',
    'Material',
    'Arbete',
    'Självkostnad',
    'Försäljningspris',
    'TB',
    'TG',
    'Saknar pris (st)',
  ];
  if (manual) headers.push('Anm.');
  headers.forEach((h, c) => off.set(headerRow, c, txt(h)));

  /* ------------------------ Materialunderlag: layout ----------------------- */
  // Leverantör, Lev. art.nr och Eget art.nr kommer från prisfilen (Sammanställning av offerter) – för inköp.
  const M = { nr: 0, skap: 1, ben: 2, id: 3, art: 4, tillv: 5, lev: 6, levNr: 7, eget: 8, besk: 9, antal: 10, pris: 11, summa: 12, anm: 13 };
  let next = 14;
  if (!manual) {
    M.komp = next++;
    M.min = next++;
    M.tid = next++;
  }
  M.rader = next;

  const mat = sheetWriter();
  const mHeaders = [
    'Nr',
    'Skåp',
    'Benämning',
    'ID',
    'Artikelnr',
    'Tillverkare',
    'Leverantör',
    'Lev. art.nr',
    'Eget art.nr',
    'Beskrivning',
    'Antal per skåp',
    'Pris/st',
    'Summa per skåp',
    'Anm.',
  ];
  if (!manual) mHeaders.push('Komponenter', 'Min/st', 'Tid (min)');
  mHeaders.push('Excel-rader');
  mHeaders.forEach((h, c) => mat.set(0, c, txt(h)));
  const MU = 'Materialunderlag';
  const mCol = (c) => `${MU}!$${col(c)}:$${col(c)}`;

  /* --------------------------------- Rader -------------------------------- */
  let mr = 1;
  const firstItemRow = headerRow + 1;
  items.forEach((it, i) => {
    const nr = i + 1;
    const orow = firstItemRow + i;
    let matSt = 0;
    let compSt = 0;
    let tidMinSt = 0;
    let missing = 0;

    for (const a of itemLines[i]) {
      const priced = !a.exclusion;
      const price = priced ? priceOf(a.key) : null;
      mat.set(mr, M.nr, num(nr));
      mat.set(mr, M.skap, txt(it.name));
      mat.set(mr, M.ben, txt(it.description));
      mat.set(mr, M.art, txt(shownArtNo(a)));
      mat.set(mr, M.tillv, txt(a.manufacturer));
      mat.set(mr, M.besk, txt(shownDescription(a)));
      mat.set(mr, M.antal, num(a.qty));
      if (priced) {
        const entry = ctx.prices?.[a.key];
        mat.set(mr, M.lev, txt(entry?.supplier));
        mat.set(mr, M.levNr, txt(entry?.supplierNo));
        mat.set(mr, M.eget, txt(entry?.ownNo));
        const id = idOf.get(a.key);
        const idCell = ref(mr, M.id);
        const lookup = `INDEX(Priser!$F:$F,MATCH(${idCell},Priser!$A:$A,0))`;
        mat.set(mr, M.id, txt(id));
        mat.set(mr, M.pris, fx(`IF(ISBLANK(${lookup}),"",${lookup})`, price ?? '', FMT.kr2));
        mat.set(mr, M.summa, fx(`IF(${ref(mr, M.pris)}="","",${ref(mr, M.antal)}*${ref(mr, M.pris)})`, price != null ? a.qty * price : '', FMT.kr2));
        mat.set(mr, M.anm, fx(`IF(${ref(mr, M.pris)}="","Pris saknas","")`, price == null ? 'Pris saknas' : ''));
        if (price != null) matSt += a.qty * price;
        else missing++;
      } else {
        mat.set(mr, M.anm, txt(`Ingår ej i offertpriset – ${EXCLUSION_TEXT[a.exclusion]}`));
      }
      // Tid: alla rader utom N/A (CAL-material monteras också).
      if (a.exclusion !== 'na') {
        const comp = rowsMode ? a.rowCount : a.qty;
        compSt += comp;
        if (!manual) {
          const ov = override(a.key);
          const minutes = ov ?? defaultMin;
          tidMinSt += comp * minutes;
          mat.set(mr, M.komp, num(comp));
          mat.set(mr, M.min, ov !== null ? num(ov) : fx(`Offert!${absRef(S.min, 1)}`, defaultMin));
          mat.set(mr, M.tid, fx(`${ref(mr, M.komp)}*${ref(mr, M.min)}`, comp * minutes));
        }
      }
      mat.set(mr, M.rader, txt(formatRowRanges(a.excelRows)));
      mr++;
    }

    // Offertraden för skåpet
    const R = (c) => ref(orow, c);
    const qty = Number(it.qty) || 0;
    const hours = manual ? manualHours(it.hours) : (tidMinSt + fixedMin) / 60;
    const timSt = hours ?? 0;
    const tid = qty * timSt;
    const material = qty * matSt;
    const labor = tid * rate;
    const cost = material + labor;
    const sale = material * (1 + pm / 100) + labor * (1 + pa / 100);
    const margin = sale - cost;

    off.set(orow, O.nr, num(nr));
    off.set(orow, O.skap, txt(it.name));
    off.set(orow, O.ben, txt(it.description));
    off.set(orow, O.antal, num(qty));
    off.set(orow, O.komp, num(compSt));
    if (manual) off.set(orow, O.tim, hours !== null ? num(hours, FMT.h) : null);
    else off.set(orow, O.tim, fx(`(SUMIF(${mCol(M.nr)},${R(O.nr)},${mCol(M.tid)})+Offert!${absRef(S.fix, 1)})/60`, timSt, FMT.h));
    off.set(orow, O.matSt, fx(`SUMIF(${mCol(M.nr)},${R(O.nr)},${mCol(M.summa)})`, matSt, FMT.kr));
    off.set(orow, O.tid, fx(`${R(O.antal)}*${R(O.tim)}`, tid, FMT.h));
    off.set(orow, O.mat, fx(`${R(O.antal)}*${R(O.matSt)}`, material, FMT.kr));
    off.set(orow, O.arb, fx(`${R(O.tid)}*${absRef(S.rate, 1)}`, labor, FMT.kr));
    off.set(orow, O.sjalv, fx(`${R(O.mat)}+${R(O.arb)}`, cost, FMT.kr));
    off.set(orow, O.salj, fx(`${R(O.mat)}*(1+${absRef(S.pm, 1)}/100)+${R(O.arb)}*(1+${absRef(S.pa, 1)}/100)`, sale, FMT.kr));
    off.set(orow, O.tb, fx(`${R(O.salj)}-${R(O.sjalv)}`, margin, FMT.kr));
    off.set(orow, O.tg, fx(`IF(${R(O.salj)}=0,0,${R(O.tb)}/${R(O.salj)})`, sale ? margin / sale : 0, FMT.pct));
    off.set(orow, O.saknar, fx(`COUNTIFS(${mCol(M.nr)},${R(O.nr)},${mCol(M.anm)},"Pris saknas")`, missing));
    if (manual) off.set(orow, O.anm, fx(`IF(ISBLANK(${R(O.tim)}),"Timmar saknas","")`, hours === null ? 'Timmar saknas' : ''));
  });

  /* -------------------------------- Totalrad ------------------------------- */
  const lastItemRow = firstItemRow + items.length - 1;
  const totalRow = lastItemRow + 1;
  const span = (c) => `${ref(firstItemRow, c)}:${ref(lastItemRow, c)}`;
  const cachedSum = (c) => {
    let s = 0;
    for (let rr = firstItemRow; rr <= lastItemRow; rr++) s += off.ws[enc(rr, c)]?.v || 0;
    return s;
  };
  off.set(totalRow, O.skap, txt('TOTALT'));
  let compTotal = 0;
  for (let rr = firstItemRow; rr <= lastItemRow; rr++) compTotal += (off.ws[enc(rr, O.antal)]?.v || 0) * (off.ws[enc(rr, O.komp)]?.v || 0);
  off.set(totalRow, O.komp, fx(`SUMPRODUCT(${span(O.antal)},${span(O.komp)})`, compTotal));
  for (const [c, z] of [
    [O.tid, FMT.h],
    [O.mat, FMT.kr],
    [O.arb, FMT.kr],
    [O.sjalv, FMT.kr],
    [O.salj, FMT.kr],
    [O.tb, FMT.kr],
  ]) {
    off.set(totalRow, c, fx(`SUM(${span(c)})`, cachedSum(c), z));
  }
  const saleTotal = cachedSum(O.salj);
  off.set(totalRow, O.tg, fx(`IF(${ref(totalRow, O.salj)}=0,0,${ref(totalRow, O.tb)}/${ref(totalRow, O.salj)})`, saleTotal ? cachedSum(O.tb) / saleTotal : 0, FMT.pct));
  off.set(totalRow, O.saknar, fx(`SUM(${span(O.saknar)})`, cachedSum(O.saknar)));
  if (meta.note) {
    off.set(totalRow + 2, 0, txt('Kommentar'));
    off.set(totalRow + 2, 1, txt(meta.note));
  }

  /* --------------------------------- Priser -------------------------------- */
  const pri = sheetWriter();
  // Pris/st måste stå kvar i kolumn F – Materialunderlag hämtar priset därifrån.
  ['ID', 'Artikelnr', 'Typ', 'Tillverkare', 'Beskrivning', 'Pris/st', 'Källa', 'Status', 'Leverantör', 'Lev. art.nr', 'Eget art.nr'].forEach((h, c) =>
    pri.set(0, c, txt(h)),
  );
  priceArticles.forEach((a, i) => {
    const pr = i + 1;
    const entry = ctx.prices?.[a.key];
    const price = priceOf(a.key);
    pri.set(pr, 0, txt(idOf.get(a.key)));
    pri.set(pr, 1, txt(a.artNo || '(saknar artikelnr)'));
    pri.set(pr, 2, txt(a.type && a.type !== a.artNo ? a.type : ''));
    pri.set(pr, 3, txt(a.manufacturer));
    pri.set(pr, 4, txt(shownDescription(a)));
    pri.set(pr, 5, price !== null ? num(price, FMT.kr2) : null);
    pri.set(pr, 6, txt(entry ? `${entry.source || ''}${entry.updatedAt ? ` ${entry.updatedAt.slice(0, 10)}` : ''}`.trim() : ''));
    pri.set(pr, 7, fx(`IF(ISBLANK(${ref(pr, 5)}),"Pris saknas","")`, price === null ? 'Pris saknas' : ''));
    pri.set(pr, 8, txt(entry?.supplier));
    pri.set(pr, 9, txt(entry?.supplierNo));
    pri.set(pr, 10, txt(entry?.ownNo));
  });

  const wsOffert = off.finish([6, 22, 32, 8, 12, 12, 16, 12, 16, 16, 16, 18, 14, 8, 12, 16]);
  const wsPriser = pri.finish([8, 22, 22, 22, 60, 14, 28, 14, 18, 16, 14]);
  const wsMat = mat.finish([5, 22, 28, 7, 22, 20, 18, 16, 14, 55, 10, 14, 16, 34, ...(manual ? [] : [12, 9, 10]), 22]);
  wsPriser['!autofilter'] = { ref: `A1:K${priceArticles.length + 1}` };
  wsMat['!autofilter'] = { ref: `A1:${col(M.rader)}${mr}` };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsOffert, 'Offert');
  XLSX.utils.book_append_sheet(wb, wsPriser, 'Priser');
  XLSX.utils.book_append_sheet(wb, wsMat, MU);
  return wb;
}

/** Offert med formler: Offert, Priser och Materialunderlag. */
export function exportQuote(items, meta, settings, ctx) {
  const wb = buildQuoteWorkbook(items, meta, settings, ctx);
  XLSX.writeFile(wb, `Offert ${safeFileName(meta.number || meta.project || 'kalkyl')} ${todayStr()}.xlsx`);
}
