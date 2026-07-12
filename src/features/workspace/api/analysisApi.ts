import type { ContentBlock, SourceCitation, SourcePage } from "../../../types/section";
import { apiUrl } from "../../../lib/apiBase";
import { apiFetch, createApiError } from "../../../lib/apiError";

interface ApiSourceCitation {
  id: string;
  page: number | null;
  document_unit_id: string;
  chunk_id?: string | null;
  source_text: string;
  start_char: number;
  end_char: number;
  locator?: {
    surface_number: number;
    kind: "surface" | "regions";
    regions?: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
  } | null;
}

interface ApiAnalysisSentence {
  id: string;
  text: string;
  citations: ApiSourceCitation[];
}

interface ApiSourcePage {
  page: number | null;
  document_unit_id: string;
  text: string;
}

interface ApiSectionAnalysisOutput {
  section_id: string;
  section_title: string;
  status: "draft" | "completed";
  sentences: ApiAnalysisSentence[];
  source_pages: ApiSourcePage[];
}

interface ApiAnalysisResponse {
  code: number;
  message: string;
  data: {
    section_id: string;
    content_json: ApiSectionAnalysisOutput;
  };
}

interface ApiSavedSectionAnalysesResponse {
  code: number;
  message: string;
  data: {
    analyses: ApiAnalysisResponse["data"][];
  };
}

export interface SectionAnalysisViewModel {
  contentBlock: ContentBlock;
  sourcePages: SourcePage[];
}

export async function analyzeSection(sectionId: string): Promise<SectionAnalysisViewModel> {
  const response = await apiFetch(apiUrl(`/api/analysis/sections/${encodeURIComponent(sectionId)}`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      language: "zh",
      prompt_version: "section-analysis-v1",
    }),
  });
  if (!response.ok) {
    throw await createApiError(response);
  }
  const payload = (await response.json()) as ApiAnalysisResponse;
  return mapSectionAnalysis(payload.data.content_json);
}

export async function listSavedSectionAnalyses(
  documentId: string,
  language = "zh",
): Promise<SectionAnalysisViewModel[]> {
  const query = new URLSearchParams({ language });
  const response = await apiFetch(
    `${apiUrl(`/api/analysis/documents/${encodeURIComponent(documentId)}/sections`)}?${query}`,
    { method: "GET" },
  );
  if (!response.ok) {
    throw await createApiError(response);
  }
  const payload = (await response.json()) as ApiSavedSectionAnalysesResponse;
  return payload.data.analyses.map((analysis) => mapSectionAnalysis(analysis.content_json));
}

function mapSectionAnalysis(output: ApiSectionAnalysisOutput): SectionAnalysisViewModel {
  return {
    contentBlock: {
      id: `block-${output.section_id}`,
      sectionId: output.section_id,
      title: output.section_title,
      contentType: "text",
      lines: output.sentences.map((sentence) => ({
        id: sentence.id,
        text: sentence.text,
        type: "paragraph",
        citations: sentence.citations.map(mapCitation),
      })),
    },
    sourcePages: output.source_pages.map(mapSourcePage),
  };
}

function mapCitation(citation: ApiSourceCitation): SourceCitation {
  return {
    id: citation.id,
    page: citation.page,
    documentUnitId: citation.document_unit_id,
    chunkId: citation.chunk_id ?? null,
    sourceText: citation.source_text,
    startChar: citation.start_char,
    endChar: citation.end_char,
    locator: citation.locator
      ? {
          surfaceNumber: citation.locator.surface_number,
          kind: citation.locator.kind,
          regions: citation.locator.regions?.map((region) => ({ ...region })),
        }
      : undefined,
  };
}

function mapSourcePage(page: ApiSourcePage): SourcePage {
  return {
    page: page.page,
    documentUnitId: page.document_unit_id,
    text: page.text,
  };
}
