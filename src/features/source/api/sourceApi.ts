import { apiUrl } from "../../../lib/apiBase";
import { apiFetch, createApiError } from "../../../lib/apiError";
import type { SourceCitation } from "../../../types/section";
import type { SourceDocumentDescriptor, SourceRenderKind } from "../types";

interface SourceViewApiResponse {
  code: number;
  data: {
    document_id: string;
    file_type: string;
    render_kind: SourceRenderKind;
    content_url: string;
    surface_count: number | null;
    version: string | null;
  };
}

interface ResolvedCitationApiResponse {
  code: number;
  data: {
    citations: Array<{
      id: string;
      page: number | null;
      document_unit_id: string;
      chunk_id?: string | null;
      source_text: string;
      start_char: number;
      end_char: number;
      locator: {
        surface_number: number;
        kind: "surface" | "regions";
        regions?: Array<{
          x: number;
          y: number;
          width: number;
          height: number;
        }>;
      };
    }>;
  };
}

export async function getSourceDocumentDescriptor(
  documentId: string,
): Promise<SourceDocumentDescriptor> {
  const response = await apiFetch(
    apiUrl(`/api/documents/${encodeURIComponent(documentId)}/source-view`),
  );
  if (!response.ok) {
    throw await createApiError(response);
  }
  const payload = (await response.json()) as SourceViewApiResponse;
  return {
    documentId: payload.data.document_id,
    fileType: payload.data.file_type,
    renderKind: payload.data.render_kind,
    contentUrl: apiUrl(payload.data.content_url),
    surfaceCount: payload.data.surface_count,
    version: payload.data.version,
  };
}

export async function resolveSourceLocators(
  documentId: string,
  citations: SourceCitation[],
): Promise<SourceCitation[]> {
  const response = await apiFetch(
    apiUrl(`/api/documents/${encodeURIComponent(documentId)}/source-locators/resolve`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        citations: citations.map((citation) => ({
          id: citation.id,
          document_unit_id: citation.documentUnitId,
          chunk_id: citation.chunkId,
          source_text: citation.sourceText,
          start_char: citation.startChar,
          end_char: citation.endChar,
        })),
      }),
    },
  );
  if (!response.ok) {
    throw await createApiError(response);
  }
  const payload = (await response.json()) as ResolvedCitationApiResponse;
  const citationsById = new Map(citations.map((citation) => [citation.id, citation]));
  return payload.data.citations.map((citation) => {
    const original = citationsById.get(citation.id);
    return {
      ...(original ?? {
        id: citation.id,
        documentUnitId: citation.document_unit_id,
        sourceText: citation.source_text,
      }),
      page: citation.page,
      documentUnitId: citation.document_unit_id,
      chunkId: citation.chunk_id ?? original?.chunkId ?? null,
      sourceText: citation.source_text,
      startChar: citation.start_char,
      endChar: citation.end_char,
      locator: {
        surfaceNumber: citation.locator.surface_number,
        kind: citation.locator.kind,
        regions: citation.locator.regions?.map((region) => ({ ...region })) ?? [],
      },
    };
  });
}
