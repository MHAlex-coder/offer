// Läser text ur PDF med pdf.js, och med textigenkänning (OCR, tesseract.js) när PDF:en
// saknar text, t.ex. inskannade dokument eller filer skapade med "Microsoft Print to PDF".
// Laddas bara när en PDF eller bild importeras.
import { groupIntoLines } from './pdfParse.js';

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

export async function openPdf(file) {
  const pdfjs = await loadPdfjs();
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
}

/** Textlagret i PDF:en. Tom lista om PDF:en bara innehåller bilder eller ritad text. */
export async function extractPdfLines(doc) {
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const height = page.getViewport({ scale: 1 }).height;
    const content = await page.getTextContent();
    const items = content.items
      .filter((it) => it.str && it.str.trim())
      .map((it) => {
        const h = it.height || Math.abs(it.transform[3]) || 8;
        return { str: it.str, x: it.transform[4], x1: it.transform[4] + (it.width || 0), top: height - it.transform[5], h };
      });
    lines.push(...groupIntoLines(items, p, false));
  }
  return lines.map((l, i) => ({ ...l, id: i }));
}

/** Räknar tecken i textlagret för att avgöra om OCR behövs. */
export function textAmount(lines) {
  return lines.reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0);
}

async function createOcrWorker(onProgress, state) {
  const { createWorker } = await import('tesseract.js');
  return createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') onProgress?.({ ...state, status: 'ocr', progress: m.progress });
      else if (/load|initializ/i.test(m.status)) onProgress?.({ ...state, status: 'load', progress: m.progress });
    },
  });
}

function ocrWords(data, scale) {
  const words = [];
  for (const block of data.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const w of line.words || []) {
          if (!w.text || !w.text.trim()) continue;
          words.push({
            str: w.text,
            x: w.bbox.x0 / scale,
            x1: w.bbox.x1 / scale,
            top: w.bbox.y1 / scale,
            h: Math.max(1, (w.bbox.y1 - w.bbox.y0) / scale),
          });
        }
      }
    }
  }
  return words;
}

/** Renderar varje sida i 300 dpi och läser texten med OCR. */
export async function ocrPdfLines(doc, onProgress) {
  const state = { page: 1, pages: doc.numPages };
  const worker = await createOcrWorker(onProgress, state);
  const lines = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      state.page = p;
      onProgress?.({ ...state, status: 'render', progress: 0 });
      const page = await doc.getPage(p);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(300 / 72, 4500 / Math.max(base.width, base.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      lines.push(...groupIntoLines(ocrWords(data, scale), p, true));
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    await worker.terminate();
  }
  return lines.map((l, i) => ({ ...l, id: i }));
}

/** OCR av en bild (foto eller skärmdump av en offert). */
export async function ocrImageLines(file, onProgress) {
  const state = { page: 1, pages: 1 };
  const worker = await createOcrWorker(onProgress, state);
  try {
    const { data } = await worker.recognize(file, {}, { blocks: true, text: false });
    return groupIntoLines(ocrWords(data, 1), 1, true).map((l, i) => ({ ...l, id: i }));
  } finally {
    await worker.terminate();
  }
}
