// Export till Excel: grossistlista och offert.
import * as XLSX from 'xlsx';
import { aggregateArticles, EXCLUSION_TEXT } from './calc.js';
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

/** Offert med sammanställning per skåp och materialunderlag. */
export function exportQuote(items, totals, meta, settings, ctx) {
  const summary = [
    ['Offert', meta.number || ''],
    ['Kund', meta.customer || ''],
    ['Projekt', meta.project || ''],
    ['Datum', todayStr()],
    [],
    ['Skåp', 'Benämning', 'Antal', 'Komponenter', 'Tid (h)', 'Material (SEK)', 'Arbete (SEK)', 'Självkostnad (SEK)', 'Försäljningspris (SEK)', 'TB (SEK)', 'Artiklar utan pris'],
  ];
  const round = (v, d = 2) => Math.round((Number(v) || 0) * 10 ** d) / 10 ** d;
  for (const it of items) {
    const c = it.calc;
    summary.push([
      it.name,
      it.description || '',
      it.qty,
      round(c.components),
      round(c.minutes / 60, 1),
      round(c.material),
      round(c.labor),
      round(c.cost),
      round(c.sale),
      round(c.margin),
      c.missing.size,
    ]);
  }
  summary.push([
    'TOTALT',
    '',
    '',
    round(totals.components),
    round(totals.minutes / 60, 1),
    round(totals.material),
    round(totals.labor),
    round(totals.cost),
    round(totals.sale),
    round(totals.margin),
    '',
  ]);
  summary.push(
    [],
    ['Kalkylförutsättningar'],
    ['Timkostnad (kr/h)', Number(settings.hourlyRate)],
    ...(settings.timeMode === 'perCabinet'
      ? [['Monteringstid', 'Angiven manuellt i timmar per skåp']]
      : [
          ['Tid per komponent (min)', Number(settings.minutesPerComponent)],
          ['Fast tid per skåp (min)', Number(settings.fixedMinutesPerCabinet)],
        ]),
    ['Påslag material (%)', Number(settings.materialMarkup)],
    ['Påslag arbete (%)', Number(settings.laborMarkup)],
  );
  if (meta.note) summary.push([], ['Kommentar', meta.note]);
  const ws1 = XLSX.utils.aoa_to_sheet(summary);
  setCols(ws1, [30, 36, 8, 12, 10, 16, 16, 18, 20, 14, 16]);

  const lines = [['Skåp', 'Benämning', 'Artikelnr', 'Typ', 'Tillverkare', 'Beskrivning', 'Antal per skåp', 'Pris/st (SEK)', 'Summa per skåp (SEK)', 'Anm.', 'Excel-rader']];
  for (const it of items) {
    // Alla rader tas med; de som inte ingår i offertpriset (CAL levererar / N/A) sist, utan pris.
    const arts = aggregateArticles(it.rows, settings, { includeNA: true }).sort(
      (x, y) =>
        (!!x.exclusion === !!y.exclusion ? 0 : x.exclusion ? 1 : -1) ||
        naturalCompare(x.manufacturer, y.manufacturer) ||
        naturalCompare(x.artNo, y.artNo),
    );
    for (const a of arts) {
      const price = a.exclusion ? null : ctx.prices[a.key]?.price;
      lines.push([
        it.name,
        it.description || '',
        a.artNo,
        a.type,
        a.manufacturer,
        a.description,
        a.qty,
        price ?? null,
        price != null ? round(price * a.qty) : null,
        a.exclusion ? `Ingår ej i offertpriset – ${EXCLUSION_TEXT[a.exclusion]}` : price == null ? 'Pris saknas' : '',
        formatRowRanges(a.excelRows),
      ]);
    }
  }
  const ws2 = XLSX.utils.aoa_to_sheet(lines);
  setCols(ws2, [24, 30, 20, 22, 20, 60, 12, 14, 18, 18, 24]);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Offert');
  XLSX.utils.book_append_sheet(wb, ws2, 'Materialunderlag');
  XLSX.writeFile(wb, `Offert ${safeFileName(meta.number || meta.project || 'kalkyl')} ${todayStr()}.xlsx`);
}
