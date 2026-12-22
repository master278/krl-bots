/** Registers the PWA service worker served from /sw.js (production builds only). */
export function register(): void {
  if (!("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return;
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // Offline shell is a progressive enhancement; ignore registration failures.
    });
  });
}
