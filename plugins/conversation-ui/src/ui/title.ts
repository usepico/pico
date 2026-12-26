import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Input, titleOf } from "@usepico/loop/api";
import type { Entry, SessionId } from "@usepico/transcript/api";
import { type DraftTitle, draftTitle, Drafts, Entries } from "@usepico/ui/client";
import { type Page, pageOf } from "./page.ts";

const decodeInput = Schema.decodeUnknownOption(Input);

// As pico/loop/titles gives it.
const titleIn = (entries: ReadonlyArray<Entry>): string | null => {
  for (const { kind, data } of entries) {
    const input = kind === "input" ? decodeInput(data) : Option.none();
    if (Option.isSome(input) && input.value.notice !== true) return titleOf(input.value);
  }
  return null;
};

type Read =
  | { readonly _tag: "Unread" }
  | { readonly _tag: "Held"; readonly title: string | null }
  | { readonly _tag: "Failed" }
  | { readonly _tag: "Deleted" };

const nothing = { text: "", images: [], messages: [] };

// What the tab of a conversation is called, or undefined while nothing tells whether the session has a
// title, so that the tab keeps the one it has.
const titleNow = (read: Read, page: Page, draft: string | null) => {
  if (read._tag === "Deleted") return "Deleted session";
  if (page._tag === "Discarded") return "Discarded draft";
  if (page._tag === "Session" && read._tag === "Unread") return undefined;
  return (
    (read._tag === "Held" ? read.title : null) ??
    draft ??
    (read._tag === "Failed" ? "Session" : "New session")
  );
};

export const conversationTitle = ({ session }: { readonly session: SessionId }) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const drafts = yield* Drafts;
      const entries = yield* Entries;
      const read = Stream.concat(
        Stream.succeed<Read>({ _tag: "Unread" }),
        entries.of(session).pipe(
          Stream.map((held): Read => ({ _tag: "Held", title: titleIn(held) })),
          Stream.catch(({ _tag }) => Stream.succeed<Read>({ _tag })),
        ),
      );
      return Stream.zipLatestAll(read, drafts.all, drafts.discarded).pipe(
        Stream.mapAccum(
          (): DraftTitle => ({ title: null, sending: null }),
          (last, [read, all, discarded]) => {
            const draft = draftTitle(all.find((each) => each.session === session) ?? nothing, last);
            const title = titleNow(read, pageOf(session, all, discarded), draft.title);
            return [draft, title === undefined ? [] : [title]] as const;
          },
        ),
        Stream.changes,
      );
    }),
  );
