# pico

pico is an agent harness that runs on your machine. Everything it does is a plugin built on actions
and hooks.

## Protected files

Change `AGENTS.md` and the root `README.md` only when the user asks; otherwise propose the wording
in your reply.

## Principles

- **Plugin first.** Build a feature as a plugin on `@usepico/kernel-api`.
- **Small kernel.** The loop and the transcript are plugins. Change the kernel only when no action
  or hook can do the job, and ask the user first.
- **One owner.** Every table, entry kind, setting, and term belongs to one package. Others reach it
  through the owner's actions.
- **Deletion test.** A layer stays only when deleting it would push complexity onto its callers.
- **Clean break.** usepico has no users before its first release, so it keeps no compatibility with
  its own past: no version numbers on protocols, files or packages, one `0001` migration per store
  that changes in place, and no code or tests for older clients, homes or data. A replacement
  migrates every caller and deletes the old path in the same PR. A home with old state is deleted
  and installed again.

## Direct design

Write one path for every case the callers have. Add a branch, flag or size cutoff only for a caller
that reaches it. Of two paths doing one job, keep the simpler unless a measurement on real data
shows the gap matters.

## Settings

A setting is a value a person would change by hand, such as a model, a number of days or a list of
repos. Register profiles, automations and rules in code through a hook; that code may read a setting
for one value. Prefer a switch, a choice, a number or text. Use a list or a dict only when the person
has to enter several values, and never make them guess its keys or shape.

## Effect

Run `bun run vendor:effect` (idempotent), then read `repos/effect/LLMS.md` before writing Effect
code. Treat `repos/` as read-only reference: never import from it or make the build depend on it.
The vendored v4 source outranks Effect v3 documentation and model memory; confirm area APIs such as
`effect/sql` and `effect/reactivity` in it.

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

## Model-facing text

Read the writing-for-agents skill before writing an action, hook or field description, a prompt, or a
failure message a model reads. Write a description for a model that has only the schema and the
description, whether it calls the action as a tool or writes a plugin against it. Every sentence
answers one of:

- what the action does, and which sibling to use instead when the two are easy to confuse;
- what the caller must do or may rely on, such as idempotency, side effects and what it waits for;
- when each answer whose name does not explain itself comes back.

A hook description says when the hook runs, what each stage may do to the value, and what a handler
must guarantee. A field gets a description only when its name and type leave a choice open, such as
a unit or who picks an id. Leave out what the schema shows, how the code works inside, and cases only
the tests need.

## Plugin READMEs

Before you design a change or use another plugin, list what exists:

```sh
awk 'FNR==1||FNR==3' packages/*/README.md plugins/*/README.md plugins/ui/desktop/README.md
```

Read the README of each plugin you will call or hook into. A README is for a person who wants to
understand the plugin at a glance, and a model reads the same file. Then read the descriptions in
the plugin's `src/api.ts` and the docs its README links, since the README does not hold every rule
of use. At most 300 words in all, code and headings included, and 40 in a paragraph, list item or
table row. In this order:

    # @usepico/<dir>

    <line 3: one or two plain sentences on what it does for the person using pico, or for the caller of a library>

    <something concrete at once: a picture for a plugin with UI, a tool call and its result, before
    and after for a plugin that works behind the scenes, or code that runs and its result. A plugin
    whose effect shows in another plugin's UI links to that plugin instead of holding a picture>

    ## How it behaves
    <a few short bullets>

    ## Watch out
    <only what trips people or callers up>

Name another plugin only where the relation changes what the reader sees or how they use this one,
in one sentence with a link to its README: "ask is off while `conversation-ui` or `composer-ui` is
off, since nobody could see the card." A plugin where several plugins act in turn to finish one
job, such as loop, gets one small mermaid flowchart of that flow. Plain code dependencies stay out:
`requires` in `src/index.ts` states them.

