import React from "react";
import ReactDOM from "react-dom/client";
import "highlight.js/styles/github-dark.css";
import "./styles.css";
import App from "./App";
import { register } from "./serviceWorker";

/**
 * Shows an "Install KRL BOTS" button whenever the browser offers the PWA
 * install prompt, so installation does not depend on finding the icon in the
 * address bar.
 */
function mountInstallButton(): void {
  type InstallPromptEvent = Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
  };

  let deferred: InstallPromptEvent | null = null;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Install KRL BOTS";
  button.style.cssText = [
    "position:fixed",
    "right:18px",
    "bottom:18px",
    "z-index:1000",
    "display:none",
    "padding:10px 16px",
    "border-radius:999px",
    "border:1px solid #c8f85a",
    "background:#c8f85a",
    "color:#101408",
    "font:600 12px/1 'Inter','Segoe UI',sans-serif",
    "cursor:pointer",
    "box-shadow:0 10px 30px rgba(0,0,0,.45)"
  ].join(";");

  button.addEventListener("click", () => {
    if (!deferred) return;
    void deferred.prompt();
    void deferred.userChoice.then(() => {
      deferred = null;
      button.style.display = "none";
    });
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    button.style.display = "block";
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    button.style.display = "none";
  });

  document.body.appendChild(button);
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

register();
mountInstallButton();
