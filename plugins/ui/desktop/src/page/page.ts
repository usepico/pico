import { deviceDb, importInPage } from "@usepico/ui-page/browser";
import { launchWindow } from "./window.ts";

launchWindow({ importBundle: importInPage, store: deviceDb });