Where a rule goes: about one action or hook, its description in `src/api.ts`, even when it can trip
people up; across several, `docs/<topic>.md` of the plugin, linked from the README; a trap that
people meet when they first use the plugin, Watch out. Every example runs and shows what it printed.

When a PR touches a README: a PR that makes a README's claim, example or output untrue corrects it
in the same PR. A new behavior earns a README line only when a person needs it to understand the
plugin at a glance; otherwise it goes where the rule above says, so a new edge-case rule of one hook
goes in that hook's description, not the README.

Until every README is converted, a new package or plugin and a README a PR rewrites use this
format. A README in the old format (it has a line starting `Owns:`, and the check keeps its 20-line
limit) may stay old when a PR only corrects it. A new README with an `Owns:` line passes the check
but breaks this rule. Delete this paragraph and the old-format branch of
`scripts/layout/readme-size.ts` together once the last README is converted.

### README pictures

A picture in a README is a real screenshot of the desktop app, never drawn by hand. The phone app's page
is shot in a desktop window of a phone's size, with `phone: true` in its definition. One definition in
`plugins/ui/desktop/test/shots/<plugin>.ts`, listed in `index.ts` beside it, says what data to prepare,
what to wait for, what to shoot and which numbered marks to draw. The picture is written to
`plugins/<dir>/docs/<name>.png`.

`bun run readme-shots [plugin]` takes the pictures on your machine. A Mac draws text differently from
GitHub's runner, so its files are previews: do not commit them.

A PR that changes a pictured UI, or a definition, retakes the picture the same way every time. Dispatch
the `readme shots` workflow on the PR's branch, download its artifact over the repo root, and commit
the files. The run ends red while a picture differs, and uploads its pictures either way:

```sh
gh workflow run readme-shots.yml --ref <branch>
gh run list --workflow readme-shots.yml --branch <branch> --limit 1    # the run id; list again while it shows an older run
gh run watch <run id>    # waits until the run has finished
gh run download <run id> --name readme-shots
```

The workflow also runs daily on `main`, and opens an issue labeled `stale-readme-pictures` that names
each picture that differs from the committed one.

## Terms

Use these names in code, UI text, and PRs.

- **Kernel**: runs plugins, actions, the call chain, and hooks, and nothing else. It knows no
  session, model, or transcript.
- **Plugin**: a package that defines actions and hooks and handles other plugins' hooks.
- **User plugin**: a folder in a home's `user/plugins/`, run from source on the release's effect after
  a type check.
- **Action**: a named call or stream a plugin defines. Plugins reach each other only
  through actions.
- **Hook**: a value its plugin passes through the handlers other plugins register.
- **Tool**: what a model sees and calls. A tool is not an action; a plugin maps one to the other.
- **Session**: one conversation in `pico/transcript`, with a cwd and no parent.
- **Entry**: one row of a session: a global seq, a kind, an optional key, and data the transcript
  never reads.
- **Run**: in `pico/loop`, the work from a run-start entry to its run-end.

## Running pico in development

Run pico from a release in a temporary home. Never run a checkout's pico against a real home
such as `~/.pico` or `~/.pico-next`, and never install a development build into one.

```sh
bun run install:home --home /tmp/pico-dev    # builds usepico and pico-launcher, and writes this checkout's release into the home
/tmp/pico-dev/bin/usepico --home /tmp/pico-dev start
/tmp/pico-dev/bin/usepico --home /tmp/pico-dev update --checkout .    # after an edit: build, stage, restart
/tmp/pico-dev/bin/usepico --home /tmp/pico-dev stop
```

`update` names an uncommitted build by a hash of its changes, so each edit runs as its own version.

## Tests

GitHub Actions runs the tests. On a PR, the `test-shards` jobs split the test files that import what
the PR changes, or every fast test file when it changes `bun.lock`, a `package.json`, a tsconfig, a
patch or a vitest config, into three shards, and the `tests` job passes only when every shard
succeeded. The `slow-tests` job runs only the slow test files the PR adds or edits. Each push to
`main` runs the format, lint and type checks and every fast test, and opens an issue labeled
`main-failure` when one fails; it blocks no PR. The daily run runs every test and every mutant, and
opens an issue labeled `daily-failure` when one fails.

