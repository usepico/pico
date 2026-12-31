import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import { CrumbRoom, WatchMenu } from "../shown.ts";
import { Message } from "./message.ts";
import type { Crumb } from "../names.ts";
import styles from "../files.module.css";

export const More = Html.ref("More", "button");

export const pathBar = (
  h: Html.H<typeof Message.Type>,
  {
    crumbs,
    hidden,
    nearer,
    menu,
    goes,
  }: {
    readonly crumbs: ReadonlyArray<Crumb>;
    readonly hidden: ReadonlyArray<Crumb>;
    readonly nearer: ReadonlyArray<Crumb>;
    readonly menu: boolean;
    readonly goes: (
      to: string,
    ) => (click: {
      readonly ctrl: boolean;
      readonly meta: boolean;
    }) => typeof Message.Type | undefined;
  },
) =>
  h.nav
    .class(styles.crumbs)
    .attr("aria-label", "Path")
    .onMount(CrumbRoom().pipe(Mount.map((room) => Message.Roomed({ room }))))
    .children(
      h.ol.class(styles.trail).children(
        hidden.length > 0 &&
          h.li
            .key("more")
            .class(styles.step, styles.fixed)
            .children(
              h.button
                .ref(More)
                .class(styles.crumb, styles.more)
                .attrs({
                  type: "button",
                  "aria-label": "Folders above",
                  "aria-haspopup": "true",
                  "aria-expanded": menu ? "true" : "false",
                })
                .on("click", Message.Menu({ open: !menu }))
                .children("…"),
              menu &&
                h.ul
                  .class(styles.menu)
                  .attr("aria-label", "Folders above")
                  .onMount(
                    WatchMenu().pipe(
                      Mount.map((how) =>
                        how === "escape" ? Message.Menu({ open: false }) : Message.Left(),
                      ),
                    ),
                  )
                  .children(
                    hidden.map(({ path: to }) =>
                      h.li
                        .key(to)
                        .children(
                          h.button
                            .class(styles.item)
                            .attrs({ type: "button", title: to })
                            .on("click", goes(to))
                            .children(h.span.children(to)),
                        ),
                    ),
                  ),
            ),
        nearer.map(({ name, path: to }, at) =>
          h.li
            .key(to)
            .class(styles.step)
            .attrs(at === 0 && hidden.length === 0 && name === "/" ? { "data-root": "" } : {})
            .children(
              h.button
                .class(styles.crumb)
                .attr("type", "button")
                .on("click", goes(to))
                .children(name),
            ),
        ),
        h.li
          .key(crumbs.at(-1)?.path ?? "")
          .class(styles.step, styles.current)
          .children(
            h.h2
              .class(styles.here)
              .attr("title", crumbs.at(-1)?.name ?? "")
              .children(crumbs.at(-1)?.name ?? ""),
          ),
      ),
    );
