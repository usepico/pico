# pico/loop

`pico/loop` runs a session's runs. It is the only writer of the session's entries in
`pico/transcript`: it writes each input, turns the session's entries into a request for
`pico/models/reply`, and writes what the model answered and how the run ended. It knows no
prompt, tool, action name or default model. The first version offers the model no tools, defines
no hooks and has no settings; `docs/kernel.md`, step 5, item 3, says what comes later.

## Terms

- **Run**: the work one wake starts. A session's run is open when its newest run-start or run-end
  entry is a run-start; the run's id is that run-start's seq. A session has at most one open run.
- **Waiting input**: an input whose seq is above both its run's run-start and the `seen` of the
  run's newest model-result, so no model request of the run has seen it. A run that ends with a
  waiting input starts the next run in the same write.
- **Stall**: an `Error` model-result or a `resume` entry. A `Reply` resets the count, which the
  loop counts from the transcript, so a restart keeps it. Five stalls in a row end the run.
- **Fold**: how the loop turns a session's entries into the model's messages. It is internal and
  may change without notice.

## Rules

- Every write of a run entry is a compare-and-swap: read, decide, write with `expect.last` from
  that read, and on `Conflict` read again and decide again. Only `create`'s `model` entry, whose
  key makes a repeat a `Duplicate`, is written without `expect`.
- An input is written before its run-start, in the same write.
- A run's fiber starts from work forked in the `pico/kernel/started` handler, never from an action
  handler: a call made by work a handler forked becomes invalid once that handler's call ends.
- A run's fiber never ends leaving its run open, except when the transcript refuses the run-end
  write; a defect in the loop ends the run `Failed` and logs the cause.
- `interrupt` never starts the next run, even with a waiting input.
- After a restart, a run left on a `Transient` error calls the model again at once, without the
  wait. Its `resume` counts as a stall, so repeated restarts still end the run at the cap.
