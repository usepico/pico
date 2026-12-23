import { picoName, type Published } from "./package-exports.ts";

const testImportRule = `a test imports only the public entries (package.json exports) of what it tests, the .md files under its own package's src/, and the test helpers under its own package's test/, which import the same; package code imports no file under a package's test/`;

export const testFile = /\.test\.tsx?$/u;
export const sourceFile = /\.tsx?$/u;
const textFile = /\.md$/u;
const cssModule = /\.module\.css$/u;

interface Owned {
  readonly root: string;
}

export interface Packages<P extends Owned> {
  readonly publishedBy: (pkg: string) => Published;
  readonly packageNamed: (name: string) => P | undefined;
  readonly packageOfPath: (path: string) => P | undefined;
  readonly resolveRelative: (file: string, specifier: string) => string;
  readonly manifestDir: (path: string) => string | undefined;
}

const inside = (path: string, dir: string): boolean => path.startsWith(dir + "/");

const underTest = (path: string, pkg: Owned | undefined): boolean =>
  pkg !== undefined && inside(path, `${pkg.root}/test`);

const testingDir = (pkg: Owned): string => `${pkg.root}/src/testing`;

export const isTesting = (path: string, pkg: Owned): boolean => inside(path, testingDir(pkg));

export const isHelper = (path: string, pkg: Owned | undefined): boolean =>
  underTest(path, pkg) && (sourceFile.test(path) || cssModule.test(path)) && !testFile.test(path);

export const exportedTestFiles = (
  packages: Pick<Packages<Owned>, "publishedBy">,
  own: Owned,
  file: string,
): ReadonlyArray<{ readonly file: string; readonly message: string }> => {
  const exported: { readonly file: string; readonly message: string }[] = [];
  for (const target of packages.publishedBy(own.root).files)
    if (underTest(target, own))
      exported.push({
        file: target,
        message: `${target} is under ${own.root}/test/, so ${file} leaves it out of exports (${testImportRule})`,
      });
  return exported;
};

export const testImportProblem = <P extends Owned>(
  packages: Packages<P>,
  file: string,
  own: P | undefined,
  specifier: string,
): string | undefined => {
  const name = picoName(specifier);
  if (name !== undefined) {
    const target = packages.packageNamed(name);
    const subpath = `.${specifier.slice(name.length)}`;
    if (target !== undefined && packages.publishedBy(target.root).subpaths.has(subpath))
      return undefined;
    return `it is not an exports entry of ${name} (${testImportRule})`;
  }
  if (!specifier.startsWith(".")) return undefined;
  const resolved = packages.resolveRelative(file, specifier);
  if (inside(file, "scripts")) {
    if (inside(resolved, "scripts") && !testFile.test(resolved)) return undefined;
    return `a test under scripts/ imports only the scripts it tests`;
  }
  if (own !== undefined && packages.publishedBy(own.root).files.has(resolved)) return undefined;
  if (isHelper(resolved, own)) return undefined;
  if (
    own !== undefined &&
    textFile.test(resolved) &&
    inside(resolved, `${own.root}/src`) &&
    packages.manifestDir(resolved) === own.root
  )
    return undefined;
  return `${resolved} is not an exports target of ${own?.root ?? "a package"} (${testImportRule})`;
};

const reachedFiles = <P extends Owned>(
  packages: Packages<P>,
  file: string,
  specifier: string,
): ReadonlyArray<string> => {
  if (specifier.startsWith(".")) return [packages.resolveRelative(file, specifier)];
  const name = picoName(specifier);
  const named = name === undefined ? undefined : packages.packageNamed(name);
  if (name === undefined || named === undefined) return [];
  return packages.publishedBy(named.root).entries.get(`.${specifier.slice(name.length)}`) ?? [];
};

export const packageCodeProblem = <P extends Owned>(
  packages: Packages<P>,
  file: string,
  specifier: string,
): string | undefined => {
  const own = packages.packageOfPath(file);
  const testing = own !== undefined && isTesting(file, own);
  for (const resolved of reachedFiles(packages, file, specifier)) {
    const target = packages.packageOfPath(resolved);
    if (underTest(resolved, target))
      return `${resolved} is under a package's test/ (${testImportRule})`;
    if (target !== undefined && isTesting(resolved, target) && !testing)
      return `${resolved} is under ${testingDir(target)}/, which only test code imports (${testImportRule})`;
  }
  return undefined;
};
