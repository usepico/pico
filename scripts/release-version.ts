import { readFileSync } from "node:fs";
import * as DateTime from "effect/DateTime";
import { publishedVersion } from "./release/published.ts";

const tags = readFileSync(0, "utf8")
  .split("\n")
  .map((line) => line.trim());
console.log(publishedVersion(DateTime.nowUnsafe(), tags));
