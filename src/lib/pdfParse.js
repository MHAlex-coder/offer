// Tolkning av text från PDF (eller OCR) till prisrader kopplade till artiklar.
//
// En rad = { page, top, h, cells: [text…], text }. top är avståndet från sidans överkant (pt).
// Grossister skriver ofta en position över flera rader (Solar: pris på första raden,
// tillverkarens typnummer på raden under). Därför delas raderna in i "block": en prisrad
// plus raderna under den fram till nästa prisrad.
import { normCode, parseNumber } from './utils.js';

const UNIT_RE = /^(st|st\.|pcs|pc|ea|m|meter|kr|sek|:-|à|á|a|%|frp|förp|rl|set|x)$/i;
const DATE_RE = /^\d{1,4}[.\-/]\d{1,2}[.\-/]\d{1,4}$/;
const GROUP_HEAD_RE = /^-?\d{1,3}( \d{3})*$/;
const GROUP_TAIL_RE = /^\d{3}([.,]\d+)?$/;

/** Kortare koder (t.ex. "20") ger för många felträffar i löptext. */
function isSafeCode(n) {
  return n.length >= 5 || (n.length >= 4 && /[A-ZÅÄÖ]/.test(n) && /\d/.test(n));
}

const isMoney = (t) => /[.,]\d{1,4}$/.test(t) && !DATE_RE.test(t) && parseNumber(t) !== null;

/** Plockar ut tal ur en cell. Celler med löptext ("3 POL. BREAKER C13A") ger inga tal. */
export function numbersInCell(cell) {
  const c = String(cell).trim().replace(/\s*(kr|sek|:-)$/i, '');
  if (!c) return [];
  const toks = c.split(/\s+/);
  if (!toks.every((t) => UNIT_RE.test(t) || DATE_RE.test(t) || parseNumber(t) !== null)) return [];

  // Slå ihop tusentalsgrupper: "1 715,00" blir ett tal.
  const parts = [];
  for (const t of toks) {
    if (UNIT_RE.test(t)) {
      parts.push(null);
      continue;
    }
    const prev = parts[parts.length - 1];
    if (prev && GROUP_HEAD_RE.test(prev) && GROUP_TAIL_RE.test(t)) parts[parts.length - 1] = `${prev} ${t}`;
    else parts.push(t);
  }

  const out = [];
  for (const p of parts) {
    if (!p || DATE_RE.test(p)) continue;
    const v = parseNumber(p);
    if (v === null) continue;
    const hasDec = /[.,]\d{1,4}$/.test(p);
    if (!hasDec && p.replace(/\D/g, '').length >= 6) continue; // troligen ett artikel-/ordernummer
    out.push({ value: v, text: p, hasDec });
  }
  return out;
}

/** Grupperar textbitar ({str, x, x1, top, h}) till rader. mergeByGap slår ihop ord till celler (OCR). */
export function groupIntoLines(items, page, mergeByGap = false) {
  const sorted = [...items].sort((a, b) => a.top - b.top || a.x - b.x);
  const raw = [];
  let cur = null;
  for (const it of sorted) {
    const tol = Math.max(1.5, Math.min(cur?.h ?? it.h, it.h) * 0.5);
    if (cur && Math.abs(cur.top - it.top) <= tol) cur.items.push(it);
    else {
      cur = { top: it.top, h: it.h, items: [it] };
      raw.push(cur);
    }
  }
  return raw.map((l) => {
    const its = l.items.sort((a, b) => a.x - b.x);
    let cells;
    if (mergeByGap) {
      const mh = median(its.map((i) => i.h)) || 8;
      cells = [];
      let cell = null;
      for (const it of its) {
        if (cell && it.x - cell.x1 <= mh * 1.1) {
          cell.str += ` ${it.str}`;
          cell.x1 = it.x1;
        } else {
          cell = { str: it.str, x1: it.x1 };
          cells.push(cell);
        }
      }
      cells = cells.map((c) => c.str.trim());
    } else {
      cells = its.map((i) => i.str.trim());
    }
    return { page, top: l.top, h: l.h, cells, text: cells.join('   ') };
  });
}

