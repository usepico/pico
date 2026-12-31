import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { MentionsApi } from "@usepico/mentions/api";
import { TranscriptApi, sessionMention } from "./api.ts";
import { openDatabase } from "./database.ts";
import { entries } from "./entries.ts";
import { follow } from "./follow.ts";
import { SessionId } from "./ids.ts";
import { sessions } from "./sessions.ts";
import { tail } from "./tail.ts";
import { makeWakeUps, watched } from "./wake-ups.ts";

export const transcript = Plugin.define(TranscriptApi, {
  setup: () =>
    Effect.gen(function* () {
      const sql = yield* openDatabase(yield* Paths.data);
      const written = yield* makeWakeUps;
      const listed = yield* makeWakeUps;
      const stored = sessions(sql, Effect.andThen(listed.wake, written.wake));
      const log = entries(sql, written);
      const isSession = Schema.is(SessionId);
      yield* Hooks.on(
        MentionsApi.hooks.expand,
        (items) =>
          Effect.succeed(
            items.map((item) =>
              item.type === sessionMention && isSession(item.id)
                ? { ...item, text: item.id }
                : item,
            ),
          ),
        { stage: "extend" },
      );
      return {
        create: { run: ({ id, cwd }) => Effect.orDie(stored.create(id, cwd)) },
        "was-deleted": { run: ({ session }) => Effect.orDie(stored.wasDeleted(session)) },
        "deleted-sessions": { run: () => Effect.orDie(stored.deleted) },
        session: { run: ({ session }) => Effect.orDie(stored.find(session)) },
        list: { run: () => Effect.orDie(stored.list) },
        sessions: { run: () => watched(listed, Effect.orDie(stored.list)) },
        delete: { run: ({ session }) => Effect.orDie(stored.delete(session)) },
        read: { run: (range) => Effect.orDie(log.read(range)) },
        first: { run: (input) => Effect.orDie(log.first(input)) },
        newest: { run: (input) => Effect.orDie(log.newest(input)) },
        across: { run: (input) => Effect.orDie(log.across(input)) },
        head: { run: () => Effect.orDie(log.head) },
        tail: { run: () => tail(log, written) },
        follow: { run: (input) => follow(log, stored, written, input) },
        write: { run: (write) => Effect.orDie(log.write(write)) },
      };
    }),
});

export default transcript;
