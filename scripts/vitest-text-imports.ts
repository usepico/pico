import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

const attributes = /\bwith\b/u;
const script = /\.[cm]?[jt]sx?$/u;
const text = "?text";

// Bun imports a file `with { type: "text" }` as its contents, and a .md file without it as HTML.
// Vite drops import attributes before it resolves an import, so each text import gets a ?text query.
export const textImports: Plugin = {
  name: "text-imports",
  transform(code, id) {
    if (!script.test(id.split("?", 1)[0] ?? id) || !attributes.test(code)) return null;
    // Bun 1.4.5 reads no attributes on a re-export, so it imports a re-exported .md file as HTML.
    const ends = this.parse(code).body.flatMap((node) =>
      node.type === "ImportDeclaration" &&
      node.attributes.some(
        ({ key, value }) =>
          (key.type === "Identifier" ? key.name : key.value) === "type" && value.value === "text",
      )
        ? [node.source.end - 1]
        : [],
    );
    if (ends.length === 0) return null;
    let marked = code;
    for (const end of ends.toReversed())
      marked = `${marked.slice(0, end)}${text}${marked.slice(end)}`;
    return { code: marked, map: null };
  },
  load: {
    // Before Vite's asset plugin, which loads a .txt file with any query as its URL.
    order: "pre",
    handler(id) {
      if (id.endsWith(text)) {
        // Bun drops one byte order mark from the start of a text import.
        const contents = readFileSync(id.slice(0, -text.length), "utf8").replace(/^\uFEFF/u, "");
        return `export default ${JSON.stringify(contents)};`;
      }
      if (id.endsWith(".md"))
        this.error(
          `${id} is imported without with { type: "text" }, so Bun would import it as HTML`,
        );
      return null;
    },
  },
};
