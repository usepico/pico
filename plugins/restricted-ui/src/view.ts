import * as Html from "effect/ui/html/Html";
import { failuresText } from "@usepico/daemon/restricted";
import type { Restricted } from "@usepico/page-build/page";
import styles from "./ui/restricted.module.css";

export const cardTitle = "pico runs restricted";

const noRecord = "pico-launcher left no record of why.";

// The failures of the normal starts as the card shows them, and as the log keeps them.
export const failuresOf = ({ failures }: Pick<Restricted, "failures">) =>
  failures.length === 0 ? noRecord : failuresText(failures).join("\n");

// What Copy details puts on the clipboard.
export const copiedText = (restricted: Restricted) =>
  [failuresOf(restricted), `Log of pico-launcher: ${restricted.log}`].join("\n");

// The first message of the session that Ask pico to fix it starts.
export const askText = (restricted: Restricted) =>
  [
    "pico runs restricted, and I want you to fix it. pico's normal start failed, so pico-launcher started a restricted pico in its place. It runs only the plugins needed to fix the problem, does not read pico.toml, and keeps unfinished sessions paused until a message reaches them.",
    "",
    "How the normal start failed:",
    failuresOf(restricted),
    "",
    `pico's home is ${restricted.home}. Everything its daemon printed is in ${restricted.log}.`,
    "",
    "Find the cause and fix it. You are done when `usepico restart` starts pico normally: its output has no line saying pico runs restricted.",
  ].join("\n");

export interface CardProps<Msg> {
  readonly restricted: Restricted;
  // Why Restart pico did not restart, shown until the next press.
  readonly refusal: string | null;
  // A line about the last press of Ask pico to fix it or Copy details.
  readonly note: string | null;
  readonly busy: { readonly restart: boolean; readonly ask: boolean };
  readonly copy: Msg;
  readonly restart: Msg;
  readonly ask: Msg;
}

export const card = <Msg>(
  h: Html.H<Msg>,
  { restricted, refusal, note, busy, copy, restart, ask }: CardProps<Msg>,
) =>
  h.div
    .class(styles.card)
    .attr("data-testid", "restricted-ui/card")
    .children(
      h.h2.class(styles.title).children(cardTitle),
      h.p
        .class(styles.intro)
        .children(
          "Its normal start failed. Only the plugins needed to fix the problem are on, and unfinished sessions wait for your message.",
        ),
      h.pre
        .class(styles.failures)
        .attrs({ tabindex: "0", "aria-label": "Why the normal start failed" })
        .attr("data-testid", "restricted-ui/failures")
        .children(failuresOf(restricted)),
      h.p.class(styles.log).children("Log of pico-launcher: ", h.code.children(restricted.log)),
      refusal === null
        ? undefined
        : h.p
            .class(styles.refusal)
            .attrs({ role: "alert", "data-testid": "restricted-ui/refusal" })
            .children(refusal),
      h.p
        .class(styles.note)
        .attrs({ role: "status", "data-testid": "restricted-ui/note" })
        .children(note ?? ""),
      h.div.class(styles.actions).children(
        h.button
          .class(styles.soft)
          .attrs({ type: "button" })
          .on("click", copy)
          .children("Copy details"),
        h.button
          .class(styles.soft)
          .attrs({ type: "button", disabled: busy.restart ? "" : undefined })
          .on("click", restart)
          .children("Restart pico"),
        h.button
          .class(styles.primary)
          .attrs({ type: "button", disabled: busy.ask ? "" : undefined })
          .on("click", ask)
          .children("Ask pico to fix it"),
      ),
    );
