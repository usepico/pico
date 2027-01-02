import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "../test/electron.ts";
import { promise, sessionRow, sidebarToggle } from "../test/layout-window.ts";
import { FirstParty, holding, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";
import { openerOf } from "../test/session-tree.ts";

const asJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const model = { provider: "anthropic", model: "claude-fable-5" };
const [sent, stopped, resumed, quiet, fresh] = [1, 2, 3, 4, 5].map(
  (n) => `01KDVDNA006WS0A7AS7VS1T4P${n}`,
) as [string, string, string, string, string];

let inputs = 0;
const input = () => `01KDVDNAZ9GMVY4WV10000${String((inputs += 1)).padStart(4, "0")}`;

const eventually = <A>(read: Effect.Effect<A>, check: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: check }),
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () => Effect.flatMap(read, (last) => Effect.die(`still ${asJson(last)}`)),
    }),
  );

const markOf = (window: Window, session: string) =>
  promise(async () => {
    const marks = await openerOf(
      window.page.locator('nav[aria-label="Sessions"]'),
      session,
    ).evaluateAll((openers) => openers.map((opener) => opener.getAttribute("data-mark")));
    const [mark, ...rest] = marks;
    return marks.length > 0 && rest.every((other) => other === mark)
      ? mark
      : `${marks.length} rows: ${marks.join()}`;
  });

const markIs = (window: Window, session: string, expected: string | null) =>
  eventually(markOf(window, session), (mark) => mark === expected);

const openWindow = (home: { readonly home: string }) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    yield* promise(async () => {
      const entry = window.page.getByRole("menuitemradio", { name: "Sessions", exact: true });
      for (let attempt = 0; attempt < 20 && (await entry.count()) === 0; attempt += 1) {
        await sidebarToggle(window).evaluate((toggle) => (toggle as HTMLElement).click());
        await entry.waitFor({ timeout: 1_000 }).catch(() => undefined);
      }
      await entry.evaluate((item) => (item as HTMLElement).click());
    });
    return window;
  });

const conversationOf = (window: Window, session: string) =>
  window.page.locator(`section[aria-label="Session ${session}"]`);

const pausedLine = "Paused. Send a message to go on.";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a session that waits for the person's message after a restricted start", (it) => {
  it.effect(
    "shows Paused in the tree and the conversation with no model request, goes on with a message, ends with Stop for good, leaves others as they were, and runs again at the next normal start",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        let daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        const make = (session: string) =>
          Effect.gen(function* () {
            yield* script("pico/loop/create", { id: session, cwd: project, model });
            yield* script("pico/workspaces/open", { workspace, session });
          });
        const send = (session: string, text: string) =>
          script("pico/loop/send", { session, id: input(), text });
        for (const session of [sent, stopped, resumed, quiet]) yield* make(session);
        yield* send(sent, holding("the printer is stuck"));
        yield* send(stopped, holding("the scanner is stuck"));
        yield* send(resumed, holding("the screen is stuck"));
        yield* send(quiet, "say: all fine");
        yield* Effect.sleep("3 seconds");
        const requests = home.requests.length;
        expect(requests).toBeGreaterThanOrEqual(4);
        yield* daemon.stop;

        daemon = yield* startDaemon(home, ["--restricted"]);
        const restricted = yield* scriptOn(home.home);
        yield* restricted("pico/loop/create", { id: fresh, cwd: project, model });
        yield* restricted("pico/workspaces/open", { workspace, session: fresh });
        const window = yield* openWindow(home);
        const { page } = window;
        yield* markIs(window, sent, "paused");
        yield* markIs(window, stopped, "paused");
        yield* markIs(window, resumed, "paused");
        expect(yield* markOf(window, quiet)).toBe(null);
        expect(yield* markOf(window, fresh)).toBe(null);
        expect(yield* promise(() => sessionRow(window, sent).textContent())).toContain("Paused");
        yield* promise(() => sessionRow(window, sent).click());
        const conversation = conversationOf(window, sent);
        yield* promise(() => conversation.getByText(pausedLine).waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => conversation.getByText(pausedLine).count())).toBe(1);
        expect(yield* promise(() => conversation.getByText("Working").count())).toBe(0);
        yield* promise(() =>
          conversation.getByRole("button", { name: "Send", exact: true }).waitFor(),
        );
        expect(
          yield* promise(() =>
            conversation.getByRole("button", { name: "Stop", exact: true }).count(),
          ),
        ).toBe(1);
        expect(
          yield* promise(() => page.getByRole("button", { name: "Stopping", exact: true }).count()),
        ).toBe(0);
        yield* Effect.sleep("30 seconds");
        expect(home.requests).toHaveLength(requests);
        expect(yield* markOf(window, sent)).toBe("paused");

        const field = conversation.getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill(holding("it prints now")));
        yield* promise(() =>
          conversation.getByRole("button", { name: "Send", exact: true }).click(),
        );
        yield* markIs(window, sent, "running");
        expect(yield* promise(() => conversation.getByText(pausedLine).count())).toBe(0);
        yield* eventually(
          Effect.sync(() => home.requests.length),
          (count) => count === requests + 1,
        );
        const body = asJson(home.requests.at(-1)?.body);
        expect(body).toContain("the printer is stuck");
        expect(body).toContain("it prints now");
        yield* promise(() =>
          conversation.getByRole("button", { name: "Stop", exact: true }).click(),
        );
        yield* markIs(window, sent, null);
        expect(yield* markOf(window, stopped)).toBe("paused");

        yield* promise(() => sessionRow(window, stopped).click());
        const other = conversationOf(window, stopped);
        yield* promise(() => other.getByText(pausedLine).waitFor({ timeout: 20_000 }));
        yield* promise(() =>
          other.getByRole("button", { name: "Stop", exact: true }).nth(0).click(),
        );
        yield* promise(() => other.getByText("Interrupted").waitFor({ timeout: 20_000 }));
        yield* markIs(window, stopped, null);
        expect(yield* promise(() => other.getByText(pausedLine).count())).toBe(0);
        expect(home.requests).toHaveLength(requests + 1);
        yield* daemon.stop;

        daemon = yield* startDaemon(home);
        const again = yield* openWindow(home);
        yield* markIs(again, resumed, "running");
        yield* markIs(again, stopped, null);
        expect(yield* markOf(again, sent)).toBe("unread");
        expect(yield* promise(() => sessionRow(again, resumed).textContent())).not.toContain(
          "Paused",
        );
        expect(
          home.requests.filter(({ body }) => asJson(body).includes("the scanner")),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
    480_000,
  );
});
