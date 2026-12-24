import { expect, it } from "vitest";
import telemetry from "@capacitor/cli/dist/telemetry";
import { capacitorEnv } from "@usepico/ui-mobile/capacitor-env";

// How the Capacitor CLI sees a run by an agent, and a user who has turned its reports on.
const byAgent = { report: true, agentId: "unknown" };
const turnedOn = { machine: "m", telemetry: true };

it("runs the Capacitor CLI so that it reports nothing, also for a user who turned its reports on", () => {
  const reports = (env: Record<string, string>) => [
    telemetry.isTelemetryEnabled(env, { machine: "m" }, byAgent),
    telemetry.isTelemetryEnabled(env, turnedOn, byAgent),
  ];
  expect([reports({}), reports(capacitorEnv)]).toStrictEqual([
    [true, true],
    [false, false],
  ]);
});
