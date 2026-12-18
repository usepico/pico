# pico

pico is an extensible agent harness that runs on your machine. Everything pico does is a plugin
built on two primitives: actions and hooks.

## Protected files

Change `AGENTS.md` and the root `README.md` only when the user asks; otherwise propose the wording
in your reply.

## Principles

- **Plugin first.** Build a feature as a plugin on `@usepico/kernel-api`. It reaches other plugins
  through their actions.
- **Small kernel.** The kernel runs plugins, actions, the call chain, and hooks, and nothing
  else. The loop and the transcript are plugins. Change the kernel only when no
  action or hook can do the job, and ask the user first.
- **One owner.** Every table, entry kind, setting, and term belongs to one package. Others reach it
  through the owner's actions.
- **Deletion test.** A layer stays only when deleting it would push complexity onto its callers.
- **Clean break.** pico keeps no compatibility with its own past: one `0001` migration and no
  legacy branches. A replacement migrates every caller and deletes the old path in the same PR.
- **Only what is needed.** Add a hook, option, or feature when a real plugin needs it.

## Direct design

Write one path for every case the callers have. Add a branch, flag or size cutoff only for a caller
that reaches it. Of two paths doing one job, keep the simpler unless a measurement on real data
shows the gap matters.

## Effect

Run `bun run vendor:effect` (idempotent), then read `repos/effect/LLMS.md` before writing Effect
code. Treat `repos/` as read-only reference: never import from it or make the build depend on it.
The vendored v4 source outranks Effect v3 documentation and model memory.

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

Model-facing text, such as action and field descriptions, prompts and failure messages, is written
after reading the writing-for-agents skill. It spends words only on what the model must decide
(when to call, what comes back, what fails) and leaves out what the schema says. Action
descriptions address the model; notes for plugin developers go in the plugin README.

## Plugin READMEs

Each directory under `packages/` and `plugins/` has a `README.md` of at most 20 lines: a
`# @usepico/<dir>` title, one sentence on what it does, `Owns:` its tables, entry kinds, settings and
terms, and `Rules for other plugins:` when it has conventions types cannot enforce. It states only
what code and types cannot, never action lists or signatures.

## Terms

Use these names in code, UI text, and PRs.

- **Kernel**: runs plugins, actions, the call chain, and hooks. It knows no session, model, or
  transcript.
- **Plugin**: a package that defines actions and hooks and handles other plugins' hooks.
- **Action**: a named query, command, or stream a plugin defines. Plugins reach each other only
  through actions.
- **Hook**: a value its plugin passes through the handlers other plugins register.
- **Tool**: what a model sees and calls. A tool is not an action; a plugin maps one to the other.
- **Session**: one conversation in `pico/transcript`, with a cwd and no parent.
- **Entry**: one row of a session: a global seq, a kind, an optional key, and data the transcript
  never reads.
- **Run**: in `pico/loop`, the work from a run-start entry to its run-end.

## Running pico in development

Run pico as compiled binaries in a temporary home. Never run pico from source against a real home
such as `~/.pico` or `~/.pico-next`, and never install a development build into one.

```sh
bun run install:home --home /tmp/pico-dev    # builds pico, pico-launcher and pico-runtime into the home
/tmp/pico-dev/bin/pico --home /tmp/pico-dev start
/tmp/pico-dev/bin/pico --home /tmp/pico-dev update --checkout .    # after an edit: build, stage, restart
/tmp/pico-dev/bin/pico --home /tmp/pico-dev stop
```

`update` names an uncommitted build by a hash of its changes, so each edit runs as its own version.
A home installed before the first-party plugins moved out of pico-runtime needs `pico update --checkout` twice, or one `bun run install:home --home <home>` from the new checkout.

## Tests

Shipyard runs the tests declared in `.shipyard/tests.toml`. `shipyard_plan {checkout}` previews
what the committed HEAD selects. `shipyard_test {repo: "pico-next", head}` tests a pushed head;
`wait` on the job it returns.

A PR that moves tests between files shows `bun run split-proof <base> <head>` with nothing changed
or removed.

A PR that adds or changes a behavior adds a mutant for it to its package's catalog
(`test/mutants/*.toml`, `scripts/mutants/*.toml` for scripts), and the test that pins the behavior catches it. Shipyard runs
`bun run mutate changed --direct <base>`, catchwire's `changed`: it fails when a source file's code changed
and no added or changed mutant points at that file, and it runs every added or changed mutant. It
runs with `--direct`, so it also reruns the mutants whose files or catcher tests the PR touches, but
not those only a `select` glob reaches; the nightly CI run runs every mutant and catches a change
that weakens a mutant's catcher through another file.
Reviewers check that each new behavior has its own mutant.

A PR that deletes or renames a field, option, action, stage, name or code path deletes the tests
and mutants that covered it, and adds no test or mutant that checks it stays gone, such as a
`@ts-expect-error` for the old name or a mutant that brings it back. Tests and mutants of current
behavior stay.

## Review

Reviewers also check for:

- model-facing text that breaks the writing-for-agents skill;
- README claims that are false or translate the code;
- branches, flags or cutoffs no caller reaches;
- tests or mutants that only prove a deleted thing stays gone;
- guards for features usepico never had, such as pico2's `optional?: never`;
- additions the PR does not need.

## Pull requests

- Use conventional commit titles in plain language: `fix(web): new chats no longer spike CPU`.
- State the problem in a sentence or two, then how it was fixed.
- UI changes need before/after images; motion or timing needs a short video.
- A PR lands in `main` as one squashed commit, and only after the user approves it.

## Private data

Strip anything private before it goes anywhere public: commits, PRs, issues, review comments,
docs, fixtures, and screenshots. Use invented names, paths, and messages; numbers may stay.

## Network

pico stays on the machine unless the user opts in. It may reach the model provider the user
configured, whatever the model's tools reach.
Anything else that leaves the machine (telemetry, update checks, remote catalogs, default endpoints)
is an opt-in setting that defaults to off. The PR that adds such a setting adds a test that shows
nothing leaves the machine while the setting is off.
