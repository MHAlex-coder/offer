// Spara och öppna hela arbetet som en JSON-fil: för att fortsätta senare, på en annan dator
// eller för att skicka till en kollega.
import { safeFileName, todayStr } from './utils.js';

export const WORK_VERSION = 1;

/** Nycklar i äldre säkerhetskopior (Inställningar → Spara säkerhetskopia). */
const LEGACY_KEYS = {
  project: 'ov.project',
  prices: 'ov.prices',
  aliases: 'ov.aliases',
  minuteOverrides: 'ov.minuteOverrides',
  settings: 'ov.settings',
  quoteItems: 'ov.quoteItems',
  quoteMeta: 'ov.quoteMeta',
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Kort sammanfattning av ett arbete, visas när filen öppnas. */
export function workSummary(data) {
  return {
    projectFile: data.project?.fileName ?? null,
    rows: data.project?.rows?.length ?? 0,
    cabinets: data.quoteItems?.length ?? 0,
    prices: Object.keys(data.prices || {}).length,
    aliases: Object.keys(data.aliases || {}).length,
    customer: data.quoteMeta?.customer || '',
    project: data.quoteMeta?.project || '',
    number: data.quoteMeta?.number || '',
  };
}

export function hasWork(data) {
  return !!data.project || (data.quoteItems?.length ?? 0) > 0 || Object.keys(data.prices || {}).length > 0;
}

/** Innehållet i en sparad fil. */
export function buildWorkFile(data) {
  return {
    app: 'offertverktyg',
    type: 'arbete',
    version: WORK_VERSION,
    savedAt: new Date().toISOString(),
    summary: workSummary(data),
    data: {
      project: data.project ?? null,
      prices: data.prices ?? {},
      aliases: data.aliases ?? {},
      minuteOverrides: data.minuteOverrides ?? {},
      settings: data.settings ?? {},
      quoteItems: data.quoteItems ?? [],
      quoteMeta: data.quoteMeta ?? {},
    },
  };
}

/** Filnamn av offertnummer, kund och projekt, t.ex. "Offertarbete 21822123 CAL Linje 3 2026-11-30.json". */
export function workFileName(data) {
  const m = data.quoteMeta || {};
  const fromMeta = [m.number, m.customer, m.project].map((x) => String(x || '').trim()).filter(Boolean).join(' ');
  const fallback = (data.project?.fileName || 'arbete').replace(/\.[^.]+$/, '');
  return `Offertarbete ${safeFileName(fromMeta || fallback)} ${todayStr()}.json`;
}

/**
 * Tolkar innehållet i en sparad fil – även äldre säkerhetskopior.
 * Kastar ett Error med svensk text om filen inte går att använda.
 */
export function parseWorkFile(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Filen är ingen giltig JSON-fil.');
  }
  if (!isObj(json) || json.app !== 'offertverktyg') {
    throw new Error('Filen är inte ett sparat arbete från offertverktyget.');
  }
  if (Number(json.version) > WORK_VERSION && isObj(json.data)) {
    throw new Error('Filen är sparad med en nyare version av offertverktyget. Uppdatera appen och försök igen.');
  }
  const legacy = !isObj(json.data);
  const raw = legacy ? Object.fromEntries(Object.entries(LEGACY_KEYS).map(([k, key]) => [k, json[key]])) : json.data;

  const data = {
    project: isObj(raw.project) && Array.isArray(raw.project.rows) ? raw.project : null,
    prices: isObj(raw.prices) ? raw.prices : {},
    aliases: isObj(raw.aliases) ? raw.aliases : {},
    minuteOverrides: isObj(raw.minuteOverrides) ? raw.minuteOverrides : {},
    settings: isObj(raw.settings) ? raw.settings : {},
    quoteItems: Array.isArray(raw.quoteItems) ? raw.quoteItems.filter((it) => isObj(it) && Array.isArray(it.rows)) : [],
    quoteMeta: isObj(raw.quoteMeta) ? raw.quoteMeta : {},
  };
  if (!hasWork(data)) throw new Error('Filen innehåller inget arbete (inget underlag, inga priser och ingen offert).');
  return { savedAt: json.savedAt || json.exportedAt || null, legacy, data, summary: workSummary(data) };
}

/**
 * Lägger till priser från en annan fil. Ett pris ersätts bara om det inkommande är nyare.
 * Returnerar de sammanslagna priserna och hur många som lades till och uppdaterades.
 */
export function mergePrices(current, incoming) {
  const prices = { ...current };
  let added = 0;
  let updated = 0;
  for (const [key, p] of Object.entries(incoming || {})) {
    if (!isObj(p) || typeof p.price !== 'number' || !Number.isFinite(p.price)) continue;
    const cur = prices[key];
    if (!cur) {
      prices[key] = p;
      added++;
    } else if ((p.updatedAt || '') > (cur.updatedAt || '') && cur.price !== p.price) {
      prices[key] = p;
      updated++;
    }
  }
  return { prices, added, updated };
}

/* ------------------------------ Signatur --------------------------------- */
// Används för att se om arbetet har ändrats sedan det senast sparades till fil.

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isObj(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/** Kort fingeravtryck av arbetet. Underlagets rader ändras bara vid ny import, så de räknas via fil och tidpunkt. */
export function workSignature(data) {
  const light = {
    project: data.project ? [data.project.fileName, data.project.importedAt, data.project.rows?.length ?? 0] : null,
    prices: data.prices || {},
    aliases: data.aliases || {},
    minuteOverrides: data.minuteOverrides || {},
    settings: data.settings || {},
    quoteItems: (data.quoteItems || []).map(({ rows, ...rest }) => ({ ...rest, rowCount: rows?.length ?? 0 })),
    quoteMeta: data.quoteMeta || {},
  };
  return fnv1a(stableStringify(light));
}
