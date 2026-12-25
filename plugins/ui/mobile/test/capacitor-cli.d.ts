// The CLI ships no types for the module that decides whether it reports a run.
declare module "@capacitor/cli/dist/telemetry" {
  const telemetry: {
    readonly isTelemetryEnabled: (
      env: Readonly<Record<string, string>>,
      sysconfig: { readonly machine: string; readonly telemetry?: boolean },
      run: { readonly report: boolean; readonly agentId?: string },
    ) => boolean;
  };
  export default telemetry;
}
