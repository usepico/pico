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
  const sessionsOf = () =>
    JSON.stringify(
      [...document.querySelectorAll('nav[aria-label="Sessions"] section')].map((section) => [
        section.getAttribute("aria-label") ?? "",
        ...[...section.querySelectorAll("li > div > button[data-session]")].map(
          (button) => button.getAttribute("data-session") ?? "",
        ),
      ]),
    );
  const frame = () => {
    ipcRenderer.send("pico-test-frame", {
      at: Math.round(performance.now() - first),
      ...colorsOf(),
      sessions: sessionsOf(),
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
