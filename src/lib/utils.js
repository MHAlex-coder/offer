// Gemensamma hjälpfunktioner: normalisering, talparsning och formatering.

/** Normaliserar en artikelkod för jämförelse: versaler, bara bokstäver och siffror. */
export function normCode(value) {
  if (value === null || value === undefined) return '';
  return String(value).toUpperCase().replace(/[^A-Z0-9ÅÄÖ]/g, '');
}

/** Normaliserar en kolumnrubrik: gemener, bara bokstäver och siffror. */
export function normHeader(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9åäö]/g, '');
}

export function cleanStr(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

// Sant/Falskt i kolumner som CAL_DELIVERY: svenska, engelska och tyska ord samt kryss och bockar.
const TRUE_TEXT = /^(true|sant|ja|j|yes|y|x|1|wahr|on|✓|✔|☑|☒)$/i;
const FALSE_TEXT = /^(false|falskt|falsk|nej|n|no|0|falsch|off|-|☐)?$/i;
const cleanFlag = (value) => cleanStr(value).replace(/[​-‍⁠﻿]/g, '');

export function parseBool(value) {
  return flagValue(value) === true;
}

/** true eller false för värden som går att tolka (tom cell = false), annars null. */
export function flagValue(value) {
  if (typeof value === 'boolean') return value;
  const s = cleanFlag(value);
  if (TRUE_TEXT.test(s)) return true;
  if (FALSE_TEXT.test(s)) return false;
  return null;
}

/**
 * Tolkar ett tal skrivet på svenskt eller internationellt sätt:
 * "1 234,50", "1.234,50", "1,234.50", "245:-", "99 kr", "0.33".
 * Returnerar null om värdet inte är ett tal.
 */
export function parseNumber(input) {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  let s = String(input).trim().replace(/[\s   ]/g, '');
  s = s.replace(/^(sek|kr|€|eur|\$)/i, '').replace(/(:-|,-|sek|kr|€|eur|\$|\/st|st|pcs|m)$/i, '');
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(s)) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    const dec = lastComma > lastDot ? ',' : '.';
    const thousands = dec === ',' ? '.' : ',';
    s = s.split(thousands).join('').replace(dec, '.');
  } else if (lastComma > -1) {
    const parts = s.split(',');
    s = parts.length > 2 ? parts.join('') : s.replace(',', '.');
  } else if (lastDot > -1) {
    const parts = s.split('.');
    if (parts.length > 2) s = parts.join('');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const formatters = new Map();
function getFormatter(minDec, maxDec) {
  const id = `${minDec}-${maxDec}`;
  if (!formatters.has(id)) {
    formatters.set(
      id,
      new Intl.NumberFormat('sv-SE', { minimumFractionDigits: minDec, maximumFractionDigits: maxDec }),
    );
  }
  return formatters.get(id);
}

export function fmtNum(value, maxDec = 2, minDec = 0) {
  return getFormatter(minDec, maxDec).format(Number(value) || 0);
}

export const fmtKr = (value) => `${fmtNum(value, 0)} kr`;
export const fmtKr2 = (value) => `${fmtNum(value, 2, 2)} kr`;
export const fmtHours = (minutes) => `${fmtNum((Number(minutes) || 0) / 60, 1, 1)} h`;
export const fmtPct = (value) => `${fmtNum(value, 1)} %`;

/** "1 artikel" / "3 artiklar" */
export const articlesText = (n) => `${n} ${n === 1 ? 'artikel' : 'artiklar'}`;

export function naturalCompare(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'sv', { numeric: true, sensitivity: 'base' });
}

export function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/** Tar bort tecken som inte är tillåtna i filnamn. */
export function safeFileName(name) {
  return String(name || '').replace(/[\\/:*?"<>|=+]+/g, ' ').replace(/\s+/g, ' ').trim() || 'export';
}
