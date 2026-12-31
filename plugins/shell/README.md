# @usepico/shell

Lets the model run shell commands. A command that is still running after 30 seconds moves to the background, and the model carries on.

The model calls `bash`, followed by its input. A short command answers at once:

```
bash  echo 'lint: 2 errors'; exit 1
→ lint: 2 errors
  [exit code 1]
```

A long one becomes a job. Its report arrives later as a notice:

```
bash  sleep 33; echo '412 tests passed'
      title: Run the test suite
→ [still running after 30s: now job 01MB6Y…, whose report arrives as a notice when it ends; …]

3 seconds later, the notice:
  "Run the test suite" done (pico/shell, job 01MB6Y…)
  412 tests passed
  [exit code 0]
  [output: …/out]
```

## How it behaves

- The tool is `bash`, or `powershell` on Windows.
- Each command starts fresh in the session's directory. `cd` and variables do not carry over.
- A command is killed after 5 minutes by default, or after the time the model gives it, at most an hour.
- The model sees the last 30,000 characters. When output was cut, or the command became a job, the result names the file that holds all of it.
- A command in the background is a job of [pico/jobs](../jobs/README.md), which lists it and stops it.
- Each command's files, and the tool group it is in, are described in [the data directory](docs/data-directory.md).

## Watch out

- Processes started with `&` are killed when their command ends.
- Deleting a session stops its commands and removes their files.
