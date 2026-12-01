// Matchning av prisfiler (Excel eller PDF) mot artiklarna i underlaget.
import * as XLSX from 'xlsx';
import { cleanStr, normCode, parseNumber } from './utils.js';

/**
 * Bygger ett uppslag från normaliserad kod -> artikelnyckel.
 * Tillverkarens artikelnummer har högst prioritet, sedan Typ, CAL-nummer och
 * sist inlärda alias (t.ex. grossistens egna nummer som kopplats manuellt).
 */
export function buildCodeIndex(articles, aliases = {}) {
  const map = new Map();
  const add = (code, key, prio) => {
    const n = normCode(code);
    if (n.length < 2) return;
    const existing = map.get(n);
    if (!existing || existing.prio < prio) map.set(n, { key, prio });
  };
  for (const a of articles) {
    add(a.calNo, a.key, 1);
    add(a.type, a.key, 2);
    add(a.artNo, a.key, 3);
  }
  const keys = new Set(articles.map((a) => a.key));
  for (const [code, key] of Object.entries(aliases || {})) {
    if (keys.has(key)) add(code, key, 0);
  }
  return map;
}

/**
 * Uppslag med bara tillverkarens artikelnummer (underlagets ManufacturersArticleNumber)
 * och sparade manuella kopplingar. Används för prisfilstypen "Sammanställning av offerter".
 * Skiftläge, mellanslag, punkter och bindestreck spelar ingen roll ("1489-M3C130" = "1489M3C130").
 */
export function buildArtNoIndex(articles, aliases = {}) {
  const map = new Map();
  for (const a of articles) {
    const n = normCode(a.artNo);
    if (n.length >= 2) map.set(n, { key: a.key, prio: 3 });
  }
  const keys = new Set(articles.filter((a) => normCode(a.artNo)).map((a) => a.key));
  for (const [code, key] of Object.entries(aliases || {})) {
    const n = normCode(code);
    if (keys.has(key) && n.length >= 2 && !map.has(n)) map.set(n, { key, prio: 0 });
  }
  return map;
}

/* ---------------------------------- Excel --------------------------------- */
//
// Grossistens Excel kan se ut hur som helst: logga och adress överst, rubrikraden en bit ner,
// artikelnummer i en kolumn, pris i en annan, antal i en tredje och diverse kolumner däremellan.
// Rubrikrad och kolumner gissas automatiskt och kan ändras i gränssnittet.

const ART_RE =
  /(artikel|art\.?\s*nr|artnr|article|part\s*no|partnumber|best(ällnings)?\.?\s*nr|order\s*no|ordering|typ|type|e-?nr|e-?nummer|item|varunr|produktnr|nummer|number)/i;
const PRICE_RE = /(netto|a-?pris|à-?pris|á-?pris|styckpris|enhetspris|pris\s*\/?\s*(st|enh)|unit\s*price|net\s*price|price|pris)/i;
const TOTAL_RE = /(summa|total|belopp|radsum|amount|line\s*value)/i;
const QTY_RE = /^(antal|ant\.?|qty|quantity|kvantitet|mängd|beställt|offererat|levererat|st\.?|pcs)(\s|$|\W)/i;
const NOT_QTY_RE = /(pris|price|enh\.?$|enhet$)/i;
const DATE_LIKE_RE = /^\d{1,4}[.\-/]\d{1,2}[.\-/]\d{1,4}$/;

export const ALL_COLUMNS = -2;

/**
 * Läser alla flikar. Tomma rader behålls så att radnumren stämmer med Excel (rowOffset = första raden i bladet).
 * Formler ger värdet som Excel räknat ut och sparat. cellAt(i, c) ger själva cellen för rad i / kolumn c i rows,
 * t.ex. för att se om en formel gav ett felvärde (#DIV/0!) eller saknar uträknat värde.
 */
export async function readPriceSheets(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
    const rowOffset = range ? range.s.r : 0;
    const colOffset = range ? range.s.c : 0;
    return {
      name,
      rowOffset,
      rows: XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true }),
      cellAt: (i, c) => (c === undefined || c === null ? null : ws[XLSX.utils.encode_cell({ r: i + rowOffset, c: c + colOffset })] ?? null),
    };
  });
}

export function columnCount(aoa) {
  return aoa.reduce((m, r) => Math.max(m, r ? r.length : 0), 0);
}

const headerText = (h) => cleanStr(h).replace(/\s+/g, ' ');

