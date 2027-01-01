# @usepico/kernel

Starts pico's plugins in the order they need each other, and turns off a plugin that cannot start without stopping the rest.

A script that starts three plugins, one of which fails, and prints what the kernel decided. The kernel's own log lines are left out:

```ts
const Flaky = Plugin.api("acme/flaky", {});
const plugins = [
  Plugin.define(Plugin.api("acme/report", {}), { requires: [Flaky], setup: () => Effect.void }),
  Plugin.define(Flaky, { setup: () => Effect.fail("the config server is unreachable") }),
  Plugin.define(Plugin.api("acme/steady", {}), { setup: () => Effect.void }),
];
const paths = { data: "/tmp/data", user: "/tmp/user", homedir: "/tmp/home" };

Effect.gen(function* () {
  const started = yield* Layer.build(
    layer({ plugins: plugins.map((definition) => ({ definition, paths })) }),
  );
  for (const { plugin, status } of Context.get(started, PluginStatuses)) {
    const { name } = plugin.definition.api;
    console.log(name, status._tag === "On" ? "on" : `off: ${offMessage(status.reason)}`);
  }
});
```

```
acme/report off: it requires acme/flaky, which is not on
acme/flaky off: its setup failed: the config server is unreachable
acme/steady on
```

## How it behaves

- A plugin is set up after the plugins it `requires`. It is off when its setup fails or runs past 10 seconds, when a plugin it requires is off, in a require cycle, or when another plugin has its name.
- The kernel registers each plugin's actions and hook handlers, and keeps each plugin's status and the reason it is off.
- An action call runs under 5 seconds unless the caller or the action sets its own limit. When it runs out, the call fails with `timeout` and the handler stops.
- A hook handler gets 10 seconds unless it sets its own. One that runs out counts as failed.
- The kernel knows no session, model or transcript. [kernel-api](../kernel-api/README.md) is what plugins are written against.

## Watch out

- A setup that needs more than 10 seconds forks its work into its scope, or starts it from a `pico/kernel/started` handler.
