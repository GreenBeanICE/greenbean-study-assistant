import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SourcePanel from "./SourcePanel";
import type { SourceCitation, SourcePage } from "../../../../types/section";

const { getSourceDocumentDescriptor, resolveSourceLocators } = vi.hoisted(() => ({
  getSourceDocumentDescriptor: vi.fn(),
  resolveSourceLocators: vi.fn(),
}));

vi.mock("../../../source/api/sourceApi", () => ({
  getSourceDocumentDescriptor,
  resolveSourceLocators,
}));

vi.mock("../../../source/components/PdfSourceViewer", () => ({
  default: ({
    documentUrl,
    activeCitations,
  }: {
    documentUrl: string;
    activeCitations: SourceCitation[];
  }) => (
    <div>
      完整 PDF Viewer：{documentUrl}
      <span>
        {activeCitations
          .map((citation) => `${citation.id}:${citation.locator?.kind ?? "unresolved"}`)
          .join(",")}
      </span>
    </div>
  ),
}));

vi.mock("framer-motion", () => ({
  motion: new Proxy(
    {},
    {
      get:
        (_target, tag: string) =>
        ({ children, ...props }: { children: React.ReactNode }) =>
          React.createElement(tag, props, children),
    },
  ),
  AnimatePresence: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

const sourcePages: SourcePage[] = [
  {
    page: 1,
    documentUnitId: "unit-1",
    text: "人工智能技术取得了飞速发展，深刻改变了教育资料的学习方式。",
  },
  {
    page: 2,
    documentUnitId: "unit-2",
    text: "在教育领域，AI 技术的应用尤为引人注目。",
  },
];

const citations: SourceCitation[] = [
  {
    id: "c1",
    page: 1,
    documentUnitId: "unit-1",
    chunkId: "chunk-1",
    sourceText: "人工智能技术取得了飞速发展",
    startChar: 0,
    endChar: 14,
  },
  {
    id: "c2",
    page: 2,
    documentUnitId: "unit-2",
    chunkId: "chunk-2",
    sourceText: "AI 技术的应用尤为引人注目",
    startChar: 6,
    endChar: 21,
  },
];

describe("SourcePanel", () => {
  beforeEach(() => {
    getSourceDocumentDescriptor.mockReset();
    resolveSourceLocators.mockReset();
  });

  it("展示文字版 PDF 源文件并高亮多个来源", () => {
    render(<SourcePanel sourcePages={sourcePages} activeCitations={citations} />);

    expect(screen.getByText("文字版 PDF 来源")).toBeDefined();
    expect(screen.getByText("第 1 页")).toBeDefined();
    expect(screen.getByText("第 2 页")).toBeDefined();
    expect(screen.getByText(/人工智能技术取得了飞速发展/)).toBeDefined();
    expect(screen.getByText(/AI 技术的应用尤为引人注目/)).toBeDefined();

    const highlights = document.querySelectorAll("[data-source-highlight='true']");
    expect(highlights.length).toBe(2);
  });

  it("没有来源时显示空状态", () => {
    render(<SourcePanel sourcePages={[]} activeCitations={[]} />);

    expect(screen.getByText("选择解析文本后右键显示来源")).toBeDefined();
  });

  it("支持缩放原文内容并重置比例", () => {
    render(<SourcePanel sourcePages={sourcePages} activeCitations={citations} />);

    const sourceText = screen.getByTestId("source-page-text-unit-1");

    expect(screen.getByText("100%")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "放大原文" }));
    expect(screen.getByText("110%")).toBeDefined();
    expect(sourceText.style.fontSize).toBe("15.4px");

    fireEvent.click(screen.getByRole("button", { name: "缩小原文" }));
    expect(screen.getByText("100%")).toBeDefined();
    expect(sourceText.style.fontSize).toBe("14px");

    fireEvent.click(screen.getByRole("button", { name: "放大原文" }));
    fireEvent.click(screen.getByRole("button", { name: "重置原文缩放" }));
    expect(screen.getByText("100%")).toBeDefined();
    expect(sourceText.style.fontSize).toBe("14px");
  });

  it("来源描述可用时切换到完整 PDF Viewer", async () => {
    getSourceDocumentDescriptor.mockResolvedValueOnce({
      documentId: "document-1",
      fileType: "pdf",
      renderKind: "pdf",
      contentUrl: "/api/documents/document-1/content",
      surfaceCount: 3,
      version: "hash-1",
    });
    resolveSourceLocators.mockResolvedValueOnce(citations);

    render(
      <SourcePanel
        documentId="document-1"
        sourcePages={sourcePages}
        activeCitations={citations}
      />,
    );

    expect(await screen.findByText("PDF 原文")).toBeDefined();
    expect(screen.getByText("完整 PDF Viewer：/api/documents/document-1/content")).toBeDefined();
  });

  it("PDF 来源可用时解析后端 locator 并交给 Viewer", async () => {
    getSourceDocumentDescriptor.mockResolvedValueOnce({
      documentId: "document-1",
      fileType: "pdf",
      renderKind: "pdf",
      contentUrl: "/api/documents/document-1/content",
      surfaceCount: 2,
      version: "hash-1",
    });
    resolveSourceLocators.mockResolvedValueOnce([
      {
        ...citations[0],
        page: 1,
        startChar: 4,
        endChar: 18,
        locator: {
          surfaceNumber: 1,
          kind: "regions",
          regions: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.04 }],
        },
      },
    ]);

    render(
      <SourcePanel
        documentId="document-1"
        sourcePages={sourcePages}
        activeCitations={[citations[0]]}
      />,
    );

    expect(await screen.findByText("c1:regions")).toBeDefined();
    expect(resolveSourceLocators).toHaveBeenCalledWith("document-1", [citations[0]]);
  });

  it("locator 请求失败时保留 Viewer 的现有文字层回退", async () => {
    getSourceDocumentDescriptor.mockResolvedValueOnce({
      documentId: "document-1",
      fileType: "pdf",
      renderKind: "pdf",
      contentUrl: "/api/documents/document-1/content",
      surfaceCount: 2,
      version: "hash-1",
    });
    resolveSourceLocators.mockRejectedValueOnce(new Error("locator unavailable"));

    render(
      <SourcePanel
        documentId="document-1"
        sourcePages={sourcePages}
        activeCitations={[citations[0]]}
      />,
    );

    expect(await screen.findByText("c1:unresolved")).toBeDefined();
    await waitFor(() => expect(resolveSourceLocators).toHaveBeenCalledTimes(1));
  });
});
