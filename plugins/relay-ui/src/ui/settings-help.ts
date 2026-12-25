import type * as Html from "effect/ui/html/Html";
import styles from "./phones.module.css";

const settings = `[plugins."@usepico/relay"]
enabled = true
url = "wss://relay.example"`;

export const settingsHelp = <Msg>(h: Html.H<Msg>) => [
  h.p.children(
    "In user/pico.toml in pico's home, this table must hold these lines, with your relay's address as url:",
  ),
  h.pre.class(styles.settings).children(settings),
  h.p.children("Then restart pico."),
];
