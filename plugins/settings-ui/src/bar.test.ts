import { expect, it } from "@effect/vitest";
import { type BarInput, barOf, changesOf, mainOf, textOf } from "@usepico/settings-ui/model";

const base: BarInput = {
  changes: 0,
  alsoOff: 0,
  alsoOn: 0,
  waiting: 0,
  outcome: { _tag: "None" },
  restart: "none",
  connected: true,
};
const bar = (input: Partial<BarInput>) => barOf({ ...base, ...input });

it("says nothing while nothing is unsaved, nothing waits and pico is there", () => {
  expect(textOf(bar({}))).toBe("");
  expect(mainOf(bar({})).action).toBe("none");
});

it("counts the unsaved changes and the plugins that go with them", () => {
  expect(textOf(bar({ changes: 1, alsoOff: 18 }))).toBe("1 unsaved change, 18 more off");
  expect(textOf(bar({ changes: 3, alsoOn: 2 }))).toBe("3 unsaved changes, 2 more on");
  expect(mainOf(bar({ changes: 1 }))).toStrictEqual({
    action: "save",
    label: "Save",
    enabled: true,
  });
});

it("offers the restart only while nothing on the page is unsaved", () => {
  expect(textOf(bar({ waiting: 1 }))).toBe("1 change applies after a restart.");
  expect(textOf(bar({ waiting: 2 }))).toBe("2 changes apply after a restart.");
  expect(mainOf(bar({ waiting: 1 }))).toStrictEqual({
    action: "restart",
    label: "Restart pico",
    enabled: true,
  });
  expect(mainOf(bar({ waiting: 1, changes: 1 })).action).toBe("save");
  expect(changesOf(bar({ waiting: 1 }))).toBe(0);
  expect(changesOf(bar({ waiting: 1, changes: 4 }))).toBe(4);
});

it("says that a save is going, was refused, or did not answer, and keeps the changes", () => {
  expect(mainOf(bar({ changes: 1, outcome: { _tag: "Saving" } })).enabled).toBe(false);
  const refused = bar({
    changes: 2,
    outcome: { _tag: "Refused", message: "Nothing was saved. 2 settings need a fix." },
  });
  expect(textOf(refused)).toBe("Nothing was saved. 2 settings need a fix.");
  expect(changesOf(refused)).toBe(2);
  const unanswered = bar({ changes: 1, outcome: { _tag: "Unanswered" } });
  expect(textOf(unanswered)).toMatch(/did not answer.*may not have happened/u);
  expect(mainOf(unanswered).enabled).toBe(true);
});

it("shows Saved only when nothing waits for a restart, and the wait otherwise", () => {
  expect(textOf(bar({ outcome: { _tag: "Saved" } }))).toBe("Saved.");
  expect(textOf(bar({ outcome: { _tag: "Saved" }, waiting: 1 }))).toBe(
    "1 change applies after a restart.",
  );
});

it("cannot save or restart while pico is not connected, and keeps the count of what is unsaved", () => {
  const away = bar({ connected: false, changes: 2 });
  expect(textOf(away)).toBe("pico is not connected. 2 unsaved changes stay here.");
  expect(mainOf(away)).toStrictEqual({ action: "save", label: "Save", enabled: false });
  expect(mainOf(bar({ connected: false, waiting: 1 }))).toStrictEqual({
    action: "restart",
    label: "Restart pico",
    enabled: false,
  });
  expect(mainOf(bar({ connected: false })).action).toBe("none");
});

it("says it is restarting, then that pico is back, with the changes kept out of the way of the restart", () => {
  const restarting = bar({ restart: "restarting", waiting: 1 });
  expect(textOf(restarting)).toBe("Restarting. Running sessions pick up where they were.");
  expect(mainOf(restarting).enabled).toBe(false);
  expect(textOf(bar({ restart: "back" }))).toBe("pico is back.");
  const back = bar({ restart: "back", changes: 1 });
  expect(textOf(back)).toBe("pico is back. 1 unsaved change.");
  expect(mainOf(back)).toStrictEqual({ action: "save", label: "Save", enabled: true });
  expect(changesOf(back)).toBe(1);
  expect(textOf(bar({ restart: "restarting", changes: 2 }))).toBe(
    "Restarting. 2 unsaved changes stay here.",
  );
  expect(mainOf(bar({ restart: "restarting", changes: 2 })).enabled).toBe(false);
});
