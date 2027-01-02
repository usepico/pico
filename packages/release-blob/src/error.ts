export class ReleaseBlobError extends Error {
  readonly file: string;

  constructor(file: string, problem: string) {
    super(`${file}: ${problem}`);
    this.name = "ReleaseBlobError";
    this.file = file;
  }
}
