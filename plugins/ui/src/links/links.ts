import * as Schema from "effect/Schema";
import { bind, define, type Ran } from "../hook.ts";

const Target = Schema.Struct({
  feature: Schema.String,
  props: Schema.Json,
  at: Schema.optionalKey(Schema.Json),
});

const Link = Schema.Struct({
  href: Schema.String,
  base: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Target),
});
type Link = typeof Link.Type;

const breaksRules = ({ plugin, input, output }: Ran<Link>): string | undefined => {
  if (output.href !== input.href || output.base !== input.base)
    return "changed the href or the base";
  if (JSON.stringify(output.target) === JSON.stringify(input.target)) return undefined;
  if (input.target !== null) return "changed a target another handler had set";
  return output.target?.feature.startsWith(`${plugin}/`) === true
    ? undefined
    : `set the target ${output.target?.feature}, which is outside ${plugin}/`;
};

export const Links = bind(
  "pico/ui",
  "links",
  define({
    description:
      "Who opens a link in a text that a plugin shows, such as a link in a reply that points at a file, or a mention chip in a message that is sent. A plugin that shows a text with links runs it for each link that does not open in the system's browser or mail app, and the window runs it for the chip of each mention in a message already sent, and makes the link clickable when it comes back with a target. The value is { href, base, target }: href is the link's destination as the text gives it, base is the absolute folder the text's relative paths are read from, or null when the text has none, which is always the case for a mention, and target is { feature, props, at? } for the Feature that opens the link, or null while no plugin claims the link. A handler sets at, a JSON value, for a place inside the tab that the link names; a click hands it to the tab's component through Arrivals, as Layout.open's at does, and the tab has no at once it is reloaded. The value starts with target null. The href of a mention is `mention:<type>?id=<encoded id>`, as the marker of pico/mentions holds it: read it with readMention of @usepico/mentions/api, which gives { type, id } with the id decoded, or undefined for any other href. A chip that no handler claims stays gray and does nothing; a claimed one opens the target with reveal, which shows the tab that holds the same Feature and props, else opens a new one. A handler claims a link by setting target while it is null, to a Feature named under its own plugin name with the props that Layout.open gives it, such as { feature: \"acme/notes-ui/note-page\", props: { id: 42 } } for acme/notes-ui; handlers run by stage and then by plugin name, so the first to claim a link keeps it, and a handler that must win over a general one claims in an earlier stage. A handler changes nothing else: one that changes href or base, replaces a target that is set, names a Feature outside its own plugin, throws or returns a value the schema rejects is skipped with a warning. A handler is pure: it reads no file and asks no daemon.",
    value: Link,
    onFailure: "skip",
    check: breaksRules,
  }),
);