function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Delar in raderna i block: en prisrad + följande rader fram till nästa prisrad. */
export function buildBlocks(lines) {
  const pages = new Map();
  for (const l of lines) {
    if (!pages.has(l.page)) pages.set(l.page, []);
    pages.get(l.page).push(l);
  }
  const blocks = [];
  for (const pageLines of pages.values()) {
    pageLines.sort((a, b) => a.top - b.top);
    const anchors = pageLines.map((l, i) => (l.isAnchor ? i : -1)).filter((i) => i >= 0);
    const spacing = median(anchors.slice(1).map((a, k) => pageLines[a].top - pageLines[anchors[k]].top));
    anchors.forEach((start, k) => {
      const anchor = pageLines[start];
      const end = anchors[k + 1] ?? pageLines.length;
      // Sista blocket på sidan: ta inte med sidfoten.
      const limit = anchors[k + 1] !== undefined ? Infinity : anchor.top + (spacing || anchor.h * 8);
      const followers = pageLines.slice(start + 1, end).filter((l) => l.top <= limit).slice(0, 8);
      blocks.push([anchor, ...followers]);
    });
  }
  return blocks;
}

function findCodeInLine(line, index) {
  const toks = [];
  line.cells.forEach((cell, ci) =>
    cell
      .split(/\s+/)
      .filter(Boolean)
      .forEach((t) => toks.push({ t, ci })),
  );
  let best = null;
  const consider = (norm, raw, cells) => {
    if (!norm || !isSafeCode(norm)) return;
    const hit = index.get(norm);
    if (hit && (!best || norm.length > best.norm.length)) best = { key: hit.key, norm, raw, cells };
  };
  for (let i = 0; i < toks.length; i++) {
    let joined = '';
    for (let len = 1; len <= 3 && i + len <= toks.length; len++) {
      joined += normCode(toks[i + len - 1].t);
      const slice = toks.slice(i, i + len);
      consider(joined, slice.map((x) => x.t).join(' '), new Set(slice.map((x) => x.ci)));
    }
  }
  line.cells.forEach((cell, ci) => consider(normCode(cell), cell, new Set([ci])));
  return best;
}

/**
 * Koder i blocket som kan sparas som alias vid manuell koppling, t.ex. grossistens artikelnummer
 * ("2152356") eller ett typnummer ("1489-M3C030"). Bara celler som består av en enda kod tas med,
 * så att ord ur beskrivningar och leveranstider ("1 Vecka", "UL489") inte blir alias.
 */
function aliasCandidates(block) {
  const set = new Set();
  for (const line of block) {
    for (const cell of line.cells) {
      const t = cell.trim();
      if (!t || /\s/.test(t) || isMoney(t) || DATE_RE.test(t)) continue;
      const n = normCode(t);
      if (n.length >= 5 && n.length <= 40 && /\d/.test(n)) set.add(n);
    }
  }
  return set;
}

export function pickByStrategy(nums, strategy) {
  if (!nums.length) return -1;
  const real = nums.map((n, i) => (n.derived ? -1 : i)).filter((i) => i >= 0);
  if (!real.length) return 0;
  const decIdx = real.filter((i) => nums[i].hasDec);
  switch (strategy) {
    case 'last':
      return real[real.length - 1];
    case 'secondLast':
      return real.length >= 2 ? real[real.length - 2] : real[real.length - 1];
    case 'firstDec':
      return decIdx.length ? decIdx[0] : real[real.length - 1];
    case 'secondLastDec':
    default:
      if (decIdx.length >= 2) return decIdx[decIdx.length - 2];
      if (decIdx.length === 1) return decIdx[0];
      return real[real.length - 1];
  }
}

const near = (a, b) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.005);

/**
 * Gissar vilket tal på raden som är styckpriset.
 * 0) Ett härlett styckpris (pris per 100 omräknat) väljs i första hand.
 * 1) Ett tal som gånger antalet blir ett annat tal på raden (styckpris × antal = summa).
 * 2) Näst sista beloppet med decimaler (sista brukar vara radsumman).
 */
