// Prisfilstypen "Sammanställning av offerter" (Excel).
//
// En rad per offererad artikel och leverantör. Kolumnerna hittas på sina rubriker, t.ex.:
//   Rad | Leverantör | Fabrikat | Leverantörens art nr | Typ / benämning | Antal | Enhet |
//   Tillverkarens art.nr | Nettopris/enhet (SEK) | Styckpris (SEK) | Ledtid | Kvantitet
//
// Regler (deterministiska – inga gissningar):
//  - Matchning sker bara på tillverkarens artikelnummer: kolumnen Tillverkarens art.nr mot
//    underlagets ManufacturersArticleNumber (skiftläge, mellanslag och bindestreck spelar ingen roll).
//    Leverantörens art nr, benämning, Typ och CAL-nr används inte. Manuella kopplingar sparas på
//    tillverkarens art.nr och används nästa gång.
//  - Priset hämtas från kolumnen Styckpris (SEK) och gäller 1 st. Cellen kan vara en formel
//    (t.ex. =J8/M8) eller ett fast värde – värdet som Excel räknat ut och sparat i filen används.
//    Nettopris/enhet och Kvantitet visas bara som information och påverkar aldrig priset.
//    Ger Styckpris ett felvärde (#DIV/0!, #VÄRDEFEL!), saknar formeln uträknat värde, är cellen
//    tom eller innehåller text läses raden inte in – och orsaken visas.
//  - Samma artikel från flera leverantörer: lägsta styckpris, om inget annat väljs.
import { cleanStr, normCode, normHeader, parseNumber } from './utils.js';

export const OFFER_TYPE_NAME = 'Sammanställning av offerter';

const COLUMNS = {
  rad: ['rad'],
  supplier: ['leverantör', 'leverantor'],
  brand: ['fabrikat', 'tillverkare'],
  supplierNo: ['leverantörensartnr', 'leverantörensartikelnr', 'leverantörensartikelnummer', 'levartnr'],
  ownNo: ['egetartnr', 'egetartikelnr', 'egetartikelnummer', 'egetnr', 'egnaartnr'],
  name: ['typbenämning', 'typochbenämning', 'benämning'],
  qty: ['antal'],
  unit: ['enhet'],
  position: ['användsiposition', 'användsi'],
  mfrNo: ['tillverkarensartnr', 'tillverkarensartikelnr', 'tillverkarensartikelnummer'],
  unitPrice: ['styckprissek', 'styckpris', 'prisperstycksek', 'prisperstyck'],
  netPrice: ['nettoprisenhetsek', 'nettoprisenhet', 'nettoprissek', 'nettopris'],
  priceQty: ['kvantitet', 'priskvantitet'],
  leadTime: ['ledtid'],
  comment: ['kommentar', 'anmärkning', 'notering'],
};
const REQUIRED = ['supplier', 'mfrNo', 'unitPrice'];
export const REQUIRED_LABELS = {
  supplier: 'Leverantör',
  mfrNo: 'Tillverkarens art.nr',
  unitPrice: 'Styckpris (SEK)',
};

function mapHeader(row) {
  const header = (row || []).map((h) => normHeader(h));
  const map = {};
  for (const [field, aliases] of Object.entries(COLUMNS)) {
    const idx = header.findIndex((h) => aliases.includes(h));
    if (idx >= 0) map[field] = idx;
  }
  return map;
}

/**
 * Letar efter formatets rubrikrad bland de första raderna.
 * Returnerar { headerIdx, map } eller { missing: [...] } med de rubriker som saknas.
 */
export function detectOfferFormat(aoa) {
  let best = null;
  for (let i = 0; i < Math.min(aoa.length, 15); i++) {
    const map = mapHeader(aoa[i]);
    const missing = REQUIRED.filter((f) => map[f] === undefined);
    if (!missing.length) return { headerIdx: i, map };
    if (!best || missing.length < best.missing.length) best = { missing };
  }
  return { missing: (best?.missing ?? REQUIRED).map((f) => REQUIRED_LABELS[f]) };
}

/** Talet i en cell om cellen bara innehåller ett tal (t.ex. 100 eller "100"), annars null. */
function pureNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const t = cleanStr(value).replace(/[\s  ]/g, '');
  return /^\d+(?:[.,]\d+)?$/.test(t) ? parseNumber(t) : null;
}

