// Preloaded into pico-agent: reading stdin throws an Error that carries no system error code, the
// way a fault in the runtime would, instead of one the operating system reports.
const stdin = process.stdin;
const on = stdin.on.bind(stdin);
stdin.on = (event: string | symbol, listener: (...args: Array<unknown>) => void) => {
  if (event === "readable") throw new Error("an invented fault while reading stdin");
  return on(event, listener);
};
