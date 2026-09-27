const path = require('path');

const STANDARD_FONT_DATA_URL = `${path.join(
  path.dirname(require.resolve('pdfjs-dist/package.json')),
  'standard_fonts'
)}/`;
const CMAP_URL = `${path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'cmaps')}/`;

const DEFAULT_DPI = 200;

/**
 * Rasterizes page 1 of a PDF buffer to a PNG buffer, for use as a full-page
 * prescription letterhead background. Also returns the PDF's native page
 * size in points, so callers can scale/position content against it.
 */
async function renderPdfFirstPageToPng(pdfBuffer, { dpi = DEFAULT_DPI } = {}) {
  // Lazy-require: these are fairly heavy native/wasm-adjacent deps, only
  // needed on the (rare) letterhead-upload path, not on every server boot.
  const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
  const { createCanvas } = require('@napi-rs/canvas');

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBuffer),
    isEvalSupported: false,
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
  });
  const pdf = await loadingTask.promise;
  try {
    const page = await pdf.getPage(1);
    const nativeViewport = page.getViewport({ scale: 1 });
    const scale = dpi / 72;
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const buffer = await canvas.encode('png');
    return {
      buffer,
      widthPt: nativeViewport.width,
      heightPt: nativeViewport.height,
    };
  } finally {
    await pdf.destroy();
  }
}

/**
 * Reads an image (PNG/JPEG) buffer's pixel size and reports it back as a
 * "page size" in points at 72dpi-equivalent scaling, so image letterheads
 * share the same coordinate model as PDF-derived ones (A4 by default).
 */
async function imageNativeSizePt(imageBuffer) {
  const { Image } = require('@napi-rs/canvas');
  const img = new Image();
  img.src = imageBuffer;
  const A4_WIDTH_PT = 595.28;
  const A4_HEIGHT_PT = 841.89;
  if (!img.width || !img.height) {
    return { widthPt: A4_WIDTH_PT, heightPt: A4_HEIGHT_PT };
  }
  // Treat the image as if printed to fill an A4 page (matches how the
  // renderer draws it full-bleed), so downstream position math is uniform.
  return { widthPt: A4_WIDTH_PT, heightPt: A4_HEIGHT_PT };
}

module.exports = { renderPdfFirstPageToPng, imageNativeSizePt };
