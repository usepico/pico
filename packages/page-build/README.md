# @usepico/page-build

Builds the page that pico's desktop windows and the phone app run: pico's front end and the page half of every plugin, the part of a plugin that runs in those windows.

A user plugin whose page half imports `node:fs` builds no page of its own. The build names it and goes on without it:

```ts
// <plugin folder>/index.ts, the page half of @me/clock
import { readFileSync } from "node:fs";
export default readFileSync("/etc/hosts");
```

```ts
Effect.gen(function* () {
  const plugins = [{ package: "@me/clock", from: "user", dir, ui: `${dir}/index.ts` }];
  const built = yield* buildPage({ home, release, version: "demo", plugins });
  console.log(JSON.stringify(built));
});
```

```
{"id":"…","failed":[{"package":"@me/clock","reason":"index.ts:2: imports node:fs, which is built into Node; a browser has no such module"}]}
```

## How it behaves

- [Pages](docs/pages.md) says what is in a page, what its id names, and when a build falls back to pico's own part.
- [Page halves](docs/page-halves.md) says what a page half may import.
- The page is kept in pico's home, the folder with its data (`~/.pico-next` by default).
- A page never changes once it has its id, and one build serves the desktop windows and the phone app.

## Watch out

- A user's page half that cannot be built is left out, and its plugin is off. The rest of the page still builds. If pico's own part fails, or the page folder cannot be written, the start fails.
