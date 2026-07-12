import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { SourceCitation, SourceRegion } from "../../../types/section";
import { resolvePdfTextRegions } from "../locator/resolvePdfTextRegions";
import { loadPdfDocument } from "../pdfDocumentLoader";
import type { PdfDocumentLoader, PdfDocumentSource, PdfPageSource } from "../types";

interface PdfSourceViewerProps {
  documentUrl: string;
  activeCitations: SourceCitation[];
  zoom: number;
  loadDocument?: PdfDocumentLoader;
  onUseTextFallback?: () => void;
}

interface ResolvedCitation {
  citation: SourceCitation;
  pageNumber: number;
  regions: SourceRegion[];
}

interface PdfPageViewProps {
  page: PdfPageSource;
  zoom: number;
  active: boolean;
  resolvedCitations: ResolvedCitation[];
  pageRef: (element: HTMLElement | null) => void;
  highlightRef: (key: string, element: HTMLElement | null) => void;
  onRenderError: (error: Error) => void;
}

function percentage(value: number): string {
  return `${Number((value * 100).toFixed(4))}%`;
}

function PdfPageView({
  page,
  zoom,
  active,
  resolvedCitations,
  pageRef,
  highlightRef,
  onRenderError,
}: Readonly<PdfPageViewProps>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    page.render(canvas, zoom).catch((error: unknown) => {
      if (!cancelled) {
        onRenderError(error instanceof Error ? error : new Error(String(error)));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [onRenderError, page, zoom]);

  const pageStyle: CSSProperties = {
    width: `${zoom * 100}%`,
    aspectRatio: `${page.width} / ${page.height}`,
  };

  return (
    <section
      ref={pageRef}
      data-testid={`pdf-page-${page.pageNumber}`}
      data-source-page-active={active ? "true" : "false"}
      data-zoom={String(zoom)}
      aria-label={`PDF 第 ${page.pageNumber} 页`}
      className={`relative mx-auto rounded-sm bg-white transition-shadow ${
        active
          ? "ring-2 ring-amber-400 shadow-[0_0_22px_rgba(251,191,36,0.55)]"
          : "shadow-sm ring-1 ring-black/10"
      }`}
      style={pageStyle}
    >
      <canvas ref={canvasRef} className="block h-auto w-full rounded-sm" />
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-sm">
        {resolvedCitations.flatMap(({ citation, regions }) =>
          regions.map((region, regionIndex) => {
            const key = `${citation.id}-${regionIndex}`;
            return (
              <mark
                key={key}
                ref={(element) => highlightRef(key, element)}
                data-testid={`source-highlight-${key}`}
                data-source-highlight="true"
                aria-label={`来源原文：${citation.sourceText}`}
                className="absolute rounded-sm bg-yellow-300/45 ring-1 ring-yellow-500/60 mix-blend-multiply"
                style={{
                  left: percentage(region.x),
                  top: percentage(region.y),
                  width: percentage(region.width),
                  height: percentage(region.height),
                }}
              />
            );
          }),
        )}
      </div>
      <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-2 py-1 text-[11px] font-medium text-white">
        第 {page.pageNumber} 页
      </span>
    </section>
  );
}

function citationPageNumber(citation: SourceCitation): number | null {
  return citation.locator?.surfaceNumber ?? citation.page;
}

function resolveCitations(
  pages: PdfPageSource[],
  activeCitations: SourceCitation[],
): ResolvedCitation[] {
  const pagesByNumber = new Map(pages.map((page) => [page.pageNumber, page]));
  return activeCitations.flatMap((citation) => {
    const pageNumber = citationPageNumber(citation);
    if (pageNumber === null || !pagesByNumber.has(pageNumber)) return [];
    const page = pagesByNumber.get(pageNumber)!;
    const locatorRegions = citation.locator?.kind === "regions"
      ? citation.locator.regions ?? []
      : [];
    const regions = locatorRegions.length > 0
      ? locatorRegions
      : resolvePdfTextRegions(citation.sourceText, page.textRuns, citation.startChar);
    return [{ citation, pageNumber, regions }];
  });
}

function PdfSourceViewer({
  documentUrl,
  activeCitations,
  zoom,
  loadDocument = loadPdfDocument,
  onUseTextFallback,
}: Readonly<PdfSourceViewerProps>) {
  const [pages, setPages] = useState<PdfPageSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const documentRef = useRef<PdfDocumentSource | null>(null);
  const pageElements = useRef(new Map<number, HTMLElement>());
  const highlightElements = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPages([]);
    loadDocument(documentUrl)
      .then(async (documentSource) => {
        if (cancelled) {
          documentSource.destroy();
          return;
        }
        documentRef.current = documentSource;
        const loadedPages = await Promise.all(
          Array.from({ length: documentSource.numPages }, (_, index) =>
            documentSource.getPage(index + 1),
          ),
        );
        if (!cancelled) setPages(loadedPages);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : String(loadError));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      documentRef.current?.destroy();
      documentRef.current = null;
    };
  }, [documentUrl, loadDocument]);

  const resolvedCitations = useMemo(
    () => resolveCitations(pages, activeCitations),
    [activeCitations, pages],
  );
  const resolvedByPage = useMemo(() => {
    const result = new Map<number, ResolvedCitation[]>();
    resolvedCitations.forEach((resolved) => {
      result.set(resolved.pageNumber, [
        ...(result.get(resolved.pageNumber) ?? []),
        resolved,
      ]);
    });
    return result;
  }, [resolvedCitations]);
  const activeKey = activeCitations
    .map((citation) => `${citation.id}:${citationPageNumber(citation) ?? "none"}`)
    .join("|");

  useEffect(() => {
    if (loading || resolvedCitations.length === 0) return;
    const first = resolvedCitations[0];
    const highlight = first.regions.length > 0
      ? highlightElements.current.get(`${first.citation.id}-0`)
      : null;
    const target = highlight ?? pageElements.current.get(first.pageNumber);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeKey, loading, resolvedCitations]);

  const handleRenderError = useCallback((renderError: Error) => {
    setError(renderError.message);
  }, []);

  if (loading) {
    return <div className="flex h-full items-center justify-center text-sm text-neutral-500">正在加载完整 PDF…</div>;
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm font-medium text-neutral-700">无法加载原始 PDF</p>
        <p className="text-xs text-neutral-500">{error}</p>
        {onUseTextFallback && (
          <button
            type="button"
            onClick={onUseTextFallback}
            className="rounded-md border border-black/10 bg-white px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
          >
            查看纯文本来源
          </button>
        )}
      </div>
    );
  }

  const unresolved = resolvedCitations.find((citation) => citation.regions.length === 0);
  const activePages = new Set(resolvedCitations.map((citation) => citation.pageNumber));

  return (
    <div className="flex h-full flex-col">
      {unresolved && (
        <p role="status" className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          未能精确定位原文，已定位到第 {unresolved.pageNumber} 页
        </p>
      )}
      <div aria-label="完整 PDF 文档" className="flex-1 overflow-auto bg-neutral-200/70 p-3">
        <div className="space-y-4 overflow-visible">
          {pages.map((page) => (
            <PdfPageView
              key={page.pageNumber}
              page={page}
              zoom={zoom}
              active={activePages.has(page.pageNumber)}
              resolvedCitations={resolvedByPage.get(page.pageNumber) ?? []}
              pageRef={(element) => {
                if (element) pageElements.current.set(page.pageNumber, element);
                else pageElements.current.delete(page.pageNumber);
              }}
              highlightRef={(key, element) => {
                if (element) highlightElements.current.set(key, element);
                else highlightElements.current.delete(key);
              }}
              onRenderError={handleRenderError}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export default PdfSourceViewer;
