# @usepico/desktop

The Electron app that connects to the pico of one home and shows its views through `@usepico/renderer`.

Owns: `client.db` in Electron's userData directory, where the renderer keeps its state, and the `pico:*` IPC channels between the main process and the window.
