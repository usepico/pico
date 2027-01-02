import {
  type Base,
  PluginsState,
  type RestrictedStart,
  type Statuses,
  type Switches,
} from "../state.ts";
import { type Restarted, recordedRestart } from "../model/stored.ts";
import { pendingRestarts } from "../shown.ts";
import { calm, none, refused } from "./outcome.ts";

// A restart that no poll has seen pico go for, or answered for, is given up on after these polls.
const giveUpUnseen = 15;
const giveUpGone = 60;

interface Polled {
  readonly connected: boolean;
  readonly statuses: typeof Statuses.Type | null;
  readonly restricted: typeof RestrictedStart.Type;
  readonly switches: typeof Switches.Type | null;
  readonly failed: string | null;
}

// What a poll tells: whether pico is there, the plugins pico.toml chooses, and how far a restart has come.
export const polled = <M extends Base>(before: M, heard: Polled): M => {
  let model: M = { ...before, link: heard.connected ? "up" : "down" };
  const { switches } = heard;
  if (switches !== null) {
    model = {
      ...model,
      plugins:
        switches._tag === "Unreadable"
          ? PluginsState.Unreadable({ message: switches.message })
          : PluginsState.Listed({
              switches: switches.plugins,
              statuses: heard.statuses ?? [],
              restricted: heard.restricted,
            }),
    };
  } else if (heard.failed !== null && before.plugins._tag !== "Listed") {
    model = { ...model, plugins: PluginsState.Failed({ text: heard.failed }) };
  }
  if (model.restart !== "restarting") return model;
  const waited = model.waited + 1;
  if (!heard.connected) {
    if (waited >= giveUpGone) return { ...model, restart: "none", waited: 0 };
    return { ...model, sawDown: true, waited };
  }
  // A restart that applied what waited for it has no change left that waits. That is known only while pico.toml
  // and the settings are both listed, and the list of pico.toml is this poll's: an older one, kept across a poll
  // that failed for another reason than pico being offline, may predate the change that waits.
  // The first poll heard since the restart began may have been asked before a change was saved in another tab,
  // so it decides nothing.
  const known =
    switches !== null &&
    model.waited > 0 &&
    model.plugins._tag === "Listed" &&
    model.rows._tag === "Listed";
  if (model.sawDown || (known && pendingRestarts(model) === 0))
    return { ...model, restart: "back", sawDown: false, waited: 0 };
  if (waited >= giveUpUnseen)
    return { ...model, restart: "none", waited: 0, outcome: refused(notRestarted) };
  return { ...model, waited };
};

export const restartOf = (model: Base): Restarted =>
  model.restart === "restarting" ? (model.sawDown ? "gone" : "asked") : model.restart;

// What the restart record says once `next` follows `model`: a restart that was refused, or that pico never left
// for, has failed, which the other tabs have to hear. One that a tab gave up waiting for while pico was away
// leaves them to their own poll. Pico being back stays in the record until a tab ends the notice, so that a page
// that loads while it is shown shows it too.
export const restartAfter = (model: Base, next: Base): Restarted =>
  model.restart === "restarting" && next.restart === "none" && next.outcome._tag === "Refused"
    ? "failed"
    : restartOf(next);

const notRestarted = "pico did not restart. Press Restart pico to try again.";

// The model after another tab of the window changed the restart: one it began, one it saw pico leave, or pico
// being back, which the tab waiting for it takes over so that both tabs show and end the notice together. The
// model itself when the record says what it already knows.
export const restartKept = <M extends Base>(model: M): M => {
  const restart = recordedRestart();
  if (restart === "failed")
    return model.restart === "restarting"
      ? { ...model, restart: "none", sawDown: false, waited: 0, outcome: refused(notRestarted) }
      : model;
  if (restart === "back")
    return model.restart === "restarting"
      ? { ...model, restart: "back", link: "up", sawDown: false, waited: 0 }
      : model;
  const began = (restart === "asked" || restart === "gone") && model.restart !== "restarting";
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
