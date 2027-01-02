import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Locator from "effect/ui/testing/Locator";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import { type HostRow, OpenSession, SetSheet, SwitchHost } from "@usepico/ui-mobile/api";
import { BarPage, Release } from "@usepico/ui-mobile/bar-page";
import { Message } from "@usepico/ui-mobile/sheet";
import type { CountsView, Line } from "@usepico/ui-mobile/counts-api";

const id = (at: number) => at.toString(16).repeat(64);
const names = ["Harbor", "gpu-box", "lab", "studio", "atlas", "nest"];
const hostsOf = (count: number): ReadonlyArray<HostRow> =>
  names
    .slice(0, count)
    .map((name, at) => ({ hostId: id(at), name, hostName: name, paired: true, relays: [] }));
const button = (name: string) => HtmlLocator.role("button", { name });

const NOW = Date.UTC(2026, 11, 31, 20, 0);
const asked = (session: string, minutes: number, about: string | null = null) => ({
  session,
  since: NOW - minutes * 60_000,
  about,
});
const connected = (waiting: ReadonlyArray<ReturnType<typeof asked>>, running = 0): Line => ({
  _tag: "Connected",
  attention: { running, waiting },
});

const shows = (count: number, lines: Readonly<Record<number, Line>>, sheet = false) =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(BarPage, {});
    const list = hostsOf(count);
    const counts: CountsView = {
      now: NOW,
      clock: { locale: "en-GB", hour12: false, timeZone: "UTC" },
      lines: Object.fromEntries(
        list.map((host, at) => [host.hostId, lines[at] ?? { _tag: "Connecting" }]),
      ),
    };
    return scene
      .loaded("hosts", {
        _tag: "Ready",
        hosts: list,
        current: id(0),
        pending: null,
        bar: "shown",
        sheet,
        form: false,
      })
      .loaded("counts", counts);
  });

