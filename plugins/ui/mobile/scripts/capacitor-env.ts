// Without it the Capacitor CLI reports each command it runs to its makers, when an agent runs it even before
// anyone has seen its notice.
export const capacitorEnv = { CAP_TELEMETRY_DISABLED: "1" };
