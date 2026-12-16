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

it("gives a module that imports or re-exports a file with type text the file's bytes, as Bun does", async () => {
  expect(
    await load({
      "rules.md": "# Rules\r\nBe brief.\n",
      "notes.txt": "first\nsecond",
      "entry.ts": [
        "// 規則: the comment before the imports holds characters outside ASCII",
        'import rules from "./rules.md" with { type: "text" };',
        "export { default as notes } from './notes.txt' with { 'type': 'text' };",
        "export const texts = [rules];",
      ].join("\n"),
    }),
  ).toStrictEqual(
    expect.objectContaining({ texts: ["# Rules\r\nBe brief.\n"], notes: "first\nsecond" }),
  );
});

it("fails a module that imports a .md file without type text, which Bun would import as HTML", async () => {
  await expect(
    load({
      "rules.md": "# Rules\nBe brief.\n",
      "notes.txt": "first\nsecond",
      "entry.ts": [
        'import notes from "./notes.txt" with { type: "text" };',
        'import rules from "./rules.md";',
        "export const texts = [notes, rules];",
      ].join("\n"),
    }),
  ).rejects.toThrow(/^Parse failure/u);
});
