import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { EndedCommands } from "../test/jobs.ts";
import {
  fieldValue,
  moveToNewSpace,
  promise,
  resize,
  sessionRow,
  settled,
  statusOf,
} from "../test/layout-window.ts";
import { FirstParty, holding, replyTo } from "../test/pico.ts";
import { pictures } from "../test/files-ui-pictures.ts";
import { boxOf } from "../test/palette-home.ts";
import { typeInBox } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { touch } from "../test/reply-footer-entries.ts";
import {
  conversationOf,
  fieldIsFocused,
  fieldOf,
  gapUnder,
  hasLoaded,
  holdingSend,
  lastRequest,
  openSession,
  RewindHarbor,
  shownRows,
  startRewindHome,
  tap,
  userRow,
} from "../test/rewind-home.ts";

layer(
  Layer.mergeAll(
    BuiltApp.layer,
    FirstParty.layer,
    EndedCommands,
    RewindHarbor.layer.pipe(Layer.provide(FirstParty.layer)),
  ),
  {
    excludeTestServices: true,
    timeout: "8 minutes",
  },
)("editing an earlier message in the desktop window", (it) => {
  it.effect(
    "puts a message in the field on Edit and dims it and what follows with nothing written, gives back the field on Cancel, and on Send writes the rewind and the new message once",
    () =>
      Effect.gen(function* () {
        const { home, window, entries, turn, session, project } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        const b = yield* turn("B");
        yield* turn("C");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const field = fieldOf(window);
        const before = yield* entries;
        yield* settled(
          shownRows(conversation),
          (rows) => rows.filter((row) => row.startsWith("user")).length === 3,
        );

        yield* promise(() => userRow(conversation, "B").hover());
        const edit = userRow(conversation, "B").getByTestId("rewind-ui/edit");
        yield* promise(() => edit.click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        expect(yield* fieldIsFocused(window)).toBe(true);
        expect(yield* shownRows(conversation)).toStrictEqual([
          "user: A",
          `assistant: ${replyTo("A")}`,
          "user (dimmed): B",
          `assistant (dimmed): ${replyTo("B")}`,
          "user (dimmed): C",
          `assistant (dimmed): ${replyTo("C")}`,
        ]);
        const bar = page.getByTestId("rewind-ui/editing");
        yield* promise(() => bar.waitFor());
        expect(yield* promise(() => bar.innerText())).toContain("Editing an earlier message");
        expect(yield* promise(() => bar.innerText())).toContain(
          "Files changed since then stay as they are.",
        );
        expect((yield* entries).length).toBe(before.length);

        yield* promise(() => bar.getByRole("button", { name: "Cancel" }).click());
        yield* settled(
          promise(() => bar.count()),
          (count) => count === 0,
        );
        expect((yield* shownRows(conversation)).some((row) => row.includes("dimmed"))).toBe(false);
        expect((yield* entries).length).toBe(before.length);

        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("half a thought"));
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => edit.click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        yield* promise(() => bar.getByRole("button", { name: "Cancel" }).click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "half a thought",
        );
        expect((yield* entries).length).toBe(before.length);

        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => edit.click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          shownRows(conversation),
          (rows) => rows.at(-1) === `assistant: ${replyTo("B2")}`,
        );
        expect(yield* shownRows(conversation)).toStrictEqual([
          "user: A",
          `assistant: ${replyTo("A")}`,
          "user: B2",
          `assistant: ${replyTo("B2")}`,
        ]);
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "half a thought",
        );
        const after = yield* entries;
        expect(after.filter(({ kind }) => kind === "rewind").map(({ data }) => data)).toStrictEqual(
          [{ input: b }],
        );
        expect(
          after.filter(({ kind, data }) => kind === "input" && data.text === "B2"),
        ).toHaveLength(1);
        expect(lastRequest(home.requests, project)).toStrictEqual([
          ["user", "A"],
          ["assistant", replyTo("A")],
          ["user", "B2"],
        ]);
        expect(yield* fieldValue(field)).toBe("half a thought");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "stops an open run by itself when the edited message is sent, and writes the run's end, the rewind and the new message in that order",
    () =>
      Effect.gen(function* () {
        const { home, window, entries, turn, send, runStarts, session, project } =
          yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* send(holding("H"));
        yield* settled(runStarts, (starts) => starts.length === 2, "30 seconds");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const field = fieldOf(window);
        yield* promise(() => userRow(conversation, "hold: H").hover());
        yield* promise(() =>
          userRow(conversation, "hold: H").getByTestId("rewind-ui/edit").click(),
        );
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "hold: H",
        );
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("H2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          shownRows(conversation),
          (rows) => rows.at(-1) === `assistant: ${replyTo("H2")}`,
          "30 seconds",
        );
        const all = yield* entries;
        const seqOf = (match: (entry: (typeof all)[number]) => boolean) =>
          all.find(match)?.seq ?? Number.NaN;
        const interrupted = seqOf(
          ({ kind, data }) => kind === "run-end" && data._tag === "Interrupted",
        );
        const rewound = seqOf(({ kind }) => kind === "rewind");
        const sent = seqOf(({ kind, data }) => kind === "input" && data.text === "H2");
        expect(interrupted).toBeLessThan(rewound);
        expect(rewound).toBeLessThan(sent);
        expect(all.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        expect(lastRequest(home.requests, project)).toStrictEqual([
          ["user", "A"],
          ["assistant", replyTo("A")],
          ["user", "H2"],
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "carries the images and mentions of the edited message into the field and into the message sent",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        const image = yield* script("pico/images/add", {
          session,
          data: Buffer.from(pictures.png).toString("base64"),
        });
        const text = "look at [@review](mention:pico/skills/skill?id=%2Fsrv%2Freview.md) please";
        yield* turn("A");
        yield* Effect.asVoid(
          script("pico/loop/send", {
            session,
            id: "01KDVDNAZ9GMVY4WD7SY5WWX01",
            text,
            images: [image as never],
          }),
        );
        yield* settled(
          Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-end").length),
          (count) => count === 2,
          "30 seconds",
        );
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const field = fieldOf(window);
        yield* promise(() => userRow(conversation, "review").hover());
        yield* promise(() => userRow(conversation, "review").getByTestId("rewind-ui/edit").click());
        yield* settled(
          promise(() => field.innerText()),
          (value) => value.includes("@review"),
        );
        const thumbnails = page.locator('[aria-label="Attached images"] img');
        yield* settled(
          promise(() => thumbnails.count()),
          (count) => count === 1,
        );
        yield* settled(hasLoaded(thumbnails), (loaded) => loaded);
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          Effect.map(entries, (all) => all.filter(({ kind }) => kind === "rewind").length),
          (count) => count === 1,
          "30 seconds",
        );
        yield* settled(
          Effect.map(entries, (all) => all.filter(({ kind }) => kind === "input").length),
          (count) => count === 3,
          "30 seconds",
        );
        const last = (yield* entries).findLast(({ kind }) => kind === "input");
        expect(last?.data).toMatchObject({ text, images: [image] });
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "names the jobs started in the edited message's run with a Stop that cancels only that job, and leaves those started earlier out of the bar and their report in the conversation",
    () =>
      Effect.gen(function* () {
        const { home, window, script, project, entries, turn, send, runStarts, session } =
          yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* Effect.forkChild(
          script("pico/shell/run", {
            command: "sleep 120",
            title: "Old job",
            cwd: project,
            session,
          }),
        );
        yield* settled(
          Effect.map(
            script("pico/jobs/list", { session }),
            (out) => (out as { jobs: ReadonlyArray<{ title: string }> }).jobs.length,
          ),
          (count) => count === 1,
          "120 seconds",
        );
        yield* send(holding("B"));
        yield* settled(runStarts, (starts) => starts.length === 2, "120 seconds");
        yield* Effect.forkChild(
          script("pico/shell/run", {
            command: "sleep 120",
            title: "New job",
            cwd: project,
            session,
          }),
        );
        yield* settled(
          Effect.map(
            script("pico/jobs/list", { session }),
            (out) => (out as { jobs: ReadonlyArray<{ title: string }> }).jobs.length,
          ),
          (count) => count === 2,
          "120 seconds",
        );
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* promise(() => userRow(conversation, "hold: B").hover());
        yield* promise(() =>
          userRow(conversation, "hold: B").getByTestId("rewind-ui/edit").click(),
        );
        const bar = page.getByTestId("rewind-ui/editing");
        const jobs = bar.getByTestId("rewind-ui/job");
        yield* settled(
          promise(() => jobs.allInnerTexts()),
          (texts) => texts.length === 1,
        );
        expect((yield* promise(() => jobs.innerText())).includes("New job")).toBe(true);
        expect((yield* promise(() => bar.innerText())).includes("Old job")).toBe(false);

        yield* promise(() => jobs.getByRole("button", { name: /^Stop/u }).click());
        yield* settled(
          promise(() => jobs.count()),
          (count) => count === 0,
          "120 seconds",
        );
        const listed = (yield* script("pico/jobs/list", { session })) as {
          readonly jobs: ReadonlyArray<{ readonly title: string; readonly state: string }>;
        };
        const stateOf = (name: string) => listed.jobs.find(({ title }) => title === name)?.state;
        expect([stateOf("New job"), stateOf("Old job")]).toStrictEqual(["cancelled", "running"]);
        const open = (yield* entries).length;

        const old = listed.jobs.find(({ title }) => title === "Old job") as unknown as {
          id: string;
        };
        yield* script("pico/jobs/cancel", { session, job: old.id });
        yield* settled(
          Effect.map(
            entries,
            (all) =>
              all.filter(({ kind, data }) => kind === "input" && data.notice === true).length,
          ),
          (count) => count === 2,
          "120 seconds",
        );
        expect((yield* entries).length).toBeGreaterThan(open);
        yield* promise(() => fieldOf(window).click());
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          shownRows(conversation),
          (rows) => rows.at(-1) === `assistant: ${replyTo("B2")}`,
          "120 seconds",
        );
        const rows = yield* shownRows(conversation);
        expect(rows.filter((row) => row.includes("Old job"))).toHaveLength(1);
        expect(rows.filter((row) => row.includes("New job"))).toHaveLength(0);
        const request = lastRequest(home.requests, project).flat().join("\n");
        expect(request).toContain("Old job");
        expect(request).not.toContain("hold: B");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "edits the newest message of the user from Mod+K, skipping a notice, and fails with one line in a session with no message; the editing state survives a reload",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* openSession(window, session);
        const field = fieldOf(window);
        const command = Effect.gen(function* () {
          yield* press(window, mod("k"));
          yield* promise(() => boxOf(window).waitFor());
          yield* typeInBox(window, "Edit last");
          yield* promise(() =>
            boxOf(window).getByRole("option").filter({ hasText: "Edit last message" }).click(),
          );
        });
        const bar = page.getByTestId("rewind-ui/editing");

        yield* command;
        yield* promise(() => page.getByText("There is no message to edit.").waitFor());
        expect(yield* promise(() => bar.count())).toBe(0);
        expect(yield* entries).toStrictEqual([expect.objectContaining({ kind: "model" })]);

        yield* turn("A");
        yield* turn("B");
        yield* script("pico/loop/notify", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWNTC",
          text: "report",
          start: 1,
        });
        yield* promise(() => page.getByRole("button", { name: "History" }).click());
        const search = page.getByRole("searchbox", { name: "Search sessions" });
        yield* promise(() => search.click());
        expect(
          yield* promise(() => search.evaluate((each) => each === document.activeElement)),
        ).toBe(true);
        yield* command;
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        expect(yield* fieldIsFocused(window)).toBe(true);
        yield* promise(() => bar.waitFor());

        yield* promise(() => page.reload());
        yield* promise(() => bar.waitFor({ timeout: 30_000 }));
        yield* settled(
          promise(() => fieldOf(window).innerText()),
          (text) => text.trim() === "B",
        );
        yield* promise(() => bar.getByRole("button", { name: "Cancel" }).click());
        yield* settled(
          promise(() => bar.count()),
          (count) => count === 0,
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows Edit without hover on a touch screen at phone width, 40 px or more high, and taps it",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* openSession(window, session);
        yield* touch(window);
        yield* resize(window, 390, 800);
        yield* settled(
          promise(() =>
            page.evaluate(() => (globalThis as unknown as { innerWidth: number }).innerWidth),
          ),
          (width) => width === 390,
        );
        const conversation = conversationOf(window);
        const edit = userRow(conversation, "A").getByTestId("rewind-ui/edit");
        yield* settled(
          promise(() =>
            edit.evaluate((e) => getComputedStyle(e.closest("[data-footer]") as Element).opacity),
          ),
          (o) => o === "1",
        );
        const box = yield* promise(() => edit.boundingBox());
        expect(box?.height).toBeGreaterThanOrEqual(40);
        yield* tap(window, edit);
        yield* settled(
          promise(() => fieldOf(window).innerText()),
          (text) => text.trim() === "A",
        );
        yield* promise(() => page.getByTestId("rewind-ui/editing").waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows an edited message as unsent when pico goes away between the rewind and the send, and Retry once pico is back leaves one rewind entry and one new message",
    () =>
      Effect.gen(function* () {
        const gate = holdingSend("B2");
        const { home, window, entries, turn, stopDaemon, startAgain, session } =
          yield* startRewindHome(gate.beforeStart, gate.toml);
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const field = fieldOf(window);
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "B",
        );
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          promise(() => Bun.file(`${home.dir}/entered`).exists()),
          (entered) => entered,
          "60 seconds",
        );
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        yield* stopDaemon;
        const unsent = page.locator('[aria-label="Unsent message"]');
        yield* promise(() => unsent.waitFor({ timeout: 60_000 }));
        yield* promise(() => Bun.write(`${home.dir}/release`, ""));
        yield* startAgain;
        yield* settled(statusOf(window), (status) => status === "Connected", "60 seconds");
        yield* promise(() => unsent.getByRole("button", { name: "Retry" }).click());
        yield* settled(
          shownRows(conversation),
          (rows) => rows.at(-1) === `assistant: ${replyTo("B2")}`,
          "60 seconds",
        );
        const after = yield* entries;
        expect(after.filter(({ kind }) => kind === "rewind")).toHaveLength(1);
        expect(
          after.filter(({ kind, data }) => kind === "input" && data.text === "B2"),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the field, the bar and the dimming in a second tab of the session",
    () =>
      Effect.gen(function* () {
        const { window, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* turn("B");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        yield* promise(() => userRow(conversation, "B").hover());
        yield* promise(() => userRow(conversation, "B").getByTestId("rewind-ui/edit").click());
        yield* promise(() => fieldOf(window).click());
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("B edited"));
        yield* moveToNewSpace(window, 0, "Sessions");
        yield* promise(() => sessionRow(window, session).click());
        const fields = page.locator(
          `section[aria-label="Session ${session}"] [data-message-field]`,
        );
        yield* settled(
          promise(() => fields.count()),
          (count) => count === 2,
        );
        const bars = page.getByTestId("rewind-ui/editing");
        yield* settled(
          promise(() => bars.count()),
          (count) => count === 2,
        );
        const shown = page.locator(`section[aria-label="Session ${session}"]:visible`);
        yield* settled(
          promise(() =>
            shown
              .locator("[data-message-field]")
              .evaluateAll((all) =>
                all.map((each) => [...each.children].map((line) => line.textContent).join("\n")),
              ),
          ),
          (texts) => texts.length === 1 && texts[0] === "B edited",
        );
        yield* settled(
          promise(() => shown.getByTestId("rewind-ui/editing").count()),
          (count) => count === 1,
        );
        const dimmed = shown.locator('[data-type="pico/conversation-ui/user"][data-dimmed]');
        yield* settled(
          promise(() => dimmed.count()),
          (count) => count === 1,
        );
        expect((yield* entries).filter(({ kind }) => kind === "rewind")).toHaveLength(0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "unarchives an archived session when the edited message is sent, as a plain send does",
    () =>
      Effect.gen(function* () {
        const { window, script, entries, turn, session } = yield* RewindHarbor.start();
        const { page } = window;
        yield* turn("A");
        yield* openSession(window, session);
        yield* script("pico/loop/archive", { session, archived: true });
        const conversation = conversationOf(window);
        yield* promise(() => userRow(conversation, "A").hover());
        yield* promise(() => userRow(conversation, "A").getByTestId("rewind-ui/edit").click());
        const field = fieldOf(window);
        yield* settled(
          promise(() => field.innerText()),
          (text) => text.trim() === "A",
        );
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* promise(() => page.keyboard.type("A2"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          shownRows(conversation),
          (rows) => rows.at(-1) === `assistant: ${replyTo("A2")}`,
          "60 seconds",
        );
        const archives = (yield* entries).filter(({ kind }) => kind === "archive");
        expect(archives.map(({ data }) => data)).toStrictEqual([
          { archived: true },
          { archived: false },
        ]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the gap of 17 px between a message and the steps row after it, with Edit and the steps toggle both clickable over their shared line, the steps opened or not",
    () =>
      Effect.gen(function* () {
        const { window, turn, session } = yield* RewindHarbor.start();
        yield* turn("tool: echo hi");
        yield* openSession(window, session);
        const conversation = conversationOf(window);
        const message = userRow(conversation, "tool: echo hi");
        const steps = conversation.locator('[data-type="pico/conversation-ui/steps"]');
        yield* promise(() => steps.waitFor());
        const gap = gapUnder(message, steps);
        expect(yield* gap).toBeCloseTo(17, 1);

        const toggle = steps.getByRole("button", { name: /Worked for/u });
        const edit = message.getByTestId("rewind-ui/edit");
        for (const open of [false, true]) {
          yield* promise(() => message.hover());
          yield* promise(() => edit.click({ trial: true }));
          yield* promise(() => toggle.click());
          yield* settled(
            promise(() => toggle.getAttribute("aria-expanded")),
            (value) => value === String(!open),
          );
          expect(yield* gap).toBeCloseTo(17, 1);
        }
        yield* promise(() => message.hover());
        yield* promise(() => edit.click());
        yield* promise(() => window.page.getByTestId("rewind-ui/editing").waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );
});
