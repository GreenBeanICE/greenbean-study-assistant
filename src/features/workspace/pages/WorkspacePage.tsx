import { useReducer, useCallback, useEffect, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import SectionTree from "../components/left/SectionTree";
import FileManager from "../components/left/FileManager";
import type { FileItem } from "../components/left/FileManager";
import DocumentViewer from "../components/center/DocumentViewer";
import ChatPanel from "../components/right/ChatPanel";
import ResizableHandle from "../components/shared/ResizableHandle";
import ProviderConfigDialog from "../components/shared/ProviderConfigDialog";
import type { WorkspaceState, WorkspaceAction, WorkspacePageProps, TextFormatAction } from "../type";
import type { SectionNode, ContentBlock, ContentLine, FootnoteReference } from "../../../types/section";
import type { ChatMessage } from "../../../types/chat";
import { apiPost, apiGet } from "../../../lib/apiClient";
import { extractFileText } from "../../../lib/fileParser";
import { generateSectionsFromText, generateSectionSummary } from "../../../lib/sectionGenerator";

const initialFootnotes: FootnoteReference[] = [];

function toSectionNode(n: any): SectionNode {
  return {
    id: n.id,
    title: n.title,
    index: String(n.order_index + 1),
    expanded: true,
    children: (n.children || []).map(toSectionNode),
  };
}

function flattenSectionIds(nodes: SectionNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: SectionNode[]) => {
    for (const n of list) {
      if (n.children && n.children.length > 0) {
        walk(n.children);
      } else {
        ids.push(n.id);
      }
    }
  };
  walk(nodes);
  return ids;
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  switch (action.type) {
    case "SELECT_SECTION": return { ...state, selectedSectionId: action.sectionId };
    case "TOGGLE_SECTION_EXPAND": {
      const toggleExpand = (nodes: SectionNode[]): SectionNode[] => nodes.map((n) => {
        if (n.id === action.sectionId) return { ...n, expanded: !(n.expanded ?? true) };
        if (n.children) return { ...n, children: toggleExpand(n.children) };
        return n;
      });
      return { ...state, sections: toggleExpand(state.sections) };
    }
    case "TOGGLE_HIGHLIGHT":
      return { ...state, contentBlocks: state.contentBlocks.map((b) => b.id !== action.blockId || !b.lines ? b : { ...b, lines: b.lines.map((l) => (l.id === action.lineId ? { ...l, highlighted: !l.highlighted } : l)) }) };
    case "UPDATE_LINE_TEXT":
      return { ...state, contentBlocks: state.contentBlocks.map((b) => b.id !== action.blockId || !b.lines ? b : { ...b, lines: b.lines.map((l) => (l.id === action.lineId ? { ...l, text: action.text } : l)) }) };
    case "FORMAT_LINE":
      return { ...state, contentBlocks: state.contentBlocks.map((b) => {
        if (b.id !== action.blockId || !b.lines) return b;
        return { ...b, lines: b.lines.map((l) => {
          if (l.id !== action.lineId) return l;
          const f = action.format;
          if (f === "bold") return { ...l, bold: !l.bold };
          if (f === "italic") return { ...l, italic: !l.italic };
          if (f === "underline") return { ...l, underline: !l.underline };
          if (f === "strikethrough") return { ...l, strikethrough: !l.strikethrough };
          if (f === "highlight") return { ...l, highlighted: !l.highlighted };
          if (f === "align-left") return { ...l, align: l.align === "left" ? undefined : "left" };
          if (f === "align-center") return { ...l, align: l.align === "center" ? undefined : "center" };
          if (f === "align-right") return { ...l, align: l.align === "right" ? undefined : "right" };
          return l;
        }) };
      })};
    case "SET_LANG_DATA": return { ...state, sections: action.sections, contentBlocks: action.contentBlocks };
    case "TOGGLE_FOOTNOTE": return { ...state, expandedFootnoteId: state.expandedFootnoteId === action.footnoteId ? null : action.footnoteId };
    case "SET_SELECTION": return { ...state, currentSelection: action.selection };
    case "SHOW_SELECTION_MENU": return { ...state, showSelectionMenu: action.show, selectionMenuPos: action.pos ?? null };
    case "QUOTE_SELECTION": return { ...state, quotedText: state.currentSelection?.text ?? null, showSelectionMenu: false, currentSelection: null, selectionMenuPos: null };
    case "CLEAR_QUOTE": return { ...state, quotedText: null };
    case "SET_CHAT_INPUT": return { ...state, chatInput: action.text };
    case "SEND_CHAT_MESSAGE": {
      const userMsg: ChatMessage = { id: `msg-${Date.now()}`, role: "user", content: state.quotedText ? `[引用] ${state.quotedText}\n\n${state.chatInput}` : state.chatInput, createdAt: new Date().toISOString() };
      const assistantMsg: ChatMessage = { id: `msg-${Date.now() + 1}`, role: "assistant", content: state.quotedText ? `针对你引用的内容「${state.quotedText.substring(0, 30)}...」回答如下：\n\n这是结合上下文的模拟回复。` : `这是对「${state.chatInput}」的模拟回复。`, createdAt: new Date().toISOString() };
      return { ...state, chatMessages: [...state.chatMessages, userMsg, assistantMsg], chatInput: "", quotedText: null, tokenUsage: state.tokenUsage + 150 };
    }
    case "SET_LOADING": return { ...state, loading: action.loading };
    case "SET_TOKEN_USAGE": return { ...state, tokenUsage: action.usage };
    case "TOGGLE_LEFT_PANEL": return { ...state, leftCollapsed: !state.leftCollapsed };
    case "TOGGLE_RIGHT_PANEL": return { ...state, rightCollapsed: !state.rightCollapsed, rightPanelWidth: state.rightCollapsed ? state.rightPanelWidth || 302 : 0 };
    case "SET_LEFT_WIDTH": return { ...state, leftPanelWidth: Math.max(160, Math.min(302, action.width)) };
    case "SET_RIGHT_WIDTH": {
      const w = Math.min(340, Math.max(189, action.width));
      return { ...state, rightPanelWidth: w, rightCollapsed: false };
    }
    case "SET_DOC_TITLE": return { ...state, documentTitle: action.title };
    case "SET_SECTIONS": return { ...state, sections: action.sections };
    case "SET_CONTENT_BLOCKS": return { ...state, contentBlocks: action.blocks };
    default: return state;
  }
}

