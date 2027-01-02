# @usepico/mermaid

Tells the model in a root session which mermaid diagram types it can draw, and has a model fix a diagram that cannot be drawn before the reply is stored.

A fence with `A[send (retry)] --> B[Done]`, which [mermaid-ui](../mermaid-ui/README.md) cannot draw, is stored as `A["send (retry)"] --> B[Done]` and drawn:

![A reply with a flowchart of four steps](../mermaid-ui/docs/diagram.png)

## How it behaves

- The model reads a short system text with the types, one flowchart relation and `#35;` for `#` in a `sequenceDiagram`.
- Each `mermaid` fence that mermaid-ui would draw, also one in a list item or a quote, is tried with pele when the reply is complete. A fence that draws costs no call.
- A fence that fails goes to a model with pele's error, at most 3 calls, 20 seconds in all. An answer equal to the text it was given ends the asking. Every byte outside the changed lines stays.
- A fence not fixed by then keeps its text, with one warning that names the error kind, not the diagram.
- The setting `pico/mermaid/model` names the model. None asks the session's own model.
- A child session, started through [sessions](../sessions/README.md), gets neither the text nor a repair. While pico/sessions is off, every session is a root.

## Watch out

- It is off while pico/completion, pico/models, pico/settings or mermaid-ui is off, and then the system text is off too.
- The model is told to fix syntax only. Nothing checks it. Given month 13 or an unmade branch, claude-opus-5.5 and gpt-6.1-terra left 9 of 9 runs as written, gpt-5.3-codex 6 of 9.
- A `#` in a `sequenceDiagram` drops text without an error, so no repair sees it.
- Interrupting the session stores the reply as written and cancels the repair.
