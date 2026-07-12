export type ApiErrorType = "network" | "timeout" | "http" | "business" | "unknown";

interface ApiErrorOptions {
  type: ApiErrorType;
  status?: number;
  code?: string | null;
}

interface ApiErrorPayload {
  detail?: string | { code?: string; message?: string };
}

const NETWORK_ERROR_MESSAGE = "无法连接到服务，请检查网络连接或确认后端服务已启动";
const TIMEOUT_ERROR_MESSAGE = "请求超时，请稍后重试";
const UNKNOWN_ERROR_MESSAGE = "操作失败，请稍后重试";

const HTTP_ERROR_MESSAGES: Readonly<Record<number, string>> = {
  400: "请求内容有误，请检查后重试",
  401: "服务认证失败，请检查服务配置",
  403: "没有权限执行此操作",
  404: "请求的内容不存在或已被删除",
  409: "当前数据状态已发生变化，请刷新后重试",
  413: "文件过大，请选择更小的文件",
  415: "不支持该文件格式",
  422: "提交的数据不符合要求，请检查后重试",
  429: "操作过于频繁，请稍后重试",
  500: "服务内部发生错误，请稍后重试",
  502: "上游服务暂时不可用，请稍后重试",
  503: "服务暂时不可用，请稍后重试",
  504: TIMEOUT_ERROR_MESSAGE,
};

const BUSINESS_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  AI_PROVIDER_NOT_CONFIGURED: "尚未配置 AI 模型服务",
  SECTION_ANALYSIS_TIMEOUT: "小节解析超时，请重试",
};

export class ApiError extends Error {
  readonly type: ApiErrorType;
  readonly status?: number;
  readonly code: string | null;

  constructor(message: string, options: ApiErrorOptions) {
    super(message);
    this.name = "ApiError";
    this.type = options.type;
    this.status = options.status;
    this.code = options.code ?? null;
  }
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    throw normalizeApiError(error);
  }
}

export async function createApiError(response: Response): Promise<ApiError> {
  const payload = await readErrorPayload(response);
  const detail = payload?.detail;
  const code = typeof detail === "object" ? detail.code ?? null : null;
  const backendMessage = typeof detail === "object" ? detail.message : detail;
  const businessMessage = code ? BUSINESS_ERROR_MESSAGES[code] : undefined;
  const safeBackendMessage = isChineseMessage(backendMessage) ? backendMessage : undefined;
  const message = businessMessage
    ?? safeBackendMessage
    ?? HTTP_ERROR_MESSAGES[response.status]
    ?? "请求失败，请稍后重试";

  return new ApiError(message, {
    type: getResponseErrorType(code, response.status),
    status: response.status,
    code,
  });
}

export function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof DOMException && error.name === "AbortError") {
    return new ApiError(TIMEOUT_ERROR_MESSAGE, { type: "timeout" });
  }
  if (error instanceof TypeError) {
    return new ApiError(NETWORK_ERROR_MESSAGE, { type: "network" });
  }
  if (error instanceof Error && isChineseMessage(error.message)) {
    return new ApiError(error.message, { type: "unknown" });
  }
  return new ApiError(UNKNOWN_ERROR_MESSAGE, { type: "unknown" });
}

async function readErrorPayload(response: Response): Promise<ApiErrorPayload | null> {
  try {
    return (await response.json()) as ApiErrorPayload;
  } catch {
    return null;
  }
}

function isChineseMessage(message: unknown): message is string {
  return typeof message === "string" && /[\u3400-\u9fff]/u.test(message);
}

function getResponseErrorType(code: string | null, status: number): ApiErrorType {
  if (code) return "business";
  if (status === 504) return "timeout";
  return "http";
}
