# @usepico/loop

Runs a conversation. It sends each message to the session's model, runs the tools the model calls, and records every step, so a run cut short by a restart carries on.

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

How a message travels:

```mermaid
flowchart TD
  C[composer-ui] -->|"pico/loop/send: the message"| L[loop]
  L <-->|"pico/models/reply: request, reply"| M[models]
  L <-->|"tool-call hook: call, result"| T[tools]
  L <-->|"request and reply hooks"| P[other plugins]
  L -->|"entries written"| R[transcript]
  R -->|"follow: new entries"| U[conversation-ui]
```

## How it behaves

- A run starts with an input and ends `Done`, `WaitingForUser`, `Interrupted` or `Failed`.
- An input that arrives during a run is read in its next model request. One that arrives while the last reply is being written starts a new run.
- Other plugins shape a request, a reply and a tool call through hooks, and decide which plugins are on for a session.
- Kinds of entries, terms, hooks and statistics records: [entries](docs/entries.md).

## Watch out

- `send` is for a message to act on. `notify` is for information, such as a job report.
- Whether a session waits for the user comes from `turnAfter`. Do not read `wait-for-user`, `run-end` and `input` entries yourself, see [entries](docs/entries.md).
