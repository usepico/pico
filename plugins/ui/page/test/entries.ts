// The window's Entries over a real pico/server that runs pico/transcript and pico/conversation-ui, and
// a device database in a file, so that a test can stop either and open them again. It records what
// the window asks pico/server for and what a stream gives its reader.
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { tempDir } from "@usepico/kernel/testing";
import conversationUi from "@usepico/conversation-ui";
import { s1, s1Entries } from "@usepico/conversation-ui/testing";
import transcript from "@usepico/transcript";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import ui from "@usepico/ui";
import { Daemon, Drafts, Entries, EntriesFailed } from "@usepico/ui/client";
import {
  Connection,
  DaemonLive,
  DraftsLive,
  DraftStore,
  EntriesLive,
  type Leaving,
} from "@usepico/ui-page/front-end";
import { deviceDbAt, makeDirectory, picoHome, startServer } from "@usepico/ui-page/testing";
import { retryNow, serverFileIn } from "./source.ts";

export const s2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];
type Link = Effect.Success<Context.Service.Shape<typeof Connection>["link"]>;

// Lets other fibers and sockets run until check holds.
export const until = (what: string, check: () => boolean) =>
  Effect.yieldNow.pipe(
    Effect.repeat({ until: check, times: 500_000 }),
    Effect.andThen(Effect.suspend(() => (check() ? Effect.void : Effect.die(`never: ${what}`)))),
  );

// Long enough for an answer that should not come to arrive.
export const quiet = Effect.yieldNow.pipe(Effect.repeat({ times: 10_000 }), Effect.asVoid);

export const makePico = Effect.gen(function* () {
  const { home, serverDir } = yield* picoHome;
  yield* makeDirectory(`${home}/data/@usepico/transcript`);
  const plugins = [
    { name: "@usepico/transcript", definition: transcript },
    { name: "@usepico/ui", definition: ui },
  ];
  // Calls an action over a connection of its own.
  const { create, write } = TranscriptApi.actions;
  const call: Context.Service.Shape<typeof Daemon>["call"] = (action, input) =>
    Effect.gen(function* () {
      const context = yield* Layer.build(
        DaemonLive.pipe(Layer.provideMerge(Connection.layer(serverFileIn(serverDir)))),
      );
      yield* Context.get(context, Connection).links.pipe(
        Stream.filter(({ _tag }) => _tag === "Connected"),
        Stream.runHead,
      );
      return yield* Context.get(context, Daemon).call(action, input);
    }).pipe(Effect.scoped);
  return {
    serverDir,
    start: startServer(home, serverDir, [
      ...plugins,
      { name: "@usepico/conversation-ui", definition: conversationUi },
    ]),
    startWithoutConversationUi: startServer(home, serverDir, plugins),
    write: (session: SessionId, first: NewEntry, ...more: ReadonlyArray<NewEntry>) =>
      Effect.flatMap(call(write, { session, entries: [first, ...more] }), (answer) =>
        answer._tag === "Written" ? Effect.succeed(answer.seqs) : Effect.die(answer),
      ),
    create: (id: SessionId) => call(create, { id, cwd: "/tmp" }),
    remove: (session: SessionId) => call(TranscriptApi.actions.delete, { session }),
  };
});

export type Pico = Effect.Success<typeof makePico>;

// S1 with its two batches, and S2 with a note.
export const withSessions = (pico: Pico, s1: SessionId) =>
  Effect.gen(function* () {
    const [first, ...more] = s1Entries;
    if (first === undefined) return yield* Effect.die("no entries");
    yield* pico.create(s1);
    yield* pico.write(s1, first, ...more);
    yield* pico.create(s2);
    yield* pico.write(s2, note("in S2"));
  });

export const note = (data: Schema.Json): NewEntry => ({ kind: "acme/note", data });
export const model = (name: string): NewEntry => ({
  kind: "model",
  data: { model: { provider: "anthropic", model: name } },
});

interface Asked {
  readonly action: string;
  readonly input: Schema.Json;
}

type Database = Layer.Layer<KeyValueStore.KeyValueStore | SqlClient.SqlClient | Leaving>;

