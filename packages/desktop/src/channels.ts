// The IPC channels between the main process and the window's preload.
export const channels = {
  connection: "pico:connection",
  unopened: "pico:unopened",
  load: "pico:load",
  sql: "pico:sql",
} as const;
