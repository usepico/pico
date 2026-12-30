// Plugins as a user writes them for the session tree: two-line rows with a button, and a Pinned group.
import type { Files } from "./user-plugins.ts";

const packageOf = (name: string): Files => ({
  "package.json": JSON.stringify({
    name: `@me/${name}`,
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/${name}", {}), { setup: () => Effect.void });
`,
});

// The row of every session in two lines, the title and when it was made, with a button that copies its id.
// view "crash" throws as it draws instead, and "crash-later" for the one session titled Boom.
export const rows = (
  name: string,
  view: "stacked" | "crash" | "crash-later" = "stacked",
): Files => ({
  ...packageOf(name),
  "src/ui.ts": `import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { SessionRow } from "@usepico/workspaces-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const view: string = ${JSON.stringify(view)};

const tints = {
  "needs you": "var(--primary)",
  unread: "var(--primary)",
  failed: "var(--destructive)",
  running: "var(--muted-foreground)",
};

const Stacked = Html.component({
  name: "Stacked",
  props: SessionRow.props,
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: Schema.Literal("Copy"),
}).make({
  init: () => ({ copied: false }),
  update: ($) => {
    void navigator.clipboard.writeText($.props.session.id);
    return $.set({ copied: true });
  },
  view: (h, { copied }) => {
    if (view === "crash") throw new Error("the row crashed");
    if (view === "crash-later" && h.props.session.title === "Boom")
      throw new Error("the row crashed at a later update");
    const { title, created, mark } = h.props.session;
    return h.div
      .style({ display: "flex", alignItems: "center", gap: "8px", padding: "6px 9px 6px 34px" })
      .children(
        h.div
          .style({ flex: "1", minWidth: "0" })
          .children(
            h.div
              .attr("data-line", "title")
              .children(
                mark !== null &&
                  h.span
                    .attr("data-drawn-mark", mark)
                    .attr("aria-hidden", "true")
                    .style({
                      display: "inline-block",
                      width: "7px",
                      height: "7px",
                      marginRight: "6px",
                      borderRadius: "50%",
                      background: tints[mark],
                    }),
                title,
              ),
            h.small
              .attr("data-line", "made")
              .style({ display: "block", fontSize: "11px", opacity: "0.7" })
              .children("Made " + new Date(created).toISOString().slice(0, 10)),
          ),
        h.button
          .attr("type", "button")
          .attr("aria-label", "Copy ID of " + title)
          .attr("title", "Copy the id")
          .style({
            border: "1px solid var(--border)",
            borderRadius: "6px",
            background: "transparent",
            color: "var(--muted-foreground)",
            font: "inherit",
            fontSize: "11px",
            padding: "2px 7px",
            cursor: "pointer",
          })
          .on("click", "Copy")
          .children(copied ? "Copied" : "Copy ID"),
      );
  },
});

export default UiPlugin.define(UiPlugin.api("me/${name}", {}), {
  replaces: SessionRow.toLayer(Stacked),
});
`,
});

// A Pinned group on top with the two sessions that were written to last, which the handler picks from the data alone.
export const pins = (name: string): Files => ({
  ...packageOf(name),
  "src/ui.ts": `import { WorkspacesUi } from "@usepico/workspaces-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Api = UiPlugin.api("me/${name}", {});

export default UiPlugin.define(Api, {
  hooks: [
    WorkspacesUi.hooks.groups.on("extend", (groups) => {
      const pinned = groups
        .flatMap((group) => group.sessions)
        .filter((session) => !session.draft)
        .toSorted((a, b) => b.lastMessage - a.lastMessage)
        .slice(0, 2);
      const ids = new Set(pinned.map((session) => session.id));
      return [
        { id: "me/${name}/pinned", title: "Pinned", sessions: pinned },
        ...groups.map((group) => ({
          ...group,
          sessions: group.sessions.filter((session) => !ids.has(session.id)),
        })),
      ];
    }),
  ],
});
`,
});

// A group of its own for the drafts, which the handler picks by their flag.
export const draftsAside = (name: string): Files => ({
  ...packageOf(name),
  "src/ui.ts": `import { WorkspacesUi } from "@usepico/workspaces-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Api = UiPlugin.api("me/${name}", {});

export default UiPlugin.define(Api, {
  hooks: [
    WorkspacesUi.hooks.groups.on("extend", (groups) => {
      const drafts = groups.flatMap((group) => group.sessions).filter((session) => session.draft);
      return [
        { id: "me/${name}/aside", title: "Aside", sessions: drafts },
        ...groups.map((group) => ({
          ...group,
          sessions: group.sessions.filter((session) => !session.draft),
        })),
      ];
    }),
  ],
});
`,
});

// A group on top that exists only while a session needs the user, which holds those sessions.
export const needsYouFirst = (name: string): Files => ({
  ...packageOf(name),
  "src/ui.ts": `import { WorkspacesUi } from "@usepico/workspaces-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Api = UiPlugin.api("me/${name}", {});

export default UiPlugin.define(Api, {
  hooks: [
    WorkspacesUi.hooks.groups.on("extend", (groups) => {
      const asking = groups
        .flatMap((group) => group.sessions)
        .filter((session) => session.mark === "needs you");
      return asking.length === 0
        ? groups
        : [
            { id: "me/${name}/asking", title: "Needs you", sessions: asking },
            ...groups.map((group) => ({
              ...group,
              sessions: group.sessions.filter((session) => session.mark !== "needs you"),
            })),
          ];
    }),
  ],
});
`,
});
