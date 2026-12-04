import { hangStarted } from "../../../../hang.ts";

hangStarted.resolve();
await new Promise<never>(() => {});
