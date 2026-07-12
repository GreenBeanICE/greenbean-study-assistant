import { useReducer, useCallback, useEffect, useMemo, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import SectionTree from "../components/left/SectionTree";
import FileManager from "../components/left/FileManager";
import DocumentViewer from "../components/center/DocumentViewer";
import ChatPanel from "../components/right/ChatPanel";
import SourcePanel from "../components/right/SourcePanel";
import ResizableHandle from "../components/shared/ResizableHandle";
import { analyzeSection, listSavedSectionAnalyses } from "../api/analysisApi";
import {
  confirmOutlineCandidate,
  deleteDocument,
  listDocumentSections,
  listDocuments,
  regenerateDocumentOutline,
  uploadDocument,
  type OutlineCandidate,
  type PersistedDocument,
  type UploadedDocument,
} from "../../document/api/documentApi";
import type { WorkspaceState, WorkspaceAction, WorkspacePageProps, TextFormatAction } from "../type";
import type { SectionAnalysisStatus, SectionNode, ContentBlock, ContentLine, FootnoteReference, SourceCitation, SourcePage } from "../../../types/section";
import type { ChatMessage } from "../../../types/chat";
import type { FileItem, FileType, Folder } from "../components/left/FileManager";
import { ApiError, normalizeApiError } from "../../../lib/apiError";
import { useToast } from "../../../components/toast/ToastProvider";

type WorkspacePageInitialDataProps = WorkspacePageProps & {
  initialFiles?: FileItem[];
  initialFolders?: Folder[];
  initialSections?: SectionNode[];
  initialContentBlocks?: ContentBlock[];
  initialFootnotes?: FootnoteReference[];
  initialSourcePages?: SourcePage[];
  initialDocumentTitle?: string;
};

const DEFAULT_RIGHT_PANEL_WIDTH = 302;
const DOCUMENT_RESTORE_MAX_ATTEMPTS = 40;
const DOCUMENT_RESTORE_RETRY_DELAY_MS = 250;

function mergeSourcePages(...groups: SourcePage[][]): SourcePage[] {
  const pagesByUnit = new Map<string, SourcePage>();
  groups.flat().forEach((page) => pagesByUnit.set(page.documentUnitId, page));
  return [...pagesByUnit.values()];
}

function waitForDocumentRestoreRetry(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, DOCUMENT_RESTORE_RETRY_DELAY_MS));
}

