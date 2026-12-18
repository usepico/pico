// Runs pico/loop on a real kernel with the real pico/transcript and pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, and prints what each step wrote and sent.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { modelsPlugin } from "@usepico/models";
import type { Entry } from "@usepico/transcript/api";
import { fakeAnthropic, said } from "@usepico/models/testing";
import { asUi, authFile, dataDir, fable, I1, I2, readAll, runEnds, S1, until } from "./loop.ts";

const short = (text: string) => text.replace(/01KDVDN[0-9A-Z]{19}/gu, (id) => `…${id.slice(-4)}`);

const printEntries = (entries: ReadonlyArray<Entry>) =>
  Console.log(
    entries
      .map(({ seq, kind, key, data }) => {
        const shown =
          typeof data === "object" && data !== null && !Array.isArray(data)
            ? Object.fromEntries(
                Object.entries(data).map(([field, value]) => [
                  field,
                  field === "native" ? "…" : value,
                ]),
              )
            : data;
        return short(
          `  ${seq} ${kind}${key === null ? "" : ` key=${key}`} ${Formatter.format(shown)}`,
        );
      })
      .join("\n"),
  );

const messagesIn = (body: unknown) =>
  Formatter.format(
    typeof body === "object" && body !== null && "messages" in body ? body.messages : body,
  );

const main = Effect.gen(function* () {
  const dir = yield* dataDir;
  const file = yield* authFile(dir, "anthropic", "sk-ant-demo-0123456789");
  const first = fakeAnthropic([[said("先看一下电源")]]);
  yield* Console.log(`# kernel 1 on ${dir}`);
  yield* asUi(
    dir,
    { definition: modelsPlugin({ fetch: first.fetch }), settings: { authFile: file } },
    Effect.gen(function* () {
      const created = yield* Actions.call(LoopApi.actions.create, {
        id: S1,
        cwd: "/tmp/w",
        model: fable,
      });
      yield* Console.log(
        short(
          `pico/loop/create { id: ${S1}, cwd: "/tmp/w", model: ${Formatter.format(fable)} }\n  → ${Formatter.format(created)}`,
        ),
      );
      const sent = yield* Actions.call(LoopApi.actions.send, {
        session: S1,
        id: I1,
        text: "打印机打印不了",
      });
      yield* Console.log(
        short(
          `pico/loop/send { session: ${S1}, id: ${I1}, text: "打印机打印不了" }\n  → ${Formatter.format(sent)}`,
        ),
      );
      yield* Console.log("entries once the run ends:");
      yield* printEntries(yield* until(S1, runEnds(1)));
      const [request] = first.requests;
      yield* Console.log(
        `the fake model endpoint received ${first.requests.length} request: POST ${String(request?.url)}`,
      );
      yield* Console.log(`  body ${Formatter.formatJson(request?.body, { space: 2 })}`);
      yield* Console.log(
        `  header x-claude-code-session-id: ${String(request?.headers.get("x-claude-code-session-id"))}`,
      );
      yield* Console.log(`  session id S1:                     ${S1}`);
      const again = yield* Actions.call(LoopApi.actions.send, {
        session: S1,
        id: I2,
        text: "算了，查下墨盒",
      });
      yield* Console.log(
        short(
          `pico/loop/send { session: ${S1}, id: ${I2}, text: "算了，查下墨盒" }\n  → ${Formatter.format(again)}`,
        ),
      );
      yield* Effect.promise(() => first.requested(2));
      yield* Console.log(
        "the model endpoint holds the second request; kernel 1 stops with the run open:",
      );
      yield* printEntries(yield* readAll(S1));
    }),
  );
  const second = fakeAnthropic([[said("墨盒还有一半")]]);
  yield* Console.log(`\n# kernel 1 stopped; kernel 2 on the same dir, no call made`);
  yield* asUi(
    dir,
    { definition: modelsPlugin({ fetch: second.fetch }), settings: { authFile: file } },
    Effect.gen(function* () {
      const entries = yield* until(S1, runEnds(2));
      yield* Console.log("entries once the resumed run ends:");
      yield* printEntries(entries.slice(5));
      yield* Console.log(`  messages kernel 2 sent: ${messagesIn(second.requests[0]?.body)}`);
    }),
  );
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

await Effect.runPromise(main);
