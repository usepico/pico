import { Theme } from "@usepico/ui/api";

export const pagePrompt = `To show the user an HTML page, write a self-contained file and put ![title](/abs/page.html) on its own line of your reply. It shows inline, as narrow as 360 px on a phone, in light or dark. What it loads from the web loads again each time it is shown.
pico's theme tokens are set on :root: ${Object.keys(Theme.defaults)
  .map((name) => `--${name}`)
  .join(
    ", ",
  )}. A canvas refuses a token's light-dark(...) text, so read a color with getComputedStyle(element).color.`;

export const pagePromptPriority = 350;
