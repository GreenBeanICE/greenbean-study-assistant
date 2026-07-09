// 轻量级 API 客户端，仅用于 AI 相关接口
const BASE = "http://127.0.0.1:8000/api";

export async function apiPost<T = any>(path: string, body?: any): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.detail || `HTTP ${r.status}`);
  return d.data ?? d;
}

export async function apiGet<T = any>(path: string): Promise<T> {
  const r = await fetch(`${BASE}${path}`);
  const d = await r.json();
  if (!r.ok) throw new Error(d.detail || `HTTP ${r.status}`);
  return d.data ?? d;
}