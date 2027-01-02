// Opens an installed pico app on a home through Playwright, as a user's window would open it, and checks it.
// Usage: bun smoke-app.ts --exe <pico.app/Contents/MacOS/pico | pico.exe> --home <dir> --version <version>
//   --path <PATH the app gets> [--message <text>] [--screenshot <png>]
// The app gets an empty user home, a user data directory of its own and --background, so it touches nothing
// of the machine's user.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { _electron } from "playwright";
import { hostPageOf } from "./host-page.ts";

const { values } = parseArgs({
  options: {
    exe: { type: "string" },
    home: { type: "string" },
    version: { type: "string" },
    path: { type: "string" },
    message: { type: "string" },
    screenshot: { type: "string" },
  },
});
const { exe, home, version, path, message, screenshot } = values;
if (exe === undefined || home === undefined || version === undefined || path === undefined) {
  console.error(
    "usage: bun smoke-app.ts --exe <exe> --home <dir> --version <version> --path <PATH>",
  );
  process.exit(64);
}

const fail = (text: string): never => {
  throw new Error(`smoke: ${text}`);
};

const userData = mkdtempSync(join(tmpdir(), "pico-smoke-data-"));
const user = mkdtempSync(join(tmpdir(), "pico-smoke-user-"));
const args = [`--user-data-dir=${userData}`, "--background", "--home", home];
const env = { PATH: path, HOME: user, USERPROFILE: user };
const app = await _electron.launch({ executablePath: exe, args, env }).catch((error: unknown) => {
  // Playwright reports only that the process failed to launch; what Electron printed says why.
  const run = spawnSync(exe, ["--enable-logging=stderr", ...args], {
    env,
    timeout: 15_000,
    encoding: "utf8",
  });
  process.stderr.write(
    `${exe} printed:\n${run.stdout}${run.stderr}exit ${run.status} ${run.signal}\n`,
  );
  throw error;
});
try {
  const running = await app.evaluate(({ app }) => app.getVersion());
  if (running !== version) fail(`the app reports version ${running}, not ${version}`);
  const page = await hostPageOf(app);
  await page.locator(".pico-bar").waitFor({ timeout: 60_000 });
  // While connected, the strip says nothing; otherwise it says so after a second.
  await page.waitForTimeout(3000);
  const line = (await page.locator("#root").textContent()) ?? "";
  if (line !== "") fail(`the window is not connected to ${home}: ${line}`);
  process.stdout.write(`the app ${running} is connected to ${home}\n`);
  // The loader writes here when the page's window code did not load and the app's copy ran instead.
  const failures = join(home, "logs", "window.log");
  if (existsSync(failures))
    fail(`the window code of the page did not load: ${readFileSync(failures, "utf8")}`);
  if (message !== undefined) {
    const section = page.locator('section[aria-label="New session"]');
    await section.getByRole("button", { name: /Select model/u }).click();
    await page.getByRole("option").first().waitFor();
    await page.getByRole("combobox", { name: "Search models" }).fill("opus-5-5");
    // The arrows pick the first match's effort; Enter then chooses it.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Model" }).waitFor({ state: "detached" });
    await section.getByRole("button", { name: /^(?:Workspace: |Choose a workspace$)/u }).click();
    await page.getByRole("menuitem", { name: "New workspace…" }).click();
    const form = page.getByRole("dialog", { name: "New workspace", exact: true });
    await form.getByRole("textbox", { name: "Name", exact: true }).fill("smoke");
    await form.getByRole("button", { name: /^Creat(?:e|ing…)$/u }).click();
    await form.waitFor({ state: "detached" });
    await section.getByRole("textbox", { name: "Message" }).fill(message);
    await section.getByRole("button", { name: "Send" }).click();
    const reply = `Reply to: ${message}`;
    await page.getByText(reply).first().waitFor({ timeout: 60_000 });
    process.stdout.write(`the window shows the reply "${reply}"\n`);
  }
  if (screenshot !== undefined) await page.screenshot({ path: screenshot });
} finally {
  await app.close();
}
