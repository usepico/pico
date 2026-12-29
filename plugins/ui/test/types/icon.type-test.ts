// Compiled by `bun run typecheck` and never run.
import type * as Html from "effect/ui/html/Html";
import { icon } from "@usepico/ui/client";

declare const h: Html.H<never>;

icon(h, "folder");
icon(h, "folder", "mine", undefined);
// acme/db-ui adds this name with a declare module block in plugins/ui/test/fixtures/db-ui.
icon(h, "acme-db-ui-table");

// @ts-expect-error a name that no built-in icon or plugin declares
icon(h, "no-such-name");
// @ts-expect-error a name of the shape of a plugin's that nobody declares
icon(h, "acme-nobody-ui-table");
