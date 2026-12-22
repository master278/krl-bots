const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once("error", () => resolve(false));
    tester.once("listening", () => tester.close(() => resolve(true)));
    tester.listen(port, "127.0.0.1");
  });
}

async function pickPort(preferred) {
  for (let port = preferred; port < preferred + 20; port += 1) {
    if (await isPortFree(port)) return port;
  }
  throw new Error("No free port was found for the KRL BOTS service.");
}

/**
 * The backend runs as a child process so the browser and the desktop window
 * share exactly one service and one SQLite database.
 */
function startService({ appRoot, port, token, dataDir, logFile, isPackaged }) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, "a");

  let entry;
  let args;
  if (isPackaged) {
    entry = path.join(appRoot, "dist-server", "index.mjs");
    args = [];
  } else {
    entry = path.join(appRoot, "node_modules", "tsx", "dist", "cli.mjs");
    args = [path.join(appRoot, "server", "index.ts")];
  }

  const child = spawn(process.execPath, [entry, ...args], {
    cwd: appRoot,
    windowsHide: true,
    stdio: ["ignore", out, out],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(port),
      HOST: "127.0.0.1",
      KRL_BOTS_TOKEN: token,
      KRL_BOTS_DATA_DIR: dataDir
    }
  });
  return child;
}

async function waitForHealth(port, token, timeoutMs = 90_000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
        headers: token ? { "x-krl-bots-token": token } : {}
      });
      if (response.ok) return await response.json();
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(
    `The KRL BOTS service did not start in time.${lastError ? ` Last error: ${lastError.message ?? lastError}` : ""}`
  );
}

function stopService(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      child.kill("SIGKILL");
    }
  } catch {
    // already gone
  }
}

module.exports = { isPortFree, pickPort, startService, waitForHealth, stopService };
