import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled, texts } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S1";

const Read = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});

const Input = Schema.Struct({ text: Schema.String });

// The calls the window sends pico/server from its next load on, and whether each got its answer.
const callsOf = ({ page }: Window) =>
  promise(async () => {
    const calls: Array<{ readonly action: string; answered: boolean }> = [];
    page.on("websocket", (socket) => {
      const waiting = new Map<string, (typeof calls)[number]>();
      socket.on("framesent", ({ payload }) => {
        for (const [, id = "", action = ""] of String(payload).matchAll(
          /"id":(\d+),"tag":"Call".*?"action":"([^"]+)"/gu,
        )) {
          const call = { action, answered: false };
          calls.push(call);
          waiting.set(id, call);
        }
      });
      socket.on("framereceived", ({ payload }) => {
        for (const [, id = ""] of String(payload).matchAll(/"_tag":"Exit","requestId":(\d+)/gu)) {
          const call = waiting.get(id);
          if (call !== undefined) call.answered = true;
        }
      });
    });
    await page.reload();
    return calls;
  });

const statusOf = ({ page }: Window) =>
  promise(() => page.locator("#root").getByRole("status").innerText());

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a conversation whose connection drops in the desktop window", (it) => {
  it.effect(
    "stays live after a drop with no call open, and after a drop between pico recording a message and the window getting the answer, which leaves the message recorded and shown once, and not as unsent once the window is connected again",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [home.dir],
        })) as { readonly id: string };
        yield* script("pico/loop/create", {
          id: session,
          cwd: home.dir,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace, session });
        const recorded = script("pico/transcript/read", { session, limit: 1000 }).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Read)),
          Effect.map(({ entries }) => entries.filter(({ kind }) => kind === "input")),
          Effect.flatMap(Effect.forEach(({ data }) => Schema.decodeUnknownEffect(Input)(data))),
          Effect.map((inputs) => inputs.map(({ text }) => text)),
          Effect.orDie,
        );
        const proxy = yield* droppingProxy(home.home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", proxy.home],
          env: envWith(yield* tempDir),
        });
        const calls = yield* callsOf(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
        const sessions = window.page.locator('nav[aria-label="Sessions"]');
        yield* promise(() => sessions.getByRole("button", { name: session }).click());
        const conversation = window.page.locator(`section[aria-label="Session ${session}"]`);
        const rows = conversation.locator('[aria-label="Conversation"] > ol > li');
        const answered = (text: string) =>
          promise(() => rows.getByText(replyTo(text)).waitFor({ timeout: 10_000 }));
        const sendElsewhere = (id: string, text: string) =>
          script("pico/loop/send", { session, id: `01KDVDNAZ9GMVY4WD7SY5WY${id}`, text });

        yield* sendElsewhere("000", "before the drop");
        yield* answered("before the drop");
        yield* settled(
          Effect.sync(() => calls.map(({ answered }) => answered)),
          (all) => all.length > 0 && !all.includes(false),
        );
        yield* proxy.drop;
        // The first may come with what the new subscription starts from, the second only live.
        yield* sendElsewhere("001", "after an idle drop");
        yield* answered("after an idle drop");
        yield* sendElsewhere("002", "live after an idle drop");
        yield* answered("live after an idle drop");

        const field = conversation.getByRole("textbox", { name: "Message" });
        yield* proxy.holdAnswers;
        yield* promise(() => field.fill("during the drop"));
        yield* promise(() => field.press("Enter"));
        yield* settled(recorded, (sent) => sent.length === 4);
        yield* proxy.drop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* settled(statusOf(window), (status) => status === "Connected");
        const unsent = conversation.getByLabel("Unsent message");
        yield* promise(() => unsent.waitFor({ state: "detached", timeout: 3_000 }));
        yield* answered("during the drop");
        expect(calls.filter(({ action }) => action === "pico/loop/send")).toStrictEqual([
          { action: "pico/loop/send", answered: false },
        ]);

        yield* sendElsewhere("003", "after the drop");
        yield* answered("after the drop");
        expect(yield* promise(() => unsent.count())).toBe(0);
        const sent = [
          "before the drop",
          "after an idle drop",
          "live after an idle drop",
          "during the drop",
          "after the drop",
        ];
        expect(yield* recorded).toStrictEqual(sent);
        const users = rows.and(window.page.locator('[data-type="pico/conversation-ui/user"]'));
        expect(yield* texts(users)).toStrictEqual(
          sent.map((text) => expect.stringContaining(text)),
        );
      }).pipe(Effect.scoped),
    180_000,
  );
});