/** Artikelnummer som text. Tal som tappat inledande nolla får även en variant med nolla (7 siffror). */
function codeVariants(value) {
  if (value === null || value === undefined || value === '') return [];
  if (typeof value === 'number') {
    const s = String(Math.trunc(value));
    return s.length < 7 ? [s, s.padStart(7, '0')] : [s];
  }
  const s = cleanStr(value);
  return s ? [s] : [];
}

// Excels felkoder sparas på engelska i filen; svensk Excel visar dem med svenska namn.
const ERROR_SV = {
  '#DIV/0!': '#DIVISION/0!',
  '#VALUE!': '#VÄRDEFEL!',
  '#REF!': '#REFERENS!',
  '#NAME?': '#NAMN?',
  '#N/A': '#SAKNAS!',
  '#NUM!': '#OGILTIGT!',
  '#NULL!': '#SKÄRNING!',
};
const errorName = (w) => (w ? (ERROR_SV[w] ? `${w} (${ERROR_SV[w]})` : w) : 'Felvärde');

/**
 * Styckpriset ur cellen i kolumnen Styckpris (SEK).
 * value = värdet i cellen (för formler: det sparade, uträknade värdet).
 * cell = själva Excel-cellen (om den finns) – används för att förklara varför ett värde saknas.
 */
function readUnitPrice(value, cell) {
  const formula = cell?.f ? `=${cell.f}` : '';
  if (value === null || value === undefined || cleanStr(value) === '') {
    // En formel som aldrig räknats ut (filen inte sparad i Excel) har varken värde eller felkod.
    if (cell?.f && (cell.v === undefined || cell.v === null) && !cell.w) {
      return { unitPrice: null, formula, problem: 'ej uträknad', problemText: 'formeln i Styckpris har inget uträknat värde – öppna och spara filen i Excel' };
    }
    if (cell?.t === 'e') return { unitPrice: null, formula, problem: 'felvärde', problemText: `${errorName(cell.w)} i Styckpris` };
    return { unitPrice: null, formula, problem: 'saknas', problemText: 'Styckpris är tomt' };
  }
  const n = typeof value === 'number' ? value : parseNumber(value);
  if (n === null || !Number.isFinite(n)) return { unitPrice: null, formula, problem: 'ogiltigt', problemText: `Styckpris är inte ett tal (”${cleanStr(value)}”)` };
  if (n <= 0) return { unitPrice: null, formula, problem: 'noll', problemText: `Styckpris är ${n}` };
  return { unitPrice: Math.round(n * 1e6) / 1e6, formula, problem: null, problemText: '' };
}

/**
 * Läser raderna under rubriken.
 * sheet = { index, name }: radens id blir unikt när flera flikar läses och fliknamnet följer med.
 * cellAt(i, c) ger Excel-cellen för rad i / kolumn c i aoa (för att förklara felvärden).
 */
export function parseOfferRows(aoa, { headerIdx, map }, rowOffset = 0, sheet = { index: 0, name: '' }, cellAt = null) {
  const get = (r, f) => (map[f] === undefined ? null : r[map[f]]);
  const out = [];
  for (let i = headerIdx + 1; i < aoa.length; i++) {
    const r = aoa[i];
    const cell = cellAt ? cellAt(i, map.unitPrice) : null;
    const hasContent = r && r.some((v) => v !== null && v !== undefined && cleanStr(v) !== '');
    if (!hasContent && !(cell && (cell.t === 'e' || cell.f))) continue;
    const row = r || [];
    const priceValue = get(row, 'unitPrice');
    const price = readUnitPrice(priceValue, cell);
    const mfrNo = get(row, 'mfrNo');
    const supplierNo = get(row, 'supplierNo');
    out.push({
      row: sheet.index * 100000 + i,
      excelRow: i + 1 + rowOffset,
      sheetName: sheet.name,
      rad: get(row, 'rad'),
      supplier: cleanStr(get(row, 'supplier')) || '(okänd leverantör)',
      brand: cleanStr(get(row, 'brand')),
      supplierNo: cleanStr(supplierNo),
      ownNo: cleanStr(get(row, 'ownNo')),
      name: cleanStr(get(row, 'name')),
      qty: pureNumber(get(row, 'qty')),
      unit: cleanStr(get(row, 'unit')),
      position: cleanStr(get(row, 'position')),
      mfrNo: cleanStr(mfrNo),
      unitPrice: price.unitPrice,
      priceText: priceValue === null || priceValue === undefined ? '' : cleanStr(priceValue),
      priceFormula: price.formula,
      priceProblem: price.problem,
      problemText: price.problemText,
      netPriceText: cleanStr(get(row, 'netPrice')),
      priceQtyText: cleanStr(get(row, 'priceQty')),
      leadTime: cleanStr(get(row, 'leadTime')),
      comment: cleanStr(get(row, 'comment')),
      codes: { mfrNo: codeVariants(mfrNo) },
    });
  }
  return out;
}

