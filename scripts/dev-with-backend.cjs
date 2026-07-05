const { existsSync } = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const backendDir = path.join(root, "backend-python");
const isWindows = process.platform === "win32";
const npmCommand = isWindows ? "npm.cmd" : "npm";
const backendOnly = process.argv.includes("--backend-only");

function pythonCandidates() {
  const virtualEnvPython = path.join(
    backendDir,
    isWindows ? ".venv/Scripts/python.exe" : ".venv/bin/python",
  );
  if (process.env.PYTHON) return [process.env.PYTHON];
  return [
    ...(existsSync(virtualEnvPython) ? [virtualEnvPython] : []),
    ...(isWindows ? ["python", "py"] : ["python", "python3"]),
  ];
}

function resolveBackendPython() {
  const failures = [];
  for (const command of pythonCandidates()) {
    const result = spawnSync(command, ["-c", "import uvicorn"], {
      cwd: backendDir,
      stdio: "pipe",
    });
    if (result.status === 0) return command;
    if (result.error && result.error.code === "ENOENT") {
      failures.push(`${command}: not found`);
    } else {
      const stderr = result.stderr?.toString().trim();
      failures.push(`${command}: ${stderr || `exit ${result.status}`}`);
    }
  }
  throw new Error(
    "Unable to find a Python executable with uvicorn installed.\n" +
      failures.map((failure) => `- ${failure}`).join("\n") +
      "\nInstall backend dependencies in backend-python/.venv or set PYTHON to the correct interpreter.",
  );
}

const pythonCommand = resolveBackendPython();

const processes = [
  {
    name: "backend",
    command: pythonCommand,
    args: ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000", "--reload"],
    cwd: backendDir,
    shell: false,
  },
  ...(!backendOnly ? [{
    name: "frontend",
    command: npmCommand,
    args: ["run", "dev"],
    cwd: root,
    shell: isWindows,
  }] : []),
];

const children = [];
let shuttingDown = false;

function writePrefixed(name, chunk, stream) {
  const lines = chunk.toString().split(/\r?\n/);
  for (const line of lines) {
    if (line) stream.write(`[${name}] ${line}\n`);
  }
}

function stopAll(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill();
    }
  }
  process.exitCode = exitCode;
}

for (const config of processes) {
  const child = spawn(config.command, config.args, {
    cwd: config.cwd,
    env: process.env,
    shell: config.shell,
  });
  children.push(child);

  child.stdout.on("data", (chunk) => writePrefixed(config.name, chunk, process.stdout));
  child.stderr.on("data", (chunk) => writePrefixed(config.name, chunk, process.stderr));
  child.on("error", (error) => {
    process.stderr.write(`[${config.name}] failed to start: ${error.message}\n`);
    stopAll(1);
  });
  child.on("exit", (code, signal) => {
    if (shuttingDown) return;
    const reason = signal ? `signal ${signal}` : `code ${code}`;
    process.stderr.write(`[${config.name}] exited with ${reason}\n`);
    stopAll(code ?? 1);
  });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
