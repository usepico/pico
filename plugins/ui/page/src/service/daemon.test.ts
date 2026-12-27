import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import todo from "@acme/todo";
import { TodoApi } from "@acme/todo/api";
import { Disconnected } from "@usepico/server/protocol";
import { Daemon } from "@usepico/ui/client";
import { Connection, DaemonLive } from "@usepico/ui-page/front-end";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { retryNow, serverFileIn } from "../../test/source.ts";

const withTodo = [{ name: "@acme/todo", definition: todo }];

type Link = Effect.Success<Context.Service.Shape<typeof Connection>["link"]>;

// The plugin-facing Daemon over the window's connection to the pico/server in serverDir, with the
// name of each action it sends over that connection in sent.
const daemonAt = (serverDir: string) =>
  Effect.gen(function* () {
    const sent: Array<string> = [];
    const counted = (link: Link): Link =>
      link._tag === "Connected"
        ? {
            ...link,
            client: {
              ...link.client,
              call: (action, input, options) => {
                sent.push(action);
                return link.client.call(action, input, options);
              },
            },
          }
        : link;
    const counting = Layer.effect(
      Connection,
      Connection.useSync((real) =>
        Connection.of({
          link: Effect.map(real.link, counted),
          links: Stream.map(real.links, counted),
        }),
      ),
    );
    const context = yield* Layer.build(
      DaemonLive.pipe(
        Layer.provide(counting),
        Layer.provideMerge(Connection.layer(serverFileIn(serverDir))),
      ),
    );
    const connection = Context.get(context, Connection);
    // Waits until the connection is in a state with this tag and, when given, this reason.
    const linked = (tag: "Connected" | "Disconnected", reason?: string) =>
      connection.links.pipe(
        Stream.filter(
          (link) =>
            link._tag === tag &&
            (reason === undefined || ("reason" in link && link.reason === reason)),
        ),
        Stream.runHead,
      );
    return { daemon: Context.get(context, Daemon), linked, sent };
  });

