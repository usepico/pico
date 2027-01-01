import type * as Html from "effect/ui/html/Html";
import type { Workspace } from "@usepico/workspaces/api";
import { Message } from "./commands.ts";
import type { Root } from "./roots.ts";
import { anyWorkspace, type Choice, choiceOf, choiceValue, type Show } from "./rows.ts";
import styles from "./history.module.css";

type H = Html.H<typeof Message.Type>;

const optionsOf = (
  workspaces: ReadonlyArray<Workspace>,
  roots: ReadonlyArray<Root>,
  choice: Choice,
) => ({
  open: workspaces.filter(({ archived }) => !archived),
  archived: workspaces.filter(
    ({ archived, id }) =>
      archived &&
      (roots.some(({ workspace }) => workspace?.id === id) ||
        (choice._tag === "InWorkspace" && choice.id === id)),
  ),
});

const workspaceChoice = (
  h: H,
  choice: Choice,
  workspaces: ReadonlyArray<Workspace>,
  roots: ReadonlyArray<Root>,
) => {
  const { open, archived } = optionsOf(workspaces, roots, choice);
  const option = (value: string, label: string) =>
    h.option.key(value).attr("value", value).children(label);
  const named = (list: ReadonlyArray<Workspace>) =>
    list.map(({ id, name }) => option(choiceValue({ _tag: "InWorkspace", id }), name));
  return h.select
    .class(styles.select)
    .attr("aria-label", "Workspace")
    .value(choiceValue(choice))
    .on("change", ({ value }) => Message.PickedWorkspace({ choice: choiceOf(value) }))
    .children(
      option(choiceValue(anyWorkspace), "All workspaces"),
      open.length > 0 && h.optgroup.attr("label", "Workspaces").children(named(open)),
      archived.length > 0 &&
        h.optgroup.attr("label", "Archived workspaces").children(named(archived)),
      option(choiceValue({ _tag: "NoWorkspace" }), "No workspace"),
    );
};

const shows: ReadonlyArray<readonly [Show, string]> = [
  ["all", "All"],
  ["archived", "Archived"],
];

export const bar = (
  h: H,
  { query, show, choice }: { readonly query: string; readonly show: Show; readonly choice: Choice },
  workspaces: ReadonlyArray<Workspace>,
  roots: ReadonlyArray<Root>,
  { waiting, problem }: { readonly waiting: boolean; readonly problem: string | null },
) =>
  h.div
    .class(styles.bar)
    .attr("role", "search")
    .children(
      h.div.class(styles.field).children(
        h.input
          .class(styles.search)
          .attrs({
            type: "search",
            "aria-label": "Search sessions",
            placeholder: "Search titles and messages",
            autocomplete: "off",
            spellcheck: "false",
            "data-autofocus": "",
          })
          .value(query)
          .on("input", ({ value }) => Message.TypedQuery({ query: value })),
        h.span
          .class(styles.searching)
          .attr("role", "status")
          .children(waiting ? "Searching…" : ""),
      ),
      h.div
        .class(styles.seg)
        .attrs({ role: "group", "aria-label": "Show" })
        .children(
          shows.map(([value, label]) =>
            h.button
              .key(value)
              .attrs({
                type: "button",
                "data-testid": "history-ui/show",
                "aria-pressed": show === value ? "true" : "false",
              })
              .on("click", () => Message.PickedShow({ show: value }))
              .children(label),
          ),
        ),
      workspaceChoice(h, choice, workspaces, roots),
      problem !== null && h.p.class(styles.problem).attr("role", "alert").children(problem),
    );