describe("what the bar says of the other hosts", () => {
  it.effect(
    "puts a badge with the number of waiting sessions on a host's icon and says it to VoiceOver",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(3, {
          0: connected([]),
          1: connected([asked("s1", 2), asked("s2", 1)]),
          2: connected([], 2),
        });
        scene
          .expect(button("gpu-box. 2 need you"))
          .toExist()
          .expect(button("lab. 2 running"))
          .toExist()
          .expect(Locator.className("pico-badge"))
          .toHaveText("2");
      }),
  );

  it.effect("writes 99+ above 99, and carries the sum of the hosts behind +N", () =>
    Effect.gen(function* () {
      const many = Array.from({ length: 100 }, (_, i) => asked(`s${i}`, 5));
      const scene = yield* shows(6, {
        0: connected([]),
        1: connected([]),
        2: connected([]),
        3: connected([]),
        4: connected([asked("a", 3)]),
        5: connected([asked("b", 2), asked("c", 1)]),
      });
      scene
        .expect(button("2 more hosts. 3 need you"))
        .toExist()
        .expect(Locator.className("pico-badge"))
        .toHaveText("3");
      const big = yield* shows(2, { 1: connected(many) });
      big
        .expect(button("gpu-box. 100 need you"))
        .toExist()
        .expect(Locator.className("pico-badge"))
        .toHaveText("99+");
    }),
  );

  it.effect(
    "opens the session that waits longest on a tap on a host with a badge, and only switches on one without",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(3, {
          0: connected([]),
          1: connected([asked("old", 9), asked("new", 1)]),
          2: connected([]),
        });
        scene
          .click(button("gpu-box. 2 need you"))
          .resolve(OpenSession.make({ hostId: id(1), session: "old" }), Component.noop);
        const plain = yield* shows(3, { 0: connected([]), 1: connected([]), 2: connected([]) });
        plain.click(button("lab. Nothing running")).resolve(SwitchHost, Component.noop);
      }),
  );

  it.effect(
    "says the current host's state under its name, and counts its own waiting sessions there and nowhere else",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(2, { 0: connected([asked("own", 4)]), 1: connected([]) });
        scene.expect(button("Host: Harbor. 1 needs you")).toExist();
        scene.expect(HtmlLocator.role("heading", { name: "Needs you" })).toBeAbsent();
      }),
  );

  it.effect(
    "starts the sheet with Needs you, the oldest first across hosts, with the question, the host and how long it waits",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(
          3,
          {
            0: connected([asked("own", 4)]),
            1: connected([asked("g", 2, "Publish 2026.1231.1 to npm?")]),
            2: connected([asked("l", 1)]),
          },
          true,
        );
        scene.expect(HtmlLocator.role("heading", { name: "Needs you" })).toExist();
        scene.expect(button("Publish 2026.1231.1 to npm?. gpu-box, waiting 2 min")).toExist();
        scene.expect(button("Waiting for your answer. lab, waiting 1 min")).toExist();
        scene
          .click(button("Waiting for your answer. lab, waiting 1 min"))
          .resolve(Release, Message.Untouched({ touch: 1 }))
          .resolve(OpenSession.make({ hostId: id(2), session: "l" }), Component.noop);
      }),
  );

  it.effect(
    "keeps how long a session waits in an element of its own, so that a long host name is what gives way",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(3, { 1: connected([asked("g", 2)]) }, true);
        scene.expect(Locator.attr("class", "pico-hwait")).toExist();
        scene.expect(Locator.attr("class", "pico-hname")).toExist();
      }),
  );

  it.effect(
    "keeps the rows of the sheet where they were while a finger is on them, and moves them when it is gone",
    () =>
      Effect.gen(function* () {
        const counts = (lines: Record<number, Line>): CountsView => ({
          now: NOW,
          clock: { locale: "en-GB", hour12: false, timeZone: "UTC" },
          lines: Object.fromEntries(
            hostsOf(3).map((host, at) => [host.hostId, lines[at] ?? { _tag: "Connecting" }]),
          ),
        });
        const scene = yield* shows(
          3,
          {
            0: connected([]),
            1: connected([asked("g", 5, "Publish to npm?")]),
            2: connected([asked("l", 3, "Run the migration?")]),
          },
          true,
        );
        // A finger lands on the heading of the list: the rows are held from then on.
        scene
          .click(HtmlLocator.role("heading", { name: "Needs you" }))
          .loaded(
            "counts",
            counts({
              0: connected([]),
              1: connected([asked("g", 5, "Publish to npm?")]),
              2: connected([
                asked("x", 9, "Delete the branch?"),
                asked("l", 3, "Run the migration?"),
              ]),
            }),
          )
          .expect(button("Delete the branch?. lab, waiting 9 min"))
          .toBeAbsent()
          .expect(button("Run the migration?. lab, waiting 3 min"))
          .toExist()
          .resolve(Release, Message.Untouched({ touch: 1 }))
          .expect(button("Delete the branch?. lab, waiting 9 min"))
          .toExist();
      }),
  );

  const moved = (): CountsView => ({
    now: NOW,
    clock: { locale: "en-GB", hour12: false, timeZone: "UTC" },
    lines: Object.fromEntries(
      hostsOf(3).map((host, at) => [
        host.hostId,
        at === 2
          ? connected([asked("x", 9, "Delete the branch?"), asked("l", 3, "Run the migration?")])
          : at === 1
            ? connected([asked("g", 5, "Publish to npm?")])
            : connected([]),
      ]),
    ),
  });
  const heldScene = () =>
    shows(
      3,
      {
        0: connected([]),
        1: connected([asked("g", 5, "Publish to npm?")]),
        2: connected([asked("l", 3, "Run the migration?")]),
      },
      true,
    );

  it.effect("ends the hold of a second touch only when that touch's own release comes", () =>
    Effect.gen(function* () {
      const scene = yield* heldScene();
      const rows = Locator.className("pico-sheet-lists");
      scene
        .fire(rows, "pointerdown")
        .fire(rows, "pointerup")
        .keepPending(Release)
        .fire(rows, "pointerdown")
        .loaded("counts", moved())
        .fire(rows, "pointerup")
        .resolve(Release, Message.Untouched({ touch: 1 }))
        .expect(button("Delete the branch?. lab, waiting 9 min"))
        .toBeAbsent()
        .resolve(Release, Message.Untouched({ touch: 2 }))
        .expect(button("Delete the branch?. lab, waiting 9 min"))
        .toExist();
    }),
  );

  it.effect(
    "keeps the rows of the first finger when a second one lands while it is still down",
    () =>
      Effect.gen(function* () {
        const scene = yield* heldScene();
        const rows = Locator.className("pico-sheet-lists");
        scene
          .fire(rows, "pointerdown")
          .loaded("counts", moved())
          .fire(rows, "pointerdown")
          .expect(button("Delete the branch?. lab, waiting 9 min"))
          .toBeAbsent()
          .expect(button("Run the migration?. lab, waiting 3 min"))
          .toExist();
      }),
  );

  it.effect(
    "keeps the rows where they were when a host is unpaired or renamed under the finger",
    () =>
      Effect.gen(function* () {
        const scene = yield* heldScene();
        const changed = hostsOf(3).map((host, at) =>
          at === 2 ? { ...host, paired: false } : at === 1 ? { ...host, name: "gpu-rack" } : host,
        );
        scene
          .fire(Locator.className("pico-sheet-lists"), "pointerdown")
          .loaded("hosts", {
            _tag: "Ready",
            hosts: changed,
            current: id(0),
            pending: null,
            bar: "shown",
            sheet: true,
            form: false,
          })
          .expect(button("Run the migration?. lab, waiting 3 min"))
          .toExist()
          .expect(button("Publish to npm?. gpu-box, waiting 5 min"))
          .toExist()
          .fire(Locator.className("pico-sheet-lists"), "pointerup")
          .resolve(Release, Message.Untouched({ touch: 1 }))
          .expect(button("Run the migration?. lab, waiting 3 min"))
          .toBeAbsent()
          .expect(button("Publish to npm?. gpu-rack, waiting 5 min"))
          .toExist();
      }),
  );

  it.effect("keeps the rows where they were when the shown host changes under the finger", () =>
    Effect.gen(function* () {
      const scene = yield* heldScene();
      scene
        .fire(Locator.className("pico-sheet-lists"), "pointerdown")
        .loaded("hosts", {
          _tag: "Ready",
          hosts: hostsOf(3),
          current: id(1),
          pending: null,
          bar: "shown",
          sheet: true,
          form: false,
        })
        .expect(button("Publish to npm?. gpu-box, waiting 5 min"))
        .toExist()
        .fire(Locator.className("pico-sheet-lists"), "pointerup")
        .resolve(Release, Message.Untouched({ touch: 1 }))
        .expect(button("Publish to npm?. gpu-box, waiting 5 min"))
        .toBeAbsent();
    }),
  );

  it.effect("does not hold the rows of a sheet that is closed, nor of one that opens again", () =>
    Effect.gen(function* () {
      const scene = yield* heldScene();
      const list = hostsOf(3);
      const hosts = (sheet: boolean) => ({
        _tag: "Ready" as const,
        hosts: list,
        current: id(0),
        pending: null,
        bar: "shown" as const,
        sheet,
        form: false,
      });
      scene
        .fire(Locator.className("pico-sheet-lists"), "pointerdown")
        .loaded("hosts", hosts(false))
        .loaded("counts", moved())
        .click(button("Host: Harbor. Nothing running"))
        .resolve(SetSheet, Component.noop)
        .loaded("hosts", hosts(true))
        .expect(button("Delete the branch?. lab, waiting 9 min"))
        .toExist();
    }),
  );

  it.effect(
    "keeps the dialog's name Hosts and starts the list with Needs you when sessions wait",
    () =>
      Effect.gen(function* () {
        const scene = yield* shows(2, { 1: connected([asked("g", 2)]) }, true);
        scene.expect(HtmlLocator.role("dialog", { name: "Hosts" })).toExist();
        scene.expect(Locator.className("pico-sr")).toExist();
        const idle = yield* shows(2, { 1: connected([]) }, true);
        idle.expect(Locator.className("pico-sr")).toBeAbsent();
      }),
  );

  it.effect("says each host's state at the right end of its row in the sheet", () =>
    Effect.gen(function* () {
      const scene = yield* shows(
        4,
        {
          0: connected([]),
          1: { _tag: "Offline", since: NOW - 60_000 },
          2: { _tag: "Offline", since: null },
          3: { _tag: "Connecting" },
        },
        true,
      );
      scene.expect(button("gpu-box. Offline since 19:59")).toExist();
      scene.expect(button("lab. Offline")).toExist();
      scene.expect(button("studio. Connecting…")).toExist();
    }),
  );
});
