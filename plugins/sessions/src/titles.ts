import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Actions } from "@usepico/kernel-api";
import { TitlesApi, titleIn, titleKind, titleOf } from "@usepico/titles/api";
import { TranscriptApi, type SessionId } from "@usepico/transcript/api";
import { titleNotSet } from "./model-text.ts";

const setTitleWait = Duration.seconds(5);

const storedTitle = (child: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session: child,
      where: { _tag: "In", field: "kind", values: [titleKind] },
      limit: 1,
    }),
    ({ entries }) => titleIn(entries) ?? undefined,
  );

export const childTitle = (child: SessionId) =>
  Effect.map(storedTitle(child), (stored) => stored ?? child);

const warn = (child: SessionId, reason: string) => Effect.logWarning(titleNotSet(child, reason));

export const giveTitle = (child: SessionId, title: string | undefined, prompt: string) =>
  Effect.gen(function* () {
    const stored = title ?? titleOf({ text: prompt });
    if (stored === null) return;
    const set = yield* Actions.find(TitlesApi.actions.set);
    if (Option.isNone(set)) return;
    const answer = yield* set.value({ session: child, title: stored }, { timeout: setTitleWait });
    if (answer._tag !== "Set") yield* warn(child, `pico/titles/set answered ${answer._tag}`);
  }).pipe(Effect.catchTag("ActionFailed", (failed) => warn(child, failed.message)));

export const nameFromPrompt = (child: SessionId, prompt: string) =>
  Effect.flatMap(storedTitle(child), (stored) =>
    stored === undefined ? giveTitle(child, undefined, prompt) : Effect.void,
  );
