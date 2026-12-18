import type { Overlay } from "./screen.ts";

export const bindings = (overlay: Overlay) => [
  { keys: "Control+Tab", event: "cycle-next", inInputs: true },
  { keys: "Control+Shift+Tab", event: "cycle-prev", inInputs: true },
  { keys: "Control", on: "keyup" as const, event: "cycle-commit", inInputs: true },
  ...(overlay._tag === "Switcher"
    ? [{ keys: "[Control]+[Shift]+Escape", event: "cycle-cancel", inInputs: true }]
    : []),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    keys: `Alt+Digit${n}`,
    event: `space-at:${n}`,
    inInputs: true,
  })),
  { keys: "$mod+w", event: "close-active", inInputs: true },
  { keys: "$mod+t", event: "new-tab", inInputs: true },
];
