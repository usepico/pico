import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { Conversation } from "@usepico/conversation-ui/api";
import { hiddenFrom, rangesOf } from "@usepico/rewind/api";
import type { Entry } from "@usepico/transcript/api";
import { Entries, Tabs, UiPlugin } from "@usepico/ui/client";
import { beginEdit, messageAt } from "./begin.ts";

const conversation = Conversation[Feature.TypeId].name;
const decodeProps = Schema.decodeUnknownOption(Conversation.props);

// The newest message of the user that no rewind took back.
export const newestMessage = (entries: ReadonlyArray<Entry>) => {
  const ranges = rangesOf(entries);
  return entries.findLast(
    (entry) =>
      Option.isSome(messageAt(entries, entry.seq)) && hiddenFrom(ranges, entry.seq) === undefined,
  );
};

export const editLast: UiPlugin.Command<"pico/rewind-ui/edit-last"> = {
  id: "pico/rewind-ui/edit-last",
  label: "Edit last message",
  run: Effect.gen(function* () {
    const { all } = yield* Tabs;
    const { near } = Option.getOrThrow(yield* Stream.runHead(all));
    const tab = near.find((each) => each.feature === conversation);
    const props = tab === undefined ? Option.none() : decodeProps(tab.props);
    if (tab === undefined || Option.isNone(props))
      return yield* new UiPlugin.CommandFailed({ message: "Open a session to edit its messages." });
    const { session } = props.value;
    const held = yield* (yield* Entries).of(session).pipe(
      Stream.runHead,
      Effect.orElseSucceed(() => Option.none<ReadonlyArray<Entry>>()),
    );
    const message = Option.flatMap(held, (entries) => Option.fromNullishOr(newestMessage(entries)));
    if (Option.isNone(message))
      return yield* new UiPlugin.CommandFailed({ message: "There is no message to edit." });
    yield* (yield* beginEdit)(session, message.value.seq);
    return { ...tab, where: "tab", focus: true };
  }),
};
