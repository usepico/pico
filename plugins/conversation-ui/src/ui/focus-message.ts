import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { Tabs, UiPlugin } from "@usepico/ui/client";
import { Conversation } from "../api.ts";

const conversation = Conversation[Feature.TypeId].name;

export const focusMessage: UiPlugin.Command<"pico/conversation-ui/focus-message"> = {
  id: "pico/conversation-ui/focus-message",
  label: "Focus message field",
  run: Effect.gen(function* () {
    const { all } = yield* Tabs;
    const { near } = Option.getOrThrow(yield* Stream.runHead(all));
    const tab = near.find((each) => each.feature === conversation);
    if (tab === undefined)
      return yield* new UiPlugin.CommandFailed({ message: "Open a session to write in it." });
    return { ...tab, where: "tab", byKey: true };
  }),
};
