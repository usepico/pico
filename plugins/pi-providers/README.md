# @usepico/pi-providers

Lets pico use the models in the catalog of [omp](https://omp.sh) (oh-my-pi), with the logins you already have in omp.

In a home with no login file, `pico/models/reply` to a catalog model answers a refusal that says what to do:

```
models ready to use: 0
{
 "_tag": "Error",
 "model": {
  "provider": "anthropic",
  "model": "claude-fable-5"
 },
 "error": {
  "_tag": "Rejected",
  "message": "cannot read the credentials for anthropic from ~/.omp/agent/agent.db: the file does not exist; log in to anthropic with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings"
 }
}
```

## How it behaves

- It registers the catalog's providers with [pico/models](../models/README.md). A provider is ready when the login file holds a login pico can use now. An expired one, or one omp sealed with a key in the system keychain, does not count.
- The login file is `~/.omp/agent/agent.db`, or the path in the setting `pico/pi-providers/authFile`. It is read again for each request, so a new login applies to the next request.
- Requests go through `pi-ai`, omp's model library.

## Watch out

- The models of a provider without a login are listed, and their requests are refused until you log in with omp.
