import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { BuiltApp } from "../test/electron.ts";
import {
  conversationOf,
  emptyHome,
  fieldIn,
  homeWithSession,
  nothingFailed,
  openWindow,
  requestHolding,
  shownAlerts,
  textOf,
} from "../test/journeys.ts";
import { promise, sessionRow, settled } from "../test/layout-window.ts";
import { fill, formIn } from "../test/new-workspace.ts";
import { chooseModel, newPage } from "../test/new-session.ts";
import { editing, FirstParty, holding, replyTo, saying, toolDone } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";

const Listed = Schema.Array(Schema.Struct({ id: Schema.String }));

const stepsRows = (section: ReturnType<typeof conversationOf>) =>
  section
    .getByTestId("conversation-ui/row")
    .and(section.page().locator('[data-type="pico/conversation-ui/steps"]'));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.firstOpen), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("journeys through pico with every first-party plugin on", (it) => {
  it.effect(
    "first start: an empty home opens a new chat, the user picks a workspace, sends the first message, reads the reply, and finds the session in the sidebar with its title",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* emptyHome;
        const window = yield* openWindow(home.home);
        const { page } = window;
        const chat = newPage(window);
        yield* promise(() => chat.field.waitFor());
        yield* promise(() => chat.workspace.click());
        yield* promise(() => page.getByRole("menuitem", { name: "New workspace…" }).click());
        yield* promise(() => formIn(window).form.waitFor());
        yield* fill(window, { folder: `${home.dir}/harbor` });
        yield* promise(() => formIn(window).create.click());
        yield* settled(
          promise(() => chat.workspace.innerText()),
          (label) => label.includes("harbor"),
        );

        yield* chooseModel(window, "opus-5-5");

        const text = "What does the harbor office need from me?";
        yield* promise(() => chat.field.fill(text));
        yield* promise(() => chat.send.click());
        const sent = page.locator('section[aria-label^="Session "]');
        yield* promise(() => sent.getByText(replyTo(text)).waitFor({ timeout: 30_000 }));

        const [session] = yield* Effect.flatMap(
          script("pico/transcript/list", {}),
          Schema.decodeUnknownEffect(Listed),
        ).pipe(Effect.orDie);
        if (session === undefined) return yield* Effect.die("pico lists no session");
        const row = page
          .getByTestId("workspaces-ui/session-opener")
          .and(page.locator(`[data-session="${session.id}"]`));
        yield* promise(() => row.waitFor());
        const placed = (yield* script("pico/workspaces/of", { session: session.id })) as {
          readonly name: string;
        } | null;
        expect(placed?.name).toBe("harbor");
        const harbor = page.getByTestId("workspaces-ui/group").filter({ hasText: "harbor" });
        yield* promise(() =>
          harbor
            .getByTestId("workspaces-ui/session-opener")
            .and(page.locator(`[data-session="${session.id}"]`))
            .waitFor(),
        );
        expect(yield* promise(() => row.innerText())).toContain(text);
        yield* nothingFailed(script, window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "work with tools: a command runs, its steps row opens to the output, a second run that is still open is stopped, and the next message is answered",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithSession(s1);
        const window = yield* openWindow(home.home);
        const { page } = window;
        yield* promise(() => sessionRow(window, s1).click());
        const section = conversationOf(window, s1);
        const field = fieldIn(section);
        yield* promise(() => field.waitFor());

        yield* promise(() => field.fill("tool: printf '%s' \"out-$((6*7))\""));
        yield* promise(() => page.keyboard.press("Enter"));
        const steps = stepsRows(section);
        yield* promise(() => steps.getByRole("button", { name: /^Worked for/u }).click());
        yield* promise(() => steps.getByRole("button", { name: "bash" }).click());
        yield* promise(() =>
          steps.getByLabel("Result").getByText("out-42").waitFor({ timeout: 30_000 }),
        );
        const stop = section.getByRole("button", { name: "Stop", exact: true });
        yield* promise(() => section.getByText(toolDone).waitFor({ timeout: 30_000 }));
        yield* promise(() => stop.waitFor({ state: "detached" }));

        yield* promise(() => field.fill(holding("take your time")));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* requestHolding(home.requests, "take your time");
        yield* promise(() => stop.waitFor({ timeout: 30_000 }));
        yield* promise(() => stop.click());
        yield* promise(() => section.getByText("Interrupted").waitFor({ timeout: 30_000 }));
        yield* promise(() => stop.waitFor({ state: "detached" }));
        expect(yield* shownAlerts(window)).toStrictEqual([]);

        yield* promise(() => field.fill("are you there"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() =>
          section.getByText(replyTo("are you there")).waitFor({ timeout: 30_000 }),
        );
        expect(yield* textOf(home.requests.at(-1)?.body)).toContain("take your time");
        yield* nothingFailed(script, window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "files: the model edits a file, the steps row shows the diff, and a link in the next reply opens the file with its new content in a tab",
    () =>
      Effect.gen(function* () {
        const { home, script, project } = yield* homeWithSession(s1);
        yield* Effect.promise(() => Bun.write(`${project}/notes.txt`, "one\ntwo\nthree\n"));
        const { tag } = (yield* script("pico/files-tools/read", {
          path: `${project}/notes.txt`,
          session: s1,
          cwd: project,
        })) as { readonly tag: string };
        const window = yield* openWindow(home.home);
        const { page } = window;
        yield* promise(() => sessionRow(window, s1).click());
        const section = conversationOf(window, s1);
        const field = fieldIn(section);
        yield* promise(() => field.waitFor());
        yield* promise(() => field.fill(editing(`[notes.txt#${tag}]\nPUT 2.=2:\n+two, changed\n`)));
        yield* promise(() => page.keyboard.press("Enter"));
        const steps = stepsRows(section);
        yield* promise(() => steps.getByRole("button", { name: /^Worked for/u }).click());
        yield* promise(() => steps.getByRole("button", { name: "edit" }).click());
        const diff = steps.getByRole("region", { name: "Diff" });
        yield* promise(() => diff.waitFor({ timeout: 30_000 }));
        yield* settled(
          promise(() => diff.innerText()),
          (text) => text.includes("two, changed"),
        );

        yield* promise(() => field.fill(saying("Done, see [notes.txt](notes.txt:2).")));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => section.getByRole("link", { name: "notes.txt" }).click());
        yield* promise(() =>
          page.getByTestId("files-ui/text").getByText("two, changed").waitFor({ timeout: 30_000 }),
        );
        expect(yield* promise(() => Bun.file(`${project}/notes.txt`).text())).toBe(
          "one\ntwo, changed\nthree\n",
        );
        yield* nothingFailed(script, window);
      }).pipe(Effect.scoped),
    240_000,
  );
});
