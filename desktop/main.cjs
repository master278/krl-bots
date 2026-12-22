const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { loadConfig, saveConfig, workspaceDataDir, createWorkspace, setActiveWorkspace, removeWorkspace } = require("./config.cjs");
const { pickPort, startService, stopService, waitForHealth } = require("./service.cjs");

app.setName("KRL BOTS");
// Keep config, logs and data together outside the install directory.
if (process.env.LOCALAPPDATA) {
  app.setPath("userData", path.join(process.env.LOCALAPPDATA, "KRL BOTS"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const appRoot = path.join(__dirname, "..");
let mainWindow = null;
let service = null;
let serviceUrl = "";
let config = null;
let quitting = false;

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: "#07080b",
    title: "KRL BOTS",
    autoHideMenuBar: false,
    icon: path.join(appRoot, "desktop", "assets", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs")
    }
  });

  const url = new URL(serviceUrl);
  url.searchParams.set("token", config.token); // exchanged for a cookie by the server
  url.searchParams.set("workspace", config.activeWorkspace);
  void mainWindow.loadURL(url.toString());

  // External links open in the real browser, never inside the app shell.
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) void shell.openExternal(target);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function buildMenu() {
  const workspacesSubmenu = config.workspaces.map((workspace) => ({
    label: workspace.name,
    type: workspace.name === config.activeWorkspace ? "radio" : "normal",
    checked: workspace.name === config.activeWorkspace,
    click: () => {
      if (workspace.name === config.activeWorkspace) return;
      void switchWorkspace(workspace.name);
    }
  }));

  workspacesSubmenu.push(
    { type: "separator" },
    {
      label: "New workspace…",
      click: () => void promptNewWorkspace()
    },
    {
      label: "Delete workspace…",
      enabled: config.workspaces.length > 1,
      click: () => void promptDeleteWorkspace()
    }
  );

  const template = [
    {
      label: "KRL BOTS",
      submenu: [
        {
          label: "Workspace",
          submenu: workspacesSubmenu
        },
        { type: "separator" },
        {
          label: "Open in browser",
          click: () => void shell.openExternal(`${serviceUrl}/?token=${encodeURIComponent(config.token)}&workspace=${encodeURIComponent(config.activeWorkspace)}`)
        },
        {
          label: "Open data folder",
          click: () => void shell.openPath(workspaceDataDir(config.activeWorkspace))
        },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function serviceUrlFor(port) {
  return `http://127.0.0.1:${port}`;
}

async function startServiceForWorkspace(workspaceName) {
  const userData = app.getPath("userData");
  const dataDir = workspaceDataDir(workspaceName);
  fs.mkdirSync(dataDir, { recursive: true });
  const logFile = path.join(userData, "logs", `service-${workspaceName}-${new Date().toISOString().slice(0, 10)}.log`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  const child = startService({
    appRoot,
    port: config.port,
    token: config.token,
    dataDir,
    logFile,
    isPackaged: app.isPackaged
  });
  service = child;
  child.on("exit", (code) => {
    if (quitting || service !== child) return;
    if (process.env.KRL_DESKTOP_SMOKE === "1") {
      console.error("SMOKE_SERVICE_EXITED", code);
      app.exit(1);
      return;
    }
    dialog.showErrorBox(
      "KRL BOTS service stopped",
      `The local service exited unexpectedly (code ${code}). See ${logFile}.`
    );
    app.quit();
  });
  child.on("error", (error) => {
    console.error("SERVICE_SPAWN_ERROR", error);
  });

  try {
    await waitForHealth(config.port, config.token);
  } catch (error) {
    console.error("SMOKE_FAIL", error);
    quitting = true;
    stopService(child);
    if (process.env.KRL_DESKTOP_SMOKE === "1") {
      app.exit(1);
      return;
    }
    dialog.showErrorBox("KRL BOTS could not start", String(error && error.message) || String(error));
    app.quit();
    return;
  }

  serviceUrl = serviceUrlFor(config.port);

  // Headless smoke check: start the service, report, and quit.
  if (process.env.KRL_DESKTOP_SMOKE === "1") {
    console.log(`SMOKE_OK ${serviceUrl}`);
    setTimeout(() => app.quit(), 800);
    return;
  }

  buildMenu();
  if (mainWindow) {
    // Workspace switch: reload the existing window against the new service.
    const nextUrl = new URL(serviceUrl);
    nextUrl.searchParams.set("token", config.token);
    nextUrl.searchParams.set("workspace", config.activeWorkspace);
    void mainWindow.loadURL(nextUrl.toString());
  } else {
    createWindow();
  }
}

async function switchWorkspace(workspaceName) {
  if (!setActiveWorkspace(config, workspaceName)) return;
  quitting = true;
  stopService(service);
  quitting = false;
  await startServiceForWorkspace(workspaceName);
}

function promptWorkspaceName() {
  return new Promise((resolve) => {
    const promptWindow = new BrowserWindow({
      width: 440,
      height: 190,
      parent: mainWindow || undefined,
      modal: Boolean(mainWindow),
      resizable: false,
      minimizable: false,
      maximizable: false,
      title: "New workspace",
      backgroundColor: "#07080b",
      autoHideMenuBar: true,
      webPreferences: { nodeIntegration: true, contextIsolation: false }
    });

    let result = null;
    const listener = (_event, value) => {
      if (typeof value === "string") result = value.trim();
      promptWindow.close();
    };
    ipcMain.once("workspace:name", listener);
    promptWindow.on("closed", () => {
      ipcMain.removeListener("workspace:name", listener);
      resolve(result || null);
    });

    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;padding:18px 20px;background:#07080b;color:#e9edf3;font:13px "Segoe UI",system-ui,sans-serif;}
      label{display:block;margin-bottom:8px;color:#8b94a5;font-size:11.5px;letter-spacing:.03em;text-transform:uppercase;}
      input{width:100%;box-sizing:border-box;padding:9px 11px;border-radius:10px;border:1px solid #2a3140;background:#11141c;color:#e9edf3;font:inherit;outline:none;}
      input:focus{border-color:#c8f85a;}
      .row{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;}
      button{padding:7px 14px;border-radius:10px;border:1px solid #2a3140;background:transparent;color:#c3cad6;font:inherit;font-weight:600;cursor:pointer;}
      button.primary{background:#c8f85a;border-color:#c8f85a;color:#101408;}
    </style></head><body>
      <form id="form">
        <label for="name">Workspace name</label>
        <input id="name" maxlength="40" placeholder="e.g. client-work" autofocus autocomplete="off"/>
        <div class="row">
          <button type="button" id="cancel">Cancel</button>
          <button type="submit" class="primary">Create</button>
        </div>
      </form>
      <script>
        const { ipcRenderer } = require("electron");
        const input = document.getElementById("name");
        const done = (value) => ipcRenderer.send("workspace:name", value);
        document.getElementById("form").addEventListener("submit", (e) => {
          e.preventDefault();
          const value = input.value.trim();
          if (value) done(value);
        });
        document.getElementById("cancel").addEventListener("click", () => done(null));
        window.addEventListener("keydown", (e) => { if (e.key === "Escape") done(null); });
        input.focus();
      </script>
    </body></html>`;
    void promptWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  });
}

async function promptNewWorkspace() {
  const name = await promptWorkspaceName();
  if (!name) return;
  const slug = createWorkspace(config, name);
  if (!slug) {
    dialog.showErrorBox("Workspace exists", `A workspace named "${name}" already exists.`);
    return;
  }
  await switchWorkspace(slug);
}

async function promptDeleteWorkspace() {
  const others = config.workspaces.filter((w) => w.name !== config.activeWorkspace);
  if (others.length === 0) {
    dialog.showErrorBox("Cannot delete", "Keep at least one workspace.");
    return;
  }
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "question",
    title: "Delete workspace",
    message: `Delete workspace "${config.activeWorkspace}"?`,
    detail: "This cannot be undone. All bots, rooms, and messages in this workspace will be removed.",
    buttons: ["Delete", "Cancel"],
    defaultId: 1,
    cancelId: 1
  });
  if (response !== 0) return;
  // Stop the service first so SQLite releases the workspace files on Windows.
  quitting = true;
  stopService(service);
  quitting = false;
  removeWorkspace(config, config.activeWorkspace);
  await startServiceForWorkspace(config.activeWorkspace);
}

ipcMain.on("workspace:switch", (_event, slug) => {
  if (typeof slug !== "string" || !slug) return;
  if (slug === config.activeWorkspace) return;
  void switchWorkspace(slug);
});

app.whenReady().then(async () => {
  config = loadConfig();
  const port = await pickPort(config.port);
  if (port !== config.port) {
    config.port = port;
    saveConfig(config);
  }
  await startServiceForWorkspace(config.activeWorkspace);
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("before-quit", () => {
  quitting = true;
  stopService(service);
});