export function guessHeaderRow(aoa) {
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < Math.min(aoa.length, 40); i++) {
    let score = 0;
    for (const c of aoa[i] || []) {
      if (typeof c !== 'string' || !c.trim()) continue;
      if (ART_RE.test(c)) score += 3;
      if (PRICE_RE.test(c)) score += 3;
      if (QTY_RE.test(c.trim())) score += 2;
      if (parseNumber(c) === null) score += 0.2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return bestScore >= 3 ? best : -1;
}

export function countCodeHits(aoa, start, col, index) {
  let hits = 0;
  for (let i = start; i < aoa.length; i++) {
    const v = aoa[i]?.[col];
    if (v !== null && v !== undefined && index.has(normCode(v))) hits++;
  }
  return hits;
}

function countRowHits(aoa, start, index) {
  let hits = 0;
  for (let i = start; i < aoa.length; i++) {
    if ((aoa[i] || []).some((v) => v !== null && v !== undefined && index.has(normCode(v)))) hits++;
  }
  return hits;
}

function numericCount(aoa, start, col) {
  let k = 0;
  for (let i = start; i < aoa.length; i++) if (parseNumber(aoa[i]?.[col]) !== null) k++;
  return k;
}

/** Gissar kolumner för artikelnummer, pris och antal, och om priset är per styck eller radsumma. */
export function guessColumns(aoa, headerIdx, index) {
  const nCols = columnCount(aoa);
  const header = (headerIdx >= 0 ? aoa[headerIdx] || [] : []).map(headerText);
  const start = headerIdx + 1;

  // Artikelnummer: kolumnen med flest träffar på kända koder.
  let artCol = -1;
  let bestHits = 0;
  for (let c = 0; c < nCols; c++) {
    const hits = countCodeHits(aoa, start, c, index);
    if (hits > bestHits) {
      bestHits = hits;
      artCol = c;
    }
  }
  // Träffar spridda över flera kolumner (ibland typnr, ibland tillverkarens nr): sök i alla.
  const rowHits = countRowHits(aoa, start, index);
  if (rowHits - bestHits >= 2 && rowHits > bestHits * 1.15) artCol = ALL_COLUMNS;
  if (artCol === -1) artCol = header.findIndex((h) => ART_RE.test(h));

  // Antal
  const qtyCol = header.findIndex((h, c) => c !== artCol && QTY_RE.test(h) && !NOT_QTY_RE.test(h));

  // Pris: helst nettopris, annars ett pris som inte är brutto-/listpris, annars radsumma.
  const unitCands = header.map((h, i) => ({ h, i })).filter((x) => PRICE_RE.test(x.h) && !TOTAL_RE.test(x.h) && x.i !== qtyCol);
  let priceCol =
    (unitCands.find((x) => /netto|net\s*price/i.test(x.h)) ?? unitCands.find((x) => !/brutto|list/i.test(x.h)) ?? unitCands[0])?.i ?? -1;
  let priceMode = 'unit';
  if (priceCol === -1 && qtyCol >= 0) {
    const totalCol = header.findIndex((h) => TOTAL_RE.test(h));
    if (totalCol >= 0) {
      priceCol = totalCol;
      priceMode = 'total';
    }
  }
  if (priceCol === -1) {
    let bestN = 0;
    for (let c = 0; c < nCols; c++) {
      if (c === artCol || c === qtyCol) continue;
      const k = numericCount(aoa, start, c);
      if (k > 0 && k >= bestN) {
        bestN = k;
        priceCol = c;
      }
    }
  }
  return { artCol, priceCol, qtyCol, priceMode, hits: bestHits };
}

/**
 * Normaliserad kod om cellen kan sparas som alias vid manuell koppling (t.ex. grossistens
 * eget artikelnummer), annars null. Beskrivningar, belopp och datum tas inte med.
 */
export function aliasToken(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isInteger(value) && String(Math.abs(value)).length >= 6 ? String(value) : null;
  }
  const t = String(value).trim();
  if (!t || /\s/.test(t) || DATE_LIKE_RE.test(t)) return null;
  if (/[.,]\d{1,4}$/.test(t) && parseNumber(t) !== null) return null;
  const n = normCode(t);
  return n.length >= 5 && n.length <= 40 && /\d/.test(n) ? n : null;
}

/**
 * Läser raderna under rubrikraden. Returnerar en post per rad med kod, matchad artikel,
 * styckpris (radsumman delas med antal om priceMode = 'total'), antal och alias-kandidater.
 */
export function matchExcelRows(aoa, { headerIdx, artCol, priceCol, qtyCol = -1, priceMode = 'unit' }, index) {
  const header = (headerIdx >= 0 ? aoa[headerIdx] || [] : []).map(headerText);
  const skip = new Set([priceCol, qtyCol]);
  const isValueCol = (c) =>
    skip.has(c) || PRICE_RE.test(header[c] || '') || TOTAL_RE.test(header[c] || '') || QTY_RE.test(header[c] || '');

  const out = [];
  for (let i = headerIdx + 1; i < aoa.length; i++) {
    const r = aoa[i];
    if (!r) continue;
    let code = '';
    let hit;
    if (artCol === ALL_COLUMNS) {
      for (let c = 0; c < r.length; c++) {
        if (skip.has(c)) continue;
        const v = r[c];
        const h = v !== null && v !== undefined ? index.get(normCode(v)) : undefined;
        if (h && (!hit || normCode(v).length > normCode(code).length)) {
          hit = h;
          code = cleanStr(v);
        }
      }
      if (!code) code = cleanStr(r.find((v, c) => !skip.has(c) && aliasToken(v)) ?? '');
    } else if (artCol >= 0) {
      code = cleanStr(r[artCol]);
      hit = code ? index.get(normCode(code)) : undefined;
    }
    const rawPrice = priceCol >= 0 ? parseNumber(r[priceCol]) : null;
    const qty = qtyCol >= 0 ? parseNumber(r[qtyCol]) : null;
    if (!code && rawPrice === null) continue;
    let price = rawPrice;
    if (priceMode === 'total') price = rawPrice !== null && qty ? Math.round((rawPrice / qty) * 10000) / 10000 : null;

    const tokens = new Set();
    r.forEach((v, c) => {
      if (isValueCol(c)) return;
      const t = aliasToken(v);
      if (t) tokens.add(t);
    });
    out.push({
      row: i,
      code,
      key: hit?.key ?? null,
      price,
      rawPrice,
      qty,
      preview: r
        .map(cleanStr)
        .filter(Boolean)
        .slice(0, 7)
        .join(' · '),
      tokens,
    });
  }

  // Bara koder som är unika i filen duger som alias.
  const freq = new Map();
  out.forEach((m) => m.tokens.forEach((t) => freq.set(t, (freq.get(t) || 0) + 1)));
  return out.map(({ tokens, ...m }) => ({ ...m, aliasTokens: [...tokens].filter((t) => freq.get(t) === 1) }));
}
