# @usepico/loop

Runs a conversation. It sends each message to the session's model, runs the tools the model calls, and records every step, so a run that pico's stop cut short carries on after a restart.

A todo question, as the session's entries show it after the run:

```
 1 model
 2 input        "What is on my todo list?"
 3 run-start
 4 model-result call read {"path":"todo.txt"}
 5 tool-result  "[todo.txt#6D55]\n1:buy milk"
 6 model-result "Buy milk."
 7 run-end      Done
```

The way of a message:

```mermaid
flowchart LR
  C[composer-ui] -->|pico/loop/send| L[loop]
  L -->|pico/models/reply| M[models]
  L -->|tool-call hook| T[tools]
  L -->|request and reply hooks| P[other plugins]
  L -->|entries| R[transcript]
  R -->|follow| U[conversation-ui]
```

## How it behaves

- A run starts with an input and ends `Done`, `WaitingForUser`, `Interrupted` or `Failed`.
- An input that arrives during a run is read in its next model request.
- Other plugins shape a request, a reply and a tool call through hooks, and decide which plugins are on for a session.
- Kinds of entries, terms, hooks and statistics records: [entries](docs/entries.md).

## Watch out

- `send` is for a message to act on. `notify` is for information, such as a job report.
- Whether a session waits for the user comes from `turnAfter`. Do not read `wait-for-user`, `run-end` and `input` entries yourself, see [entries](docs/entries.md).
- Only an archived session can be deleted.
