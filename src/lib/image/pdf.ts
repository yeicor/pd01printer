/**
 * PDF Loader Module
 *
 * Uses pdf.js to render PDF pages as images for printing.
 * Lazily loads pdf.js only when needed to keep bundle size small.
 */

import { PRINTER_DPI } from "./transform";

/**
 * PDF points are 1/72 inch. Rendering at this scale makes one image pixel
 * equal one printer dot, so a PDF page keeps its real-world dimensions when
 * printed at 100%.
 */
export const PDF_SCALE_FOR_PRINTER = PRINTER_DPI / 72;

export interface PDFPageInfo {
  pageNumber: number;
  width: number;
  height: number;
}

export interface PDFDocumentInfo {
  numPages: number;
  pages: PDFPageInfo[];
}

export interface PDFRenderOptions {
  /**
   * Scale factor for rendering (higher = more detail).
   * Defaults to PDF_SCALE_FOR_PRINTER so pixels map 1:1 to printer dots.
   */
  scale?: number;
  /** Page number to render (1-indexed, default: 1) */
  page?: number;
}

// Module state
let pdfjs: typeof import("pdfjs-dist") | null = null;
let loadPromise: Promise<typeof import("pdfjs-dist")> | null = null;

/**
 * Lazily load pdf.js library using dynamic import
 */
async function loadPdfJs(): Promise<typeof import("pdfjs-dist")> {
  if (pdfjs) {
    return pdfjs;
  }

  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    try {
      // Dynamically import pdfjs-dist
      const pdfjsLib = await import("pdfjs-dist");

      // Set up the worker source
      // In Vite, the worker will be bundled and available at the correct path
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();

      pdfjs = pdfjsLib;
      return pdfjsLib;
    } catch (error) {
      throw new Error(
        `Failed to load pdf.js: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  })();

  return loadPromise;
}

/**
 * Check if a file is a PDF
 */
export function isPDF(file: File): boolean {
  return (
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
  );
}

/**
 * Get information about a PDF document
 */
export async function getPDFInfo(file: File): Promise<PDFDocumentInfo> {
  const lib = await loadPdfJs();
  const arrayBuffer = await file.arrayBuffer();

  const doc = await lib.getDocument({ data: arrayBuffer }).promise;

  const pages: PDFPageInfo[] = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1.0 });
    pages.push({
      pageNumber: i,
      width: viewport.width,
      height: viewport.height,
    });
  }

  await doc.destroy();

  return {
    numPages: doc.numPages,
    pages,
  };
}

/**
 * Render a PDF page to an HTMLImageElement
 */
export async function renderPDFPage(
  file: File,
  options: PDFRenderOptions = {},
): Promise<HTMLImageElement> {
  const { scale = PDF_SCALE_FOR_PRINTER, page = 1 } = options;

  const lib = await loadPdfJs();
  const arrayBuffer = await file.arrayBuffer();

  const doc = await lib.getDocument({ data: arrayBuffer }).promise;

  if (page < 1 || page > doc.numPages) {
    await doc.destroy();
    throw new Error(
      `Invalid page number: ${page}. Document has ${doc.numPages} pages.`,
    );
  }

  const pdfPage = await doc.getPage(page);
  const viewport = pdfPage.getViewport({ scale });

  // Create canvas for rendering. Round to whole pixels so the raster size
  // matches the physical size as closely as possible at printer DPI.
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext("2d")!;

  // Fill with white background (PDFs may have transparency)
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Render the page
  await pdfPage.render({
    canvasContext: ctx,
    viewport,
    canvas,
  }).promise;

  await doc.destroy();

  // Convert canvas to image
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to create image from PDF"));
    img.src = canvas.toDataURL("image/png");
  });
}

/**
 * Render all pages of a PDF as images
 */
export async function renderAllPDFPages(
  file: File,
  options: Omit<PDFRenderOptions, "page"> = {},
): Promise<HTMLImageElement[]> {
  const info = await getPDFInfo(file);
  const images: HTMLImageElement[] = [];

  for (let i = 1; i <= info.numPages; i++) {
    const img = await renderPDFPage(file, { ...options, page: i });
    images.push(img);
  }

  return images;
}

/**
 * Check if pdf.js is already loaded
 */
export function isPDFJSLoaded(): boolean {
  return pdfjs !== null;
}
