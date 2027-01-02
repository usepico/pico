import * as AlertDialog from "effect/ui/kit/AlertDialog";
import type * as Html from "effect/ui/html/Html";
import styles from "./dialog.module.css";

export const confirmArchive = <Msg>(
  h: Html.H<Msg>,
  { open, cancelled, confirmed }: { open: boolean; cancelled: Msg; confirmed: Msg },
) =>
  AlertDialog.AlertDialog(h, {
    key: "confirm-archive",
    props: { open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => cancelled,
      Settled: () => undefined,
    },
    view: (parts) =>
      h.div(
        parts
          .portal(h.div)
          ?.children(
            parts.backdrop(h.div.class(styles.backdrop)),
            parts
              .viewport(h.div.class(styles.viewport))
              .children(
                parts
                  .popup(h.div.class(styles.popup))
                  .children(
                    parts.title(h.h2.class(styles.title)).children("Archive this session?"),
                    parts
                      .description(h.p.class(styles.text))
                      .children(
                        "This session, or one it started, has unfinished work. Archiving stops it, and Undo does not start it again.",
                      ),
                    h.div
                      .class(styles.actions)
                      .children(
                        parts
                          .initialFocus(
                            parts.close(h.button.class(styles.button).attr("type", "button")),
                          )
                          .children("Cancel"),
                        h.button
                          .class(`${styles.button} ${styles.create}`)
                          .attr("type", "button")
                          .on("click", confirmed)
                          .children("Archive and stop"),
                      ),
                  ),
              ),
          ),
      ),
  });
