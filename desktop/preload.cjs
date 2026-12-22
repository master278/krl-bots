const { contextBridge, ipcRenderer } = require("electron");

// Minimal bridge: the renderer stays a plain web app served over HTTP, and only
// gets the one desktop action the browser cannot do itself.
contextBridge.exposeInMainWorld("krlBots", {
  switchWorkspace: (slug) => {
    if (typeof slug === "string" && slug) ipcRenderer.send("workspace:switch", slug);
  }
});
