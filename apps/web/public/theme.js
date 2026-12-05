// Runs before first paint, as a file because the app's CSP blocks inline scripts.
(() => {
  const key = "rakazo.uiAppearance";
  let preference = "system";
  try {
    const stored = localStorage.getItem(key);
    if (stored === "system" || stored === "light" || stored === "dark") preference = stored;
  } catch {}
  const systemLight =
    typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches;
  const theme = preference === "system" ? (systemLight ? "light" : "dark") : preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#ffffff" : "#0c1324");
  // The owner screens paint their Aurora backdrop and a still skeleton from the
  // first frame (styles in index.html), before any app script has loaded.
  const path = typeof location === "object" ? location.pathname : "";
  if (/^\/(restaurants\/|owner-(sales|blocks|bot)(\/|$))/.test(path)) {
    document.documentElement.dataset.shell = "owner";
    if (meta) meta.setAttribute("content", "#e7f3f0");
    // Figtree is the owner screens' only font: fetch it now, not when the app's CSS
    // first asks for it, so the first figures are drawn in it without a swap.
    const head = document.head;
    if (head && typeof document.createElement === "function") {
      const font = document.createElement("link");
      font.rel = "preload";
      font.as = "font";
      font.type = "font/woff2";
      font.crossOrigin = "anonymous";
      font.href = "/fonts/figtree-latin-wght.woff2";
      head.appendChild(font);
    }
  }
  // macOS draws regular text at 420 (see --font-weight-normal); iPads report a Mac platform too.
  const nav = typeof navigator === "object" ? navigator : undefined;
  if (nav && /^Mac/.test(nav.platform || "") && !(nav.maxTouchPoints > 1)) {
    document.documentElement.dataset.os = "mac";
  }
})();
