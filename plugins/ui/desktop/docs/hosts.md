# Hosts

The window keeps a list of hosts, the picos it can show, and shows one at a time. Only a home of this computer can be a host so far.

## hosts.json

The list is `hosts.json` in Electron's user data folder:

```json
{
  "current": "persist:home-5561163b34e03e052f99e2d00dd5b377",
  "hosts": [
    {
      "key": "persist:home-5561163b34e03e052f99e2d00dd5b377",
      "hostId": "2724f2a084b4f89fb84d7ea38facd0b1e7c9a636edf593c0e7e4c675ef0be61a",
      "name": "Harbor MacBook Pro/pico-dev",
      "routes": [{ "_tag": "Local", "home": "/Users/ada/.pico-dev" }]
    }
  ]
}
```

- `key` names the host's session partition, so that what its page stores stays when its id becomes known. For a home of this computer it is the partition name of the home.
- `hostId` is null until the app's own page has asked the host's pico who it is, once for each start. A home that answers another id than the saved one was deleted and installed again, and the new id is saved.
- `name` is what pico/devices calls the host, fixed when the host is added: the computer's name, and `/<folder>` for a home other than `~/.pico-next`. A later host with the same name becomes "Harbor 2".
- The file is decoded whole. One that does not decode, names a key twice or has a `current` that is not in the list is damaged: the app shows the home it was started for, says so with the path, and writes nothing until the person fixes or deletes the file.
- It is written to a temporary file beside it and renamed over it, after checking that it may be written, and through a symlink to its target. A save that fails does not stop a switch: the name shows a warning and the menu says why, until a save works.

## Which host shows

- The first start, with no file: the app's home (`PICO_HOME`, else `~/.pico-next`) is added if `state/launch.json` of the home names a current version, the rule of `packages/launcher/src/launcher.rs`. With no pico there, no file is written and the window shows the page that waits for one. A later start asks again.
- `--home X`: X is added at the end if it is not in the list, and shown. `PICO_HOME` alone does not add anything once the file exists.
- No argument: the host shown last.
- A second start of the app while one runs hands the absolute home it resolved to the first, which shows it. The first comes to the front unless the second start had `--background`. A second start with no `--home` only brings the window to the front.
- The app starting again for new window code opens on the host that was shown, whatever `--home` says.
- On a Mac, `open pico.app --args --home X` while the app runs passes nothing to it. Start the executable inside the app, or use `open -n`.
- The command that `install.sh` and the Windows installer print starts the app with `--home`, so each such start shows that host.

## What a host's page gets

A host's page never learns that other hosts exist. It gets the bridge of its own home and one more thing, the room.

- **Room.** The app's own page draws the name at the start of the strip, over the host's page. The host's preload script asks the main process for the room's width before the first painted frame and sets `--pico-room-start` and `--pico-room-end` on the root, in CSS pixels. The page adds them to the padding of its strip. A page that leaves room says so with `<meta name="pico-room" content="start end">`. One that does not shows below a strip of the app's own, 44 px high.
- **Colors.** The strip is one row in the host's theme. The preload script reads the colors of nine theme tokens from the page, paints each on a canvas, and sends three whole numbers for each. The main process accepts nothing else, so CSS text cannot pass, and the app's own page follows a change of theme and of light and dark.

## The app's own page

It is a page of its own, whose script is part of `main.js`, in a partition that no host shares. Its policy lets only that script run and connect to a loopback WebSocket, which it uses to ask a host's pico for its id. Its preload script, `layer-preload.cjs`, exposes one small bridge, and the main process checks the sender of every call.

- Closed, its view covers only the name, so that the page's buttons and drag areas beside it work. Open, it covers the window. Its zoom is the shown page's, so that the strip stays one row.
- The menu opens by a press, by Control+0 or Alt+0, and by Down on the name. It starts on the current row, moves with the arrow keys, Home and End, and closes with Escape or a press elsewhere, giving the focus back to the page.
- The name is cut in the computer's part, never in the folder, and gives way in a window narrower than 820 px before it covers the next button.

## Things that are not the app's to solve

On a Mac, Mission Control may own Control+1 to 9 when the person turned that on.
