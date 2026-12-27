import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { PageFile, PageId } from "./page.ts";

export const PhonePage = Schema.Struct({ id: PageId, files: Schema.Array(PageFile) });
export type PhonePage = typeof PhonePage.Type;

export type PhoneFile =
  | { readonly _tag: "File"; readonly bytes: Uint8Array }
  | { readonly _tag: "NoSuchPage" }
  | { readonly _tag: "NoSuchFile" };

// The files of a page's phone shell, or undefined when the home has no page with that id.
export const phonePage = (home: string, id: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!Schema.is(PageId)(id)) return undefined;
    const page = yield* Effect.flatMap(
      fs.readFileString(`${home}/page/${id}/page.json`),
      Schema.decodeEffect(
        Schema.fromJsonString(
          Schema.Struct({ id: PageId, shells: Schema.Struct({ phone: Schema.Array(PageFile) }) }),
        ),
      ),
    );
    return { id: page.id, files: page.shells.phone } satisfies PhonePage;
  }).pipe(Effect.orElseSucceed(() => undefined));

// A file of a page's phone shell. The path is looked up in the page's own list and never joined from
// what the caller sent, so nothing but a listed file can be read.
export const phoneFile = (home: string, id: string, path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const page = yield* phonePage(home, id);
    if (page === undefined) return { _tag: "NoSuchPage" } satisfies PhoneFile;
    const listed = page.files.find((file) => file.path === path);
    if (listed === undefined) return { _tag: "NoSuchFile" } satisfies PhoneFile;
    // A page removed after its list was read leaves no file.
    return yield* fs.readFile(`${home}/page/${id}/phone/${listed.path}`).pipe(
      Effect.map((bytes): PhoneFile => ({ _tag: "File", bytes })),
      Effect.orElseSucceed((): PhoneFile => ({ _tag: "NoSuchPage" })),
    );
  });
