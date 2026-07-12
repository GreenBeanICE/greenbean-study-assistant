import type { SourceRegion } from "../../types/section";

export type SourceRenderKind = "pdf" | "converted-pdf" | "image-sequence" | "text";

export interface SourceDocumentDescriptor {
  documentId: string;
  fileType: string;
  renderKind: SourceRenderKind;
  contentUrl: string;
  surfaceCount: number | null;
  version: string | null;
}

export interface PdfTextRun {
  text: string;
  region: SourceRegion;
}

export interface PdfPageSource {
  pageNumber: number;
  width: number;
  height: number;
  textRuns: PdfTextRun[];
  render: (canvas: HTMLCanvasElement, scale: number) => Promise<void>;
}

export interface PdfDocumentSource {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageSource>;
  destroy: () => void;
}

export type PdfDocumentLoader = (documentUrl: string) => Promise<PdfDocumentSource>;
