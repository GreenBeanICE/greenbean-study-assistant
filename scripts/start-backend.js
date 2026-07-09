// Tauri dev 时自动启动 Python 后端
// beforeDevCommand 中调用：node scripts/start-backend.js && npm run dev
import { spawn } from "child_process";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendDir = join(__dirname, "..", "backend-python");

const proc = spawn("python", [
  "-m", "uvicorn", "app.main:app",
  "--host", "127.0.0.1", "--port", "8000"
], {
  cwd: backendDir,
  stdio: "ignore",
  detached: true,
});

proc.unref();
console.log("[backend] FastAPI 已启动 → http://127.0.0.1:8000");
process.exit(0);