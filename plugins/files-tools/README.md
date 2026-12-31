# @usepico/files-tools

Lets the model read, edit and write files, and lets a person find a file by name after typing @.

The model reads a file, edits it with the tag the read showed, and is refused when it edits again with the old tag:

```
read  todo.txt
-> [todo.txt#367A]
   1:buy milk
   2:call Ana

edit  [todo.txt#367A]
      PUT 1.=1:
      +buy milk (done)
-> [todo.txt#DD02]
   1:buy milk (done)
   2:call Ana

the same edit again
-> edit (pico/files-tools/edit) failed: todo.txt has changed on disk since the read that showed #367A. Show it again with `read`, then edit with the tag that read shows.
```

## How it behaves

- `read`, `edit` and `write` are in every model request.
- A path is absolute, relative to the session's working directory, or starts with `~/`.
- `write` replaces an existing file only after the session has read all of it.
- A reader is an action another plugin registers to turn a path `read` was given into another path or an image. [fetch](../fetch/README.md) reads URLs and [images](../images/README.md) reads pictures this way.
- `find` lists files and folders by name for the @ list. It is not a tool.

## Watch out

- Call `find` for each change of the typed text, and interrupt the call for the text before. That stops its ranking.
- An edit is refused when the file changed since the model read it, also when the model changed it itself.
