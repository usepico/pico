import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

export const pageEmbedType = "pico/html/page";

export const pageLimit = 1024 * 1024;

export const PageHash = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u, { expected: "a sha256 in lowercase hex" }),
).pipe(Schema.brand("PageHash"));

const PageName = Schema.String.check(
  Schema.isPattern(/^(?!\.{1,2}$)[^/\0]+$/u, {
    expected: "a file name without / or a NUL, other than . and ..",
  }),
  Schema.makeFilter(
    (name) => new TextEncoder().encode(name).length <= 255 || "at most 255 bytes long",
  ),
);

export const PageRef = Schema.Struct({ session: SessionId, hash: PageHash, name: PageName });
export type PageRef = typeof PageRef.Type;

export const HtmlApi = Plugin.api("pico/html", {
  actions: {
    read: Action.define({
      description:
        "Read the copy of an HTML page that pico/html made when a reply was written: the absolute path of the copy, whose file name is the name of the page's file, and its text. The copy is kept until its session is deleted. Fails, with the same message each time, when the copy is missing, damaged or not named by a file name.",
      input: PageRef,
      output: Schema.Struct({ path: Schema.String, text: Schema.String }),
    }),
  },
});
