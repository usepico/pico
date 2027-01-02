import { failuresText } from "@usepico/daemon/restricted";
import { undo } from "./bar-view.ts";
import { icon } from "@usepico/ui/client";
import { type H, PluginsMessage, type PluginsModel } from "./state.ts";
import {
  isChosenOn,
  offAtStartBelow,
  offBelow,
  runningOf,
  stopsWith,
  type Switch,
  titleOf,
} from "./model/plugins.ts";
import { matches } from "./model/search.ts";
import { findBox, nothingFound } from "./settings-view.ts";
import type { PluginsShown } from "./shown.ts";
import styles from "./settings.module.css";

const names = (rows: ReadonlyArray<Switch>) => rows.map(titleOf);

const stopsText = (stops: ReadonlyArray<Switch>) =>
  stops.length < 3
    ? `${names(stops).join(" and ")} ${stops.length === 1 ? "stops" : "stop"} with it.`
    : `${stops.length} more plugins stop with it.`;

const causeText = (causes: ReadonlyArray<Switch>) =>
  causes.length < 2
    ? `Off while ${causes[0] === undefined ? "a plugin it needs" : titleOf(causes[0])} is off.`
    : `Off while ${causes.length} plugins it needs are off.`;

const lockedText = (one: Switch) =>
  one.enabled
    ? one.enabledAtStart
      ? "Always on"
      : "On after a restart"
    : one.enabledAtStart
      ? "Off after a restart"
      : "Off in pico.toml";

const sectionOf = (one: Switch, locked: ReadonlySet<string>) =>
  locked.has(one.package) ? "needed" : one.own ? "pico" : "yours";

const sections = [
  ["yours", "Yours"],
  ["pico", "pico's"],
  ["needed", "Needed by this page"],
] as const;

