import type { PageContent } from "./page.ts";

// What an app's page is built from, the default export of its src/shell.ts. Paths are absolute.
export interface Shell {
  readonly page: string;
  readonly worker: string;
  // Copied as they are, by their names beside page.js.
  readonly files: Readonly<Record<string, string>>;
  readonly html: (content: PageContent) => Promise<string>;
}
