# @usepico/profiles

Limits what a session may use. A profile names the tools its model sees and the plugins that are off for it, and it also limits every session that session starts.

A plugin defines a profile in its `setup`, and a session is assigned to it:

```ts
setup: () =>
  Hooks.on(
    ProfilesApi.hooks.define,
    (profiles) =>
      Effect.succeed([...profiles, { name: "acme/reviewer", allow: ["pico/files-tools/read"] }]),
    { stage: "extend" },
  );
```

```
before assign, the model's tools: edit, read, write
assign -> {"_tag":"Assigned"}
after assign, the model's tools:  read
assign unknown -> {"_tag":"ProfileNotFound","profile":"acme/nope","known":["acme/reviewer"]}
```

## How it behaves

- A profile is a name with `allow` and `deny` patterns, and `off`, a list of plugin names. A pattern is an action name, or a plugin name and `/*`.
- A plugin in `off` adds nothing to the session's requests, replies and tools, and reads no files for it. Its handlers of `archived` and `deleted` still run.
- A child session may use only what its own profile and every profile above it allow. A plugin that any of them turns off is off for the child.
- Profiles are collected once after pico starts. Nothing adds or changes one while pico runs.

## Watch out

- A session whose profile is not defined sees no tools.
- Which profiles limit a child is fixed when the child is made. Their rules are the definitions current at that time, so a profile that changes in a later start changes its children too.
