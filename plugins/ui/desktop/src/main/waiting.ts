import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import type { Home } from "@usepico/ui-page/home";
import { currentRoute, type Waiting } from "../launch.ts";

// A path as its user would type it.
const typed = (path: string, userDir = homedir()) => {
  const inside = relative(userDir, path);
  return inside === "" || inside.startsWith("..") ? path : `~/${inside}`;
};

const quoted = (path: string) =>
  /^[\w@%+=:,./~-]+$/u.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;

const picoFor = (home: Extract<Home, { readonly _tag: "Home" }>, command: string) => {
  if (home.isDefault) return `pico ${command}`;
  const short = typed(home.dir);
  // A shell expands no ~ inside quotes.
  return `pico --home ${quoted(quoted(short) === short ? short : home.dir)} ${command}`;
};

export const neverStarted = (home: Extract<Home, { readonly _tag: "Home" }>): Waiting => ({
  why: `pico has not started for ${typed(home.dir)}.`,
  command: picoFor(home, "start"),
});

export const unreadable = (
  home: Extract<Home, { readonly _tag: "Home" }>,
  file: string,
  reason: string,
): Waiting => ({
  why: `pico's page cannot be read from ${typed(join(home.dir, file))}: ${reason}.`,
  command: picoFor(home, "restart"),
});

// Asks each second for a page to open, and opens it in this one's place.
const script = `
const why = document.getElementById("why");
const run = document.getElementById("run");
const command = document.getElementById("command");
const ask = async () => {
  const answer = await fetch("${currentRoute}").catch(() => undefined);
  if (answer?.ok) return location.reload();
  if (answer !== undefined) {
    const waiting = await answer.json();
    if (why.textContent !== waiting.why) why.textContent = waiting.why;
    if (command.textContent !== (waiting.command ?? "")) command.textContent = waiting.command ?? "";
    run.hidden = waiting.command === null;
  }
  setTimeout(ask, 1000);
};
void ask();
`;

const contentSecurityPolicy = [
  "default-src 'none'",
  `script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`,
  "connect-src 'self'",
  "style-src 'unsafe-inline'",
].join("; ");

// The colors are those of pico/ui's default theme.
export const waitingPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />
    <title>pico</title>
    <style>
      :root { color-scheme: light dark; }
      html, body { height: 100%; margin: 0; }
      body { display: grid; place-content: center; padding: 24px; box-sizing: border-box; font: 14px/1.6 ui-sans-serif, system-ui, sans-serif; background: light-dark(#ffffff, #09090b); color: light-dark(#09090b, #fafafa); }
      main { max-width: 560px; }
      h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
      p { margin: 0; color: light-dark(#6b6b74, #a1a1aa); }
      code { padding: 2px 6px; border-radius: 4px; background: light-dark(#f4f4f5, #27272a); color: light-dark(#09090b, #fafafa); font: 13px ui-monospace, monospace; overflow-wrap: anywhere; user-select: all; }
    </style>
  </head>
  <body>
    <main role="status">
      <h1 id="why"></h1>
      <p id="run" hidden>Run <code id="command"></code> in a terminal. This window then opens pico by itself.</p>
    </main>
    <script>${script}</script>
  </body>
</html>
`;
