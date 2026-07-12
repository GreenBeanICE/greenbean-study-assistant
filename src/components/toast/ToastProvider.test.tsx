import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "./ToastProvider";

function ToastTrigger() {
  const toast = useToast();
  return (
    <>
      <button type="button" onClick={() => toast.error("章节解析失败", "服务内部发生错误，请稍后重试")}>显示错误</button>
      <button type="button" onClick={() => toast.error("上传失败", "文件过大，请选择更小的文件")}>显示新错误</button>
    </>
  );
}

function renderToast() {
  return render(
    <ToastProvider>
      <ToastTrigger />
    </ToastProvider>,
  );
}

describe("ToastProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("显示操作上下文和中文错误原因，并支持手动关闭", () => {
    renderToast();
    fireEvent.click(screen.getByRole("button", { name: "显示错误" }));

    expect(screen.getByRole("alert").textContent).toContain("章节解析失败");
    expect(screen.getByRole("alert").textContent).toContain("服务内部发生错误，请稍后重试");

    fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("完整显示四秒后渐淡，并在动画结束时移除", () => {
    renderToast();
    fireEvent.click(screen.getByRole("button", { name: "显示错误" }));

    act(() => vi.advanceTimersByTime(3_999));
    expect(screen.getByRole("alert")).toBeDefined();

    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("alert").dataset.state).toBe("exiting");

    act(() => vi.advanceTimersByTime(299));
    expect(screen.getByRole("alert")).toBeDefined();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("新错误替换旧错误并重新计算消失时间", () => {
    renderToast();
    fireEvent.click(screen.getByRole("button", { name: "显示错误" }));
    act(() => vi.advanceTimersByTime(3_000));

    fireEvent.click(screen.getByRole("button", { name: "显示新错误" }));
    expect(screen.queryByText("章节解析失败")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("上传失败");

    act(() => vi.advanceTimersByTime(4_299));
    expect(screen.getByRole("alert")).toBeDefined();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
