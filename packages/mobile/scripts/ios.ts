// Builds the Release app, its JavaScript bundled in, and installs it on an iOS simulator. ios/ is
// generated each time. Usage: bun run mobile -- --udid <simulator> [--derived-data <dir>]
const mobile = `${import.meta.dir}/..`;
const option = (name: string) => {
  const at = Bun.argv.indexOf(name);
  return at === -1 ? undefined : Bun.argv[at + 1];
};
const udid = option("--udid");
if (udid === undefined)
  throw new Error("usage: bun run mobile -- --udid <simulator> [--derived-data <dir>]");
const derivedData = option("--derived-data") ?? `${mobile}/ios/build`;

const run = async (command: ReadonlyArray<string>, cwd: string) => {
  const exited = await Bun.spawn([...command], { cwd, stdio: ["inherit", "inherit", "inherit"] })
    .exited;
  if (exited !== 0) throw new Error(`${command.join(" ")} exited with code ${exited}`);
};

await run(["bun", "x", "expo", "prebuild", "--platform", "ios", "--no-install"], mobile);
await run(["pod", "install"], `${mobile}/ios`);
await run(
  [
    "xcodebuild",
    "-workspace",
    "piconext.xcworkspace",
    "-scheme",
    "piconext",
    "-configuration",
    "Release",
    "-sdk",
    "iphonesimulator",
    "-destination",
    `id=${udid}`,
    "-derivedDataPath",
    derivedData,
    "build",
  ],
  `${mobile}/ios`,
);
await run(
  [
    "xcrun",
    "simctl",
    "install",
    udid,
    `${derivedData}/Build/Products/Release-iphonesimulator/piconext.app`,
  ],
  mobile,
);
