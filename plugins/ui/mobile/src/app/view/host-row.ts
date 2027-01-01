import { markView } from "@usepico/host-mark";
import type { HostRow } from "../../page/api.ts";
import { button, type H, Message } from "./hosts-message.ts";

const relays = (row: HostRow) =>
  row.relays.length === 0
    ? "No route"
    : `Relay ${row.relays.map((relay) => new URL(relay).host).join(", ")}`;

export interface Renaming {
  readonly text: string;
  readonly problem: string | null;
}

// Only the name of a host turns into a field while it is renamed: its line and the Current mark stay, and Save and
// Cancel take the place of the actions.
export const row = (h: H, host: HostRow, current: boolean, renaming: Renaming | null) => {
  const form = h.id(`rename-${host.hostId}`);
  const open = !current;
  return h.li
    .key(host.hostId)
    .class(current ? "pico-host pico-current" : "pico-host")
    .children(
      renaming === null
        ? h.h2
            .class("pico-host-name")
            .children(
              markView(h, host.hostId, "22px"),
              h.span.children(host.name),
              current && h.span.class("pico-tag").children(" Current"),
            )
        : h.form
            .key("rename")
            .attr("id", form)
            .attr("novalidate", "")
            .on("submit", Message.SubmittedRename())
            .children(
              h.div.class("pico-renaming").children(
                h.label.class("pico-name").children(
                  h.span.class("pico-hidden").children("Host name"),
                  h.input
                    .attrs({
                      type: "text",
                      autocomplete: "off",
                      autocapitalize: "none",
                      maxlength: "64",
                    })
                    .value(renaming.text)
                    .on("input", ({ value }) => Message.TypedName({ text: value })),
                ),
                current && h.span.class("pico-tag").children("Current"),
              ),
              renaming.problem !== null &&
                h.p.attr("role", "alert").class("pico-problem").children(renaming.problem),
            ),
      h.p
        .class("pico-line")
        .children(host.paired ? relays(host) : "Unpaired. pico no longer accepts this phone."),
      host.hostName !== host.name &&
        h.p.class("pico-line").children(`Called ${host.hostName} on its computer`),
      h.div.class("pico-actions").children(
        ...(renaming === null
          ? [
              open &&
                button(
                  h,
                  `Open ${host.name}`,
                  Message.PressedShow({ hostId: host.hostId, name: host.name }),
                  "open",
                  {
                    look: "filled",
                  },
                ),
              !host.paired &&
                button(h, "Pair again", Message.PressedAdd({ scan: false }), "pair-again", {
                  named: `Pair ${host.name} again`,
                  look: "filled",
                }),
              h.div.class("pico-quiet-actions").children(
                button(
                  h,
                  "Rename",
                  Message.PressedRename({ hostId: host.hostId, name: host.name }),
                  "rename",
                  {
                    named: `Rename ${host.name}`,
                  },
                ),
                button(
                  h,
                  "Remove",
                  Message.PressedRemove({ hostId: host.hostId, name: host.name }),
                  "remove",
                  {
                    named: `Remove ${host.name}`,
                  },
                ),
              ),
            ]
          : [
              h.button
                .key("save")
                .attr("type", "submit")
                .attr("form", form)
                .class("pico-button pico-filled")
                .children("Save"),
              h.div
                .class("pico-quiet-actions")
                .children(button(h, "Cancel", Message.CancelledRename(), "cancel")),
            ]),
      ),
    );
};
