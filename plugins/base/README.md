# @usepico/base

Gives the model pico's base instructions in every request: how to scope a task, when to confirm with you, and when a task counts as done. It also tells the model the working directory and the platform.

The end of the system prompt for a session in `/work/harbor`:

```
You are pico, an agent working on the user's machine. The task is the request that started this session, …
…
# Environment
Working directory: /work/harbor
Platform: …
```

## How it behaves

- The instructions are the text of `src/base.md`. Edit that file to change them.
- `Platform:` is `process.platform` and `process.arch` of the machine pico runs on, such as `darwin arm64`.
- Turning the plugin off removes the base instructions. Other plugins' system prompt parts stay.
