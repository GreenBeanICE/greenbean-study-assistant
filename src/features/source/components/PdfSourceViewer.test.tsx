import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import PdfSourceViewer from "./PdfSourceViewer";

const scrollIntoView = vi.fn();

Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value: scrollIntoView,
});

const pages = {
  1: {
    pageNumber: 1,
    width: 600,
    height: 800,
    render: vi.fn(async () => undefined),
    textRuns: [
      { text: "Artificial ", region: { x: 0.1, y: 0.2, width: 0.18, height: 0.04 } },
      { text: "intelligence", region: { x: 0.28, y: 0.2, width: 0.2, height: 0.04 } },
    ],
  },
  2: {
    pageNumber: 2,
    width: 600,
    height: 800,
    render: vi.fn(async () => undefined),
    textRuns: [
      { text: "Supervised learning", region: { x: 0.12, y: 0.35, width: 0.4, height: 0.04 } },
    ],
  },
  3: {
    pageNumber: 3,
    width: 600,
    height: 800,
    render: vi.fn(async () => undefined),
    textRuns: [
      { text: "Course evaluation", region: { x: 0.15, y: 0.55, width: 0.3, height: 0.04 } },
    ],
  },
};

function createDocumentLoader() {
  const getPage = vi.fn(async (pageNumber: number) => {
    const page = pages[pageNumber as keyof typeof pages];
    if (!page) throw new Error(`Unknown page: ${pageNumber}`);
    return page;
  });
  const destroy = vi.fn();
  const loadDocument = vi.fn(async () => ({ numPages: 3, getPage, destroy }));
  return { loadDocument, getPage, destroy };
}

function citation(
  id: string,
  page: number,
  sourceText: string,
  locator?: {
    surfaceNumber: number;
    kind: "surface" | "regions";
    regions?: Array<{ x: number; y: number; width: number; height: number }>;
  },
) {
  return {
    id,
    page,
    documentUnitId: `unit-${page}`,
    chunkId: null,
    sourceText,
    startChar: 0,
    endChar: sourceText.length,
    locator,
  };
}

describe("PdfSourceViewer", () => {
  beforeEach(() => {
    scrollIntoView.mockClear();
  });

  it("连续渲染完整 PDF，并定位和高亮当前原文", async () => {
    const { loadDocument, getPage } = createDocumentLoader();

    render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-1", 1, "Artificial intelligence")]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );

    expect(await screen.findByTestId("pdf-page-1")).toBeDefined();
    expect(await screen.findByTestId("pdf-page-2")).toBeDefined();
    expect(await screen.findByTestId("pdf-page-3")).toBeDefined();
    expect(getPage).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("pdf-page-1").dataset.sourcePageActive).toBe("true");
    expect(document.querySelectorAll("[data-source-highlight='true']")).toHaveLength(2);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it("切换引用时复用完整页面列表，并滚动到新的高亮区域", async () => {
    const { loadDocument } = createDocumentLoader();
    const view = render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-1", 1, "Artificial intelligence")]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );
    await screen.findByTestId("pdf-page-3");
    scrollIntoView.mockClear();

    view.rerender(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-2", 2, "Supervised learning")]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(loadDocument).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("pdf-page-1").dataset.sourcePageActive).toBe("false");
    expect(screen.getByTestId("pdf-page-2").dataset.sourcePageActive).toBe("true");
    expect(document.querySelectorAll("[data-source-highlight='true']")).toHaveLength(1);
  });

  it("同一页切换原文时滚动到新的高亮区域而不重新加载 PDF", async () => {
    const { loadDocument } = createDocumentLoader();
    const view = render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-1", 1, "Artificial intelligence")]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );
    await screen.findByTestId("pdf-page-3");
    scrollIntoView.mockClear();

    view.rerender(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-1b", 1, "intelligence")]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(loadDocument).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("source-highlight-citation-1b-0")).toBeDefined();
    expect(screen.queryByTestId("source-highlight-citation-1-0")).toBeNull();
  });

  it("同时高亮一句分析内容的多个来源，并默认定位第一个来源", async () => {
    const { loadDocument } = createDocumentLoader();

    render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[
          citation("citation-1", 1, "Artificial intelligence"),
          citation("citation-3", 3, "Course evaluation"),
        ]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );

    await screen.findByTestId("pdf-page-3");
    expect(screen.getByTestId("pdf-page-1").dataset.sourcePageActive).toBe("true");
    expect(screen.getByTestId("pdf-page-3").dataset.sourcePageActive).toBe("true");
    expect(document.querySelectorAll("[data-source-highlight='true']")).toHaveLength(3);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
  });

  it("缩放后继续使用归一化坐标保持原文高亮对齐", async () => {
    const { loadDocument } = createDocumentLoader();
    const activeCitation = citation("citation-2", 2, "Supervised learning", {
      surfaceNumber: 2,
      kind: "regions",
      regions: [{ x: 0.12, y: 0.35, width: 0.4, height: 0.04 }],
    });
    const view = render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[activeCitation]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );
    const highlight = await screen.findByTestId("source-highlight-citation-2-0");
    expect(highlight.style.left).toBe("12%");
    expect(highlight.style.top).toBe("35%");

    view.rerender(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[activeCitation]}
        zoom={1.2}
        loadDocument={loadDocument}
      />,
    );

    expect(screen.getByTestId("pdf-page-2").dataset.zoom).toBe("1.2");
    expect(screen.getByTestId("source-highlight-citation-2-0").style.left).toBe("12%");
    expect(screen.getByTestId("source-highlight-citation-2-0").style.top).toBe("35%");
  });

  it("无法精确匹配原文时降级为页级定位", async () => {
    const { loadDocument } = createDocumentLoader();

    render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-missing", 2, "Text not present in this PDF")]}
        zoom={1}
        loadDocument={loadDocument}
      />,
    );

    expect(await screen.findByText("未能精确定位原文，已定位到第 2 页")).toBeDefined();
    expect(screen.getByTestId("pdf-page-2").dataset.sourcePageActive).toBe("true");
    expect(document.querySelectorAll("[data-source-highlight='true']")).toHaveLength(0);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });

  it("PDF 加载失败时允许用户切换到纯文本来源", async () => {
    const onUseTextFallback = vi.fn();
    const loadDocument = vi.fn(async () => {
      throw new Error("broken pdf");
    });

    render(
      <PdfSourceViewer
        documentUrl="/api/documents/document-1/content"
        activeCitations={[citation("citation-1", 1, "Artificial intelligence")]}
        zoom={1}
        loadDocument={loadDocument}
        onUseTextFallback={onUseTextFallback}
      />,
    );

    expect(await screen.findByText("无法加载原始 PDF")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "查看纯文本来源" }));
    expect(onUseTextFallback).toHaveBeenCalledTimes(1);
  });
});
