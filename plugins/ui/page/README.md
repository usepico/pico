# @usepico/ui-page

The front end that pico's two apps, the [desktop window](../desktop/README.md) and the [phone app](../mobile/README.md), share. A developer who builds an app around pico adds a shell to it: the code that lays out the tabs and says where pico is.

A shell passes `FrontEnd` five things: `source`, `keyPrefix`, `plugins`, `requests` and `tabs`. This finds the pico home and the key prefix, the start of every key the front end stores data under:

```ts
import { homeFrom, launchOf } from "@usepico/ui-page/home";
import { homeKeys } from "@usepico/ui-page/launch";

const launch = launchOf(homeFrom(["--home", "/tmp/demo"], {}, "darwin"));
console.log(launch);
console.log(homeKeys(launch));
```

```
{
  _tag: "Home",
  serverDir: "/tmp/demo/data/@usepico/server",
}
/tmp/demo/data/@usepico/server/
```

[What a shell provides](docs/what-a-shell-provides.md) explains the other four.

## How it behaves

- The source is the shell's answer to where pico is. While pico is not connected, the front end asks it again each second.
- It runs the plugins pico lists as on. Without pico it runs the ones the device knows from last time.
- It keeps each pico's sessions, drafts and the copies plugins keep in a SQLite database on the device, under the shell's key prefix.
- A plugin reaches none of this except through `@usepico/ui/client`.

## Watch out

- A prefix must stay with its pico, and no other prefix may start with it: [What a shell provides](docs/what-a-shell-provides.md).
- A shell publishes its tabs to `shownTabs`. `pico/workspaces-ui` discards a blank draft that none of them shows, except one made in this window whose tab was never shown.
- A shell that can wait before it closes waits for `DraftStore.written`.
- Use one page per origin, the address the page loads from. Only one page can have the device database open.
- Relay credentials stay out of the device database: [Connect through a relay](docs/relay.md).
- Where the data comes from and what deletes it: [What the device keeps](docs/what-the-device-keeps.md).
