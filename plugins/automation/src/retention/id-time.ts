import * as Schema from "effect/Schema";
import { Ulid } from "../api.ts";

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const isUlid = Schema.is(Ulid);

// null for the id of a child or of a cron run, which pico/automation/start never takes.
export const timeOf = (id: string) => {
  if (!isUlid(id)) return null;
  let time = 0;
  for (let at = 0; at < 10; at++) time = time * 32 + alphabet.indexOf(id.charAt(at));
  return time;
};
