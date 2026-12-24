export const simctl = async (...args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["xcrun", "simctl", ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`simctl ${args[0]} exited with code ${code}: ${stderr.trim()}`);
  return stdout.trim();
};
