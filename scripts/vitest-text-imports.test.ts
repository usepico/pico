import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { afterEach, expect, it } from "vitest";
import { textImports } from "./vitest-text-imports.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Loads entry.ts from a directory that holds files, through a Vite server with textImports.
const load = async (files: Record<string, string>): Promise<Record<string, unknown>> => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "text-imports-")));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  const server = await createServer({
    configFile: false,
    root,
    plugins: [textImports],
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
  });
  try {
    return await server.ssrLoadModule(join(root, "entry.ts"));
  } finally {
    await server.close();
  }
};

it("gives a module that imports a file with type text the file's bytes, as Bun does", async () => {
  expect(
    await load({
      "rules.md": "# Rules\r\nBe brief.\n",
      "notes.txt": "first\nsecond",
      "entry.ts": [
        "// 規則: the comment before the imports holds characters outside ASCII",
        'import rules from "./rules.md" with { type: "text" };',
        'import tone from "./tone.js";',
        "import notes from './notes.txt' with { 'type': 'text' };",
        "export const texts = [rules, tone];",
        "export { notes };",
      ].join("\n"),
      "tone.md": "Be kind.",
      "tone.js":
        'import tone from "./tone.md" with /* a comment */ { type: "text" };\nexport default tone;\n',
    }),
  ).toStrictEqual(
    expect.objectContaining({
      texts: ["# Rules\r\nBe brief.\n", "Be kind."],
      notes: "first\nsecond",
    }),
  );
});

it("drops one byte order mark from the start of a text import, as Bun does", async () => {
  expect(
    await load({
      "one.md": "\uFEFFÉ🙂\r\nend\n",
      "two.md": "\uFEFF\uFEFFend\n",
      "entry.ts": [
        'import one from "./one.md" with { type: "text" };',
        'import two from "./two.md" with { type: "text" };',
        "export const texts = [one, two];",
      ].join("\n"),
    }),
  ).toStrictEqual(expect.objectContaining({ texts: ["É🙂\r\nend\n", "\uFEFFend\n"] }));
});

it("fails a module that imports a .md file without type text, which Bun would import as HTML", async () => {
  await expect(
    load({
      "rules.md": 'export default "unsafe";\n',
      "notes.txt": "first\nsecond",
      "entry.ts": [
        'import notes from "./notes.txt" with { type: "text" };',
        'import rules from "./rules.md";',
        "export const texts = [notes, rules];",
      ].join("\n"),
    }),
  ).rejects.toThrow(/rules\.md is imported without with \{ type: "text" \}/u);
});

it("fails a module that re-exports a .md file with type text, which Bun imports as HTML", async () => {
  await expect(
    load({
      "rules.md": "# Rules\nBe brief.\n",
      "entry.ts": 'export { default as rules } from "./rules.md" with { type: "text" };\n',
    }),
  ).rejects.toThrow(/rules\.md is imported without with \{ type: "text" \}/u);
});

it("leaves a module that is not a script alone, whatever its text says", async () => {
  expect(
    await load({
      "theme.css": "/* with { */\n.class { color: red; }\n",
      "entry.ts": 'import "./theme.css";\nexport const loaded = true;\n',
    }),
  ).toStrictEqual(expect.objectContaining({ loaded: true }));
});
