# @usepico/models

Knows which models you can use. Plugins register providers with their models, it checks the model a session chose, and it sends each request to the provider that has it.

A plugin registers a provider in its `setup`. The plugin's own action `acme/echo/reply` answers the requests:

```ts
setup: () =>
  Hooks.on(
    ModelsApi.hooks.providers,
    (providers) =>
      Effect.succeed([
        ...providers,
        {
          provider: "acme",
          ready: true,
          reply: "acme/echo/reply",
          models: [
            { model: "echo-1", name: "Echo 1", contextWindow: 8000, efforts: ["low", "high"] },
          ],
        },
      ]),
    { stage: "extend" },
  );
```

What `pico/models` then answers:

```
list  -> [{"provider":"acme","model":"echo-1","name":"Echo 1","contextWindow":8000,"efforts":["low","high"]}]
check effort high  -> {"contextWindow":8000}
check effort max   -> fails: effort max is not supported by acme/echo-1; supported efforts: low, high
check model echo-2 -> fails: model acme/echo-2 not found: the provider acme does not list it
```

## How it behaves

- A model ref names a model as `{ provider, model, effort? }`. The effort must be one the model lists.
- `ready` says whether the provider has the credential a request needs. `list` with `ready` leaves out the others.
- A provider registered twice is left out of `list`, and none of its actions is called.
- A request is never retried.

## Watch out

- Send a request with `pico/models/reply`. A provider's own action leaves the model and its effort unchecked.
- For a request on behalf of a session, use [pico/completion/run](../completion/README.md), which also records the usage.
