import { deviceDb, importInPage, launchWindow } from "./window.ts";

launchWindow({ importBundle: importInPage, store: deviceDb() });
