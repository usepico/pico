# @usepico/repl

Lets the model run TypeScript cells in a program that keeps its names between cells, and call the session's tools from a cell.

```
repl  const total = 6 * 7;
      console.log('total is', total);
-> total is 42
[ok]

repl  total + 1
-> 43
[ok]

repl  const read = await tools.call('read', { path: 'a.txt' });
      read
-> {
     path: "…/a.txt",
     tag: "5BF9",
     text: "[a.txt#5BF9]\n1:hello",
   }
   [ok]
```

## How it behaves

- `repl` is in every model request. Each session has its own Bun process, which starts with its first cell in the session's working directory.
- Names stay until the process restarts after a timeout, a crash, an interrupt or `reset: true`. The next cell lists the names it lost.
- A cell shows what it printed and the value of its last expression, the last 30,000 characters of it.
- Archiving or deleting the session ends its process.

## Watch out

- Calls to `tools.call` are real and are not undone. A cell cannot call `repl`, `tool_search` or `tool_run`.
- A cell's time limit counts its own compute, not the time it waits for tools.
