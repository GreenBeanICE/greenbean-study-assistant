import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

const TOAST_DURATION_MS = 4_000;
const TOAST_FADE_DURATION_MS = 300;

interface ToastApi {
  error: (title: string, message: string) => void;
}

interface ToastState {
  title: string;
  message: string;
  fading: boolean;
}

const ToastContext = createContext<ToastApi>({ error: () => undefined });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const removeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (fadeTimerRef.current !== null) window.clearTimeout(fadeTimerRef.current);
    if (removeTimerRef.current !== null) window.clearTimeout(removeTimerRef.current);
    fadeTimerRef.current = null;
    removeTimerRef.current = null;
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    setToast(null);
  }, [clearTimers]);

  const showError = useCallback((title: string, message: string) => {
    clearTimers();
    setToast({ title, message, fading: false });
    fadeTimerRef.current = window.setTimeout(() => {
      setToast((current) => current ? { ...current, fading: true } : null);
    }, TOAST_DURATION_MS);
    removeTimerRef.current = window.setTimeout(() => {
      setToast(null);
      fadeTimerRef.current = null;
      removeTimerRef.current = null;
    }, TOAST_DURATION_MS + TOAST_FADE_DURATION_MS);
  }, [clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);
  const value = useMemo<ToastApi>(() => ({ error: showError }), [showError]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast && (
        <div
          role="alert"
          aria-live="assertive"
          data-state={toast.fading ? "exiting" : "visible"}
          className={`fixed left-1/2 top-20 z-50 w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-900 shadow-lg transition-opacity duration-300 ${toast.fading ? "opacity-0" : "opacity-100"}`}
        >
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{toast.title}</p>
              <p className="mt-1 text-xs leading-5 text-red-700">{toast.message}</p>
            </div>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={dismiss}
              className="rounded p-1 text-red-500 transition hover:bg-red-100 hover:text-red-800"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
