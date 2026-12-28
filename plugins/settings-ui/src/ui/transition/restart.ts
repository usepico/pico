import { type Base, PluginsState, type Statuses, type Switches } from "../state.ts";
import { type Restarted, restartRecord } from "../model/stored.ts";
import { pendingRestarts } from "../shown.ts";
import { calm, none, refused } from "./outcome.ts";

// A restart that no poll has seen pico go for, or answered for, is given up on after these polls.
const giveUpUnseen = 15;
const giveUpGone = 60;

interface Polled {
  readonly connected: boolean;
  readonly statuses: typeof Statuses.Type | null;
  readonly switches: typeof Switches.Type | null;
  readonly failed: string | null;
}

// What a poll tells: whether pico is there, the plugins pico.toml chooses, and how far a restart has come.
export const polled = <M extends Base>(
  before: M,
  heard: Polled,
): { readonly model: M; readonly back: boolean } => {
  let model: M = { ...before, link: heard.connected ? "up" : "down" };
  const { switches } = heard;
  if (switches !== null) {
    model = {
      ...model,
      plugins:
        switches._tag === "Unreadable"
          ? PluginsState.Unreadable({ message: switches.message })
          : PluginsState.Listed({ switches: switches.plugins, statuses: heard.statuses ?? [] }),
    };
  } else if (heard.failed !== null && before.plugins._tag !== "Listed") {
    model = { ...model, plugins: PluginsState.Failed({ text: heard.failed }) };
  }
  if (model.restart !== "restarting") return { model, back: false };
  const waited = model.waited + 1;
  if (!heard.connected) {
    if (waited >= giveUpGone)
      return { model: { ...model, restart: "none", waited: 0 }, back: false };
    return { model: { ...model, sawDown: true, waited }, back: false };
  }
  // A restart that applied what waited for it has no change left that waits, which is known only while pico.toml
  // and the settings are both listed.
  const known = model.plugins._tag === "Listed" && model.rows._tag === "Listed";
  if (model.sawDown || (known && pendingRestarts(model) === 0))
    return { model: { ...model, restart: "back", sawDown: false, waited: 0 }, back: true };
  if (waited >= giveUpUnseen)
    return {
      model: {
        ...model,
        restart: "none",
        waited: 0,
        outcome: refused(notRestarted),
      },
      back: false,
    };
  return { model: { ...model, waited }, back: false };
};

export const restartOf = (model: Base): Restarted =>
  model.restart !== "restarting" ? "none" : model.sawDown ? "gone" : "asked";

// What the restart record says once `next` follows `model`: a restart that was refused, or that pico never left
// for, has failed, which the other tabs have to hear. One that ended with pico back, or that a tab gave up
// waiting for while pico was away, leaves them to their own poll.
export const restartAfter = (model: Base, next: Base): Restarted =>
  model.restart === "restarting" && next.restart === "none" && next.outcome._tag === "Refused"
    ? "failed"
    : restartOf(next);

const notRestarted = "pico did not restart. Press Restart pico to try again.";

// The model after another tab of the window changed the restart: a restart it began, or one it saw pico leave.
// The model itself when the record says what it already knows.
export const restartKept = <M extends Base>(model: M): M => {
  const { restart } = restartRecord.load();
  if (restart === "failed")
    return model.restart === "restarting"
      ? { ...model, restart: "none", sawDown: false, waited: 0, outcome: refused(notRestarted) }
      : model;
  const began = restart !== "none" && model.restart === "none";
  const seenGone = model.restart === "restarting" && restart === "gone" && !model.sawDown;
  if (!began && !seenGone) return model;
  return {
    ...model,
    restart: began ? "restarting" : model.restart,
    sawDown: began ? restart === "gone" : true,
    waited: began ? 0 : model.waited,
    outcome: began ? calm(model.outcome) : model.outcome,
  };
};

// The model once Restart pico is pressed on a page that counts `changes` unsaved changes, or null where
// pressing does nothing.
export const restartPressed = <M extends Base>(model: M, changes: number): M | null =>
  model.link === "down" || model.restart !== "none" || pendingRestarts(model) === 0 || changes > 0
    ? null
    : { ...model, restart: "restarting", sawDown: false, waited: 0, outcome: none };

export const restartFailed = <M extends Base>(model: M, text: string): M => ({
  ...model,
  restart: "none",
  outcome: refused(`pico did not restart. ${text}`),
});

export const noticeEnded = <M extends Base>(model: M, what: "saved" | "back"): M =>
  what === "back"
    ? { ...model, restart: model.restart === "back" ? "none" : model.restart }
    : { ...model, outcome: model.outcome._tag === "Saved" ? none : model.outcome };
