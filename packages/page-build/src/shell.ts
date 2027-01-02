import type { PageContent } from "./page.ts";

// What an app's page is built from, the default export of its src/shell.ts. Paths are absolute.
export interface Shell {
  readonly page: string;
  readonly worker: string;
  // Copied as they are, by their names beside page.js: a path to read, or the bytes.
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  // Files of the shell's own program, copied beside the others but not part of the page: page.json lists
  // them apart, and no client is given them.
  readonly code?: Readonly<Record<string, string | Uint8Array>>;
  readonly html: (content: PageContent) => Promise<string>;
}