function WorkspacePage(_props: WorkspacePageProps) {
  const rightDragRef = useRef(false);
  const rightWidthRef = useRef(302);
  const rightDragClientXRef = useRef(0);

  const [leftMode, setLeftMode] = useState<"files" | "sections" | null>("files");
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>("");
  const [showProviderDialog, setShowProviderDialog] = useState(false);
  const [providerActive, setProviderActive] = useState(false);
  // 外部维护的文件列表（避免面板切换导致丢失）
  const [fileList, setFileList] = useState<FileItem[]>([]);

  const [state, dispatch] = useReducer(workspaceReducer, {
    sections: [], selectedSectionId: null, contentBlocks: [],
    chatMessages: [], chatInput: "", loading: false, footnotes: initialFootnotes,
    expandedFootnoteId: null, currentSelection: null, showSelectionMenu: false,
    selectionMenuPos: null, quotedText: null, tokenUsage: 0,
    leftCollapsed: false, rightCollapsed: false,
    leftPanelWidth: 256, rightPanelWidth: 302, documentTitle: "",
  });

  /* ---------- 缓存 ---------- */
  const fileCache = useRef<Map<string, { sections: SectionNode[]; contentBlocks: ContentBlock[]; fileName: string; text: string }>>(new Map());

  rightWidthRef.current = state.rightPanelWidth;

  const d = useCallback((s: string) => dispatch({ type: "SELECT_SECTION", sectionId: s } as any), []);
  const togg = useCallback((s: string) => dispatch({ type: "TOGGLE_SECTION_EXPAND", sectionId: s } as any), []);
  const th = useCallback((b: string, l: string) => dispatch({ type: "TOGGLE_HIGHLIGHT", blockId: b, lineId: l } as any), []);
  const ut = useCallback((b: string, l: string, t: string) => dispatch({ type: "UPDATE_LINE_TEXT", blockId: b, lineId: l, text: t } as any), []);
  const fmt = useCallback((b: string, l: string, f: any) => dispatch({ type: "FORMAT_LINE", blockId: b, lineId: l, format: f } as any), []);
  const tf = useCallback((id: string) => dispatch({ type: "TOGGLE_FOOTNOTE", footnoteId: id } as any), []);
  const sel = useCallback((s: any) => dispatch({ type: "SET_SELECTION", selection: s } as any), []);
  const sm = useCallback((show: boolean, pos?: { x: number; y: number }) => dispatch({ type: "SHOW_SELECTION_MENU", show, pos } as any), []);
  const qs = useCallback(() => dispatch({ type: "QUOTE_SELECTION" } as any), []);
  const ci = useCallback((t: string) => dispatch({ type: "SET_CHAT_INPUT", text: t } as any), []);
  const cq = useCallback(() => dispatch({ type: "CLEAR_QUOTE" } as any), []);
  const send = useCallback(() => { if ((state.chatInput.trim() || state.quotedText) && !state.loading) dispatch({ type: "SEND_CHAT_MESSAGE", message: {} as ChatMessage } as any); }, [state.chatInput, state.quotedText, state.loading]);
  const setLeftW = useCallback((d: number) => dispatch({ type: "SET_LEFT_WIDTH", width: state.leftPanelWidth + d } as any), [state.leftPanelWidth]);
  const setRightW = useCallback((d: number, clientX?: number) => {
    rightDragRef.current = true;
    if (clientX !== undefined) rightDragClientXRef.current = clientX;
    if (state.rightCollapsed) {
      rightWidthRef.current = Math.min(667, Math.max(189, 189 - d));
      dispatch({ type: "SET_RIGHT_WIDTH", width: rightWidthRef.current } as any);
    } else {
      const w = Math.max(0, Math.min(667, rightWidthRef.current - d));
      rightWidthRef.current = w;
      dispatch({ type: "SET_RIGHT_WIDTH", width: w } as any);
    }
  }, [state.rightCollapsed]);
  const toggleLeftPanel = useCallback((mode: "files" | "sections") => {
    setLeftMode((prev) => (prev === mode ? null : mode));
    if (state.leftCollapsed) dispatch({ type: "TOGGLE_LEFT_PANEL" } as any);
  }, [state.leftCollapsed]);
  const toggleRightPanel = useCallback(() => dispatch({ type: "TOGGLE_RIGHT_PANEL" } as any), []);

  useEffect(() => {
    const handleMouseUp = () => {
      if (rightDragRef.current) {
        rightDragRef.current = false;
        const winW = window.innerWidth;
        const cx = rightDragClientXRef.current;
        if ((!state.rightCollapsed && state.rightPanelWidth > 0 && state.rightPanelWidth < 189) || (state.rightPanelWidth <= 189 && cx > 0 && winW - cx < 50))
          dispatch({ type: "TOGGLE_RIGHT_PANEL" } as any);
      }
    };
    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [state.rightCollapsed, state.rightPanelWidth]);

  useEffect(() => {
    const handleResize = () => {
      if (state.rightCollapsed) return;
      if (window.innerWidth < 40 + (state.leftCollapsed ? 0 : state.leftPanelWidth) + 189 + 200)
        dispatch({ type: "TOGGLE_RIGHT_PANEL" } as any);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [state.rightCollapsed, state.leftCollapsed, state.leftPanelWidth]);

  // 检查后端状态
  useEffect(() => {
    const checkBackend = async () => {
      try {
        const r: any = await apiGet("/provider/status");
        if (r?.active) setProviderActive(true);
      } catch {}
    };
    checkBackend();
    const timer = setInterval(checkBackend, 10000);
    return () => clearInterval(timer);
  }, []);

  const handleProviderConfigured = useCallback(() => { setProviderActive(true); setShowProviderDialog(false); }, []);

  // ═══════════════════════════════════════════════
  // 上传 → 优先 AI Agent，失败则前端解析
  // ═══════════════════════════════════════════════

  const handleFileUpload = useCallback(async (file: File, fileId: string, fileName: string) => {
    dispatch({ type: "SET_DOC_TITLE", title: fileName } as any);
    dispatch({ type: "SELECT_SECTION", sectionId: "" } as any);

    // 同时更新外部文件列表（确保面板切回去时能看到新文件）
    setFileList((prev) => {
      const exists = prev.some((f) => f.id === fileId);
      if (exists) return prev;
      const ext = (file.name.split(".").pop() || "").toUpperCase();
      return [
        {
          id: fileId,
          name: file.name,
          type: (ext as any) || "PDF",
          category: "",
          size: `${(file.size / 1024 / 1024).toFixed(1)} MB`,
          date: new Date().toISOString().split("T")[0],
          status: "parsed" as const,
        },
        ...prev,
      ];
    });

    let text = "";

    // 先尝试后端上传解析
    try {
      const fd = new FormData();
      fd.append("file", file);
      const uploadResult: any = await apiPost("/documents/upload", fd);
      const units = uploadResult?.document_units || [];
      text = units.map((u: any) => u.text_content || "").filter(Boolean).join("\n\n");
    } catch {}

    // 后端不可用时用前端解析
    if (!text) {
      try {
        text = await extractFileText(file);
      } catch (e) {
        console.error("文件解析失败:", e);
        return;
      }
    }

    // 尝试 AI Agent 生成章节
    let usedAI = false;
    try {
      const status: any = await apiGet("/provider/status").catch(() => null);
      if (status?.active) {
        const truncated = text.length > 80000 ? text.slice(0, 80000) : text;
        const result: any = await apiPost("/sections/generate", {
          document_id: fileId,
          document_context: truncated,
        });
        const sectionsData = result?.data?.sections || result?.sections || [];
        if (sectionsData.length > 0) {
          const aiSections = sectionsData.map(toSectionNode);
          const leafIds = flattenSectionIds(aiSections);
          const blocks: ContentBlock[] = leafIds.map((sid) => ({
            id: `ai-ph-${sid}`, sectionId: sid, title: "", contentType: "text" as const,
            lines: [{ id: `ai-${sid}`, text: "点击查看 AI 解析详情", type: "paragraph" as const }],
          }));
          fileCache.current.set(fileId, { sections: aiSections, contentBlocks: blocks, fileName, text });
          dispatch({ type: "SET_SECTIONS", sections: aiSections } as any);
          dispatch({ type: "SET_CONTENT_BLOCKS", blocks } as any);
          usedAI = true;
        }
      }
    } catch {}

    if (!usedAI) {
      const parsed = generateSectionsFromText(text, fileName);
      fileCache.current.set(fileId, { sections: parsed.sections, contentBlocks: parsed.contentBlocks, fileName, text });
      dispatch({ type: "SET_SECTIONS", sections: parsed.sections } as any);
      dispatch({ type: "SET_CONTENT_BLOCKS", blocks: parsed.contentBlocks } as any);
    }
  }, []);

  // ─── 点击文件 ───
  const handleFileSelect = useCallback((fileId: string, fileName: string) => {
    setSelectedFileId(fileId);
    setSelectedFileName(fileName);
    setLeftMode("sections");
    dispatch({ type: "SELECT_SECTION", sectionId: "" } as any);
    const cached = fileCache.current.get(fileId);
    if (cached) {
      dispatch({ type: "SET_SECTIONS", sections: cached.sections } as any);
      dispatch({ type: "SET_CONTENT_BLOCKS", blocks: cached.contentBlocks } as any);
      dispatch({ type: "SET_DOC_TITLE", title: cached.fileName } as any);
    } else {
      dispatch({ type: "SET_SECTIONS", sections: [] } as any);
      dispatch({ type: "SET_CONTENT_BLOCKS", blocks: [] } as any);
    }
  }, []);

  const handleBackToFiles = useCallback(() => { setLeftMode("files"); setSelectedFileId(null); }, []);

  // ─── 点击章节 → 优先 AI 解析，否则显示内容 ───
  const handleSectionSelect = useCallback(async (id: string) => {
    if (!id) return;
    d(id);

    const cached = fileCache.current.get(selectedFileId || "");
    if (!cached) return;

    const findTitle = (nodes: SectionNode[]): string | null => {
      for (const n of nodes) {
        if (n.id === id) return n.title;
        if (n.children) { const f = findTitle(n.children); if (f) return f; }
      }
      return null;
    };
    const title = findTitle(cached.sections) || "";
    const content = cached.text || "";

    try {
      const status: any = await apiGet("/provider/status").catch(() => null);
      if (status?.active) {
        const truncated = (content || cached.contentBlocks.filter(b => b.sectionId === id).flatMap(b => (b.lines || []).map(l => l.text)).join("\n")).slice(0, 50000);
        const result: any = await apiPost("/sections/analyze-section", {
          document_id: selectedFileId || "doc", section_id: id, section_title: title,
          section_context: truncated || `章节: ${title}`,
        });
        if (result?.content_markdown) {
          dispatch({ type: "SET_CONTENT_BLOCKS", blocks: [{ id: `ai-${id}`, sectionId: id, title: `AI 解析：${title}`, contentType: "text" as const, lines: [{ id: `ai-${id}`, text: result.content_markdown, type: "paragraph" as const }] }] } as any);
          return;
        }
      }
    } catch {}

    // AI 不可用 → 显示本地内容
    const summaryText = generateSectionSummary(title || id, content);
    const sectionBlocks = cached.contentBlocks.filter(b => b.sectionId === id);
    dispatch({ type: "SET_CONTENT_BLOCKS", blocks: sectionBlocks.length > 0 ? sectionBlocks : [{ id: `s-${id}`, sectionId: id, title: title || id, contentType: "text" as const, lines: [{ id: `sl-${id}`, text: summaryText, type: "paragraph" as const }] }] } as any);
  }, [d, selectedFileId]);

  const showLeftPanel = leftMode !== null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }} className="h-screen bg-[#f5f5f7] text-neutral-800 flex flex-col">
      <div className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex">
          <div className="w-12 flex-shrink-0 bg-white/70 border-r border-black/5 flex flex-col items-center py-3 gap-3">
            <button onClick={() => toggleLeftPanel("files")} className={`cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center transition-all ${leftMode === "files" ? "bg-black/10 text-neutral-700" : "text-neutral-400 hover:bg-black/10"}`} title="文件管理">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>
            </button>
            {selectedFileId && <button onClick={() => toggleLeftPanel("sections")} className={`cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center transition-all ${leftMode === "sections" ? "bg-black/10 text-neutral-700" : "text-neutral-400 hover:bg-black/10"}`} title="章节导航">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
            </button>}
            <button onClick={() => setShowProviderDialog(true)} className={`cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center transition-all ${providerActive ? "bg-green-100 text-green-600" : "text-neutral-400 hover:bg-black/10"}`} title={providerActive ? "AI 已配置" : "配置 AI"}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
            </button>
          </div>

          <motion.aside animate={{ width: !showLeftPanel ? 0 : state.leftPanelWidth, opacity: !showLeftPanel ? 0 : 1 }} transition={{ duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }} className="flex-shrink-0 bg-white/70 border-r border-black/5 backdrop-blur-xl overflow-hidden">
            {showLeftPanel && <div style={{ width: state.leftPanelWidth }} className="h-full relative overflow-hidden">
              <AnimatePresence mode="wait">
                {leftMode === "files" && <motion.div key="files-panel" initial={{ x: -state.leftPanelWidth }} animate={{ x: 0 }} exit={{ x: -state.leftPanelWidth }} transition={{ duration: 0.35, ease: [0.25, 0.1, 0.25, 1] }} className="absolute inset-0 bg-white/70">
                  <FileManager files={fileList} onFileSelectWithName={handleFileSelect} onFileUpload={handleFileUpload}
                    onFileMove={(fileId, toCategory) => setFileList((prev) => prev.map((f) => f.id === fileId ? { ...f, category: toCategory } : f))}
                    onFileDelete={(fileId) => setFileList((prev) => prev.filter((f) => f.id !== fileId))} />
                </motion.div>}
                {leftMode === "sections" && selectedFileId && <motion.div key="sections-panel" initial={{ x: state.leftPanelWidth }} animate={{ x: 0 }} exit={{ x: state.leftPanelWidth }} transition={{ duration: 0.35, ease: [0.25, 0.1, 0.25, 1] }} className="absolute inset-0 bg-white/70">
                  <SectionTree sections={state.sections} selectedSectionId={state.selectedSectionId} onSelect={handleSectionSelect} onToggle={togg} onBack={handleBackToFiles} title={selectedFileName} />
                </motion.div>}
              </AnimatePresence>
            </div>}
          </motion.aside>
        </div>

        {showLeftPanel && <ResizableHandle onResize={setLeftW} position="left" />}

        <main className="flex-1 min-w-0 min-h-0">
          <DocumentViewer contentBlocks={state.contentBlocks} selectedSectionId={state.selectedSectionId}
            footnotes={state.footnotes} expandedFootnoteId={state.expandedFootnoteId}
            currentSelection={state.currentSelection} showSelectionMenu={state.showSelectionMenu} selectionMenuPos={state.selectionMenuPos}
            onToggleHighlight={th} onUpdateLineText={ut} onFormatLine={fmt}
            onToggleFootnote={tf} onSelectText={sel} onShowSelectionMenu={sm} onQuoteSelection={qs} />
        </main>
      </div>

      {showProviderDialog && <ProviderConfigDialog onConfigured={handleProviderConfigured} onClose={() => setShowProviderDialog(false)} />}
    </motion.div>
  );
}

export default WorkspacePage;