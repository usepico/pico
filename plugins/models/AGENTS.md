# pico/models

`pico/models` chooses each session's model, sends the session's Context to that model through
pi-ai (`@oh-my-pi/pi-ai`), and turns the answer or the failure into a model-result. Read
`docs/design.md` sections 8 to 10 first.

## Terms

- **Model name**: `<provider>/<model>` or `<provider>/<model>#<effort>`. Provider, model and effort
  are pi-catalog's bundled, offline catalog's names; a name outside the catalog is invalid.
- **Unsupported model**: a catalog model whose requests pi-ai sends in a way pico's rules cannot
  hold (`unsupported.ts` names each kind and why). It counts as outside the catalog.
- **Role**: a key under `[plugins."pico/models".roles]` whose value is a model name. `main` is
  required. Any other role is optional, and a role that is not set resolves to `main`'s model
  exactly. Builtin plugins ask for `small` by convention for short background calls.
- **Choice**: the model a session uses, stored in `models.db` by session id. A session gets
  `main`'s model the first time it loads and keeps it when `main` changes; `models_select`
  replaces it.
- **Native**: what models stores in a `Reply`'s `native` so pi-ai can replay the reply: pi-ai's
  content blocks (signatures, redacted thinking), `providerPayload` and `requestControls`. It is
  replayed only to the model that wrote it, and only for the parts a plugin left unchanged.
- **Credentials file**: omp's `agent.db` (setting `authFile`), the only source of keys. models
  reads it and its `-wal` as bytes and never opens it with SQLite, so nothing under `~/.omp`
  changes. It writes the bytes to a short-lived copy in its own data dir (`credentials/`, 0700,
  files 0600), lets SQLite recover the copy, loads it into memory for pi-ai and deletes the copy;
  setup and every copy clear that dir first. A link or file in the dir's place is removed
  itself, never followed, and a real dir replaces it. A copy a crash left stays until models
  next starts.

## Rules

- Once a provider call has seen a transient failure, it sends no further request; core retries.
  A re-send after a definite refusal (a 401, a refused field) still goes.
- models never renews a login. An expired or refused login fails the call and names omp.
- models never moves a session to another model on a failure.
- pi-ai writes no file and pi-utils leaves the process environment as it found it.