async function listDocumentsWithStartupRetry(
  isCancelled: () => boolean,
): Promise<PersistedDocument[]> {
  for (let attempt = 1; attempt <= DOCUMENT_RESTORE_MAX_ATTEMPTS; attempt += 1) {
    if (isCancelled()) return [];
    try {
      return await listDocuments();
    } catch (error) {
      if (isCancelled()) return [];
      const shouldRetry = error instanceof ApiError
        && error.type === "network"
        && attempt < DOCUMENT_RESTORE_MAX_ATTEMPTS;
      if (!shouldRetry) throw error;
      await waitForDocumentRestoreRetry();
    }
  }
  return [];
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
      return { ...state, contentBlocks: state.contentBlocks.map((b) => b.id !== action.blockId || !b.lines ? b : { ...b, lines: b.lines.map((l: ContentLine) => l.id === action.lineId ? { ...l, highlighted: !l.highlighted } : l) }) };
    case "UPDATE_LINE_TEXT":
      return { ...state, contentBlocks: state.contentBlocks.map((b) => b.id !== action.blockId || !b.lines ? b : { ...b, lines: b.lines.map((l: ContentLine) => l.id === action.lineId ? { ...l, text: action.text } : l) }) };
    case "FORMAT_LINE":
      return { ...state, contentBlocks: state.contentBlocks.map((b) => {
        if (b.id !== action.blockId || !b.lines) return b;
        return { ...b, lines: b.lines.map((l: ContentLine) => {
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
        }) as ContentLine[] };
      })};
    case "SET_LANG_DATA": return { ...state, sections: action.sections, contentBlocks: action.contentBlocks };
    case "TOGGLE_FOOTNOTE": return { ...state, expandedFootnoteId: state.expandedFootnoteId === action.footnoteId ? null : action.footnoteId };
    case "SET_SELECTION": return { ...state, currentSelection: action.selection };
    case "SHOW_SELECTION_MENU": return { ...state, showSelectionMenu: action.show, selectionMenuPos: action.pos ?? null };
    case "QUOTE_SELECTION": return { ...state, quotedText: state.currentSelection?.text ?? null, showSelectionMenu: false, currentSelection: null, selectionMenuPos: null };
    case "CLEAR_QUOTE": return { ...state, quotedText: null };
    case "SHOW_SOURCES":
      return {
        ...state,
        rightPanelMode: "sources",
        rightCollapsed: false,
        rightPanelWidth: state.rightPanelWidth || DEFAULT_RIGHT_PANEL_WIDTH,
        activeSourceCitations: action.citations,
        showSelectionMenu: false,
        currentSelection: null,
        selectionMenuPos: null,
      };
    case "SHOW_CHAT":
      return {
        ...state,
        rightPanelMode: "chat",
        rightCollapsed: false,
        rightPanelWidth: state.rightPanelWidth || DEFAULT_RIGHT_PANEL_WIDTH,
      };
    case "CLEAR_DOCUMENT":
      return {
        ...state,
        sections: [],
        selectedSectionId: null,
        contentBlocks: [],
        footnotes: [],
        expandedFootnoteId: null,
        currentSelection: null,
        showSelectionMenu: false,
        selectionMenuPos: null,
        quotedText: null,
        sourcePages: [],
        activeSourceCitations: [],
        documentTitle: "",
        analysisError: null,
        sectionAnalysisStatuses: {},
      };
    case "RESTORE_DOCUMENT":
      return {
        ...state,
        sections: action.sections,
        selectedSectionId: null,
        contentBlocks: action.contentBlocks,
        sourcePages: action.sourcePages,
        activeSourceCitations: [],
        analysisError: null,
        sectionAnalysisStatuses: action.contentBlocks.reduce<Record<string, SectionAnalysisStatus>>(
          (statuses, block) => ({ ...statuses, [block.sectionId]: "parsed" }),
          {},
        ),
      };
    case "SET_SECTIONS": return { ...state, sections: action.sections, selectedSectionId: null, sectionAnalysisStatuses: {} };
    case "SET_SECTION_ANALYSIS":
      return {
        ...state,
        analysisError: null,
        sectionAnalysisStatuses: {
          ...state.sectionAnalysisStatuses,
          [action.sectionId]: "parsed",
        },
        contentBlocks: [
          ...state.contentBlocks.filter((block) => block.sectionId !== action.sectionId),
          action.contentBlock,
        ],
        sourcePages: mergeSourcePages(state.sourcePages, action.sourcePages),
      };
    case "SET_ANALYSIS_ERROR": return { ...state, analysisError: action.message };
    case "SET_SECTION_ANALYSIS_STATUS":
      return {
        ...state,
        sectionAnalysisStatuses: {
          ...state.sectionAnalysisStatuses,
          [action.sectionId]: action.status,
        },
      };
    case "SET_CHAT_INPUT": return { ...state, chatInput: action.text };
    case "SEND_CHAT_MESSAGE": {
      const userMsg: ChatMessage = { id: `msg-${Date.now()}`, role: "user", content: state.quotedText ? `[引用] ${state.quotedText}\n\n${state.chatInput}` : state.chatInput, createdAt: new Date().toISOString() };
      const assistantMsg: ChatMessage = { id: `msg-${Date.now() + 1}`, role: "assistant", content: state.quotedText ? `针对你引用的内容「${state.quotedText.substring(0, 30)}...」回答如下：\n\n这是结合上下文的模拟回复。` : `这是对「${state.chatInput}」的模拟回复。`, createdAt: new Date().toISOString() };
      return { ...state, chatMessages: [...state.chatMessages, userMsg, assistantMsg], chatInput: "", quotedText: null, tokenUsage: state.tokenUsage + 150 };
    }
    case "SET_LOADING": return { ...state, loading: action.loading };
    case "SET_TOKEN_USAGE": return { ...state, tokenUsage: action.usage };
    case "TOGGLE_LEFT_PANEL": return { ...state, leftCollapsed: !state.leftCollapsed };
    case "TOGGLE_RIGHT_PANEL": return { ...state, rightCollapsed: !state.rightCollapsed, rightPanelWidth: state.rightCollapsed ? state.rightPanelWidth || DEFAULT_RIGHT_PANEL_WIDTH : 0 };
    case "SET_LEFT_WIDTH": return { ...state, leftPanelWidth: Math.max(160, Math.min(302, action.width)) };
    case "SET_RIGHT_WIDTH": {
      const w = Math.min(340, Math.max(189, action.width));
      return { ...state, rightPanelWidth: w, rightCollapsed: false };
    }
    case "SET_DOC_TITLE": return { ...state, documentTitle: action.title };
    default: return state;
  }
}

