// 前端文件文本提取 — PDF/TXT/MD 前端解析
import type { ContentBlock, SectionNode } from "../types/section";

export async function extractFileText(file: File): Promise<string> {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  switch (ext) {
    case "pdf":
      return extractPDFText(file);
    case "txt":
    case "md":
    case "text":
      return file.text();
    case "docx":
    case "pptx":
      return `[${file.name}] 暂不支持前端解析`;
    default:
      return file.text().catch(() => `[${file.name}] 读取失败`);
  }
}

async function extractPDFText(file: File): Promise<string> {
  try {
    const pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
      import.meta.url
    ).href;

    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    const pages: string[] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      pages.push(tc.items.map((item: any) => item.str || "").join(" "));
    }

    return pages.join("\n\n");
  } catch {
    return file.text().catch(() => `[${file.name}] PDF 解析失败`);
  }
}