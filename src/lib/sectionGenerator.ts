// 前端章节生成 — 基于文本内容自动识别目录树
import type { SectionNode, ContentBlock, ContentLine } from "../types/section";

function uid(prefix: string): string {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return `${prefix}_${array[0].toString(36).slice(0, 7)}`;
}

interface HeadingMatch {
  index: string;
  title: string;
  level: number;
  lineNumber: number;
  raw: string;
}

// 章节标题匹配模式（中文/西文/数字/罗马）
const CHAPTER_PATTERNS = [
  // "第1章 xxx"
  /^(?:第\s*(\d+|[一二三四五六七八九十]+)\s*[章节篇讲])\s*[:：]?\s*(.+)/,
  // "1. xxx" / "1.1 xxx"
  /^(\d+(?:\.\d+)*)\s*[.、．\s]\s*(.+)/,
  // "一、引言"
  /^([一二三四五六七八九十百]+)[、.．\s]\s*(.+)/,
  // "（一）引言"
  /^[（(]([一二三四五六七八九十百]+)[）)]\s*(.+)/,
  // "(1) xxx"
  /^[（(](\d+)[）)]\s*(.+)/,
  // "Chapter 1:" / "Chapitre 1."
  /^(?:Chapter|Chapitre|Section|Partie)\s+(\d+)\s*[:.．\s]\s*(.+)/i,
  // "I. xxx" 罗马数字
  /^([IVXLCDM]+)\s*[.．、]\s*(.+)/,
  // "1.1. Introduction"
  /^(\d+(?:\.\d+)*)\s*[.．]\s*(.+)/i,
  // 纯数字 "1."
  /^(\d+)\s*[.．]\s*(.+)/,
  // Markdown "# xxx"
  /^(#{1,6})\s+(.+)/,
];

function tryMatchHeading(line: string, lineIndex: number): HeadingMatch | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  for (const pattern of CHAPTER_PATTERNS) {
    const m = trimmed.match(pattern);
    if (m) {
      if (pattern.source.startsWith("\\^#{1,6}")) {
        return { index: "", title: m[2], level: m[1].length, lineNumber: lineIndex, raw: trimmed };
      }
      if (pattern.source.startsWith("\\^(?:第")) {
        const num = /^\d+$/.test(m[1]) ? parseInt(m[1]) : cnToNum(m[1]);
        return { index: `${num}`, title: m[2], level: 1, lineNumber: lineIndex, raw: trimmed };
      }
      if (/^[一二三四五六七八九十百]+$/.test(m[1])) {
        return { index: `${cnToNum(m[1])}`, title: m[2], level: m[1].length <= 2 ? 1 : 2, lineNumber: lineIndex, raw: trimmed };
      }
      if (/^[IVXLCDM]+$/.test(m[1]) && m[1].length <= 5) {
        return { index: m[1], title: m[2], level: 1, lineNumber: lineIndex, raw: trimmed };
      }
      const parts = m[1].split(".");
      return { index: m[1], title: m[2], level: parts.length, lineNumber: lineIndex, raw: trimmed };
    }
  }

  // 全大写短行判为标题
  if (trimmed.length >= 3 && trimmed.length <= 100 && trimmed === trimmed.toUpperCase() &&
      /[A-Z]{3,}/.test(trimmed) && !trimmed.endsWith(".") && !trimmed.endsWith(":")) {
    return { index: "", title: trimmed, level: 2, lineNumber: lineIndex, raw: trimmed };
  }

  return null;
}

// 中文数字 → 阿拉伯数字
function cnToNum(cn: string): number {
  const map: Record<string, number> = {
    "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
    "六": 6, "七": 7, "八": 8, "九": 9, "十": 10, "百": 100,
  };
  let result = 0, temp = 0;
  for (const ch of cn) {
    if (ch === "十") { temp = temp === 0 ? 10 : temp * 10; result += temp; temp = 0; }
    else if (ch === "百") { temp = temp === 0 ? 100 : temp * 100; result += temp; temp = 0; }
    else { temp = map[ch] || 0; }
  }
  return result + temp || 1;
}

