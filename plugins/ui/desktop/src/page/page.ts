import { deviceDb } from "@usepico/ui-page/browser";
import { importBeside } from "@usepico/ui-page/front-end";
import { launchWindow } from "./window.ts";

void document.fonts.load('1em "Geist Mono"');
launchWindow({ importEntry: importBeside, store: deviceDb });
