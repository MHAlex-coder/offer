// Kalkylering: material, tid, arbetskostnad och försäljningspris.
import { cabinetLabel } from './components.js';
import { naturalCompare } from './utils.js';

export const DEFAULT_SETTINGS = {
  hourlyRate: 650, // kr per timme
  minutesPerComponent: 10, // monteringstid per komponent
  fixedMinutesPerCabinet: 0, // fast tid per skåp (provning, märkning, dokumentation …)
  materialMarkup: 15, // påslag på material i %
  laborMarkup: 15, // påslag på arbete i %
  includeNA: false, // ta med rader markerade N/A_FOR_PANEL_BUILDER
  priceCalDelivery: false, // ta betalt för material som CAL levererar (CAL_DELIVERY)
  dashQty: 1, // hur antal "-" ska tolkas
  countMode: 'qty', // 'qty' = summa av antal, 'rows' = antal rader
  timeMode: 'perComponent', // 'perComponent' = komponenter × minuter, 'perCabinet' = timmar anges per skåp
};

/** Sant när monteringstiden anges manuellt i timmar per skåp i stället för att räknas ut. */
export const isManualTime = (s) => s.timeMode === 'perCabinet';

/** Tolkar angivna timmar: null om inget har angetts. */
export const manualHours = (h) => (h === null || h === undefined || h === '' || !Number.isFinite(Number(h)) ? null : Number(h));

export const rowIncluded = (r, s) => s.includeNA || !r.na;
export const rowQty = (r, s) => (r.qtyUnknown ? Number(s.dashQty) || 0 : r.qty);
export const rowPriced = (r, s) => s.priceCalDelivery || !r.calDelivery;

/**
 * Varför en rad inte ingår i offertpriset, annars null:
 *  'na'  = N/A_FOR_PANEL_BUILDER (kolumn K) – varken material eller tid räknas
 *  'cal' = CAL_DELIVERY (kolumn J) – CAL levererar materialet, monteringstiden räknas
 * Sådana rader räknas aldrig som "saknar pris" och visas utgråade.
 * Inställningarna "Ta med N/A-rader" och "Ta betalt för CAL-material" tar med dem i priset.
 */
export function priceExclusion(r, s) {
  if (!rowIncluded(r, s)) return 'na';
  if (!rowPriced(r, s)) return 'cal';
  return null;
}

export const EXCLUSION_TEXT = {
  na: 'N/A för panelbyggare',
  cal: 'CAL levererar',
};

export const EXCLUSION_HINT = {
  na: 'Markerad N/A_FOR_PANEL_BUILDER (kolumn K): ingår inte i offertpriset, varken material eller monteringstid.',
  cal: 'Markerad CAL_DELIVERY (kolumn J): CAL levererar materialet, så det ingår inte i offertpriset. Monteringstiden räknas.',
};

export function minutesFor(key, ctx) {
  const ov = ctx.minuteOverrides?.[key];
  if (ov !== undefined && ov !== null && ov !== '') return Number(ov) || 0;
  return Number(ctx.settings.minutesPerComponent) || 0;
}

/** Summerar komponenter, tid och materialkostnad för en mängd rader. */
export function calcRows(rows, ctx) {
  const s = ctx.settings;
  let components = 0;
  let minutes = 0;
  let material = 0;
  let lineCount = 0;
  const missing = new Set();
  for (const r of rows) {
    if (!rowIncluded(r, s)) continue;
    lineCount++;
    const q = rowQty(r, s);
    const countQty = s.countMode === 'rows' ? 1 : q;
    components += countQty;
    minutes += countQty * minutesFor(r.key, ctx);
    if (rowPriced(r, s)) {
      const p = ctx.prices?.[r.key]?.price;
      if (p === undefined || p === null) missing.add(r.key);
      else material += p * q;
    }
  }
  return { lineCount, components, minutes, material, missing };
}

/**
 * Lägger på arbetskostnad och påslag. multiplier = antal likadana skåp.
 * Tid: automatiskt (komponenter × minuter + fast tid per skåp), eller – om tiden anges
 * per skåp – de angivna timmarna (hours, per skåp). hoursMissing = inga timmar angivna.
 */
