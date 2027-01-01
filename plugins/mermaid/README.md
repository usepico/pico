# @usepico/mermaid

Tells the model in a root session which mermaid diagram types it can draw in a reply, so that its `mermaid` fences show as pictures.

The model reads one short part of its system prompt. A `mermaid` fence in its reply is then drawn by [mermaid-ui](../mermaid-ui/README.md), as in its picture:

![A reply with a flowchart of four steps](../mermaid-ui/docs/diagram.png)

## How it behaves

- Every request of a root session holds the same text, so the provider's prompt cache stays valid.
- A child session, started by another session through [sessions](../sessions/README.md), gets no text, since its reply is a report for its parent. While pico/sessions is off, every session counts as a root.
- The text lists the types, shows one flowchart relation and tells the model to write `#` as `#35;` in a `sequenceDiagram`. It does not say when to draw. A user who asks for another type by name gets it.
- It is off while mermaid-ui is off, since nothing would draw the fences.
