const { app, safeStorage } = require("electron");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULTS = { port: 47321 };

function configPath() {
  return path.join(app.getPath("userData"), "desktop-config.json");
}

function readStored() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf8"));
  } catch {
    return {};
  }
}

function tokenFromStored(stored) {
  if (stored.tokenEncrypted && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(stored.tokenEncrypted, "base64"));
    } catch {
      return "";
    }
  }
  return "";
}

/** Full path to a workspace's data directory: %LOCALAPPDATA%\KRL BOTS\workspaces\<name>\data */
function workspaceDataDir(workspaceName) {
  const userData = app.getPath("userData");
  return path.join(userData, "workspaces", workspaceName, "data");
}

function workspaceSlug(name) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "workspace";
}

function ensureDefaultWorkspace(stored) {
  const workspaces = Array.isArray(stored.workspaces) ? stored.workspaces : [];
  if (workspaces.length === 0) {
    workspaces.push({ name: "default", createdAt: Date.now() });
  }
  const active = stored.activeWorkspace || workspaces[0].name;
  return workspaces.find((w) => w.name === active) ? active : workspaces[0].name;
}

function loadConfig() {
  const stored = readStored();
  let token = tokenFromStored(stored);
  if (!token) token = crypto.randomBytes(32).toString("hex");

  const workspaces = Array.isArray(stored.workspaces) ? stored.workspaces : [{ name: "default", createdAt: Date.now() }];
  const activeWorkspace = ensureDefaultWorkspace(stored);

  const config = {
    port: Number(stored.port) || DEFAULTS.port,
    token,
    workspaces,
    activeWorkspace
  };
  saveConfig(config);
  return config;
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  const payload = { port: config.port };
  if (safeStorage.isEncryptionAvailable()) {
    payload.tokenEncrypted = safeStorage.encryptString(config.token).toString("base64");
  }
  payload.workspaces = config.workspaces;
  payload.activeWorkspace = config.activeWorkspace;
  // Never store the token in plain text; without DPAPI the token simply regenerates.
  fs.writeFileSync(configPath(), JSON.stringify(payload, null, 2), "utf8");
}

/** Create a new workspace and return its slug, or null if it already exists. */
function createWorkspace(config, name) {
  const slug = workspaceSlug(name);
  if (config.workspaces.some((w) => w.name === slug)) return null;
  config.workspaces.push({ name: slug, createdAt: Date.now() });
  saveConfig(config);
  return slug;
}

/** Switch the active workspace. Returns false if the workspace does not exist. */
function setActiveWorkspace(config, name) {
  if (!config.workspaces.some((w) => w.name === name)) return false;
  config.activeWorkspace = name;
  saveConfig(config);
  return true;
}

function removeWorkspace(config, name) {
  const index = config.workspaces.findIndex((w) => w.name === name);
  if (index < 0) return false;
  if (config.activeWorkspace === name) {
    // Switch to another workspace before removing the active one.
    const remaining = config.workspaces.filter((w) => w.name !== name);
    config.activeWorkspace = remaining.length > 0 ? remaining[0].name : null;
  }
  config.workspaces.splice(index, 1);
  if (!config.workspaces || config.workspaces.length === 0) {
    config.workspaces.push({ name: "default", createdAt: Date.now() });
    if (!config.activeWorkspace) config.activeWorkspace = "default";
  }
  try {
    fs.rmSync(workspaceDataDir(name), { recursive: true, force: true });
  } catch (error) {
    console.error("WORKSPACE_DELETE_FILES", error);
  }
  saveConfig(config);
  return true;
}

module.exports = {
  loadConfig,
  saveConfig,
  configPath,
  workspaceDataDir,
  createWorkspace,
  setActiveWorkspace,
  removeWorkspace,
  workspaceSlug
};
