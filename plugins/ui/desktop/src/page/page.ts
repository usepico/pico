import { deviceDb } from "@usepico/ui-page/browser";
import { importBeside } from "./service/plugin-source.ts";
import { launchWindow } from "./window.ts";

launchWindow({ importEntry: importBeside, store: deviceDb });
