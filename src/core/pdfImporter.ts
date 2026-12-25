import * as pdfjsLib from 'pdfjs-dist';
import type { PdfPageData } from './types';

let workerConfigured = false;

function ensureWorker() {
  if (workerConfigured) return;
  workerConfigured = true;
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
}

export async function importPdfFile(file: File, maxPages = 12): Promise<PdfPageData[]> {
  ensureWorker();
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  const pageCount = Math.min(pdf.numPages, maxPages);
  const pages: PdfPageData[] = [];

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);
    const ptViewport = page.getViewport({ scale: 1 });
    // Convert PDF points (72 pt = 25.4 mm) to real millimeters
    const widthMm = Math.round(((ptViewport.width * 25.4) / 72) * 10) / 10;
    const heightMm = Math.round(((ptViewport.height * 25.4) / 72) * 10) / 10;

    // Render to moderate resolution canvas for fast preview & vectorization
    const renderScale = Math.min(2.0, 900 / Math.max(ptViewport.width, ptViewport.height));
    const vp = page.getViewport({ scale: renderScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    const dataUrl = canvas.toDataURL('image/png');

    let rawText = '';
    try {
      const tc = await page.getTextContent();
      rawText = tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .trim();
    } catch {
      rawText = '';
    }

    pages.push({
      pageNumber: i,
      dataUrl,
      widthMm,
      heightMm,
      rawText,
    });
  }

  return pages;
}
