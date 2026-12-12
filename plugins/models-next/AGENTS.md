# pico/models

`pico/models` turns one model request into one reply. Its one action, `pico/models/reply`, sends
the system prompt, tools and messages it is given to one model through pi-ai (`@oh-my-pi/pi-ai`)
and answers the model's reply or its failure. It knows no session, role, transcript or action:
which model a session uses, the default model, which tools a model sees and how action names map
to tool names belong to the caller.

This folder replaces `plugins/models` in step 6 of `docs/kernel.md`, which deletes the old plugin
and renames this folder to `plugins/models`.

## Terms

- **Model name**: `<provider>/<model>` or `<provider>/<model>#<effort>`, the text form of a
  `ModelRef`. Provider, model and effort are pi-catalog's bundled, offline catalog's names; a
  model outside the catalog is invalid. `CatalogModelName` in `/api` decodes the text.
- **Unsupported model**: a catalog model whose requests pi-ai sends in a way pico's rules cannot
  hold (`unsupported.ts` names each kind and why). It counts as outside the catalog.
- **Tool name**: 1 to 64 letters, digits, `_` or `-`, starting with a letter or `_`: the names
  every provider pi-ai reaches accepts. models checks a tool's name in the input and passes every
  name through unchanged.
- **Native**: what models stores in a `Reply`'s `native` so pi-ai can replay the reply: pi-ai's
  content blocks (signatures, redacted thinking), `providerPayload` and `requestControls`. It is
  replayed only to the model that wrote it, and only for the parts the caller left unchanged.
- **Credentials file**: omp's `agent.db` (setting `authFile`, default `~/.omp/agent/agent.db`),
  the only source of keys. models reads it and its `-wal` as bytes and never opens it with SQLite,
  so nothing under `~/.omp` changes. It writes the bytes to a short-lived copy in its own data dir
  (`credentials/`, 0700, files 0600), lets SQLite recover the copy, loads it into memory for pi-ai
  and deletes the copy; setup and every copy clear that dir first. A link or file in the dir's
  place is removed itself, never followed, and a real dir replaces it. A copy a crash left stays
  until models next starts.

## Rules

- A model outside the catalog and a tool name outside the pattern are invalid input: the call
  fails before models reads a credential or sends a request.
- A model's call whose tool name is outside the pattern, or that has no id, answers `Rejected`:
  no caller could run or answer it. A native that holds such a call is not replayed.
- The caller's tool schema reaches pi-ai unchanged, and pi-ai adapts it to what each provider
  accepts: it drops keywords the provider does not take (some into the description), closes
  objects with `additionalProperties: false`, and in OpenAI strict mode makes every property
  required and an optional one nullable, so a model may answer `null` for an optional property.
  models does not undo this; the caller does.
- Once a call has seen a transient failure, it sends no further request; the caller retries. A
  re-send after a definite refusal (a 401, a refused field) still goes.
- models never renews a login. An expired or refused login fails the call and names omp.
- pi-ai writes no file and pi-utils leaves the process environment as it found it.
