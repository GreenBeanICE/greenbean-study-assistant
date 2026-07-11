import { useState, type ReactNode } from "react";
import type { SourceCitation, SourcePage } from "../../../../types/section";

interface SourcePanelProps {
  sourcePages: SourcePage[];
  activeCitations: SourceCitation[];
}

const BASE_SOURCE_FONT_SIZE = 14;
const MIN_SOURCE_ZOOM = 0.8;
const MAX_SOURCE_ZOOM = 1.6;
const SOURCE_ZOOM_STEP = 0.1;

function clampZoom(value: number): number {
  return Math.min(MAX_SOURCE_ZOOM, Math.max(MIN_SOURCE_ZOOM, Number(value.toFixed(1))));
}

function renderHighlightedPageText(page: SourcePage, citations: SourceCitation[]) {
  const pageCitations = citations
    .filter((citation) => citation.documentUnitId === page.documentUnitId)
    .sort((a, b) => a.startChar - b.startChar);

  if (pageCitations.length === 0) {
    return <span>{page.text}</span>;
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  pageCitations.forEach((citation) => {
    const start = Math.max(0, Math.min(citation.startChar, page.text.length));
    const end = Math.max(start, Math.min(citation.endChar, page.text.length));
    if (start > cursor) {
      parts.push(<span key={`${citation.id}-before`}>{page.text.slice(cursor, start)}</span>);
    }
    parts.push(
      <mark
        key={citation.id}
        data-source-highlight="true"
        className="rounded bg-yellow-200/80 px-0.5 text-neutral-900"
      >
        {page.text.slice(start, end) || citation.sourceText}
      </mark>,
    );
    cursor = end;
  });
  if (cursor < page.text.length) {
    parts.push(<span key="tail">{page.text.slice(cursor)}</span>);
  }
  return parts;
}

function SourcePanel({ sourcePages, activeCitations }: SourcePanelProps) {
  const [zoom, setZoom] = useState(1);
  const fontSize = Number((BASE_SOURCE_FONT_SIZE * zoom).toFixed(1));
  const zoomLabel = `${Math.round(zoom * 100)}%`;

  if (sourcePages.length === 0 || activeCitations.length === 0) {
    return (
      <div className="flex h-full flex-col bg-white/70">
        <div className="border-b border-black/5 px-4 py-3">
          <h2 className="text-sm font-semibold text-neutral-700">文字版 PDF 来源</h2>
        </div>
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <p className="text-sm text-neutral-500">选择解析文本后右键显示来源</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-white/70">
      <div className="border-b border-black/5 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-neutral-700">文字版 PDF 来源</h2>
            <p className="mt-1 text-xs text-neutral-500">
              已高亮 {activeCitations.length} 处来源
            </p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="缩小原文"
              title="缩小原文"
              onClick={() => setZoom((current) => clampZoom(current - SOURCE_ZOOM_STEP))}
              className="flex h-7 w-7 items-center justify-center rounded-md text-neutral-500 transition hover:bg-black/10 hover:text-neutral-800"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="重置原文缩放"
              title="重置原文缩放"
              onClick={() => setZoom(1)}
              className="h-7 min-w-10 rounded-md px-2 text-xs font-medium text-neutral-600 transition hover:bg-black/10 hover:text-neutral-800"
            >
              {zoomLabel}
            </button>
            <button
              type="button"
              aria-label="放大原文"
              title="放大原文"
              onClick={() => setZoom((current) => clampZoom(current + SOURCE_ZOOM_STEP))}
              className="flex h-7 w-7 items-center justify-center rounded-md text-neutral-500 transition hover:bg-black/10 hover:text-neutral-800"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </button>
          </div>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="space-y-4">
          {sourcePages.map((page) => (
            <section key={page.documentUnitId} className="rounded-lg border border-black/10 bg-white p-3">
              <h3 className="mb-2 text-xs font-semibold text-neutral-500">
                第 {page.page ?? "未知"} 页
              </h3>
              <p
                data-testid={`source-page-text-${page.documentUnitId}`}
                className="whitespace-pre-wrap leading-7 text-neutral-700"
                style={{ fontSize: `${fontSize}px` }}
              >
                {renderHighlightedPageText(page, activeCitations)}
              </p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export default SourcePanel;
