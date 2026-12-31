# @usepico/profiles

Limits what a session may use. A profile names the tools its model sees and the plugins that are off for it, and it also limits every session that session starts.

A plugin defines a profile with the `define` hook, and a session is assigned to it:

```ts
export default Plugin.define(Plugin.api("acme/reviewer", {}), {
  requires: [ProfilesApi],
  setup: () =>
    Hooks.on(
      ProfilesApi.hooks.define,
      (profiles) =>
        Effect.succeed([...profiles, { name: "acme/reviewer", allow: ["pico/files-tools/read"] }]),
      { stage: "extend" },
    ),
});
```

```
before assign, the model's tools: edit, read, write
assign → {"_tag":"Assigned"}
after assign, the model's tools:  read
assign unknown → {"_tag":"ProfileNotFound","profile":"acme/nope","known":["acme/reviewer"]}
```

## How it behaves

- A profile is a name with `allow` and `deny` patterns, and `off`, a list of plugin names. A pattern is an action name, or a plugin name and `/*`.
- A plugin in `off` adds nothing to the session's requests, replies and tools, and its readers do not run for it, so with `fetch` in `off` the session's `read` takes no URL. Its handlers of `archived` and `deleted` still run.
- A child session may use only what its own profile and every profile above it allow. A plugin that any of them turns off is off for the child.
- Profiles are read at the first use after pico starts, and stay until pico restarts. Nothing adds or changes one while pico runs.

## Watch out

- A session whose profile is not defined sees no tools.
- A child keeps the profile names it inherited, but their rules are looked up in the profiles pico has. An edited profile limits existing children after a restart. The child's own profile can still be assigned later.
