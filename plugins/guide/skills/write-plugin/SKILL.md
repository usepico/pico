---
name: write-plugin
description: Write, change or fix a pico plugin. Use when pico should get a new tool, work differently through code, or bring a skill with a plugin, and when a plugin in user/plugins/ is off or pico runs restricted.
---

# Write a pico plugin

A user plugin is a folder `<home>/user/plugins/<folder>/` with a `package.json` and TypeScript that pico runs from source. pico loads it only when it starts, so an edit to its code applies after a restart.

## Paths and commands

- This file is `<home>/versions/<version>/plugins/guide/skills/write-plugin/SKILL.md`: take `<home>` and `<version>` from its path.
- A path below that starts with `../` is relative to this file's folder. It leads into the pico release your plugin runs on. Read there; write only in `<home>/user/`.
- Run the command as `<home>/bin/usepico --home <home>`, with both written out in every command. The `usepico` on `PATH` and `PICO_HOME` may belong to another home.

## 1. Choose what to write

| Wanted                                         | Write                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| Instructions for the model, no code            | A skill alone: `<home>/user/skills/<name>/SKILL.md`. It needs no plugin and no restart |
| Something new the model can do                 | A **tool**: an action, registered in `pico/tools/register`                             |
| Something pico does already, done differently  | A handler on a **hook** of the plugin that does it                                     |
| Code that other plugins or clients call        | An **action**, without a tool                                                          |
| A value of yours that other plugins may change | A **hook** of your own                                                                 |
| A skill that is there while a plugin is on     | A folder handed to `pico/skills/roots`                                                 |
| Something the user can @-mention in a message  | A mention type: a `pico/mentions/expand` handler, and a source in the page half        |
| Something in pico's window                     | A page half: read `../../../ui/README.md`, then `../../../ui/docs/write-a-page.md`     |

`head -n 3 <home>/versions/<version>/plugins/*/README.md` says what each of pico's plugins does. The `src/api.ts` beside a README has that plugin's actions and hooks, and their descriptions are the rules for using them, and the `docs/` files a README links hold the rules that span several of them. Before you write a handler, read the stages in `../../../../packages/kernel-api/docs/hook-stages.md`. Small plugins that define hooks, streams and calls between plugins are in `../../../../packages/kernel-api/example/`. pico uses Effect 4, documented in `../../../../packages/kernel-api/node_modules/effect/AGENTS.md`.

## 2. Write the folder

This plugin gives the model a tool, `commits_since`.

`package.json`:

```json
{
  "name": "@me/commits",
  "type": "module",
  "exports": { ".": "./src/index.ts" }
}
```

`src/index.ts`:

```ts
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";

const CommitsApi = Plugin.api("me/commits", {
  actions: {
    since: Action.define({
      description: "List the git commits in the working directory's repository since a date.",
      input: Schema.Struct({
        since: Schema.String.annotate({ description: "A date git reads, such as 2026-01-31." }),
        cwd: Schema.String,
      }),
      output: Schema.String,
    }),
  },
});

const commitsGroup: ToolGroup = {
  group: "commits",
  description: "Look up git commits.",
  tools: [
    {
      tool: "commits_since",
      action: CommitsApi.actions.since.name,
      mode: "eager",
      context: ["cwd"],
    },
  ],
};

export default Plugin.define(CommitsApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, commitsGroup]),
        { stage: "extend" },
      );
      return {
        since: {
          run: ({ since, cwd }) =>
            Effect.gen(function* () {
              const git = yield* Effect.tryPromise({
                try: () => Bun.$`git log --oneline --since=${since}`.cwd(cwd).nothrow().quiet(),
                catch: (error) => ActionFailed.failed(String(error)),
              });
              if (git.exitCode !== 0) return yield* ActionFailed.failed(git.stderr.toString());
              return git.stdout.toString() || `no commits since ${since}`;
            }),
        },
      };
    }),
});
```