describe("Daemon in the window", () => {
  it.effect("calls an action with its input encoded and its output decoded", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, withTodo);
      const { daemon, linked } = yield* daemonAt(serverDir);
      yield* linked("Connected");
      expect(yield* daemon.call(TodoApi.actions.add, { text: "buy milk" })).toBe(1);
      expect(yield* daemon.call(TodoApi.actions.add, { text: "from agent" })).toBe(2);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails a call whose input the action's schema rejects with Failed and sends nothing, and a call while disconnected with Offline and the reason the connection status shows",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const server = yield* startServer(home, serverDir, withTodo);
        const { daemon, linked, sent } = yield* daemonAt(serverDir);
        yield* linked("Connected");
        expect(yield* Effect.flip(daemon.call(TodoApi.actions.add, { text: "" }))).toStrictEqual({
          _tag: "Failed",
          message:
            'invalid input for acme/todo/add: Expected a value with a length of at least 1 at ["text"]',
        });
        expect(sent).toStrictEqual([]);
        expect(yield* daemon.call(TodoApi.actions.add, { text: "buy milk" })).toBe(1);
        expect(sent).toStrictEqual(["acme/todo/add"]);

        yield* server.stop;
        yield* linked("Disconnected");
        yield* retryNow;
        const notRunning = `pico/server is not running: ${serverDir}/server.json does not exist`;
        yield* linked("Disconnected", notRunning);
        expect(
          yield* Effect.flip(daemon.call(TodoApi.actions.add, { text: "buy milk" })),
        ).toStrictEqual({ _tag: "Offline", reason: notRunning });
        expect(yield* Effect.flip(daemon.call(TodoApi.actions.add, { text: "" }))).toMatchObject({
          _tag: "Failed",
        });
        expect(sent).toStrictEqual(["acme/todo/add"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a subscription going across a restart of pico/server, with the new daemon's answers",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const first = yield* startServer(home, serverDir, withTodo);
        const { daemon, linked } = yield* daemonAt(serverDir);
        const seen = yield* Queue.unbounded<ReadonlyArray<string>>();
        const watching = yield* daemon.subscribe(TodoApi.actions.watch, {}).pipe(
          Stream.runForEach((todos) =>
            Queue.offer(
              seen,
              todos.map(({ text }) => text),
            ),
          ),
          Effect.forkScoped,
        );
        expect(yield* Queue.take(seen)).toStrictEqual([]);
        yield* daemon.call(TodoApi.actions.add, { text: "buy milk" });
        expect(yield* Queue.take(seen)).toStrictEqual(["buy milk"]);

        yield* first.stop;
        yield* linked("Disconnected");
        yield* startServer(home, serverDir, withTodo);
        yield* retryNow;
        expect(yield* Queue.take(seen)).toStrictEqual([]);
        yield* daemon.call(TodoApi.actions.add, { text: "after the restart" });
        expect(yield* Queue.take(seen)).toStrictEqual(["after the restart"]);
        expect(watching.pollUnsafe()).toBeUndefined();
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "says that the action may have run when its answer was lost, could not be read or came too late, and not when pico refused or failed it",
    () =>
      Effect.gen(function* () {
        const lost = new Disconnected({
          detail: "SocketReadError: An error occurred during Read",
        });
        const answers = [
          Effect.fail(lost),
          ...(["timeout", "interrupted", "failed", "denied", "invalid"] as const).map((code) =>
            Effect.succeed({ _tag: "Failure" as const, code, message: code }),
          ),
          Effect.succeed({ _tag: "Success" as const, output: "not a number" }),
        ];
        const client = {
          call: () => answers.shift() ?? Effect.die("no answer is left"),
          subscribe: () => Effect.fail(lost),
        };
        const context = yield* Layer.build(
          DaemonLive.pipe(
            Layer.provideMerge(
              Connection.layer(
                Effect.succeed({
                  id: "a",
                  open: Effect.succeed({ client, closed: Effect.never }),
                }),
              ),
            ),
          ),
        );
        yield* Context.get(context, Connection).links.pipe(
          Stream.filter(({ _tag }) => _tag === "Connected"),
          Stream.runHead,
        );
        const failures = yield* Effect.forEach(answers.slice(), () =>
          Effect.flip(Context.get(context, Daemon).call(TodoApi.actions.add, { text: "buy milk" })),
        );
        expect(failures).toStrictEqual([
          { _tag: "Offline", reason: "lost the connection to pico/server", mayHaveRun: true },
          { _tag: "Failed", message: "timeout", mayHaveRun: true },
          { _tag: "Failed", message: "interrupted", mayHaveRun: true },
          { _tag: "Failed", message: "failed" },
          { _tag: "Failed", message: "denied" },
          { _tag: "Failed", message: "invalid", invalid: true },
          {
            _tag: "Failed",
            message: expect.stringContaining("invalid output from acme/todo/add"),
            mayHaveRun: true,
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("fails a subscription with Failed when pico/server answers it with a failure", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir);
      const { daemon } = yield* daemonAt(serverDir);
      const failed = yield* daemon
        .subscribe(TodoApi.actions.watch, {})
        .pipe(Stream.runDrain, Effect.flip, Effect.forkScoped, Effect.flatMap(Fiber.join));
      expect(failed).toMatchObject({
        _tag: "Failed",
        message: expect.stringContaining("acme/todo/watch"),
        invalid: true,
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks only a subscription that pico refused as invalid, not one that pico shut down",
    () =>
      Effect.gen(function* () {
        const failures = yield* Effect.forEach(
          [
            {
              _tag: "ActionFailed",
              message: "action acme/todo/watch not found",
              reason: { _tag: "Invalid", message: "action acme/todo/watch not found" },
            },
            {
              _tag: "ActionFailed",
              message: "interrupted",
              reason: { _tag: "Failed", message: "interrupted" },
            },
          ],
          (error) =>
            Effect.gen(function* () {
              const client = {
                call: () => Effect.die("no call"),
                subscribe: () => Effect.fail(error) as never,
              };
              const context = yield* Layer.build(
                DaemonLive.pipe(
                  Layer.provideMerge(
                    Connection.layer(
                      Effect.succeed({
                        id: "a",
                        open: Effect.succeed({ client, closed: Effect.never }),
                      }),
                    ),
                  ),
                ),
              );
              return yield* Context.get(context, Daemon)
                .subscribe(TodoApi.actions.watch, {})
                .pipe(Stream.runDrain, Effect.flip);
            }),
        );
        expect(failures).toStrictEqual([
          { _tag: "Failed", message: "action acme/todo/watch not found", invalid: true },
          { _tag: "Failed", message: "interrupted" },
        ]);
      }).pipe(Effect.scoped),
  );
});
