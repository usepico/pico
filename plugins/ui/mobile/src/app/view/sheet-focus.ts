// Keeps the focus where a sheet's user expects it: into the sheet when it opens, back to what was focused when it closes,
// and Escape closes it. The sheet opens and closes by the app's say, so this watches the page.
export const keepSheetFocus = (root: HTMLElement) => {
  let opener: HTMLElement | null = null;
  let open = false;
  new MutationObserver(() => {
    const now = root.querySelector(".pico-sheet-layer.pico-open") !== null;
    if (now === open) return;
    open = now;
    if (open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      root.querySelector<HTMLElement>(".pico-sheet")?.focus({ preventScroll: true });
    } else {
      if (opener?.isConnected === true) opener.focus();
      opener = null;
    }
  }).observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class"],
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) root.querySelector<HTMLElement>(".pico-backdrop")?.click();
  });
};
