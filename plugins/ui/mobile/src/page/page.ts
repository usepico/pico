import * as Schema from "effect/Schema";
import { PageContent } from "@usepico/page-build/page";
import { deviceDb } from "@usepico/ui-page/browser";
import { importBeside } from "@usepico/ui-page/front-end";
import { elementById, launchPhone } from "./phone.ts";
import { nativeShell } from "./shell.ts";

launchPhone({
  shell: nativeShell,
  content: Schema.decodeSync(PageContent)(elementById("content").textContent),
  importEntry: importBeside,
  store: deviceDb,
});
