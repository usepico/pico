# @usepico/hold-runs

After pico starts, unfinished work waits for your message before it goes on. Pico turns this on by itself when it runs restricted, and it is off otherwise.

A run was waiting for the model when pico stopped, and a restricted start follows. Its session's entries stay as they were until you write to it:

```
at the start        model  input  run-start
35 seconds later    model  input  run-start
you send a message  model  input  run-start  input  resume  model-result  run-end
```

## How it behaves

- It answers `false` to the `resume-runs` hook of [pico/loop](../loop/README.md). The hook's description says what that holds back: open runs, and notices such as a finished background command.
- Nothing is written for a held run, so a start without this plugin resumes it.
- A held session is `paused` in `pico/loop/states`, which [workspaces-ui](../workspaces-ui/README.md) shows as Paused.
- Turn it on in `pico.toml` with `enabled = true` to get this at every start.