function candidateTitle(candidate: OutlineCandidate): string {
  return candidate.source === "pdf_outline" ? "PDF 自带目录候选" : "AI 生成大纲候选";
}

function candidateButtonLabel(candidate: OutlineCandidate): string {
  return `使用 ${candidateTitle(candidate)}`;
}

function OutlineCandidatePanel({
  upload,
  onConfirm,
}: {
  upload: UploadedDocument | null;
  onConfirm: (candidate: OutlineCandidate) => void;
}) {
  if (!upload) return null;
  return (
    <div className="border-b border-black/5 px-3 py-2">
      <div className="mb-2 text-[11px] font-medium text-neutral-500">
        {upload.filename} · {upload.pageCount} 页
      </div>
      <div className="space-y-2">
        {upload.outlineCandidates.map((candidate) => (
          <section key={candidate.id} className="rounded-lg border border-black/10 bg-white/70 p-2">
            <div className="mb-1 flex items-center justify-between gap-2">
              <h3 className="text-[12px] font-semibold text-neutral-700">
                {candidateTitle(candidate)}
              </h3>
              <span className="text-[10px] text-neutral-400">{candidate.status}</span>
            </div>
            {candidate.status === "available" ? (
              <>
                <ul className="mb-2 max-h-20 overflow-y-auto text-[11px] text-neutral-600">
                  {candidate.sections.slice(0, 4).map((section) => (
                    <li key={section.tempId} className="truncate">
                      {section.title}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  aria-label={candidateButtonLabel(candidate)}
                  onClick={() => onConfirm(candidate)}
                  className="h-7 rounded-md bg-neutral-900 px-2 text-[11px] font-medium text-white"
                >
                  使用
                </button>
              </>
            ) : (
              <p className="text-[11px] leading-5 text-neutral-500">{candidate.reason}</p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function fileTypeFromName(filename: string): FileType {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "pdf") return "PDF";
  if (ext === "docx") return "DOC";
  if (ext === "pptx") return "PPT";
  if (["png", "jpg", "jpeg", "webp"].includes(ext ?? "")) return "IMG";
  if (ext === "md") return "MD";
  return "TXT";
}

function buildSectionAnalysisStatuses(
  sections: SectionNode[],
  contentBlocks: ContentBlock[],
  explicitStatuses: Record<string, SectionAnalysisStatus>,
): Record<string, SectionAnalysisStatus> {
  const contentSectionIds = new Set(contentBlocks.map((block) => block.sectionId));
  const statuses: Record<string, SectionAnalysisStatus> = {};
  const visit = (nodes: SectionNode[]) => {
    nodes.forEach((node) => {
      const explicitStatus = explicitStatuses[node.id];
      if (explicitStatus === "parsing") {
        statuses[node.id] = "parsing";
      } else if (explicitStatus === "parsed" || contentSectionIds.has(node.id)) {
        statuses[node.id] = "parsed";
      } else {
        statuses[node.id] = "pending";
      }
      if (node.children) visit(node.children);
    });
  };
  visit(sections);
  return statuses;
}

function fileStatusFromDocumentStatus(status: string): FileItem["status"] {
  if (status === "parsed") return "parsed";
  if (status === "parsing") return "parsing";
  return "pending";
}

function fileItemFromPersistedDocument(document: PersistedDocument): FileItem {
  return {
    id: document.id,
    name: document.filename,
    type: fileTypeFromName(document.filename),
    category: "",
    size: document.pageCount === null ? "" : `${document.pageCount} 页`,
    date: "",
    status: fileStatusFromDocumentStatus(document.status),
  };
}

function WorkspacePage({
  initialFiles,
  initialFolders,
  initialSections = [],
  initialContentBlocks = [],
  initialFootnotes = [],
  initialSourcePages = [],
  initialDocumentTitle = "",
}: WorkspacePageInitialDataProps) {
  const { error: showError } = useToast();
  const rightDragRef = useRef(false);
  const rightWidthRef = useRef(DEFAULT_RIGHT_PANEL_WIDTH);
  const rightDragClientXRef = useRef(0);

  const [leftMode, setLeftMode] = useState<"files" | "sections" | null>("files");
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>("");
  const [latestUpload, setLatestUpload] = useState<UploadedDocument | null>(null);
  const [documentFiles, setDocumentFiles] = useState<FileItem[]>(initialFiles ?? []);
  const [regeneratingOutline, setRegeneratingOutline] = useState(false);

  const [state, dispatch] = useReducer(workspaceReducer, {
    sections: initialSections, selectedSectionId: null, contentBlocks: initialContentBlocks,
    chatMessages: [], chatInput: "", loading: false, footnotes: initialFootnotes,
    expandedFootnoteId: null, currentSelection: null, showSelectionMenu: false,
    selectionMenuPos: null, quotedText: null, rightPanelMode: "chat",
    sourcePages: initialSourcePages, activeSourceCitations: [], tokenUsage: 0,
    leftCollapsed: false, rightCollapsed: false,
    leftPanelWidth: 256, rightPanelWidth: DEFAULT_RIGHT_PANEL_WIDTH, documentTitle: initialDocumentTitle,
    analysisError: null,
    sectionAnalysisStatuses: {},
  });

  rightWidthRef.current = state.rightPanelWidth;

  useEffect(() => {
    if (initialFiles !== undefined) {
      setDocumentFiles(initialFiles);
      return;
    }
    let cancelled = false;
    listDocumentsWithStartupRetry(() => cancelled)
      .then((documents) => {
        if (!cancelled) {
          setDocumentFiles(documents.map(fileItemFromPersistedDocument));
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setDocumentFiles([]);
          showError("文档列表加载失败", normalizeApiError(error).message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialFiles, showError]);

  const d = useCallback((s: string) => dispatch({ type: "SELECT_SECTION", sectionId: s } as any), []);
  const togg = useCallback((s: string) => dispatch({ type: "TOGGLE_SECTION_EXPAND", sectionId: s } as any), []);
  const th = useCallback((b: string, l: string) => dispatch({ type: "TOGGLE_HIGHLIGHT", blockId: b, lineId: l } as any), []);
  const ut = useCallback((b: string, l: string, t: string) => dispatch({ type: "UPDATE_LINE_TEXT", blockId: b, lineId: l, text: t } as any), []);
  const fmt = useCallback((b: string, l: string, f: TextFormatAction) => dispatch({ type: "FORMAT_LINE", blockId: b, lineId: l, format: f } as any), []);
  const tf = useCallback((id: string) => dispatch({ type: "TOGGLE_FOOTNOTE", footnoteId: id } as any), []);
  const sel = useCallback((s: any) => dispatch({ type: "SET_SELECTION", selection: s } as any), []);
  const sm = useCallback((s: boolean, p?: { x: number; y: number }) => dispatch({ type: "SHOW_SELECTION_MENU", show: s, pos: p } as any), []);
  const qs = useCallback(() => dispatch({ type: "QUOTE_SELECTION" } as any), []);
  const showSources = useCallback((citations: SourceCitation[]) => dispatch({ type: "SHOW_SOURCES", citations } as any), []);
  const ci = useCallback((t: string) => dispatch({ type: "SET_CHAT_INPUT", text: t } as any), []);
  const cq = useCallback(() => dispatch({ type: "CLEAR_QUOTE" } as any), []);
  const send = useCallback(() => { if ((state.chatInput.trim() || state.quotedText) && !state.loading) dispatch({ type: "SEND_CHAT_MESSAGE", message: {} as ChatMessage } as any); }, [state.chatInput, state.quotedText, state.loading]);
  const setLeftW = useCallback((d: number) => dispatch({ type: "SET_LEFT_WIDTH", width: state.leftPanelWidth + d } as any), [state.leftPanelWidth]);

  const setRightW = useCallback((d: number, clientX?: number) => {
    rightDragRef.current = true;
    if (clientX !== undefined) {
      rightDragClientXRef.current = clientX;
    }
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
    if (state.leftCollapsed) {
      dispatch({ type: "TOGGLE_LEFT_PANEL" } as any);
    }
  }, [state.leftCollapsed]);

  const toggleRightPanel = useCallback(() => {
    dispatch({ type: "TOGGLE_RIGHT_PANEL" } as any);
  }, []);

  const showChatPanel = useCallback(() => {
    dispatch({ type: "SHOW_CHAT" } as any);
  }, []);

  // Close on mouseup when at minimum width and cursor near window right edge, or when below threshold
  useEffect(() => {
    const handleMouseUp = () => {
      if (rightDragRef.current) {
        rightDragRef.current = false;
        const winW = window.innerWidth;
        const cx = rightDragClientXRef.current;
        // collapse if below threshold, or at minimum width and cursor within 50px of window right edge
        if (
          (!state.rightCollapsed && state.rightPanelWidth > 0 && state.rightPanelWidth < 189) ||
          (state.rightPanelWidth <= 189 && cx > 0 && winW - cx < 50)
        ) {
          dispatch({ type: "TOGGLE_RIGHT_PANEL" } as any);
        }
      }
    };
    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [state.rightCollapsed, state.rightPanelWidth]);

  // Auto-collapse right panel when viewport is too small to show content properly
  useEffect(() => {
    const handleResize = () => {
      if (state.rightCollapsed) return;
      const toolbarWidth = 40; // left icon bar
      const leftMax = state.leftCollapsed ? 0 : state.leftPanelWidth;
      // Minimum viewport needed: toolbar + left panel width + right panel min (189) + main content min (200)
      const minViewportNeeded = toolbarWidth + leftMax + 189 + 200;
      if (window.innerWidth < minViewportNeeded) {
        dispatch({ type: "TOGGLE_RIGHT_PANEL" } as any);
      }
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [state.rightCollapsed, state.leftCollapsed, state.leftPanelWidth]);

  const handleFileSelect = useCallback((fileId: string, fileName: string) => {
    setSelectedFileId(fileId);
    setSelectedFileName(fileName);
    setLeftMode("sections");
    if (latestUpload?.documentId === fileId) return;
    setLatestUpload(null);
    if (initialFiles !== undefined) return;
    Promise.all([
      listDocumentSections(fileId),
      listSavedSectionAnalyses(fileId).catch(() => []),
    ])
      .then(([sections, analyses]) => {
        dispatch({
          type: "RESTORE_DOCUMENT",
          sections,
          contentBlocks: analyses.map((analysis) => analysis.contentBlock),
          sourcePages: mergeSourcePages(...analyses.map((analysis) => analysis.sourcePages)),
        });
      })
      .catch((error: unknown) => {
        dispatch({
          type: "RESTORE_DOCUMENT",
          sections: [],
          contentBlocks: [],
          sourcePages: [],
        });
        showError("文档加载失败", normalizeApiError(error).message);
      });
  }, [initialFiles, latestUpload, showError]);

  const handleUploadFile = useCallback(async (file: File): Promise<FileItem> => {
    const upload = await uploadDocument(file);
    setLatestUpload(upload);
    setSelectedFileId(upload.documentId);
    setSelectedFileName(upload.filename);
    setLeftMode("sections");
    const uploadedFile: FileItem = {
      id: upload.documentId,
      name: upload.filename,
      type: fileTypeFromName(upload.filename),
      category: "",
      size: `${(file.size / 1024 / 1024).toFixed(1)} MB`,
      date: new Date().toISOString().split("T")[0],
      status: "parsed",
    };
    setDocumentFiles((currentFiles) => [
      uploadedFile,
      ...currentFiles.filter((currentFile) => currentFile.id !== uploadedFile.id),
    ]);
    return uploadedFile;
  }, []);

  const handleConfirmCandidate = useCallback((candidate: OutlineCandidate) => {
    if (!latestUpload) return;
    confirmOutlineCandidate(latestUpload.documentId, candidate)
      .then((result) => {
        dispatch({ type: "SET_SECTIONS", sections: result.sections } as any);
        setLatestUpload(null);
      })
      .catch((error: unknown) => {
        showError("大纲确认失败", normalizeApiError(error).message);
      });
  }, [latestUpload, showError]);

  const handleDeleteFile = useCallback(async (fileId: string) => {
    if (initialFiles === undefined) {
      await deleteDocument(fileId);
    }
    setDocumentFiles((currentFiles) => currentFiles.filter((file) => file.id !== fileId));
    if (selectedFileId === fileId) {
      setSelectedFileId(null);
      setSelectedFileName("");
      setLatestUpload(null);
      setLeftMode("files");
      dispatch({ type: "CLEAR_DOCUMENT" });
    }
  }, [initialFiles, selectedFileId]);

  const handleRegenerateOutline = useCallback(() => {
    if (!selectedFileId || regeneratingOutline) return;
    setRegeneratingOutline(true);
    regenerateDocumentOutline(selectedFileId)
      .then((result) => {
        dispatch({ type: "SET_SECTIONS", sections: result.sections } as any);
      })
      .catch((error: unknown) => {
        showError("重新生成大纲失败", normalizeApiError(error).message);
      })
      .finally(() => setRegeneratingOutline(false));
  }, [regeneratingOutline, selectedFileId, showError]);

  const handleBackToFiles = useCallback(() => {
    setLeftMode("files");
  }, []);

  const scrollToSectionBlock = useCallback((id: string) => {
    setTimeout(() => {
      const el = document.getElementById(`block-${id}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 50);
  }, []);

  const requestSectionAnalysis = useCallback((id: string) => {
    dispatch({ type: "SET_SECTION_ANALYSIS_STATUS", sectionId: id, status: "parsing" });
    analyzeSection(id)
      .then((analysis) => {
        dispatch({
          type: "SET_SECTION_ANALYSIS",
          sectionId: id,
          contentBlock: analysis.contentBlock,
          sourcePages: analysis.sourcePages,
        });
      })
      .catch((error: unknown) => {
        dispatch({ type: "SET_SECTION_ANALYSIS_STATUS", sectionId: id, status: "pending" });
        showError("小节解析失败", normalizeApiError(error).message);
      });
  }, [showError]);

  const handleSectionSelect = useCallback((id: string) => {
    d(id);
    scrollToSectionBlock(id);
    const hasParsedContent = state.contentBlocks.some((block) => block.sectionId === id);
    const currentStatus = state.sectionAnalysisStatuses[id];
    if (hasParsedContent || currentStatus === "parsed" || currentStatus === "parsing") return;
    requestSectionAnalysis(id);
  }, [d, requestSectionAnalysis, scrollToSectionBlock, state.contentBlocks, state.sectionAnalysisStatuses]);

  const handleReanalyzeSection = useCallback((id: string) => {
    d(id);
    scrollToSectionBlock(id);
    requestSectionAnalysis(id);
  }, [d, requestSectionAnalysis, scrollToSectionBlock]);

  const showLeftPanel = leftMode !== null;
  const sectionAnalysisStatuses = useMemo(
    () => buildSectionAnalysisStatuses(state.sections, state.contentBlocks, state.sectionAnalysisStatuses),
    [state.sections, state.contentBlocks, state.sectionAnalysisStatuses],
  );
  const selectedSectionStatus = state.selectedSectionId
    ? sectionAnalysisStatuses[state.selectedSectionId] ?? "pending"
    : "pending";
  const isSourcePanelOpen = !state.rightCollapsed && state.rightPanelMode === "sources";
  const isChatPanelOpen = !state.rightCollapsed && state.rightPanelMode === "chat";
  const chatButtonTitle = state.rightCollapsed
    ? "展开AI聊天"
    : isSourcePanelOpen
      ? "切换到AI聊天"
      : "收起AI聊天";

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="h-screen bg-[#f5f5f7] text-neutral-800 flex flex-col"
    >
      <div className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex">
          <div className="w-12 flex-shrink-0 bg-white/70 border-r border-black/5 flex flex-col items-center py-3 gap-3">
            <button onClick={() => toggleLeftPanel("files")}
              className={`cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center transition-all ${leftMode === "files" ? "bg-black/10 text-neutral-700" : "text-neutral-400 hover:bg-black/10"}`}
              title="文件管理">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" /></svg>
            </button>
            {selectedFileId && (
              <button onClick={() => toggleLeftPanel("sections")}
                className={`cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center transition-all ${leftMode === "sections" ? "bg-black/10 text-neutral-700" : "text-neutral-400 hover:bg-black/10"}`}
                title="章节导航">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
              </button>
            )}
            <button onClick={isSourcePanelOpen ? showChatPanel : toggleRightPanel}
              className={`cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center transition-all ${isChatPanelOpen ? "bg-black/10 text-neutral-700" : "text-neutral-400 hover:bg-black/10"}`}
              title={chatButtonTitle}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M12 2a7 7 0 0 0-7 7c0 2.4 1.2 4.5 3 5.7V17h8v-2.3c1.8-1.3 3-3.4 3-5.7a7 7 0 0 0-7-7z" />
                <line x1="9" y1="17" x2="15" y2="17" /><line x1="10" y1="20" x2="14" y2="20" />
              </svg>
            </button>
            <div className="flex-1" />
            <button className="cursor-pointer w-9 h-9 rounded-lg flex items-center justify-center text-neutral-400 hover:bg-black/10 transition-all" title="设置">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>

          <motion.aside
            animate={{ width: !showLeftPanel ? 0 : state.leftPanelWidth, opacity: !showLeftPanel ? 0 : 1 }}
            transition={{ duration: 0.4, ease: [0.25, 0.1, 0.25, 1] }}
            className="flex-shrink-0 bg-white/70 border-r border-black/5 backdrop-blur-xl overflow-hidden"
          >
            {showLeftPanel && (
              <div style={{ width: state.leftPanelWidth }} className="h-full relative overflow-hidden">
                <AnimatePresence mode="wait">
                  {leftMode === "files" && (
                    <motion.div key="files-panel" initial={{ x: -state.leftPanelWidth }} animate={{ x: 0 }} exit={{ x: -state.leftPanelWidth }}
                      transition={{ duration: 0.35, ease: [0.25, 0.1, 0.25, 1] }} className="absolute inset-0 bg-white/70">
                      <FileManager
                        files={documentFiles}
                        folders={initialFolders}
                        selectedFileId={selectedFileId}
                        onFileSelectWithName={handleFileSelect}
                        onUploadFile={handleUploadFile}
                        onDeleteFile={handleDeleteFile}
                      />
                    </motion.div>
                  )}
                  {leftMode === "sections" && selectedFileId && (
                    <motion.div key="sections-panel" initial={{ x: state.leftPanelWidth }} animate={{ x: 0 }} exit={{ x: state.leftPanelWidth }}
                      transition={{ duration: 0.35, ease: [0.25, 0.1, 0.25, 1] }} className="absolute inset-0 bg-white/70">
                      <div className="flex h-full flex-col">
                        <OutlineCandidatePanel upload={latestUpload} onConfirm={handleConfirmCandidate} />
                        {!latestUpload && (
                          <div className="border-b border-black/5 px-3 py-2">
                            <button
                              type="button"
                              aria-label="重新生成大纲"
                              onClick={handleRegenerateOutline}
                              disabled={regeneratingOutline}
                              className="h-8 w-full rounded-md border border-black/10 bg-white/70 text-[12px] font-medium text-neutral-700 transition hover:bg-black/5 disabled:cursor-not-allowed disabled:text-neutral-400"
                            >
                              {regeneratingOutline ? "重新生成中..." : "重新生成大纲"}
                            </button>
                          </div>
                        )}
                        <div className="min-h-0 flex-1">
                          <SectionTree sections={state.sections} selectedSectionId={state.selectedSectionId}
                            sectionAnalysisStatuses={sectionAnalysisStatuses}
                            onSelect={handleSectionSelect} onToggle={togg} onBack={handleBackToFiles} title={selectedFileName} />
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </motion.aside>
        </div>

        {showLeftPanel && <ResizableHandle onResize={setLeftW} position="left" />}

        <main className="flex-1 min-w-0 min-h-0">
          <DocumentViewer contentBlocks={state.contentBlocks} selectedSectionId={state.selectedSectionId}
            selectedSectionStatus={selectedSectionStatus}
            footnotes={state.footnotes} expandedFootnoteId={state.expandedFootnoteId}
            currentSelection={state.currentSelection} showSelectionMenu={state.showSelectionMenu} selectionMenuPos={state.selectionMenuPos}
            onToggleHighlight={th} onUpdateLineText={ut} onFormatLine={fmt}
            onToggleFootnote={tf} onSelectText={sel} onShowSelectionMenu={sm} onQuoteSelection={qs}
            onShowSources={showSources} onReanalyzeSection={handleReanalyzeSection} />
        </main>

        <ResizableHandle onResize={setRightW} position="right" onDoubleClick={toggleRightPanel} />
        <motion.aside
          animate={{ width: state.rightCollapsed ? 0 : state.rightPanelWidth, opacity: state.rightCollapsed ? 0 : 1 }}
          transition={rightDragRef.current ? { duration: 0 } : { duration: 0.3, ease: [0.25, 0.1, 0.25, 1] }}
          className="flex-shrink-0 bg-white/70 border-l border-black/5 backdrop-blur-xl overflow-hidden"
          style={{ maxWidth: "100vw" }}
        >
          {!state.rightCollapsed && (
            <div style={{ width: state.rightPanelWidth, maxWidth: "100%" }} className="h-full overflow-hidden relative">
              {state.rightPanelMode === "sources" ? (
                <SourcePanel
                  documentId={selectedFileId}
                  sourcePages={state.sourcePages}
                  activeCitations={state.activeSourceCitations}
                />
              ) : (
                <ChatPanel messages={state.chatMessages} input={state.chatInput} quotedText={state.quotedText} tokenUsage={state.tokenUsage}
                  onInputChange={ci} onSend={send} onClearQuote={cq} loading={state.loading} />
              )}
            </div>
          )}
        </motion.aside>
      </div>
    </motion.div>
  );
}

export default WorkspacePage;
