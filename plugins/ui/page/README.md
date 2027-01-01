# @usepico/ui-page

The front end that pico's apps share. It connects to pico, loads each plugin's page, keeps sessions and drafts on the device, and shows Features. An app adds a shell, which lays out the tabs and says where pico is.

A shell starts from the pico home, and gives the front end its key prefix:

```ts
const launch = launchOf(homeFrom(["--home", "/tmp/demo"], {}, "darwin"));
console.log(launch);
console.log(homeKeys(launch));
```

```
{ _tag: "Home", serverDir: "/tmp/demo/data/@usepico/server" }
/tmp/demo/data/@usepico/server/
```

Then it provides `FrontEnd({ source, keyPrefix, plugins, requests, tabs })`.

## How it behaves

- While pico is not connected, the front end asks the source for pico's place again each second.
- It runs the plugins pico lists as on. Without pico it runs the ones the device knows from last time.
- It keeps each pico's sessions, drafts and plugin copies in a SQLite database on the device, under the shell's key prefix.
- A plugin reaches none of this except through `@usepico/ui/client`.

## Watch out

- A prefix must stay with its pico, and no other prefix may start with it: [What a shell provides](docs/what-a-shell-provides.md).
- A shell publishes its tabs to `shownTabs`, or `pico/workspaces-ui` discards a blank draft whose tab it cannot see.
- A shell that can wait before it closes waits for `DraftStore.written`.
- Use one page per origin. Only one page can have the device database open.
- Relay credentials stay out of the device database: [Connect through a relay](docs/relay.md).
- Where the data comes from and what deletes it: [What the device keeps](docs/what-the-device-keeps.md).
