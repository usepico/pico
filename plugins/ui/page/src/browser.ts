import { DeviceDb } from "./service/device-db.ts";

// The device database of the page's origin, in the worker that the build puts beside page.js.
export const deviceDb = DeviceDb(new URL("worker.js", import.meta.url).href);
