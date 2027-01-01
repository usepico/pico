# @usepico/mermaid-ui

Draws a `mermaid` fence in a reply as a diagram, in the colors of the theme.

![A reply with a flowchart of four steps](docs/diagram.png)

## How it behaves

- A code fence whose language is `mermaid`, in any case, is drawn as an SVG diagram.
- When the renderer, pele, cannot draw the text, the fence stays a code block with the reason below it, such as "Diagram not drawn: ...". It is drawn once the text is valid.
- Links and images inside a diagram are left out.
