# The data directory of pico/shell

Each command gets a directory in the plugin's data directory: `<session id>/<command id>/`. A command run without a session goes in `_/<command id>/`. The command id is the id its job gets when the command runs past 30 seconds. A command that ends sooner has no job.

An example, for the command `echo 'lint: 2 errors'; exit 1`:

| File        | Holds                                                                                                                                                                                                                                                         | Example                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta.json` | The command, its title when the model gave one, its working directory, timeout in seconds, session, the seq of the session's newest entry when the command was launched (`start`, null without a session), start time and the id of the tool call that ran it | `{"command":"echo 'lint: 2 errors'; exit 1","cwd":"/work","timeout":300,"session":"01KD…","start":41,"started":1798750817784,"call":"call_1"}` |
| `pid`       | The process id of the wrapper that runs the command                                                                                                                                                                                                           | `51389`                                                                                                                                        |
| `out`       | The whole output, stdout and stderr together                                                                                                                                                                                                                  | `lint: 2 errors`                                                                                                                               |
| `exit`      | How the command ended. Missing until then                                                                                                                                                                                                                     | `exited 1`                                                                                                                                     |

The `exit` file holds one of `exited <code>`, `timeout <seconds>` or `killed <reason>`.

Deleting a session stops its unfinished commands and removes its directory.

The `bash` tool is in the tool group `shell`, which `pico/tools` turns into the model's tools.
