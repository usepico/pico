# Connect through a relay

The phone reaches pico through a relay. A shell that does the same uses two functions of `@usepico/ui-page/front-end`.

- `pairThrough(route, { secret, deviceName })` pairs this device with the secret of a pairing link. It answers a `Credential`, or a `RelayFailure`: `unreachable`, `noAnswer`, `dropped`, `expired` or `refused`.
- `relayed(route, { deviceId, token })` makes the `Target` the source answers with. Its `open` fails with a `RelayProblem`: a `failure` and a `message` a person can read.

Rules for the shell:

- Keep the credential in the shell, out of the device database.
- Once pico refuses the credential, answer from the source with a reason and no target, so that nothing dials the relay again. The `open` of `relayed` fails with `failure: "refused"` for this. `expired` comes only from `pairThrough`, when the pairing link is older than its 10 minutes.
