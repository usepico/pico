import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { Page, PageFile, PageId, type ShellName } from "./page.ts";

export const ShellPage = Schema.Struct({ id: PageId, files: Schema.Array(PageFile) });
export type ShellPage = typeof ShellPage.Type;

export type ShellFile =
  | { readonly _tag: "File"; readonly bytes: Uint8Array }
  | { readonly _tag: "NoSuchPage" }
  | { readonly _tag: "NoSuchFile" };

// The page's own files of a shell, or undefined when the home has no page with that id. The window's code
// is not among them.
export const shellPage = (home: string, id: string, shell: ShellName) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!Schema.is(PageId)(id)) return undefined;
    const page = yield* Effect.flatMap(
      fs.readFileString(`${home}/page/${id}/page.json`),
      Schema.decodeEffect(Page),
    );
    return { id: page.id, files: page.shells[shell] } satisfies ShellPage;
  }).pipe(Effect.orElseSucceed(() => undefined));

// A file of a page's shell. The path is looked up in the page's own list and never joined from what the
// caller sent, so nothing but a listed file can be read.
export const shellFile = (home: string, id: string, shell: ShellName, path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const page = yield* shellPage(home, id, shell);
    if (page === undefined) return { _tag: "NoSuchPage" } satisfies ShellFile;
    const listed = page.files.find((file) => file.path === path);
    if (listed === undefined) return { _tag: "NoSuchFile" } satisfies ShellFile;
    // A page removed after its list was read leaves no file.
    return yield* fs.readFile(`${home}/page/${id}/${shell}/${listed.path}`).pipe(
      Effect.map((bytes): ShellFile => ({ _tag: "File", bytes })),
      Effect.orElseSucceed((): ShellFile => ({ _tag: "NoSuchPage" })),
    );
  });