export function guessPriceIndex(nums, qty) {
  if (!nums.length) return -1;
  const derived = nums.findIndex((n) => n.derived);
  if (derived >= 0) return derived;
  const anyDec = nums.some((n) => n.hasDec);
  // Antal skrivs som heltal utan decimaler ("10"), priser oftast med ("245,00").
  const lineQtys = [
    ...new Set(nums.filter((n) => !n.hasDec && Number.isInteger(n.value) && n.value > 1 && n.value <= 100000).map((n) => n.value)),
  ];
  const findPair = (qtys) => {
    // Bakifrån: nettopriset står närmast radsumman, efter bruttopris och rabatt.
    for (let i = nums.length - 1; i >= 0; i--) {
      if (nums[i].value <= 0 || (anyDec && !nums[i].hasDec)) continue;
      for (let j = i + 1; j < nums.length; j++) {
        if (anyDec && !nums[j].hasDec) continue;
        for (const q of qtys) {
          if (q !== nums[i].value && near(nums[i].value * q, nums[j].value)) return i;
        }
      }
    }
    return -1;
  };
  // Antal på själva raden går före antalet i vårt underlag.
  let idx = findPair(lineQtys);
  if (idx < 0 && qty && qty > 1) idx = findPair([qty]);
  return idx >= 0 ? idx : pickByStrategy(nums, 'secondLastDec');
}

/**
 * Pris per 100 (eller 1000) st: pris × antal / 100 = summa.
 * Lägger då till ett härlett styckpris bland talen.
 */
export function addPerQuantityPrice(nums) {
  const money = nums.filter((n) => n.hasDec && n.value > 0);
  const qtys = nums.filter((n) => !n.hasDec && Number.isInteger(n.value) && n.value > 0 && n.value <= 100000).map((n) => n.value);
  if (money.length < 2 || !qtys.length) return nums;
  // Stämmer pris × antal = summa direkt (även antal 1) behövs ingen omräkning.
  for (const a of money) {
    for (const b of money) {
      if (a !== b && qtys.some((q) => near(a.value * q, b.value))) return nums;
    }
  }
  for (const pk of [100, 1000, 10]) {
    for (let i = 0; i < money.length; i++) {
      for (let j = i + 1; j < money.length; j++) {
        // q === pk ger bara pris = summa, och det är troligen ett positionsnummer ("100").
        if (qtys.some((q) => q !== pk && near((money[i].value * q) / pk, money[j].value))) {
          const value = Math.round((money[i].value / pk) * 10000) / 10000;
          return [...nums, { value, text: `${money[i].text} / ${pk}`, hasDec: true, derived: true }];
        }
      }
    }
  }
  return nums;
}

/**
 * Hittar positioner (block med pris) och kopplar dem till artiklar i underlaget.
 * Returnerar även block utan träff så att de kan kopplas manuellt.
 */
export function matchPdfLines(lines, index, qtyByKey) {
  const prepared = lines.map((l) => {
    const nums = [];
    l.cells.forEach((c, ci) => numbersInCell(c).forEach((n) => nums.push({ ...n, ci })));
    return { ...l, nums, isAnchor: nums.some((n) => n.hasDec) };
  });
  const blocks = buildBlocks(prepared);

  const candidates = blocks.map(aliasCandidates);
  const freq = new Map();
  candidates.forEach((set) => set.forEach((t) => freq.set(t, (freq.get(t) || 0) + 1)));

  return blocks.map((block, i) => {
    let best = null;
    block.forEach((line, li) => {
      const m = findCodeInLine(line, index);
      if (!m) return;
      // Längsta koden vinner; vid lika längd vinner raderna under prisraden (typnummer).
      if (!best || m.norm.length > best.norm.length || (m.norm.length === best.norm.length && best.li === 0 && li > 0)) {
        best = { ...m, li };
      }
    });
    const anchor = block[0];
    const own = anchor.nums.filter((n) => !(best && best.li === 0 && best.cells.has(n.ci))).map(({ ci, ...n }) => n);
    const nums = addPerQuantityPrice(own);
    const key = best?.key ?? null;
    return {
      id: i,
      page: anchor.page,
      lines: block.map((l) => l.text),
      key,
      matchedBy: key ? 'auto' : null,
      code: best?.raw ?? '',
      nums,
      choice: guessPriceIndex(nums, key ? qtyByKey?.get(key) : undefined),
      aliasTokens: [...candidates[i]].filter((t) => freq.get(t) === 1 && t !== best?.norm),
    };
  });
}
