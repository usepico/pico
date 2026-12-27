import { deviceDb } from "@usepico/ui-page/browser";
import { importBeside } from "@usepico/ui-page/front-end";
import { launchWindow } from "./window.ts";

launchWindow({ importEntry: importBeside, store: deviceDb });
