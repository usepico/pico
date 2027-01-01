# Run it

```sh
bun run mobile -- [--home <dir>] [--simulator <udid>]
```

- It finds the pico home the way the `usepico` command does.
- It runs the app in the simulator with that UDID. Without one, it uses a simulator it made for itself, named `usepico`. One simulator takes one `bun run mobile` at a time.
- It opens the simulator's window too, unless `--background` is given. It prints a line when the selected Xcode has no app for it.
- While it runs, `bun run mobile` keeps the home file in the app's data container, and leaves the list of hosts as it was.
- `ios/` is what `cap add ios` generated, with the changes in its git history. Signing settings stay out of it.
