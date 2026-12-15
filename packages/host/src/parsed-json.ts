import * as Result from "effect/Result";

export const parsedJson = (text: string): Result.Result<unknown, string> => {
  try {
    return Result.succeed(JSON.parse(text));
  } catch (error) {
    return Result.fail(error instanceof Error ? error.message : String(error));
  }
};
