import * as Effect from "effect/Effect";
import { Plugin, PluginData } from "@pico/kernel-api";
import { TranscriptApi } from "./api.ts";
import { openDatabase } from "./database.ts";
import { entries } from "./entries.ts";
import { sessions } from "./sessions.ts";
import { tail } from "./tail.ts";
import { makeWakeUps } from "./wake-ups.ts";

export const transcript = Plugin.define(TranscriptApi, {
  setup: () =>
    Effect.gen(function* () {
      const sql = yield* openDatabase(yield* PluginData.dir);
      const wakeUps = yield* makeWakeUps;
      const stored = sessions(sql);
      const log = entries(sql, wakeUps);
      return {
        create: { run: ({ id, cwd }) => Effect.orDie(stored.create(id, cwd)) },
        session: { run: ({ session }) => Effect.orDie(stored.find(session)) },
        delete: { run: ({ session }) => Effect.orDie(stored.delete(session)) },
        read: { run: (range) => Effect.orDie(log.read(range)) },
        tail: { run: () => tail(log, wakeUps) },
        send: {
          run: ({ session, id, text }, call) =>
            Effect.orDie(log.send(session, { id, from: call.by, text })),
        },
      };
    }),
});

export default transcript;
