# @usepico/instructions

Gives the model your instructions: your own `AGENTS.md` and the `AGENTS.md` files of the project, in every request.

Three files, and the last system part of a session working in `/home/ana/shop/api`:

```
/home/ana/.pico-next/user/AGENTS.md   Reply in Spanish.
/home/ana/shop/AGENTS.md              Run tests with `bun test`.
/home/ana/shop/api/AGENTS.md          Money is in cents.

Follow these files. When they conflict, a later file wins.

<file path="/home/ana/.pico-next/user/AGENTS.md">
Reply in Spanish.
</file>

<file path="/home/ana/shop/AGENTS.md">
Run tests with `bun test`.
</file>

<file path="/home/ana/shop/api/AGENTS.md">
Money is in cents.
</file>
```

## How it behaves

- Your file is `user/AGENTS.md` in pico's home folder, `~/.pico-next` unless `--home` or `PICO_HOME` names another.
- The project files are the `AGENTS.md` of every folder from the git root down to the working directory. Outside a git repository, only the working directory's.
- Files are read for each request, so an edit applies to the next one.
- An empty file is left out. Other names, such as `CLAUDE.md`, are not read.

## Watch out

- The project files may hold 32,000 characters together. Beyond that, the end of the file nearest the git root is cut first, with a note, and a warning goes to the log. Your own file is never cut.
