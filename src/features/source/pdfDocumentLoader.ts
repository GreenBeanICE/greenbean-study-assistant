import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type {
  PdfDocumentLoader,
  PdfPageSource,
  PdfTextRun,
} from "./types";

function clampNormalized(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function isTextItem(value: unknown): value is TextItem {
  return typeof value === "object" && value !== null && "str" in value && "transform" in value;
}

function toTextRuns(
  items: unknown[],
  viewportWidth: number,
  viewportHeight: number,
  viewportTransform: number[],
  transformPoint: (first: number[], second: number[]) => number[],
): PdfTextRun[] {
  return items.filter(isTextItem).map((item) => {
    const transform = transformPoint(viewportTransform, item.transform);
    const fontHeight = Math.max(1, Math.hypot(transform[2], transform[3]));
    const x = clampNormalized(transform[4] / viewportWidth);
    const y = clampNormalized((transform[5] - fontHeight) / viewportHeight);
    const width = Math.min(1 - x, Math.max(0.001, item.width / viewportWidth));
    const height = Math.min(1 - y, Math.max(0.001, fontHeight / viewportHeight));
    return {
      text: `${item.str}${item.hasEOL ? "\n" : ""}`,
      region: { x, y, width, height },
    };
  });
}

export const loadPdfDocument: PdfDocumentLoader = async (documentUrl) => {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const loadingTask = pdfjs.getDocument({ url: documentUrl });
  const pdfDocument = await loadingTask.promise;
  return {
    numPages: pdfDocument.numPages,
    async getPage(pageNumber): Promise<PdfPageSource> {
      const pdfPage = await pdfDocument.getPage(pageNumber);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const textContent = await pdfPage.getTextContent();
      let activeRenderTask: ReturnType<typeof pdfPage.render> | null = null;
      return {
        pageNumber,
        width: baseViewport.width,
        height: baseViewport.height,
        textRuns: toTextRuns(
          textContent.items,
          baseViewport.width,
          baseViewport.height,
          baseViewport.transform,
          pdfjs.Util.transform,
        ),
        async render(canvas, scale): Promise<void> {
          const viewport = pdfPage.getViewport({ scale: Math.max(1, scale) });
          const pixelRatio = window.devicePixelRatio || 1;
          canvas.width = Math.floor(viewport.width * pixelRatio);
          canvas.height = Math.floor(viewport.height * pixelRatio);
          const canvasContext = canvas.getContext("2d");
          if (!canvasContext) throw new Error("Canvas 2D context is unavailable");
          activeRenderTask?.cancel();
          const renderTask = pdfPage.render({
            canvas,
            canvasContext,
            viewport,
            transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
          });
          activeRenderTask = renderTask;
          try {
            await renderTask.promise;
          } catch (error: unknown) {
            if (!(error instanceof Error) || error.name !== "RenderingCancelledException") {
              throw error;
            }
          } finally {
            if (activeRenderTask === renderTask) activeRenderTask = null;
          }
        },
      };
    },
    destroy(): void {
      void loadingTask.destroy();
    },
  };
};
