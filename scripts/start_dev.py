"""启动后端 + 前端 — 从项目根目录运行"""
import subprocess
import sys
import os

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 后端：新窗口运行
p1 = subprocess.Popen(
    [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"],
    cwd=os.path.join(root, "backend-python"),
    creationflags=subprocess.CREATE_NEW_CONSOLE,
)

# 前端：新窗口运行
p2 = subprocess.Popen(
    ["npx.cmd", "vite"],
    cwd=root,
    creationflags=subprocess.CREATE_NEW_CONSOLE,
)

print(f"后端 PID={p1.pid} (http://localhost:8000)")
print(f"前端 PID={p2.pid} (http://localhost:5173)")
print("关闭对应的控制台窗口即可停止服务。")