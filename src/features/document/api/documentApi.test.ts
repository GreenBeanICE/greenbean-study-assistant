import { afterEach, describe, expect, it, vi } from "vitest";
import {
  confirmOutlineCandidate,
  deleteDocument,
  listDocumentSections,
  listDocuments,
  regenerateDocumentOutline,
  uploadDocument,
} from "./documentApi";

describe("documentApi", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uploads a PDF through the real backend endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          document_id: "doc-1",
          filename: "cours.pdf",
          page_count: 2,
          status: "parsed",
          page_index: { document_id: "doc-1", page_count: 2, pages: [] },
          outline_candidates: [
            { id: "pdf_outline", source: "pdf_outline", status: "unavailable", sections: [] },
            { id: "llm_outline", source: "llm_outline", status: "available", sections: [] },
          ],
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await uploadDocument(
      new File(["pdf"], "cours.pdf", { type: "application/pdf" }),
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/api/documents/upload",
      expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
    );
    expect(result.documentId).toBe("doc-1");
    expect(result.outlineCandidates).toHaveLength(2);
  });

  it("上传连接断开时返回中文网络原因", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    await expect(uploadDocument(
      new File(["pdf"], "cours.pdf", { type: "application/pdf" }),
    )).rejects.toMatchObject({
      type: "network",
      message: "无法连接到服务，请检查网络连接或确认后端服务已启动",
    });
  });

  it("上传遇到 HTTP 500 时返回中文服务端原因", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 500 })));

    await expect(uploadDocument(
      new File(["pdf"], "cours.pdf", { type: "application/pdf" }),
    )).rejects.toMatchObject({
      status: 500,
      message: "服务内部发生错误，请稍后重试",
    });
  });

  it("confirms an outline candidate and maps formal sections", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          sections: [
            {
              id: "sec-1",
              title: "Introduction",
              level: 1,
              order_index: 0,
              parent_section_id: null,
            },
          ],
          section_unit_links_status: "database_links",
          chunk_status: "created",
          embedding_status: "unavailable",
        },
      }),
    }));

    const result = await confirmOutlineCandidate("doc-1", {
      id: "pdf_outline",
      source: "pdf_outline",
      status: "available",
      sections: [],
    });

    expect(result.sections[0]).toMatchObject({
      id: "sec-1",
      title: "Introduction",
      index: "1",
    });
    expect(result.sectionUnitLinksStatus).toBe("database_links");
  });

  it("lists persisted documents through the backend endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          documents: [
            {
              id: "doc-1",
              filename: "persisted-course.pdf",
              title: "persisted-course",
              file_type: "pdf",
              file_path: "data/uploads/doc-1-persisted-course.pdf",
              page_count: 33,
              status: "parsed",
            },
          ],
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await listDocuments();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/api/documents",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result).toEqual([
      {
        id: "doc-1",
        filename: "persisted-course.pdf",
        title: "persisted-course",
        fileType: "pdf",
        filePath: "data/uploads/doc-1-persisted-course.pdf",
        pageCount: 33,
        status: "parsed",
      },
    ]);
  });

  it("loads persisted formal sections for a document", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          sections: [
            {
              id: "sec-1",
              title: "已保存章节",
              level: 1,
              order_index: 0,
              parent_section_id: null,
            },
          ],
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await listDocumentSections("doc-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/api/documents/doc-1/sections",
      expect.objectContaining({ method: "GET" }),
    );
    expect(result[0]).toMatchObject({
      id: "sec-1",
      title: "已保存章节",
      index: "1",
    });
  });

  it("deletes a persisted document through the backend endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: { deleted: true },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await deleteDocument("doc-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/api/documents/doc-1",
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(result.deleted).toBe(true);
  });

  it("regenerates the AI outline and maps the replacement sections", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          replaced: true,
          sections: [
            {
              id: "sec-new",
              title: "重新生成章节",
              level: 1,
              order_index: 0,
              parent_section_id: null,
            },
          ],
          section_unit_links_status: "database_links",
          chunk_status: "created",
          embedding_status: "unavailable",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await regenerateDocumentOutline("doc-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/api/documents/doc-1/outline/regenerate",
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.replaced).toBe(true);
    expect(result.sections[0]).toMatchObject({
      id: "sec-new",
      title: "重新生成章节",
      index: "1",
    });
  });
});
