# @usepico/hold-runs

After pico starts, work that was unfinished waits for your message instead of going on by itself. Pico turns this on by itself when it runs restricted, and it is off otherwise.

A run was waiting for the model when pico stopped. With this on, the next start leaves it alone until you write to that session:

```
start        session "printer": run open, nothing sent to the model
you send     "still not working"   → the run resumes, the request holds both messages
next start without this plugin → any run still open resumes by itself
```

## How it behaves

- It answers `false` to the `resume-runs` hook of [pico/loop](../loop/README.md). The hook's description says what that holds back: open runs, and notices such as a finished background command.
- Nothing is written for a held run, so a start without this plugin resumes it.
- Turn it on in `pico.toml` with `enabled = true` to get this at every start.

## Watch out

- The window still lists a held session as running.