export const openWindow = (
  { serverDir }: Pick<Pico, "serverDir">,
  file: string | Database,
  keyPrefix = "a/",
  wasDeleted: { readonly held?: boolean; readonly delayMillis?: number } = {},
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const close = Scope.close(scope, Exit.void);
    yield* Effect.addFinalizer(() => close);
    const asked: Array<Asked> = [];
    const received: Array<Asked> = [];
    const answered: Array<string> = [];
    let open = 0;
    let garbled = false;
    const answerDelay = Duration.millis(wasDeleted.delayMillis ?? 0);
    // While one is closed, the answers of its action stay on their way to the window.
    const gates = {
      details: yield* Latch.make(true),
      outline: yield* Latch.make(true),
      // Closed, it holds back the question whether a session was deleted, until it opens.
      // The option held starts it closed, before the connection runs.
      wasDeleted: yield* Latch.make(!wasDeleted.held),
    };
    const recording = (link: Link): Link =>
      link._tag !== "Connected"
        ? link
        : {
            ...link,
            client: {
              call: (action, input, options) => {
                asked.push({ action, input });
                const answer =
                  action === "pico/transcript/was-deleted"
                    ? Effect.andThen(
                        gates.wasDeleted.await,
                        Effect.andThen(
                          Effect.sleep(answerDelay),
                          link.client.call(action, input, options),
                        ),
                      )
                    : link.client.call(action, input, options);
                return action === "pico/conversation-ui/details"
                  ? Effect.tap(answer, () =>
                      Effect.andThen(
                        Effect.sync(() => answered.push(action)),
                        gates.details.await,
                      ),
                    )
                  : answer;
              },
              subscribe: (action, input) =>
                Effect.gen(function* () {
                  asked.push({ action, input });
                  if (action === "pico/conversation-ui/outline") {
                    open += 1;
                    yield* Effect.addFinalizer(() => Effect.sync(() => void (open -= 1)));
                  }
                  if (action === "pico/conversation-ui/outline" && garbled)
                    return Stream.make("not entries");
                  return Stream.tap(yield* link.client.subscribe(action, input), (item) =>
                    Effect.andThen(
                      Effect.sync(() => received.push({ action, input: item })),
                      action === "pico/conversation-ui/outline" ? gates.outline.await : Effect.void,
                    ),
                  );
                }),
            },
          };
    // One recorded link for each real one, as a reader may compare them.
    const links = new WeakMap<Link, Link>();
    const recorded = (link: Link) => {
      const known = links.get(link) ?? recording(link);
      links.set(link, known);
      return known;
    };
    const context = yield* Layer.buildWithScope(
      EntriesLive(keyPrefix).pipe(
        Layer.provide(DaemonLive),
        Layer.provideMerge(DraftsLive),
        Layer.provide(DraftStore.layer(keyPrefix)),
        Layer.provideMerge(
          Layer.effect(
            Connection,
            Connection.useSync((real) =>
              Connection.of({
                link: Effect.map(real.link, recorded),
                links: Stream.map(real.links, recorded),
              }),
            ),
          ).pipe(Layer.provide(Connection.layer(serverFileIn(serverDir)))),
        ),
        Layer.provide(typeof file === "string" ? Layer.orDie(deviceDbAt(file)) : file),
      ),
      scope,
    );
    const connection = Context.get(context, Connection);
    const linked = (tag: Link["_tag"]) =>
      connection.links.pipe(
        Stream.filter((link) => link._tag === tag),
        Stream.runHead,
      );
    const of = (all: ReadonlyArray<Asked>, name: string) =>
      all
        .filter(
          ({ action }) => action === (name.includes("/") ? name : `pico/conversation-ui/${name}`),
        )
        .map(({ input }) => input);
    return {
      entries: Context.get(context, Entries),
      drafts: Context.get(context, Drafts),
      close,
      gates,
      asked: (name: string) => of(asked, name),
      received: (name: string) => of(received, name),
      // The answers that came from pico/server, also those a gate still holds.
      answered: (name: string) =>
        answered.filter((action) => action === `pico/conversation-ui/${name}`).length,
      // Whether each outline that starts from now on answers what its schema rejects.
      garbleOutlines: (on: boolean) => {
        garbled = on;
      },
      openOutlines: () => open,
      linked,
      // After pico/server stops, runs start and waits for the window to connect again.
      reconnect: <A, E, R>(start: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          yield* linked("Disconnected");
          const started = yield* start;
          yield* retryNow;
          yield* linked("Connected");
          return started;
        }),
      // What the stream gives its reader until leave, and how it ended.
      read: <A, E>(stream: Stream.Stream<A, E>) =>
        Effect.gen(function* () {
          const seen: Array<A> = [];
          const ended: Array<Exit.Exit<void, E>> = [];
          const reader = yield* Scope.fork(scope, "sequential");
          yield* Stream.runForEach(stream, (value) => Effect.sync(() => seen.push(value))).pipe(
            Effect.onExit((exit) => Effect.sync(() => ended.push(exit))),
            Effect.exit,
            Effect.forkIn(reader),
          );
          return {
            seen,
            ended,
            leave: Scope.close(reader, Exit.void),
          };
        }),
    };
  });

export const isDeleted = [Exit.fail(EntriesFailed.Deleted())];

export const firstBatch = [Seq.make(4), Seq.make(5), Seq.make(6), Seq.make(7)] as const;

// A device that has S1, with its first batch in full, and S2, both opened once in a window since
// closed, and the pico they come from, still running.
export const seenBefore = Effect.gen(function* () {
  const pico = yield* makePico;
  const server = yield* pico.start;
  yield* withSessions(pico, s1);
  const file = `${yield* tempDir}/device.db`;
  const window = yield* openWindow(pico, file);
  const one = yield* window.read(window.entries.of(s1));
  const two = yield* window.read(window.entries.of(s2));
  yield* until("both sessions", () => one.seen.length > 0 && two.seen.length > 0);
  const loading = yield* window.read(window.entries.load(s1, firstBatch));
  yield* until("the first batch", () => loading.ended.length > 0);
  yield* window.close;
  return { pico, server, file };
});
