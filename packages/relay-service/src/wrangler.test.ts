import { relayContract } from "../test/relay-contract.ts";
import { serveInWrangler } from "../test/wrangler.ts";

relayContract("the relay in workerd, under wrangler dev", serveInWrangler);
