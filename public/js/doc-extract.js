// v0.20 : texte d'un PDF, d'un Word, d'un Excel ou d'un PowerPoint joint au chat.
// Tout se passe dans le navigateur, avec les lecteurs déjà présents pour les éditeurs (rien n'est envoyé ailleurs).
import { loadMammoth } from './editors/common.js';

const MAX_PAGES = 200;
let pdfjsP = null;
const loadPdf = () => (pdfjsP ||= import('/vendor/pdfjs/pdf.min.js').then((m) => { m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js'; return m; }));

export const EXTRACTABLE = /\.(pdf|docx|xlsx|pptx)$/i;

export async function extractText(file) {
  const name = file.name || '';
  const buf = await file.arrayBuffer();
  if (/\.pdf$/i.test(name) || file.type === 'application/pdf') {
    const pdfjs = await loadPdf();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/', isEvalSupported: false }).promise;
    const out = [];
    const n = Math.min(doc.numPages, MAX_PAGES);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      let line = '';
      const lines = [];
      for (const it of tc.items) { line += it.str; if (it.hasEOL) { lines.push(line); line = ''; } }
      if (line) lines.push(line);
      out.push(`--- page ${i} ---\n${lines.join('\n').trim()}`);
    }
    await doc.destroy?.();
    const text = out.join('\n\n');
    return { text, pages: doc.numPages, cut: doc.numPages > n, empty: !text.replace(/--- page \d+ ---/g, '').trim() };
  }
  if (/\.docx$/i.test(name)) {
    const mammoth = await loadMammoth();
    const r = await mammoth.extractRawText({ arrayBuffer: buf });
    return { text: String(r.value || '').replace(/\n{3,}/g, '\n\n').trim() };
  }
  if (/\.xlsx$/i.test(name)) {
    const { readXlsx } = await import('./editors/office.js');
    const sheets = await readXlsx(buf);
    const csv = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    return { text: sheets.map((s) => `## ${s.name}\n${s.rows.map((r) => r.map(csv).join(';')).join('\n')}`).join('\n\n') };
  }
  if (/\.pptx$/i.test(name)) {
    const { readPptx } = await import('./editors/office.js');
    const slides = await readPptx(buf);
    return { text: slides.map((md, i) => `--- diapo ${i + 1} ---\n${md}`).join('\n\n') };
  }
  return null;
}
