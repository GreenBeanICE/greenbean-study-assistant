import { describe, expect, it } from "vitest";
import { createApiError, normalizeApiError } from "./apiError";

describe("apiError", () => {
  it("将网络连接错误映射为可操作的中文原因", () => {
    const error = normalizeApiError(new TypeError("Failed to fetch"));

    expect(error.message).toBe("无法连接到服务，请检查网络连接或确认后端服务已启动");
    expect(error.type).toBe("network");
  });

  it("将请求中止映射为超时原因", () => {
    const error = normalizeApiError(new DOMException("aborted", "AbortError"));

    expect(error.message).toBe("请求超时，请稍后重试");
    expect(error.type).toBe("timeout");
  });

  it.each([
    [400, "请求内容有误，请检查后重试"],
    [401, "服务认证失败，请检查服务配置"],
    [403, "没有权限执行此操作"],
    [404, "请求的内容不存在或已被删除"],
    [409, "当前数据状态已发生变化，请刷新后重试"],
    [413, "文件过大，请选择更小的文件"],
    [415, "不支持该文件格式"],
    [422, "提交的数据不符合要求，请检查后重试"],
    [429, "操作过于频繁，请稍后重试"],
    [500, "服务内部发生错误，请稍后重试"],
    [502, "上游服务暂时不可用，请稍后重试"],
    [503, "服务暂时不可用，请稍后重试"],
    [504, "请求超时，请稍后重试"],
  ])("将 HTTP %i 映射为中文原因", async (status, message) => {
    const error = await createApiError(new Response(null, { status }));

    expect(error.message).toBe(message);
    expect(error.status).toBe(status);
    expect(error.message).not.toContain("登录");
  });

  it("保留后端返回的明确中文业务原因", async () => {
    const error = await createApiError(new Response(JSON.stringify({
      detail: {
        code: "AI_PROVIDER_NOT_CONFIGURED",
        message: "尚未配置 AI 模型服务",
      },
    }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    }));

    expect(error.message).toBe("尚未配置 AI 模型服务");
    expect(error.code).toBe("AI_PROVIDER_NOT_CONFIGURED");
  });

  it("不向用户展示未知英文内部错误", async () => {
    const error = await createApiError(new Response(JSON.stringify({
      detail: "Internal connection pool exhausted at /api/documents",
    }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    }));

    expect(error.message).toBe("服务内部发生错误，请稍后重试");
    expect(error.message).not.toContain("connection pool");
  });
});
