import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { type ActionName, Actions } from "@usepico/kernel-api";
import type { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { MarkdownUiApi } from "./plugin-api.ts";

type Reply = typeof LoopApi.hooks.reply.value.Type;

export type EmbedOf<E, R> = (
  file: string,
  session: SessionId,
) => Effect.Effect<Schema.Json | undefined, E, R>;

const budget = Duration.seconds(5);

const hasScheme = (destination: string) => /^[a-z][a-z\d+.-]*:/iu.test(destination);

const percentDecoded = (destination: string) => {
  try {
    return decodeURIComponent(destination);
  } catch {
    return destination;
  }
};

export const replyEmbeds =
  <E, R>(options: { type: ActionName; homedir: string; embed: EmbedOf<E, R> }) =>
  (reply: Reply) =>
    Effect.gen(function* () {
      const destinations = yield* Actions.find(MarkdownUiApi.actions.destinations);
      if (Option.isNone(destinations)) return reply;
      const taken = new Set(reply.embeds.map(({ path }) => path));
      const listed = yield* destinations.value({
        texts: reply.content.flatMap((part) => (part.type === "text" ? [part.text] : [])),
      });
      const paths = new Set(listed.filter((path) => !taken.has(path)));
      const found = new Map<string, Schema.Json>();
      const located = (path: string) => {
        if (path.startsWith("~/")) return `${options.homedir}/${path.slice(2)}`;
        return path.startsWith("/") ? path : `${reply.cwd}/${path}`;
      };
      const embed = Effect.fnUntraced(function* (path: string) {
        for (const file of new Set([located(path), located(percentDecoded(path))])) {
          const data = yield* options.embed(file, reply.session);
          if (data === undefined) continue;
          found.set(path, data);
          return;
        }
      });
      const embedding = Effect.forEach(
        [...paths].filter((path) => !hasScheme(path)),
        (path) =>
          Effect.catchCause(embed(path), (cause) =>
            Effect.logWarning(`the destination ${path} of a reply stays a link`, cause),
          ),
        { concurrency: 4, discard: true },
      );
      // Opening a file on a hung mount cannot be interrupted, so nothing waits for the embedding to end.
      yield* Effect.acquireUseRelease(
        Effect.forkDetach(embedding),
        (fiber) => Effect.timeoutOption(Fiber.join(fiber), budget),
        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),
      );
      const added = [...paths].flatMap((path) => {
        const data = found.get(path);
        return data === undefined ? [] : [{ path, type: options.type, data }];
      });
      return { ...reply, embeds: [...reply.embeds, ...added] };
    });