// 文本 → 章节树 + 内容块
export function generateSectionsFromText(
  text: string, fileName: string
): { sections: SectionNode[]; contentBlocks: ContentBlock[] } {
  const lines = text.split("\n");
  const headings: HeadingMatch[] = [];

  for (let i = 0; i < lines.length; i++) {
    const h = tryMatchHeading(lines[i], i);
    if (h) headings.push(h);
  }

  // 无标题则自动分段
  if (headings.length === 0) return generateFallbackSections(lines, fileName);

  // 构建树
  const rootNodes: SectionNode[] = [];
  const nodeStack: { node: SectionNode; level: number }[] = [];

  for (const h of headings) {
    const node: SectionNode = { id: uid("sec"), title: h.title, index: h.index || String(rootNodes.length + 1), expanded: true, children: [] };
    while (nodeStack.length > 0 && nodeStack[nodeStack.length - 1].level >= h.level) nodeStack.pop();
    if (nodeStack.length === 0) { rootNodes.push(node); nodeStack.push({ node, level: h.level }); }
    else { nodeStack[nodeStack.length - 1].node.children!.push(node); nodeStack.push({ node, level: h.level }); }
  }

  return { sections: rootNodes, contentBlocks: generateContentBlocks(headings, lines, rootNodes, fileName) };
}

// 无标题时自动分段
function generateFallbackSections(lines: string[], fileName: string): { sections: SectionNode[]; contentBlocks: ContentBlock[] } {
  const CHUNK_SIZE = 20;
  const sections: SectionNode[] = [];
  const contentBlocks: ContentBlock[] = [];

  const paragraphs: string[][] = [];
  let cur: string[] = [];
  for (const line of lines) {
    if (line.trim() === "" && cur.length > 0) { paragraphs.push(cur); cur = []; }
    else if (line.trim() !== "") cur.push(line);
  }
  if (cur.length > 0) paragraphs.push(cur);

  const n = Math.max(1, Math.ceil(paragraphs.length / CHUNK_SIZE));
  for (let i = 0; i < n; i++) {
    const secId = uid("sec");
    const title = `第${i + 1}部分`;
    sections.push({ id: secId, title, index: String(i + 1), expanded: true });
    const chunk = paragraphs.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    const linesList: ContentLine[] = chunk.flatMap((para, pi) =>
      para.map((line, li) => ({ id: uid("l"), text: line, type: (pi === 0 && li === 0 ? "heading" : "paragraph") as any, level: pi === 0 && li === 0 ? 2 : undefined }))
    );
    contentBlocks.push({ id: `block-${secId}`, sectionId: secId, title, contentType: "text", lines: linesList.length > 0 ? linesList : [{ id: uid("l"), text: `[${fileName}] ${title}`, type: "paragraph" }] });
  }

  return { sections, contentBlocks };
}

// 为叶子章节生成内容块
function generateContentBlocks(headings: HeadingMatch[], lines: string[], sections: SectionNode[], fileName: string): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  const leaves: { id: string; title: string; start: number; end: number }[] = [];

  function collect(node: SectionNode, parentTitle?: string) {
    if (!node.children || node.children.length === 0) {
      const h = headings.find(h => h.title === node.title && (!node.index || h.index === node.index));
      const idx = headings.indexOf(h!);
      leaves.push({ id: node.id, title: parentTitle ? `${parentTitle} - ${node.title}` : node.title, start: Math.max(0, (h ? h.lineNumber : 1) - 1), end: idx >= 0 && idx < headings.length - 1 ? headings[idx + 1].lineNumber - 1 : lines.length - 1 });
    } else {
      for (const child of node.children) collect(child, parentTitle ? `${parentTitle} - ${node.title}` : node.title);
    }
  }
  for (const sec of sections) collect(sec);

  for (const leaf of leaves) {
    const contentLines: ContentLine[] = [];
    for (let i = leaf.start; i <= leaf.end && i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      contentLines.push({ id: uid("l"), text: lines[i].trim(), type: headings.some(h => h.lineNumber === i + 1) ? "heading" : "paragraph", level: headings.some(h => h.lineNumber === i + 1) ? 2 : undefined });
    }
    blocks.push({ id: `block-${leaf.id}`, sectionId: leaf.id, title: leaf.title, contentType: "text", lines: contentLines.length > 0 ? contentLines : [{ id: uid("l"), text: `[${fileName}] ${leaf.title}`, type: "paragraph" }] });
  }

  return blocks;
}

// 章节摘要（无 AI 时兜底）
export function generateSectionSummary(title: string, content: string): string {
  const lines = content.split("\n").filter(l => l.trim());
  const wc = lines.reduce((s, l) => s + l.split(/\s+/).length, 0);
  return `## ${title} 解析\n\n` + lines.slice(0, 5).map(l => `> ${l}`).join("\n") + `\n\n**概要**：${lines.length} 行，约 ${wc} 词。\n\n---\n*客户端自动生成，配置 AI 后可获得更准确分析*`;
}