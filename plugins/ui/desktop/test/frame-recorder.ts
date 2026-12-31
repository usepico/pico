import { ipcRenderer } from "electron";

if ((process as { isMainFrame?: boolean }).isMainFrame === true) {
  const first = performance.now();
  const colorsOf = () => {
    const root = document.documentElement;
    if (root === null) return { background: "", sidebar: "", root: "", body: "" };
    const style = getComputedStyle(root);
    return {
      background: style.getPropertyValue("--background").trim(),
      sidebar: style.getPropertyValue("--sidebar").trim(),
      root: style.backgroundColor,
      body: document.body === null ? "" : getComputedStyle(document.body).backgroundColor,
    };
  };
  const frame = () => {
    ipcRenderer.send("pico-test-frame", {
      at: Math.round(performance.now() - first),
      ...colorsOf(),
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