/**
 * Kopplar raderna till artiklar i underlaget – bara på tillverkarens artikelnummer.
 * index: buildArtNoIndex (underlagets ManufacturersArticleNumber + sparade kopplingar).
 */
export function matchOfferRows(rows, index) {
  return rows.map((r) => {
    for (const code of r.codes.mfrNo) {
      const hit = index.get(normCode(code));
      if (hit) {
        const via = hit.prio === 0 ? 'sparad koppling' : 'tillverkarens art.nr';
        return { ...r, key: hit.key, matchedBy: 'auto', via, aliasTokens: [] };
      }
    }
    // En manuell koppling sparas på tillverkarens art.nr, så att samma nummer känns igen nästa gång.
    const tokens = r.codes.mfrNo.map((c) => normCode(c)).filter((n) => n.length >= 2);
    return { ...r, key: null, matchedBy: null, via: null, aliasTokens: [...new Set(tokens)] };
  });
}

/** Leverantörer i filen, i den ordning de förekommer. */
export function offerSuppliers(rows) {
  return [...new Set(rows.map((r) => r.supplier))];
}

/** Väljer erbjudande: manuellt val, annars föredragen leverantör, annars lägsta styckpris (första vid lika). */
export function chooseOffer(offers, rule, manualRow) {
  const valid = offers.filter((o) => o.unitPrice !== null);
  if (!valid.length) return null;
  if (manualRow !== undefined && manualRow !== null) {
    const m = valid.find((o) => o.row === manualRow);
    if (m) return m;
  }
  let pool = valid;
  if (rule && rule !== 'lowest') {
    const preferred = valid.filter((o) => o.supplier === rule);
    if (preferred.length) pool = preferred;
  }
  return pool.reduce((best, o) => (o.unitPrice < best.unitPrice ? o : best));
}

/**
 * Urvalet i en inläst sammanställning: grupper per artikel, valt erbjudande och de priser som läses in.
 * state: { rows, rule, choice: {key: row}, excluded: {key: true}, manual: {row: key}, fileName }
 */
export function offersSelection(state) {
  const rows = state.rows.map((r) => {
    const manualKey = state.manual?.[r.row];
    if (manualKey) return { ...r, key: manualKey, matchedBy: 'manual', via: 'manuell koppling' };
    if (manualKey === null && r.matchedBy === 'manual') return { ...r, key: null, matchedBy: null };
    return r;
  });
  const groups = new Map();
  for (const r of rows) {
    if (!r.key) continue;
    if (!groups.has(r.key)) groups.set(r.key, []);
    groups.get(r.key).push(r);
  }
  const entries = [];
  const picks = new Map();
  for (const [key, offers] of groups) {
    const pick = chooseOffer(offers, state.rule, state.choice?.[key]);
    picks.set(key, pick);
    if (!pick || state.excluded?.[key]) continue;
    entries.push({
      key,
      price: pick.unitPrice,
      source: `${state.fileName} · ${pick.supplier}`,
      // För inköp: leverantören och dess artikelnummer från den valda raden. Eget artikelnummer
      // gäller artikeln, så det hämtas från en annan rad om den valda saknar det.
      supplier: pick.supplier,
      supplierNo: pick.supplierNo,
      ownNo: pick.ownNo || offers.find((o) => o.ownNo)?.ownNo || '',
    });
  }
  const aliases = {};
  for (const r of rows) if (r.matchedBy === 'manual' && !state.excluded?.[r.key]) for (const t of r.aliasTokens) aliases[t] = r.key;
  return { rows, groups, picks, entries, aliases };
}
