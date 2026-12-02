// Inläsning av komponentlistan (Excel-underlaget från ritningsprogrammet).
import * as XLSX from 'xlsx';
import { cleanStr, flagValue, normCode, normHeader, parseNumber } from './utils.js';

/**
 * Kolumner med Sant/Falskt som styr vad som ingår i offertpriset. De läses alltid från samma
 * kolumn (J och K), eftersom rubrikerna kan heta olika i olika exporter.
 */
export const FLAG_COLUMNS = {
  calDelivery: { letter: 'J', header: 'CAL_DELIVERY' },
  na: { letter: 'K', header: 'N/A_FOR_PANEL_BUILDER' },
};
/** Byts när sättet att läsa J/K ändras – underlag inlästa på ett äldre sätt ska då läsas in igen. */
export const FLAG_RULE = 'kolumn J och K';

const ALIASES = {
  name: ['name', 'namn', 'benämning', 'bmk'],
  quantity: ['quantity', 'antal', 'qty', 'mängd'],
  type: ['type', 'typ'],
  artNo: ['manufacturersarticlenumber', 'articlenumber', 'artikelnummer', 'artnr', 'partnumber', 'orderno'],
  manufacturer: ['manufacturer', 'tillverkare'],
  description: ['descriptuk', 'description', 'beskrivning', 'descriptse'],
  calNo: ['calno'],
};

/**
 * Unik nyckel för en artikel. Tillverkarens artikelnummer används i första hand.
 * Rader utan artikelnummer grupperas på typ + namn så de inte slås ihop med fel saker.
 */
export function articleKey(artNo, type, name) {
  const a = normCode(artNo);
  if (a) return a;
  return `?${normCode(type)}|${normCode(name)}`;
}

/** Radnummer som kompakt text: [2,3,4,5,9,12,13] -> "2–5, 9, 12–13". */
export function formatRowRanges(nums) {
  const sorted = [...new Set(nums.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}–${sorted[i]}`);
  }
  return parts.join(', ');
}

/** Skåpets etikett, t.ex. "=A10+A1". */
export function cabinetLabel(a, b) {
  return `${a || ''}${b || ''}` || '(utan placering)';
}

function findHeaderRow(aoa) {
  return aoa
    .slice(0, 30)
    .findIndex(
      (r) => Array.isArray(r) && r.some((c) => ['quantity', 'manufacturersarticlenumber', 'antal'].includes(normHeader(c))),
    );
}

export function parseComponentsWorkbook(wb, fileName) {
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    // Tomma rader behålls så att radnumren stämmer med Excel (bladet kan börja längre ner än rad 1).
    const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
    const rowOffset = range ? range.s.r : 0;
    const colOffset = range ? range.s.c : 0;
    const aoa = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: false,
      defval: null,
      blankrows: true,
    });
    const headerIdx = findHeaderRow(aoa);
    if (headerIdx === -1) continue;

    const header = aoa[headerIdx].map(normHeader);
    const col = {};
    for (const [field, aliases] of Object.entries(ALIASES)) {
      col[field] = header.findIndex((h) => aliases.includes(h));
    }
    // CAL levererar och N/A läses på kolumnens plats (J och K i Excel), oavsett rubrik.
    for (const [field, def] of Object.entries(FLAG_COLUMNS)) {
      const i = XLSX.utils.decode_col(def.letter) - colOffset;
      col[field] = i >= 0 ? i : -1;
    }
    // Kolumn A och B heter båda "=+-design." i underlaget.
    const designCols = header.map((h, i) => (h.includes('design') ? i : -1)).filter((i) => i >= 0);
    col.a = designCols[0] ?? 0;
    col.b = designCols[1] ?? 1;

    const get = (r, i) => (i >= 0 ? cleanStr(r[i]) : '');
    // Hur Sant/Falskt-kolumnerna lästes, så att det går att se om något inte kändes igen.
    const flagStats = Object.fromEntries(Object.keys(FLAG_COLUMNS).map((f) => [f, { filledRows: 0, trueRows: 0, unknown: new Map() }]));
    const readFlag = (r, field) => {
      if (col[field] < 0) return false;
      const text = get(r, col[field]);
      const v = flagValue(text);
      if (text) flagStats[field].filledRows++;
      if (v === true) flagStats[field].trueRows++;
      if (v === null) flagStats[field].unknown.set(text, (flagStats[field].unknown.get(text) || 0) + 1);
      return v === true;
    };
    const rows = [];
    for (let i = headerIdx + 1; i < aoa.length; i++) {
      const r = aoa[i];
      if (!r) continue;
      const row = {
        a: get(r, col.a),
        b: get(r, col.b),
        name: get(r, col.name),
        qtyRaw: get(r, col.quantity),
        type: get(r, col.type),
        artNo: get(r, col.artNo),
        manufacturer: get(r, col.manufacturer),
        description: get(r, col.description),
        calNo: get(r, col.calNo),
      };
      if (!row.a && !row.b && !row.name && !row.type && !row.artNo && !row.description) continue;
      row.calDelivery = readFlag(r, 'calDelivery');
      row.na = readFlag(r, 'na');
      const qty = parseNumber(row.qtyRaw);
      rows.push({
        id: rows.length,
        excelRow: i + 1 + rowOffset, // radnummer i Excel
        ...row,
        qty: qty ?? 0,
        qtyUnknown: qty === null,
        key: articleKey(row.artNo, row.type, row.name),
      });
    }
    // Vad som stod i J och K – visas under Underlag så att det syns om något ser fel ut.
    const headerRow = aoa[headerIdx];
    const flagColumns = Object.fromEntries(
      Object.entries(FLAG_COLUMNS).map(([f, def]) => {
        const unknown = [...flagStats[f].unknown].map(([value, count]) => ({ value, count })).sort((x, y) => y.count - x.count);
        const headerText = col[f] >= 0 ? cleanStr(headerRow[col[f]]) : '';
        // Står den vanliga rubriken i en annan kolumn kan kolumnerna ha flyttats.
        const usual = normHeader(def.header);
        const elsewhere = normHeader(headerText) === usual ? -1 : headerRow.findIndex((h) => normHeader(h) === usual);
        return [
          f,
          {
            letter: def.letter,
            header: headerText,
            filledRows: flagStats[f].filledRows,
            trueRows: flagStats[f].trueRows,
            unknownRows: unknown.reduce((n, u) => n + u.count, 0),
            unknown: unknown.slice(0, 5),
            usualHeaderIn: elsewhere >= 0 ? XLSX.utils.encode_col(elsewhere + colOffset) : null,
          },
        ];
      }),
    );
    return { fileName, sheetName, importedAt: new Date().toISOString(), flagRule: FLAG_RULE, flagColumns, rows };
  }
  throw new Error('Hittade ingen rubrikrad med "Quantity" eller "ManufacturersArticleNumber" i filen.');
}

export async function parseComponentsFile(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return parseComponentsWorkbook(wb, file.name);
}

/** En post per unik artikel i underlaget (används för prismatchning och statistik). */
export function uniqueArticles(rows) {
  const map = new Map();
  for (const r of rows) {
    const existing = map.get(r.key);
    if (!existing) {
      map.set(r.key, {
        key: r.key,
        artNo: r.artNo,
        type: r.type,
        manufacturer: r.manufacturer,
        description: r.description,
        calNo: r.calNo,
      });
    } else {
      for (const f of ['type', 'manufacturer', 'description', 'calNo']) {
        if (!existing[f] && r[f]) existing[f] = r[f];
      }
    }
  }
  return [...map.values()];
}
