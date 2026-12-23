const manifest = "package.json";

// A package's directory with its trailing separator, cut from the path its package.json resolves to,
// so it holds whichever separator the platform uses.
const packageDir = (name: string, from: string) =>
  Bun.resolveSync(`${name}/${manifest}`, from).slice(0, -manifest.length);

// pi-natives looks for its addon in native/ beside the directory of the module that loads it, which
// is dist/ in the bundle, and the platform's addon comes from pi-natives' own package for it.
export const files = ({ platform, arch }: { readonly platform: string; readonly arch: string }) => {
  const tag = `${platform}-${arch}`;
  const utils = packageDir("@oh-my-pi/pi-utils", import.meta.dirname);
  const natives = packageDir("@oh-my-pi/pi-natives", utils);
  const leaf = packageDir(`@oh-my-pi/pi-natives-${tag}`, natives);
  const addon = `pi_natives.${tag}.node`;
  return { [`native/${addon}`]: `${leaf}${addon}` };
};