export function priceUp(base, s, { fixed = true, multiplier = 1, hours = null } = {}) {
  const m = Math.max(0, Number(multiplier) || 0);
  const manual = isManualTime(s);
  const h = manualHours(hours);
  const minutes = manual ? (h ?? 0) * 60 : base.minutes + (fixed ? Number(s.fixedMinutesPerCabinet) || 0 : 0);
  const labor = (minutes / 60) * (Number(s.hourlyRate) || 0);
  const material = base.material;
  const cost = material + labor;
  const saleMaterial = material * (1 + (Number(s.materialMarkup) || 0) / 100);
  const saleLabor = labor * (1 + (Number(s.laborMarkup) || 0) / 100);
  const sale = saleMaterial + saleLabor;
  return {
    lineCount: base.lineCount,
    missing: base.missing,
    multiplier: m,
    components: base.components * m,
    minutes: minutes * m,
    material: material * m,
    labor: labor * m,
    cost: cost * m,
    saleMaterial: saleMaterial * m,
    saleLabor: saleLabor * m,
    sale: sale * m,
    margin: (sale - cost) * m,
    unitSale: sale,
    manualTime: manual,
    hoursMissing: manual && h === null,
  };
}

/**
 * Slår ihop rader till en artikellista med totalt antal (grossistlista).
 * Rader som ingår i offertpriset hålls isär från rader som inte gör det (CAL levererar / N/A),
 * så att varje artikelrad har en entydig status i `exclusion`.
 */
export function aggregateArticles(rows, s, { includeCal = true, includeNA = s.includeNA } = {}) {
  const map = new Map();
  for (const r of rows) {
    if (r.na && !includeNA) continue;
    if (r.calDelivery && !includeCal) continue;
    const exclusion = priceExclusion(r, s);
    const groupKey = `${r.key}|${exclusion || ''}`;
    let a = map.get(groupKey);
    if (!a) {
      a = {
        groupKey,
        exclusion,
        key: r.key,
        artNo: r.artNo,
        type: r.type,
        manufacturer: r.manufacturer,
        description: r.description,
        calNo: r.calNo,
        qty: 0,
        rowCount: 0,
        cabinets: new Set(),
        unknownQty: false,
        calDelivery: false,
        na: false,
        names: [],
        excelRows: [],
      };
      map.set(groupKey, a);
    }
    a.qty += rowQty(r, s);
    a.rowCount++;
    if (r.excelRow) a.excelRows.push(r.excelRow);
    a.cabinets.add(cabinetLabel(r.a, r.b));
    if (r.name && a.names.length < 50) a.names.push(r.name);
    if (r.qtyUnknown) a.unknownQty = true;
    if (r.calDelivery) a.calDelivery = true;
    if (r.na) a.na = true;
    for (const f of ['type', 'manufacturer', 'description', 'calNo']) {
      if (!a[f] && r[f]) a[f] = r[f];
    }
  }
  return [...map.values()].map((a) => ({
    ...a,
    qty: Math.round(a.qty * 1000) / 1000,
    orderQty: Math.ceil(a.qty - 1e-9),
    cabinetCount: a.cabinets.size,
    cabinetList: [...a.cabinets].sort(naturalCompare),
  }));
}

/** Grupperar rader per skåp (kombination av kolumn A och B). */
export function groupByCabinet(rows) {
  const map = new Map();
  for (const r of rows) {
    const id = `${r.a}\u0000${r.b}`;
    let g = map.get(id);
    if (!g) {
      g = { id, a: r.a, b: r.b, label: cabinetLabel(r.a, r.b), rows: [] };
      map.set(id, g);
    }
    g.rows.push(r);
  }
  return [...map.values()].sort((x, y) => naturalCompare(x.a, y.a) || naturalCompare(x.b, y.b));
}

export function filterRows(rows, fA, fB) {
  return rows.filter((r) => (fA.length === 0 || fA.includes(r.a)) && (fB.length === 0 || fB.includes(r.b)));
}

export function matchesSearch(r, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [r.name, r.artNo, r.type, r.manufacturer, r.description, r.calNo, r.a, r.b].some((v) =>
    String(v || '').toLowerCase().includes(needle),
  );
}

/** Artiklar som behöver ett pris (ingår i offertpriset, dvs. varken CAL-levererade eller N/A). */
export function keysNeedingPrice(rows, s) {
  const keys = new Set();
  for (const r of rows) if (!priceExclusion(r, s)) keys.add(r.key);
  return keys;
}

/** Antal rader per status: i offertpriset, CAL levererar, N/A. */
export function exclusionCounts(rows, s) {
  const c = { priced: 0, cal: 0, na: 0 };
  for (const r of rows) c[priceExclusion(r, s) || 'priced']++;
  return c;
}
