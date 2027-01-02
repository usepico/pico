import { join } from "node:path";
import { load } from "./load.ts";

await load(process, join(import.meta.dirname, "window"));