export const pluginsPane = (
  h: H<typeof PluginsMessage.Type>,
  model: PluginsModel,
  shown: PluginsShown,
) => {
  const { plugins } = model;
  const find = model.find;
  const all = shown.switches;
  const statuses = plugins._tag === "Listed" ? plugins.statuses : [];
  const restricted = plugins._tag === "Listed" ? plugins.restricted : null;
  const running = runningOf(all, model.chosen);
  const runningInPicoToml = runningOf(all, {});
  const listed = all.filter((one) =>
    matches(find, `${titleOf(one)} ${one.description ?? ""} ${one.package}`),
  );
  const row = (one: Switch) => {
    const chosen = isChosenOn(one, model.chosen);
    const locked = shown.locked.has(one.package);
    const status = statuses.find((each) => each.package === one.package)?.status;
    // A restricted start runs what pico.toml turns off, and what needs it, so what pico.toml alone would stop
    // is not idle while it runs.
    const keptRunning =
      restricted !== null && status?._tag === "On" && !runningInPicoToml.has(one.package);
    const idle = chosen && !running.has(one.package) && !keptRunning;
    const stops = chosen ? [] : stopsWith(all, model.chosen, running, one);
    const unsaved =
      model.chosen[one.package] !== undefined && model.chosen[one.package] !== one.enabled;
    const offForRestricted = status?._tag === "Off" && status.restricted;
    const failed =
      chosen && status?._tag === "Off" && status.problem && !status.restricted
        ? status.reason
        : null;
    // A start that left the plugin off because one it needs was off says nothing true once that one is
    // chosen on again.
    const blockedAtStart = offAtStartBelow(all, one);
    const outdated =
      failed !== null &&
      blockedAtStart.length > 0 &&
      blockedAtStart.every((required) => isChosenOn(required, model.chosen));
    const crashed = failed !== null && !idle && !outdated ? failed : null;
    // The plugin's daemon half runs, so its row stays as it is and only says its UI is not in the window.
    const unloaded =
      chosen && !idle ? model.failures.find((each) => each.plugin === one.name)?.reason : undefined;
    const why =
      stops.length > 0
        ? stopsText(stops)
        : offForRestricted && !unsaved
          ? "Off while pico runs restricted."
          : idle
            ? causeText(offBelow(all, model.chosen, one))
            : crashed !== null
              ? `Off: ${crashed}`
              : unloaded !== undefined
                ? `Its UI did not load: ${unloaded}`
                : outdated || (!unsaved && !locked && one.enabled !== one.enabledAtStart)
                  ? "Applies after a restart."
                  : "";
    const redLine = crashed !== null || unloaded !== undefined;
    const hintId = `${model.id}:plugin:${one.package}:hint`;
    const whyId = `${model.id}:plugin:${one.package}:why`;
    const description = [
      one.description ?? "",
      locked ? (one.enabled ? "You can turn it off in pico.toml." : "pico.toml turns it off.") : "",
    ]
      .filter((text) => text !== "")
      .join(" ");
    return h.div
      .key(one.package)
      .attr("data-testid", "settings-ui/plugin")
      .class(
        styles.plug,
        (idle || crashed !== null || (offForRestricted && chosen)) && styles.dark,
        unsaved && styles.changed,
      )
      .children(
        h.div.children(
          h.h3.children(titleOf(one)),
          h.div.class(styles.note, why !== "" && styles.over, redLine && styles.long).children(
            h.p.class(styles.hint).attr("id", hintId).children(description),
            why !== "" &&
              h.p
                .class(styles.why, redLine && styles.problem)
                .attrs({ id: whyId, title: why })
                .children(why),
          ),
        ),
        locked
          ? h.span.class(styles.lock).children(icon(h, "lock", styles.icon), lockedText(one))
          : h.input
              .class(
                styles.switch,
                (idle || crashed !== null || (offForRestricted && chosen)) && styles.idle,
              )
              .attrs({
                type: "checkbox",
                role: "switch",
                "aria-label": titleOf(one),
                "aria-describedby": why === "" ? hintId : `${whyId} ${hintId}`,
                "data-testid": "settings-ui/field",
                "data-field": `plugin:${one.package}`,
              })
              .checked(chosen)
              .on("change", ({ checked }) =>
                PluginsMessage.Flipped({ package: one.package, on: checked }),
              ),
      );
  };
  return h.div.class(styles.pane).children(
    restricted !== null &&
      h.section
        .class(styles.restricted)
        .attr("data-testid", "settings-ui/restricted")
        .children(
          h.p.children(
            "pico runs restricted: its normal start failed. Only the plugins needed to fix the problem are on, and pico.toml is not read.",
          ),
          restricted.failures.length === 0
            ? h.p.children("pico-launcher left no record of why.")
            : h.pre
                .class(styles.failures)
                .attrs({ tabindex: "0", "aria-label": "Why the normal start failed" })
                .children(failuresText(restricted.failures).join("\n")),
        ),
    findBox(h, PluginsMessage, find, "Find a plugin"),
    plugins._tag === "Loading" && h.p.class(styles.muted).children("Loading the plugins…"),
    plugins._tag === "Failed" &&
      h.p.class(styles.alert).attr("role", "alert").children(plugins.text),
    plugins._tag === "Unreadable" &&
      h.p
        .class(styles.alert)
        .attr("role", "alert")
        .children(
          `pico cannot read pico.toml, so the plugins cannot be changed here. ${plugins.message}`,
        ),
    plugins._tag === "Listed" &&
      all.length > 0 &&
      listed.length === 0 &&
      nothingFound(h, PluginsMessage, "plugin", find),
    sections.map(([id, title]) => {
      const inSection = listed.filter((one) => sectionOf(one, shown.locked) === id);
      return (
        inSection.length > 0 &&
        h.section
          .key(id)
          .class(styles.section, styles.plugs)
          .attr("aria-labelledby", `${model.id}:section:${id}`)
          .children(
            h.h2.class(styles.sectionTitle).attr("id", `${model.id}:section:${id}`).children(title),
            h.div.children(inSection.map(row)),
          )
      );
    }),
  );
};

export const pluginChanges = (
  h: H<typeof PluginsMessage.Type>,
  model: PluginsModel,
  shown: PluginsShown,
) => {
  const byPackage = new Map(shown.switches.map((one) => [one.package, one]));
  const changed = shown.changedSwitches.flatMap((pkg) => {
    const one = byPackage.get(pkg);
    return one === undefined ? [] : [one];
  });
  const word = (on: boolean) => (on ? "on" : "off");
  return [
    ...changed.map((one) =>
      h.li
        .key(one.package)
        .children(
          h.span.children(titleOf(one)),
          h.span.children(
            h.s.children(word(one.enabled)),
            " → ",
            word(isChosenOn(one, model.chosen)),
          ),
          undo(h, titleOf(one), PluginsMessage.UndonePlugin({ package: one.package })),
        ),
    ),
    ...[
      ["Also off", shown.turned.off],
      ["Also on", shown.turned.on],
    ].flatMap(([label, list]) =>
      typeof label === "string" && Array.isArray(list) && list.length > 0
        ? [
            h.li
              .key(label)
              .class(styles.also)
              .children(h.span.children(label), h.span.children(list.map(titleOf).join(", "))),
          ]
        : [],
    ),
  ];
};
