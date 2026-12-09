# pico

pico is an extensible agent harness that runs on your machine. Everything pico does is a plugin
built on two primitives: actions and hooks.

## Design

`docs/design.md` is the target design the user approved. Read it before you change the core,
`plugin-api`, the host, the protocol, or how plugins depend on each other. This repository builds
pico to that design from an empty tree. The previous pico lives in `5u4/pico`; code ported from it
follows the design, and its old shape sets no precedent.

When the work needs something the design leaves out or decides differently, stop and ask the user
before you build it. Lay out the options with their costs and benefits, and recommend one. A PR
that changes behavior the design states updates `docs/design.md` in the same PR.

The design links to code that already exists, by file path and symbol name, and never copies it. A
sketch of something not built yet stays in the design until the PR that builds it replaces the
sketch with a link.

## Protected files

Change `AGENTS.md` and `README.md` only when the user asks for that change.
Otherwise, propose the wording in your reply.

## Principles

- **Plugin first.** Build a feature as a plugin on `@pico/plugin-api`. It reaches other plugins
  through their actions.
- **Small kernel.** The kernel runs plugins, actions, the call chain, and hooks, and nothing
  else. The loop, the transcript, and sessions are plugins. Change the kernel only when no
  action or hook can do the job, and ask the user first.
- **One owner.** Every table, entry kind, setting, and term belongs to one package. Others reach it
  through the owner's actions.
- **Deletion test.** A layer stays only when deleting it would push complexity onto its callers.
- **Clean break.** pico keeps no compatibility with its own past: one `0001` migration and no
  legacy branches. A replacement migrates every caller and deletes the old path in the same PR.
- **Only what is needed.** Add a hook, option, or feature when a real plugin needs it. Code,
  exports, and design sketches written ahead for planned work stay until that work lands; do not
  delete them as unused.

## Boundaries

- `packages/kernel-api`: the contract between the kernel and plugins. Each export is a promise to
  plugin authors. It imports no other pico package.
- `packages/kernel`: the kernel runtime. Imports `kernel-api`. It lands in a later PR; see
  `docs/kernel.md` for the PR order.
- `packages/plugin-api`: the contract between the core and plugins. Each export is a promise to
  plugin authors. It imports no other pico package and holds only what touches the core: sessions,
  Context, actions, hooks, and helpers over them. Storage and migrations stay
  out of it. `kernel-api` replaces it, and the switch PR deletes it (`docs/kernel.md`).
- `packages/core`: the loop, actions, hooks, and the transcript in `pico.db`. Imports `plugin-api`.
  `kernel` replaces it, and the switch PR deletes it (`docs/kernel.md`).
- `packages/host`: assembles plugins, config, and models. No feature logic.
- `packages/protocol`: the wire between the daemon and the apps.
- `packages/sqlite`: an optional helper for plugins that keep their data in SQLite. Imports
  `plugin-api`.
- `plugins/*`: every feature. Among pico packages, a plugin imports `@pico/plugin-api`, helpers
  that import only `plugin-api` (such as `@pico/sqlite`), and other plugins' `/api` entries. It
  lists each plugin whose actions it calls in `requires`.
- `apps/*`: processes and screens. Apps reach features through actions and import `host` and
  `protocol`. `apps/daemon` also imports `@pico/plugin-api` and the main entries of builtin
  plugins, because it defines `pico/pico` and `pico/daemon` and hands host the builtin list.
- `crates/supervisor`: a standalone Rust program that starts, stops, and restarts the daemon. It
  imports no pico package.

A plugin's own terms and rules live in its `AGENTS.md`. Read it before you change that plugin.

## Code layout

Each file holds one concept and is named for it; a definition lives with the concept it describes.
`bun run lint` enforces the mechanical part. Reviewers check that each new definition sits with its concept.

## Effect

Run `bun run vendor:effect` (idempotent), then read `repos/effect/LLMS.md` before writing Effect
code. Treat `repos/` as read-only reference: never import from it or make the build depend on it.
The vendored v4 source outranks Effect v3 documentation and model memory. Import one namespace per
module (`effect/Effect`, `effect/sql/SqlClient`). `bun run lint` rejects the `effect` barrel and area
barrels such as `effect/sql`. Confirm area APIs such as `effect/sql` and `effect/reactivity` in the
vendored source.

`bun run typecheck` runs `effect-tsgo tsc`, the Effect-patched TypeScript 7 compiler. It fails on
the Effect diagnostics set to `error` in `tsconfig.base.json`, among them `globalDate`,
`globalConsole`, `globalTimers`, `globalFetch`, `nodeBuiltinImport` and `globalJsonInEffect`: use
the Effect services and `Schema` instead. Only `scripts/**` may use Node built-ins and `console`;
`apps/desktop/src/**` may use Node built-ins.

