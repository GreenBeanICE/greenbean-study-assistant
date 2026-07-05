const DEFAULT_BACKEND_ORIGIN = "http://127.0.0.1:8000";

function configuredApiBase(): string | null {
  const value = import.meta.env.VITE_API_BASE_URL;
  return typeof value === "string" && value.trim() ? value.trim().replace(/\/$/, "") : null;
}

function shouldUseViteProxy(): boolean {
  if (typeof window === "undefined") return true;
  return window.location.protocol.startsWith("http")
    && ["localhost", "127.0.0.1"].includes(window.location.hostname)
    && window.location.port === "5173";
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const configuredBase = configuredApiBase();
  if (configuredBase) return `${configuredBase}${normalizedPath}`;
  if (shouldUseViteProxy()) return normalizedPath;
  return `${DEFAULT_BACKEND_ORIGIN}${normalizedPath}`;
}
