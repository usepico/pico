import * as Local from "./local.ts";
import { relayContract } from "../test/relay-contract.ts";

relayContract("the relay in Bun", Local.serve());