A test file that takes more than 15 seconds on the PR runner, or starts a browser or Electron, is a
slow test: name it `*.large.test.ts`. Before you push a change to what a slow test covers, run that
file with `bun run test:large <file>`.

Find an element in a slow test by its test id, `page.getByTestId("workspaces-ui/session-row")`. The
plugin that draws the element sets `data-testid="<plugin dir>/<what it is>"`, and releases keep it.
Pick one of several by its content or its own id, never by position (`nth`, `first`, `last`,
`:nth-child`) or page structure. To check an order, read the whole list and compare it. Find by role
and name when the name is what the test checks.

A PR that moves tests between files shows `bun run split-proof <base> <head>` with nothing changed
or removed.

A PR that adds or changes a behavior adds a mutant for it to its package's catalog
(`test/mutants/*.toml`, `scripts/mutants/*.toml` for scripts), and the test that pins the behavior
catches it. The `mutants` check passes only when all four `mutant-shards` jobs succeeded. Each runs
`bun run mutate changed --direct --shard <i>/4 <base>`, catchwire's `changed`, on its share of the
mutants: it fails when a source file ends with more code lines than at the merge base and no added
or changed mutant points at that file. Together the shards run every added or changed mutant. They
run with `--direct`, so they also rerun the mutants whose files or catcher tests the PR touches, but
not those only a `select` glob reaches; the daily run runs every mutant and catches a change that
weakens a mutant's catcher through another file.
Later pushes to a PR reuse the caught verdicts that any shard of its earlier runs saved in the Actions
cache, so a mutant whose inputs are unchanged does not run again; a change to a helper that a catcher
imports can leave a cached caught verdict that the daily run then finds.
Reviewers check that each new behavior has its own mutant.

Write a property test, with `it.prop` and `property()` from `@usepico/kernel/testing`, for a
writer and reader pair, or for a store that takes a sequence of operations and is read back later.
A counterexample it finds becomes a plain example test next to the fix.

To find behaviors no test pins, run `bun run mutate:sweep <package dir>` by hand, never in CI;
close each real gap it prints with a test change and a mutant.

A PR that deletes or renames a field, option, action, stage, name or code path deletes the tests
and mutants that covered it, and adds no test or mutant that checks it stays gone, such as a
`@ts-expect-error` for the old name or a mutant that brings it back. Tests and mutants of current
behavior stay.

## Review

Reviewers also check for:

- descriptions, prompts and READMEs that break the Model-facing text or Plugin READMEs rules;
- README claims that are false;
- branches, flags or cutoffs no caller reaches;
- tests or mutants that only prove a deleted thing stays gone;
- guards for features usepico never had, such as pico2's `optional?: never`, and handling for older
  usepico clients, homes or data;
- additions the PR does not need.

## Pull requests

- Use conventional commit titles in plain language: `fix(web): new chats no longer spike CPU`.
- State the problem in a sentence or two, then how it was fixed.
- UI changes need before/after images; motion or timing needs a short video.
- A PR lands in `main` as one squashed commit.

## Private data

Strip anything private before it goes anywhere public: commits, PRs, issues, review comments,
docs, fixtures, and screenshots. Use invented names, paths, and messages; numbers may stay.

## Network

Unless the user opts in, pico reaches only the model provider the user configured, whatever the
model's tools reach, and the web pictures a model's reply shows, over http or https. The pages the
model writes and the `.html` files the user opens load what they ask for from the network.
Anything else that leaves the machine (telemetry, update checks, remote catalogs, default endpoints)
is a setting that defaults to off, and the PR that adds it adds a test that nothing leaves the
machine while it is off.