- `context: ["cwd"]` has pico fill `cwd` in, and the model does not see the field. Resolve a relative path the model gives against it: the process's own directory is not the session's.
- A tool's name must differ from every other tool's: those you have, the deferred ones your system prompt names, and those of the user's other plugins. When the user asks for a name that is taken, give the tool another one and tell the user which.
- Import `effect` and `@usepico/*` without listing them in `package.json`: they come from the release. `node:` modules and `Bun` are there too. List any other npm package in `dependencies` and run `<home>/bin/usepico --home <home> plugins install`.
- `../../../../packages/host/docs/user-plugins.md` has the rules for names and what the start checks. `../../../../packages/host/docs/pico-toml.md` says what each value of the `enabled` key in `pico.toml` does.
- A value a person changes by hand, such as a list of repos they fill in, is a setting: require `SettingsApi` from `@usepico/settings/api`, declare it with `Setting.define` in setup, read it with `Setting.get`, and check a new value with `Setting.check`. Keep a constant in your own code instead of a setting. Register profiles, automations and rules in code through a hook such as `pico/profiles/define`: a table of profiles in a setting is wrong. Your code may read a setting for one value, such as the model it passes to `pico/loop/create`. Prefer a switch, a choice, a number or text. Use a list or a dict only when the person has to enter several values, and never make them guess its keys or shape. A plugin that reads a value once, such as in a `pico/kernel/started` handler, declares it with `restart: true`. A secret, such as an API key a person types, is not a setting, because every client can list every setting. Require `SettingsApi`, declare it with `Secret.define({ key, title, description })` in setup, and read it where it is used with `Secret.get`, which answers `Redacted<string>` or `null` while it is not set, and fails while the keychain cannot be read. The person sets, replaces and removes it on the Settings page, and only the plugin that owns the key can read it. A token that refreshes itself belongs to its login plugin.

### Bring a skill

Put the skill in `skills/<name>/SKILL.md` in the plugin's folder, with `name` and `description` in its frontmatter as in this file, and hand over the absolute path of `skills/`. `import.meta.dirname` is the folder of the source file, so from `src/index.ts` the path starts with `".."`; from an `index.ts` at the top of the plugin's folder it is `path.join(import.meta.dirname, "skills")`.

```ts
import path from "node:path";
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { SkillsApi } from "@usepico/skills/api";

export default Plugin.define(Plugin.api("me/reviews", {}), {
  requires: [SkillsApi],
  setup: () =>
    Hooks.on(
      SkillsApi.hooks.roots,
      (roots) => Effect.succeed([...roots, path.join(import.meta.dirname, "..", "skills")]),
      { stage: "extend" },
    ),
});
```

### Bring an @-mention

A mention has two halves. The daemon half turns a picked item into text for the model. The page half lists the items when the user types @ in the message field. Add `"./ui": "./src/ui.ts"` to `exports` in `package.json`, beside `"."`, and require `UiApi` and `MentionsUiApi`, so that the page half loads with the daemon half.

`src/index.ts` writes the text the model gets for each mention of the type. A mention of a type no plugin expands stays as its marker in the request.

```ts
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { MentionsApi } from "@usepico/mentions/api";
import { MentionsUiApi } from "@usepico/mentions-ui/api";
import { UiApi } from "@usepico/ui/api";

export const ticketMention = "acme/tickets-ui/ticket";

export default Plugin.define(Plugin.api("acme/tickets-ui", {}), {
  requires: [UiApi, MentionsUiApi],
  setup: () =>
    Effect.as(
      Hooks.on(
        MentionsApi.hooks.expand,
        (items) =>
          Effect.succeed(
            items.map((item) =>
              item.type === ticketMention
                ? { ...item, text: `https://tickets.example.com/${item.id}` }
                : item,
            ),
          ),
        { stage: "extend" },
      ),
      {},
    ),
});
```

`src/ui.ts` has the group of the list, the page that a click on a chip of the type opens, and the claim of that chip. A chip in a message already sent runs the `pico/ui/links` hook with the marker's href, and is clickable only when a handler of your plugin sets a target, a Feature under your plugin's name. `readMention` reads the type and id from the href and gives undefined for any other link. A claim in the `final` stage lets another plugin's `extend` claim win. `MentionSource` and `UiPlugin.api` take the type as a string, and the `sources` hook takes it as `ActionName.make(type)`. `search` answers a Stream of whole lists, each replacing the group's rows. An item's `type` is the mention type the daemon half expands, which is not the type of the source.

```ts
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { readMention } from "@usepico/mentions/api";
import { MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { Links, UiPlugin } from "@usepico/ui/client";

const type = "acme/tickets-ui/tickets";
const ticket = "acme/tickets-ui/ticket";

const tickets = [
  { id: "T-101", title: "Dock lights flicker", state: "open" },
  { id: "T-102", title: "Kelp survey", state: "closed" },
];

class TicketPage extends Feature.Service<TicketPage>()("acme/tickets-ui/ticket-page", {
  props: Schema.Struct({ id: Schema.String }),
}) {}

const TicketView = Html.component({
  name: "TicketPage",
  props: TicketPage.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`Ticket ${h.props.id}`),
});

