# Entries, terms and records of pico/loop

## Entry kinds

pico/loop writes these kinds into a session's transcript. Their data shapes are in `src/entry.ts`.

| Kind            | Written when                                                        |
| --------------- | ------------------------------------------------------------------- |
| `model`         | A session is created, and each time its model changes.              |
| `input`         | `pico/loop/send` or `pico/loop/notify` is called, once for each id. |
| `run-start`     | A run begins.                                                       |
| `model-result`  | A model request has been answered, with a reply or an error.        |
| `tool-result`   | A tool call has its result.                                         |
| `resume`        | A run carries on after pico stopped.                                |
| `wait-for-user` | A tool called `pico/loop/wait-for-user`.                            |
| `run-end`       | A run ends: `Done`, `WaitingForUser`, `Interrupted` or `Failed`.    |
| `archive`       | A session is archived or unarchived, and when a delete starts.      |

Entries of other kinds belong to other plugins. A handler that picks entries by kind keeps the kinds it does not know.

## Terms

- **Run**: the work from a `run-start` entry to its `run-end`.
- **Input**: a message that reaches a session, from a person with `send`, or from a plugin with `send` or `notify`.
- **Notice**: an input from `notify`. It has `notice: true` and `start`, and the model reads it after a first line `[from <plugin>]`.
- **Start**: the seq of the session's newest entry at the moment the work a notice reports began. Read it when the work starts, not before `notify`: `pico/rewind` keeps a notice its rewind took back when `start` is still in the conversation, and a value read later can lie in the part that was taken back. A notice with no work of its own passes the newest seq, so that a rewind past it drops the notice, or the session's first seq, which no rewind takes back, so that it stays after every rewind. Ordinary inputs have no `start`.
- **Archived**: a session whose newest `archive` entry archives. Archiving ends its open run as `Interrupted`.
- **Plugin on for a session**: a plugin the `pico/loop/plugins` hook has left in the session's list. A plugin that is off for a session runs none of the handlers described under that hook.

## Hooks

The hooks are `plugins`, `request`, `reply`, `tool-call`, `resume-tool-call`, `resume-runs`, `archived` and `deleted`, all under `pico/loop/`. Each hook's description in `src/api.ts` says when it runs and what a handler may change.

## Text helpers

`bounded` and `boundedLine` of `@usepico/loop/api` cut text to a length for a model or a person. `src/bounded.ts` says how they cut.

## Whether a session waits for the user

`turnAfter` of `@usepico/loop/api` decides it. It folds a session's entries in seq order into a turn. A plugin that needs the answer folds with it, and does not read `wait-for-user`, `run-end` and `input` entries on its own, so that every window and plugin agrees. The turn also holds `about`, what the newest question says.

## Records for pico/stats

`pico/loop/inputs`, `runs`, `requests` and `tools` are sources of `pico/stats`. Each answers one record for:

- every input;
- every ended run;
- every model result, with the purpose `chat`; a failed one has its error's tag and no usage;
- every tool result.
