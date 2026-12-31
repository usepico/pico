// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { at, held, picoDouble, session, settled, show, wait, workspaceId } from "../test/page.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "America/Vancouver");
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const now = at(2026, 12, 31, 12, 0);
const harbor = { id: workspaceId(1), name: "harbor", archived: false };
const lantern = { id: workspaceId(2), name: "lantern", archived: true };

const ids = {
  speed: session(1),
  review: session(2),
  notes: session(3),
  plan: session(4),
  maps: session(5),
  fresh: session(6, at(2026, 12, 31, 9, 0)),
  child: session(7),
};

const seeded = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    yield* pico.seed(
      [
        [ids.speed, "Speed up the search page", now - 12 * 60_000, false, harbor.id],
        [ids.review, "Review the cache change", at(2026, 12, 30, 10), true, harbor.id],
        [ids.notes, "Draft release notes", at(2026, 12, 22, 15), false, null],
        [ids.plan, "Plan the move", at(2026, 11, 3, 9), false, lantern.id],
        [ids.maps, "Compare map libraries", at(2025, 8, 5, 9), true, harbor.id],
        [ids.fresh, null, null, false, null],
        [ids.child, "A child session", now - 60_000, false, null],
      ],
      [harbor, lantern],
    );
    yield* pico.children([{ parent: ids.speed, child: ids.child }]);
  });

