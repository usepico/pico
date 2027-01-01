# @usepico/host

Decides which plugins run on a home, the folder with pico's data (`~/.pico-next` by default): pico's own and the ones in `user/plugins/`, and turns off a user plugin that fails its checks without stopping the rest.

A user plugin with a type error, in `<home>/user/plugins/when/src/index.ts`. Its `package.json` names it `@me/when`:

```ts
import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

const count: number = "three";

export default Plugin.define(Plugin.api("me/when", {}), { setup: () => Effect.void });
```

What `usepico plugins check` says of it:

```sh
usepico --home "$home" plugins check
```

```
1 plugin would be off:
  @me/when  src/index.ts:4:7: Type 'string' is not assignable to type 'number'. (TS2322)
```

## How it behaves

- A folder of `user/plugins/` with a `package.json` is a plugin. At the next start it runs from source, unless `pico.toml`, a check or a plugin it requires keeps it off. [User plugins](docs/user-plugins.md) has the rules for names, packages and checks.
- `user/pico.toml` turns plugins on and off with `enabled`. [pico.toml](docs/pico-toml.md) says what each value does.
- Each plugin that starts gets a data folder, `data/<package>/`. The host has the page built from the plugins' page halves: see [page-build](../page-build/README.md).
- At a start, the daemon prints a row for each plugin: on, or off and why.

## Watch out

- A user plugin that ends the daemon stays off until the user starts pico again.
- A start is refused when `@usepico/profiles` is on and fails to start. [pico.toml](docs/pico-toml.md) has the exceptions.