export default UiPlugin.define(
  UiPlugin.api("acme/tickets-ui", { features: [MentionSource(type), TicketPage] }),
  {
    features: Layer.merge(
      MentionSource(type).toLayer({
        search: (query) =>
          Stream.make(
            tickets
              .filter(({ id, title }) =>
                `${id} ${title}`.toLowerCase().includes(query.toLowerCase()),
              )
              .map(({ id, title, state }) => ({
                type: ticket,
                id,
                label: `${id} ${title}`,
                detail: state,
              })),
          ),
      }),
      TicketPage.toLayer(TicketView),
    ),
    hooks: [
      MentionsUi.hooks.sources.on("extend", (all) => [
        ...all,
        { type: ActionName.make(type), title: "Tickets" },
      ]),
      Links.on("final", (link) => {
        const mention = readMention(link.href);
        return link.target === null && mention?.type === ticket
          ? {
              ...link,
              target: { feature: "acme/tickets-ui/ticket-page", props: { id: mention.id } },
            }
          : link;
      }),
    ],
  },
);
```

## 3. Check, then restart

Run both in one command:

```sh
<home>/bin/usepico --home <home> plugins check && <home>/bin/usepico --home <home> restart
```

`plugins check` runs the type check of a start. When it fails, pico keeps running as it is:

- Exit 1 lists each plugin that fails the check, with the reason. Fix yours. When only plugins you did not touch are listed, tell the user and run the restart alone.
- Exit 78 means `<home>/user/pico.toml` is broken. Fix it first: `restart` refuses while the file is broken, and pico started with it would run restricted.

A clean check is not a running plugin. It runs no plugin code, so it misses an error thrown while the plugin loads, code that ends the daemon, and a tool name that is taken. Only the restart shows those.

When this pico is the one you run in, the restart stops you too, and your run goes on by itself once pico is back, unless pico came back restricted:

- Use the `bash` tool. Its command outlives the daemon; a restart from `repl` dies halfway and leaves pico stopped. Never run `stop`: nothing would start pico again.
- The call then answers that the command is now a job. The restart has happened, and its output comes as that job's report, in a notice. Wait for the report instead of restarting again.

## 4. See it work

1. Read the restart's output. It lists each plugin that a problem turned off, with the reason; `<home>/bin/usepico --home <home> start` prints the list again while pico runs. A plugin with `enabled = false` in `pico.toml` is off and not listed.
2. Use what you wrote. A new tool is among your tools from the next model request on, or found with `tool_search` when its mode is `deferred`: call it with an input whose answer you know. A new skill has a line in the list of skills in your system prompt, with a path in the plugin's folder.
3. When the plugin is on and its tool or skill is missing, look for a warning that names the plugin in `<home>/logs/launcher.log`. A skill is missing without a warning when one of the user's own skills has its name.

You are done when no plugin you touched is listed as off and you saw the tool, skill or handler it brings do its job.

## When pico runs restricted

A restart or start whose output says "pico runs restricted because its normal start failed" (or "its 2 normal starts failed") is a restricted start. The restricted start does not read `pico.toml` and runs only the plugins needed to fix the problem, so every user plugin is off, not only the one at fault. The lines after that sentence say how each normal start ended. A refused start lists its problems, which are a plugin's or a `pico.toml` that could not be accepted. A start that crashed shows the last lines it printed, and `<home>/logs/launcher.log` has the rest.

When `update` or a start prints "did not start and was rolled back", the new version failed even restricted, and the old one runs. Each start of the new version is listed with its problems. `<home>/state/rolled-back.json` keeps the same record until the next rollback replaces it.

- `tool "x" is in both pico/files-tools and me/notes`: two plugins register one name. Give the user's tool another `tool` name, as in step 2.
- The window shows the same failures on a Restricted button at the end of its top bar. Restart pico there does what `usepico restart` does, and refuses the same way when `pico.toml` is still broken.
- Fix the plugin the problem names, then run the command of step 3 again. Nothing else has to be reset.
- To get the other plugins back before it is fixed, turn the plugin at fault off in `<home>/user/pico.toml`, with `enabled = false` under `[plugins."<name in its package.json>"]`, and restart.
- A run that was open before the restricted start stays paused. It goes on when the user sends a message to its session, so tell the user to write to the session.
- A `pico.toml` problem such as a syntax error names the file and the place. Fix the file and restart. `pico.toml` itself is not changed by a restricted start.