## Comments

- Default to none. Names, types, and tests carry the meaning.
- Before writing a comment, try to encode the fact instead: a type, an assertion, a test, or a lint
  rule. If one of those can hold it, write no comment.
- A comment survives only for a fact about something we cannot change, such as a third-party type
  that lies or a runtime quirk. State it concretely in one line.
- No doc comments on exports. Find callers with LSP references, not prose.
- Every `TODO` names the condition that makes it actionable.

## Messages

Before writing a message a person or a model reads, such as an error, a status line, help text or a
refusal, look up how established tools word the same situation, by running them or reading their
source. Follow the convention most of them share, and cite the precedents in the PR body.

Model-facing text, meaning action descriptions, schema field descriptions, prompts, instructions,
and failure messages a model reads, is written after reading the writing-for-agents skill. The PR
body quotes every such text in full under a "Model-facing text" heading, and the user reviews it
before merge.

## Terms

Use these names in code, UI text, docs, and PRs. Plugin terms such as turn, job, space, and
profile live in each plugin's `AGENTS.md`.

- **Action**: a named capability a plugin defines. A query reads and a command writes. pico has
  actions and no tool concept.
- **Tool**: the form a model provider uses to offer actions to a model.
- **Hook**: a point in the loop where plugins change a value.
- **Event**: an in-memory notice the core sends while something happens, such as a streaming
  delta. It may be lost; a fact that must not be lost is an entry.
- **Session**: one agent conversation. A child session has a parent.
- **Input**: the entry that wakes a session. It records which plugin sent it; the core does not
  interpret it.
- **Run**: the loop one wake starts. It calls the model, runs the actions the model asks for, and
  repeats until the model replies without action calls or the run is interrupted.
- **Entry**: one row of the transcript in `pico.db`, keyed by a global `seq`.
- **Context**: a CachedSession's complete state in memory, ready for the model provider. The core
  and plugins build it from the entries, one at a time.
- **CachedSession**: a session the core caches in memory with its Context. It loads on use and is
  evicted after 5 idle minutes. Eviction never interrupts a run and loses no data.
- **Core**: the loop, actions, hooks, and the transcript. The kernel replaces it.
- **Kernel**: runs plugins, actions, the call chain, and hooks. It knows no session, model, or
  transcript.
- **Host**: assembles plugins, config, and models into a running pico.
- **Plugin**: a package of actions, hook handlers, settings, and UI.

## Tests

A new test is small by default: it runs in the vitest process and starts no other process. A test
that spawns a process is medium and needs a `[tests]` entry in `.shipyard/tests.toml` under a
component whose globs are the code it spawns; a test that starts a browser or Electron is large and
is named `*.large.test.ts`. `bun run lint` enforces both.

Shipyard runs the tests declared in `.shipyard/tests.toml`. `shipyard_plan {checkout}` previews
what the committed HEAD selects. `shipyard_test {repo: "pico-next", head}` tests a pushed head;
`wait` on the job it returns.

When you port a module from `5u4/pico`, leave its old tests behind and test its new public entry.
Section 21 of `docs/design.md` holds the test rules.

A PR that deletes, merges, or rewrites tests shows `bun run mutate` output from its base and its
head, and both catch every mutant. A PR that moves tests between files shows
`bun run split-proof <base> <head>` with nothing changed or removed.

A PR that adds or changes a behavior adds a mutant for it to its package's catalog (`test/mutants/`,
or `scripts/mutants/` for scripts), and the test that pins the behavior catches it. Shipyard runs
`bun run mutate --changed <base>`: it fails when a source file's code changed and no added or
changed mutant points at that file, and it runs every added or changed mutant. Reviewers check that
each new behavior has its own mutant.

## Pull requests

- Use conventional commit titles in plain language: `fix(web): new chats no longer spike CPU`.
- State the problem in a sentence or two, then how it was fixed.
- A PR that ports code from `5u4/pico` names the source paths and the commit it ports from.
- UI changes need before/after images; motion or timing needs a short video.
- A PR lands in `main` as one squashed commit, and only after the user approves it.

## Private data

Strip anything private before it goes anywhere public: commits, PRs, issues, review comments,
docs, fixtures, and screenshots. Use invented names, paths, and messages; numbers may stay.

## Network

pico stays on the machine unless the user opts in. It may reach the model provider the user
configured, whatever the model's tools reach, and the relay after the user writes `[relay] url`.
Anything else that leaves the machine (telemetry, update checks, remote catalogs, default endpoints)
is an opt-in setting that defaults to off. The PR that adds such a setting adds a test that shows
nothing leaves the machine while the setting is off.
