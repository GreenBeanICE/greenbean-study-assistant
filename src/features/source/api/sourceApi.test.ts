import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceCitation } from "../../../types/section";
import { getSourceDocumentDescriptor, resolveSourceLocators } from "./sourceApi";

const citation: SourceCitation = {
  id: "citation-1",
  page: 99,
  documentUnitId: "unit-1",
  chunkId: "chunk-1",
  sourceText: "Verified source",
  startChar: 0,
  endChar: 4,
};

describe("resolveSourceLocators", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("发送旧 citation 并映射后端修正后的通用 locator", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          citations: [
            {
              id: "citation-1",
              page: 1,
              document_unit_id: "unit-1",
              chunk_id: "chunk-1",
              source_text: "Verified source",
              start_char: 12,
              end_char: 27,
              locator: {
                surface_number: 1,
                kind: "regions",
                regions: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.04 }],
              },
            },
          ],
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const resolved = await resolveSourceLocators("document-1", [citation]);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/api/documents/document-1/source-locators/resolve",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          citations: [
            {
              id: "citation-1",
              document_unit_id: "unit-1",
              chunk_id: "chunk-1",
              source_text: "Verified source",
              start_char: 0,
              end_char: 4,
            },
          ],
        }),
      },
    );
    expect(resolved[0]).toEqual({
      ...citation,
      page: 1,
      startChar: 12,
      endChar: 27,
      locator: {
        surfaceNumber: 1,
        kind: "regions",
        regions: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.04 }],
      },
    });
  });

  it("来源文档请求失败时返回中文服务端原因", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 500 })));

    await expect(getSourceDocumentDescriptor("document-1")).rejects.toMatchObject({
      status: 500,
      message: "服务内部发生错误，请稍后重试",
    });
  });
});
