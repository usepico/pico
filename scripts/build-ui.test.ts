import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildUi } from "./build-ui.ts";
import { out, repo, roots, tempPackage } from "./test/plugin-package.ts";

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const packageWith = (files: Record<string, string>) =>
  tempPackage({
    "package.json": JSON.stringify({ name: "@acme/plugin-ui", exports: { "./ui": "./ui.ts" } }),
    ...files,
  });

// Runs a build with this repo's effect where the phone app's page has its own.
const run = async (code: string) => {
  const dir = out();
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
  writeFileSync(join(dir, "ui.js"), code);
  return import(join(dir, "ui.js"));
};

describe("buildUi", () => {
  it("bundles a ./ui export into one browser module that leaves every import of effect to the page, with the CSS of its modules as pico/ui/stylesheet in the order they run", async () => {
    const code = await buildUi(
      packageWith({
        "ui.ts": `import * as Effect from "effect/Effect";
import { Html } from "effect/ui/html";
import b from "./b.module.css";
import a from "./a.module.css";
export const html = Html;
export default Effect.runSync(Effect.succeed([b.row, a.row]));
`,
        "a.module.css": ".row { color: var(--destructive); }",
        "b.module.css": ".row:hover { background: var(--muted); }",
      }),
    );
    const imports = new Bun.Transpiler({ loader: "js" }).scanImports(code);
    expect(imports.map(({ path }) => path).toSorted()).toEqual(["effect/Effect", "effect/ui/html"]);
    const { default: rows, ["pico/ui/stylesheet"]: css } = await run(code);
    expect(css).toBe(
      `.${rows[0]}:hover{background:var(--muted)}.${rows[1]}{color:var(--destructive)}`,
    );
  }, 60_000);

  it.each([
    [
      "a module effect keeps to itself",
      { "ui.ts": 'export { default } from "effect/internal/core";\n' },
      "ui.ts imports effect/internal/core, which is not a public module of effect",
    ],
    [
      "a module of effect that needs Node",
      { "ui.ts": 'export { default } from "effect/ui/html/HtmlServerVite";\n' },
      "ui.ts imports effect/ui/html/HtmlServerVite, which has no browser build: dist/ui/html/HtmlServerVite.js -> ",
    ],
  ])(
    "refuses a ./ui export that imports %s, naming the importing file and the module",
    async (_, files, refusal) => {
      const error = await buildUi(packageWith(files)).catch((failed: unknown) => failed);
      expect(error).toMatchObject({ errors: [{ message: expect.stringContaining(refusal) }] });
    },
    60_000,
  );
});
