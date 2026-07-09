import { apiPost, apiGet } from "../../../lib/apiClient";

export async function generateSections(documentId: string, documentContext: string) {
  return apiPost("/sections/generate", { document_id: documentId, document_context: documentContext });
}

export async function analyzeSection(documentId: string, sectionId: string, sectionTitle: string, sectionContext: string) {
  return apiPost("/sections/analyze-section", {
    document_id: documentId, section_id: sectionId,
    section_title: sectionTitle, section_context: sectionContext,
  });
}