describe("the History page", () => {
  it.effect(
    "lists every root session newest last message first, in groups of local days, with its workspace and age, and leaves out children",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        expect(page.days()).toStrictEqual([
          {
            day: "Today",
            rows: [
              { title: "Speed up the search page", line: "Speed up the search page harbor 12m" },
              { title: "New session", line: "New session No workspace 3h" },
            ],
          },
          {
            day: "Yesterday",
            rows: [
              {
                title: "Review the cache change",
                line: "Review the cache change Archived harbor 1d Unarchive",
              },
            ],
          },
          {
            day: "Earlier in December",
            rows: [{ title: "Draft release notes", line: "Draft release notes No workspace 1w" }],
          },
          { day: "November", rows: [{ title: "Plan the move", line: "Plan the move lantern 8w" }] },
          {
            day: "August 2025",
            rows: [
              {
                title: "Compare map libraries",
                line: "Compare map libraries Archived harbor 73w Unarchive",
              },
            ],
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists every session of All, only the archived ones of Archived, and the sessions of the workspace picked with either filter",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        expect(page.titles()).toStrictEqual([
          "Speed up the search page",
          "New session",
          "Review the cache change",
          "Draft release notes",
          "Plan the move",
          "Compare map libraries",
        ]);
        yield* page.click(page.button("Archived"));
        expect(page.titles()).toStrictEqual(["Review the cache change", "Compare map libraries"]);
        expect(page.texts("li").join(" ")).not.toContain("No workspace");
        expect(page.button("All")?.getAttribute("aria-pressed")).toBe("false");
        expect(page.button("Archived")?.getAttribute("aria-pressed")).toBe("true");
        yield* page.click(page.button("All"));

        const choices = page.all("select[aria-label='Workspace'] option");
        expect(choices.map((each) => each.textContent)).toStrictEqual([
          "All workspaces",
          "harbor",
          "lantern",
          "No workspace",
        ]);
        yield* page.pick(page.one("select"), `in:${harbor.id}`);
        expect(page.titles()).toStrictEqual([
          "Speed up the search page",
          "Review the cache change",
          "Compare map libraries",
        ]);
        yield* page.click(page.button("Archived"));
        expect(page.titles()).toStrictEqual(["Review the cache change", "Compare map libraries"]);
        yield* page.click(page.button("All"));
        yield* page.pick(page.one("select"), `in:${lantern.id}`);
        expect(page.titles()).toStrictEqual(["Plan the move"]);
        yield* page.pick(page.one("select"), "none");
        expect(page.titles()).toStrictEqual(["New session", "Draft release notes"]);
        yield* page.click(page.button("Archived"));
        expect(page.text()).toContain("No matching sessions.");
      }).pipe(Effect.scoped),
  );

  it.effect("offers an archived workspace only while it has a session", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      yield* TestClock.setTime(now);
      yield* pico.seed(
        [[ids.speed, "Speed up", now - 60_000, false, harbor.id]],
        [harbor, lantern],
      );
      const page = yield* show(pico);
      expect(page.all("select option").map((each) => each.textContent)).toStrictEqual([
        "All workspaces",
        "harbor",
        "No workspace",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "finds sessions by title and by message, one row each, in the order of the list, with the snippet of a message found marked, and says when nothing matches",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        yield* pico.titles([
          { session: ids.speed, title: "Warm the cache at start" },
          { session: ids.review, title: "Review the cache change" },
          { session: ids.notes, title: "Draft release notes" },
          { session: ids.plan, title: "Plan the move" },
          { session: ids.maps, title: "Compare map libraries" },
        ]);
        pico.state.hits = [
          {
            session: ids.notes,
            seq: 30,
            snippet: "…mention that the cache is now shared",
            matches: [[18, 23]],
          },
          {
            session: ids.review,
            seq: 12,
            snippet: "does the new cache drop entries too early?",
            matches: [[13, 18]],
          },
        ];
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual([
          "Warm the cache at start",
          "Review the cache change",
          "Draft release notes",
        ]);
        expect(page.texts("li p")).toStrictEqual([
          "does the new cache drop entries too early?",
          "…mention that the cache is now shared",
        ]);
        expect(page.texts("li p mark")).toStrictEqual(["cache", "cache"]);
        expect(page.texts("li [data-open] mark")).toStrictEqual(["cache", "cache"]);
        expect(pico.state.searches).toStrictEqual([
          {
            query: "cache",
            sessions: expect.arrayContaining([ids.speed, ids.notes]),
            onePerSession: true,
            limit: 50,
          },
        ]);
        expect(pico.state.searches[0]?.["sessions"]).not.toContain(ids.child);

        yield* page.click(page.button("Archived"));
        expect(page.titles()).toStrictEqual(["Review the cache change"]);

        pico.state.hits = [];
        yield* page.type(page.one("input[type=search]"), "tide");
        yield* wait("1 second");
        expect(page.texts("li")).toStrictEqual([]);
        expect(page.text()).toContain("No matching sessions.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say that nothing matches while the search is under way, keeps the rows it had until the answer comes, and lets no answer to an older query replace a newer one's",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const slow = yield* held;
        pico.state.hitsFor = (query) =>
          query === "cache"
            ? [{ session: ids.review, seq: 1, snippet: "the cache", matches: [[4, 9]] }]
            : query === "cachet"
              ? [{ session: ids.notes, seq: 2, snippet: "the cachet", matches: [[4, 10]] }]
              : [];
        const page = yield* show(pico);
        const box = page.one("input[type=search]");
        pico.state.searchGate = (input) => (input["query"] === "cache" ? slow.wait : Effect.void);
        yield* page.type(box, "cache");
        yield* wait("1 second");
        expect(page.text()).toContain("Searching…");
        expect(page.text()).not.toContain("No matching sessions.");
        expect(page.titles()).toHaveLength(6);

        yield* page.type(box, "cachet");
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual(["Draft release notes"]);
        yield* slow.release;
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual(["Draft release notes"]);
        expect(page.text()).not.toContain("Searching…");

        const slower = yield* held;
        pico.state.searchGate = () => slower.wait;
        yield* page.type(box, "cachex");
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual(["Draft release notes"]);
        expect(page.text()).toContain("Searching…");
        expect(page.text()).not.toContain("No matching sessions.");
        yield* slower.release;
        yield* wait("1 second");
        expect(page.text()).toContain("No matching sessions.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that the message search failed and keeps the sessions whose title matches, and does not call that no match",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.searchGate = () => Effect.fail({ _tag: "Failed", message: "index is locked" });
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "release");
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual(["Draft release notes"]);
        expect(page.text()).toContain("Messages could not be searched: index is locked.");
        expect(page.text()).not.toContain("No matching sessions.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reaches every one of 120 sessions whose messages match, one of them with 60 matching messages, by asking for each 50 of them once, so that no answer shifts the next",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* TestClock.setTime(now);
        const many = Array.from({ length: 120 }, (_, n) => session(100 + n));
        yield* pico.seed(
          many.map((id, n) => [id, `Session ${n}`, now - n * 60_000, false, null] as const),
        );
        pico.state.hits = many.map((id, n) => ({
          session: id,
          seq: n + 1,
          snippet: "the cache",
          matches: [[4, 9]],
        }));
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        expect(page.all("li[data-session]")).toHaveLength(120);
        expect(page.titles().slice(0, 3)).toStrictEqual(["Session 0", "Session 1", "Session 2"]);
        expect(
          pico.state.searches.map((input) => [
            (input["sessions"] as ReadonlyArray<string>).length,
            input["offset"],
          ]),
        ).toStrictEqual([
          [50, undefined],
          [50, undefined],
          [20, undefined],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens a row in the place of the open conversation, beside with Mod, at the message of a row found by one, and never with Control alone",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.notes, seq: 30, snippet: "the release", matches: [[4, 11]] },
        ];
        vi.stubGlobal("navigator", { platform: "MacIntel" });
        const page = yield* show(pico);
        const open = (title: string) =>
          page.rowOf(title)?.querySelector<HTMLElement>("[data-open]");
        const conversation = "pico/conversation-ui/conversation";
        yield* page.click(open("Plan the move"));
        yield* page.click(open("Plan the move"), { metaKey: true });
        yield* page.click(open("Plan the move"), { ctrlKey: true });
        expect(pico.state.opened).toStrictEqual([
          { feature: conversation, props: { session: ids.plan }, where: "reuse" },
          { feature: conversation, props: { session: ids.plan }, where: "beside" },
        ]);
        yield* page.type(page.one("input[type=search]"), "release");
        yield* wait("1 second");
        yield* page.click(open("Draft release notes"));
        yield* page.click(open("Draft release notes"), { metaKey: true });
        expect(pico.state.opened.slice(2)).toStrictEqual([
          { feature: conversation, props: { session: ids.notes }, where: "reuse", at: { seq: 30 } },
          {
            feature: conversation,
            props: { session: ids.notes },
            where: "beside",
            at: { seq: 30 },
          },
        ]);
        expect(pico.state.archives).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "unarchives an archived row once however often it is pressed, and when pico says it is no longer archived keeps the row without its mark in All and drops it from Archived",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const slow = yield* held;
        pico.state.archiveGate = () => slow.wait;
        const page = yield* show(pico);
        const unarchive = () => page.one('button[aria-label="Unarchive Review the cache change"]');
        yield* page.click(unarchive());
        yield* page.click(unarchive());
        expect(pico.state.archives).toStrictEqual([{ session: ids.review, archived: false }]);
        expect(unarchive()?.getAttribute("aria-disabled")).toBe("true");
        yield* slow.release;
        yield* wait("1 second");
        expect(pico.state.archives).toHaveLength(1);
        expect(unarchive()?.getAttribute("aria-disabled")).toBeNull();
        expect(page.alerts()).toStrictEqual([]);

        yield* pico.states([
          { session: ids.speed, archived: false, lastMessage: now - 12 * 60_000 },
          { session: ids.review, archived: false, lastMessage: at(2026, 12, 30, 10) },
          { session: ids.notes, archived: false, lastMessage: at(2026, 12, 22, 15) },
          { session: ids.plan, archived: false, lastMessage: at(2026, 11, 3, 9) },
          { session: ids.maps, archived: true, lastMessage: at(2025, 8, 5, 9) },
          { session: ids.fresh, archived: false, lastMessage: null },
          { session: ids.child, archived: false, lastMessage: now - 60_000 },
        ]);
        yield* settled();
        expect(page.rowOf("Review the cache change")?.textContent).not.toContain("Archived");
        expect(unarchive()).toBeUndefined();
        yield* page.click(page.button("Archived"));
        expect(page.titles()).toStrictEqual(["Compare map libraries"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows one line and keeps the row and its button when the unarchive fails, and says pico is not connected when it is away",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.archiveGate = () => Effect.fail({ _tag: "Failed", message: "run is closing" });
        const page = yield* show(pico);
        const unarchive = () => page.one('button[aria-label="Unarchive Review the cache change"]');
        yield* page.click(unarchive());
        expect(page.alerts()).toStrictEqual([
          'Could not unarchive "Review the cache change": run is closing',
        ]);
        expect(unarchive()?.getAttribute("aria-disabled")).toBeNull();
        pico.state.archiveGate = () =>
          Effect.fail({ _tag: "Offline", reason: "pico/server is not running" });
        yield* page.click(unarchive());
        expect(page.alerts()).toStrictEqual([
          'Could not unarchive "Review the cache change": pico is not connected.',
        ]);
        expect(page.titles()).toContain("Review the cache change");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the keyboard focus in the page when the row of an Unarchive goes: on the next row, else the one before, else the search field, and on the row itself while it stays",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        const active = () => document.activeElement;
        const unarchive = (title: string) => page.one(`button[aria-label="Unarchive ${title}"]`);
        const openOf = (title: string) =>
          page.rowOf(title)?.querySelector<HTMLElement>("[data-open]");
        unarchive("Review the cache change")?.focus();
        yield* page.click(unarchive("Review the cache change"));
        expect(active()).toBe(openOf("Review the cache change"));

        yield* page.click(page.button("Archived"));
        unarchive("Review the cache change")?.focus();
        yield* page.click(unarchive("Review the cache change"));
        expect(active()).toBe(openOf("Compare map libraries"));
        unarchive("Compare map libraries")?.focus();
        yield* page.click(unarchive("Compare map libraries"));
        expect(active()).toBe(openOf("Review the cache change"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows what pico lists now without a reload: a session archived, renamed or made elsewhere, and tells when pico is away",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        yield* pico.titles([
          { session: ids.speed, title: "Speed up the lookup" },
          { session: ids.review, title: "Review the cache change" },
          { session: ids.notes, title: "Draft release notes" },
          { session: ids.plan, title: "Plan the move" },
          { session: ids.maps, title: "Compare map libraries" },
          { session: ids.fresh, title: "A new idea" },
          { session: session(8), title: "Brand new" },
        ]);
        yield* pico.sessions(Object.values(ids).concat(session(8)));
        yield* settled();
        expect(page.titles()).toContain("Speed up the lookup");
        expect(page.titles()).toContain("A new idea");
        expect(page.titles()).toContain("Brand new");
        yield* page.click(page.button("Archived"));
        expect(page.titles()).toStrictEqual(["Review the cache change", "Compare map libraries"]);
        yield* pico.states([
          { session: ids.speed, archived: true, lastMessage: now - 12 * 60_000 },
          { session: ids.review, archived: true, lastMessage: at(2026, 12, 30, 10) },
          { session: ids.maps, archived: true, lastMessage: at(2025, 8, 5, 9) },
        ]);
        yield* settled();
        expect(page.titles()).toStrictEqual([
          "Speed up the lookup",
          "Review the cache change",
          "Compare map libraries",
        ]);

        expect(page.text()).not.toContain("pico is not connected.");
        pico.state.connected = false;
        yield* wait("2 seconds");
        expect(page.text()).toContain("pico is not connected.");
        expect(page.titles()).toHaveLength(3);
        pico.state.connected = true;
        yield* wait("2 seconds");
        expect(page.text()).not.toContain("pico is not connected.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists sessions without titles, workspaces or message times, and without Unarchive, while pico/titles, pico/workspaces and pico/loop are off",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* TestClock.setTime(now);
        for (const action of [
          "pico/titles/list",
          "pico/workspaces/watch",
          "pico/loop/states",
          "pico/sessions/children",
        ])
          pico.without(action);
        yield* pico.sessions([session(1, now - 3_600_000), session(2, now - 7_200_000)]);
        const page = yield* show(pico);
        expect(
          page.days().map(({ day, rows }) => [day, rows.map(({ line }) => line)]),
        ).toStrictEqual([
          ["Today", ["New session No workspace 1h", "New session No workspace 2h"]],
        ]);
        expect(page.button("Unarchive")).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that pico is away while a page that started without pico has nothing to show",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        pico.state.connected = false;
        const page = yield* show(pico);
        yield* wait("2 seconds");
        expect(page.text()).toContain("pico is not connected.");
        expect(page.text()).toContain("The sessions appear once pico is back.");
        expect(page.text()).not.toContain("Loading…");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "searches again a second after a session gets a message, so that a snippet is of the messages it has now",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.speed, seq: 12, snippet: "the cache drops", matches: [[4, 9]] },
        ];
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        expect(pico.state.searches).toHaveLength(1);
        expect(page.texts("li p")).toStrictEqual(["the cache drops"]);

        pico.state.hits = [
          { session: ids.speed, seq: 13, snippet: "a newer cache message", matches: [[8, 13]] },
        ];
        yield* pico.states([
          { session: ids.speed, archived: false, lastMessage: now - 60_000 },
          { session: ids.review, archived: true, lastMessage: at(2026, 12, 30, 10) },
          { session: ids.notes, archived: false, lastMessage: at(2026, 12, 22, 15) },
          { session: ids.plan, archived: false, lastMessage: at(2026, 11, 3, 9) },
          { session: ids.maps, archived: true, lastMessage: at(2025, 8, 5, 9) },
          { session: ids.fresh, archived: false, lastMessage: null },
          { session: ids.child, archived: false, lastMessage: now - 60_000 },
        ]);
        yield* wait("2 seconds");
        expect(pico.state.searches).toHaveLength(2);
        expect(page.texts("li p")).toStrictEqual(["a newer cache message"]);
        expect(page.days().map(({ day }) => day)).toStrictEqual(["Today", "Yesterday"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a child session out of the list after the list of children stops naming it",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        yield* pico.children([]);
        yield* settled();
        expect(page.titles()).not.toContain("A child session");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks a list again that failed once, so that children stay out of the roots and the archived marks come back, and keeps the marks it had while the list fails",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* pico.fails("pico/sessions/children", 1);
        yield* seeded(pico);
        const page = yield* show(pico);
        yield* wait("2 seconds");
        expect(page.titles()).not.toContain("A child session");

        yield* pico.fails("pico/loop/states", 1, true);
        yield* wait("2 seconds");
        expect(page.rowOf("Review the cache change")?.textContent).toContain("Archived");
        expect(page.titles()).toHaveLength(6);
      }).pipe(Effect.scoped),
  );

  it.effect("asks the list of sessions again when it fails, and lists them once it answers", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      yield* pico.fails("pico/transcript/sessions", 1);
      yield* seeded(pico);
      const page = yield* show(pico);
      yield* wait("3 seconds");
      expect(page.titles()).toHaveLength(6);
      expect(page.text()).not.toContain("could not be read");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "searches the messages again once pico is back after a search that failed while it was away, and says so until then",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.notes, seq: 30, snippet: "the release", matches: [[4, 11]] },
        ];
        pico.state.searchGate = () => Effect.fail({ _tag: "Offline", reason: "pico is away" });
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "release");
        yield* wait("2 seconds");
        expect(page.text()).toContain("Messages could not be searched");
        pico.state.searchGate = () => Effect.void;
        yield* wait("2 seconds");
        expect(page.text()).not.toContain("Messages could not be searched");
        expect(page.texts("li p")).toStrictEqual(["the release"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the snippets it showed when a search repeated for a new message fails, and says that it failed",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.hits = [
          { session: ids.speed, seq: 12, snippet: "the cache drops", matches: [[4, 9]] },
        ];
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        expect(page.texts("li p")).toStrictEqual(["the cache drops"]);
        pico.state.searchGate = () => Effect.fail({ _tag: "Failed", message: "index is locked" });
        yield* pico.states([
          { session: ids.speed, archived: false, lastMessage: now - 60_000 },
          { session: ids.review, archived: true, lastMessage: at(2026, 12, 30, 10) },
          { session: ids.notes, archived: false, lastMessage: at(2026, 12, 22, 15) },
          { session: ids.plan, archived: false, lastMessage: at(2026, 11, 3, 9) },
          { session: ids.maps, archived: true, lastMessage: at(2025, 8, 5, 9) },
          { session: ids.fresh, archived: false, lastMessage: null },
          { session: ids.child, archived: false, lastMessage: now - 60_000 },
        ]);
        yield* wait("1500 millis");
        expect(page.text()).toContain("Messages could not be searched: index is locked.");
        expect(page.texts("li p")).toStrictEqual(["the cache drops"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say that nothing matches when the message search failed and no title does",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        pico.state.searchGate = () => Effect.fail({ _tag: "Failed", message: "index is locked" });
        const page = yield* show(pico);
        yield* page.type(page.one("input[type=search]"), "zebra");
        yield* wait("1 second");
        expect(page.titles()).toStrictEqual([]);
        expect(page.text()).toContain("Messages could not be searched: index is locked.");
        expect(page.text()).not.toContain("No matching sessions.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that the session is gone when pico answers NoSession to an Unarchive, takes the line away once an Unarchive works, and counts Unchanged as done",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        const unarchive = (title: string) => page.one(`button[aria-label="Unarchive ${title}"]`);
        pico.state.archiveAnswer = { _tag: "NoSession" };
        yield* page.click(unarchive("Review the cache change"));
        expect(page.alerts()).toStrictEqual([
          'Could not unarchive "Review the cache change": the session no longer exists',
        ]);
        pico.state.archiveAnswer = { _tag: "Unchanged" };
        yield* page.click(unarchive("Compare map libraries"));
        expect(page.alerts()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the line of a failed Unarchive and the line that the search is under way in the bar that stays on top of the list",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const slow = yield* held;
        const page = yield* show(pico);
        const bar = () => page.one('[role="search"]');
        pico.state.archiveAnswer = { _tag: "NoSession" };
        yield* page.click(page.one('button[aria-label="Unarchive Review the cache change"]'));
        expect(bar()?.contains(page.one('[role="alert"]') ?? null)).toBe(true);
        pico.state.searchGate = () => slow.wait;
        yield* page.type(page.one("input[type=search]"), "cache");
        yield* wait("1 second");
        const status = page
          .all('[role="status"]')
          .find((each) => each.textContent === "Searching…");
        expect(bar()?.contains(status ?? null)).toBe(true);
        yield* slow.release;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens a row beside with Mod+Enter on its focused button, in the place of the open conversation with Enter alone",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        vi.stubGlobal("navigator", { platform: "MacIntel" });
        const page = yield* show(pico);
        const button = page.rowOf("Plan the move")?.querySelector<HTMLElement>("[data-open]");
        const press = (keys: Record<string, boolean>) =>
          Effect.suspend(() => {
            button?.dispatchEvent(
              new (globalThis as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent(
                "keydown",
                { key: "Enter", bubbles: true, cancelable: true, ...keys },
              ) as never,
            );
            return settled();
          });
        yield* press({ metaKey: true });
        yield* press({});
        expect(pico.state.opened.map(({ where }) => where)).toStrictEqual(["beside"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps offering the workspace that is chosen after it is archived with no session left",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        yield* seeded(pico);
        const page = yield* show(pico);
        const select = page.one("select");
        yield* page.pick(select, `in:${harbor.id}`);
        yield* pico.workspaces([{ ...harbor, archived: true }, lantern]);
        yield* pico.membership(harbor.id, []);
        yield* settled();
        expect((select as unknown as HTMLSelectElement).value).toBe(`in:${harbor.id}`);
      }).pipe(Effect.scoped),
  );
});
