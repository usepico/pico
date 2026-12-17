import { describe, expect, it } from "vitest";
import { readLink } from "@usepico/mobile/app";

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

describe("readLink", () => {
  it("reads the endpoint a connect link names, percent-encoded or not", () => {
    expect(readLink(`pico-next://connect?port=56074&token=${token}`)).toStrictEqual({
      _tag: "Connect",
      endpoint: { port: 56074, token },
    });
    expect(readLink(`pico-next://connect?token=${token}&port=%35%36`)).toStrictEqual({
      _tag: "Connect",
      endpoint: { port: 56, token },
    });
  });

  it.each([
    ["another scheme", `pico://connect?port=1&token=${token}`],
    ["another host", `pico-next://pair?port=1&token=${token}`],
    ["no query", "pico-next://connect"],
  ])("refuses a link with %s", (_, url) => {
    expect(readLink(url)).toStrictEqual({
      _tag: "Refused",
      problem: "it is not a link of the form pico-next://connect?port=<port>&token=<token>",
    });
  });

  it.each([
    ["no port", `pico-next://connect?token=${token}`, "port: missing key"],
    [
      "a port that is no number",
      `pico-next://connect?port=abc&token=${token}`,
      "port: expected a finite number",
    ],
    [
      "a port out of range",
      `pico-next://connect?port=70000&token=${token}`,
      "port: expected a value between 1 and 65535",
    ],
    [
      "a fractional port",
      `pico-next://connect?port=1.5&token=${token}`,
      "port: expected an integer",
    ],
    [
      "a short token",
      "pico-next://connect?port=1&token=abc",
      "token: expected the 43 base64url characters of a token",
    ],
    [
      "the port twice",
      `pico-next://connect?port=1&port=2&token=${token}`,
      "it names port more than once",
    ],
    [
      "a broken percent-encoding",
      `pico-next://connect?port=%E0%A4%A&token=${token}`,
      "its port is not percent-encoded correctly",
    ],
  ])("refuses a connect link with %s, saying why", (_, url, problem) => {
    expect(readLink(url)).toStrictEqual({ _tag: "Refused", problem });
  });
});
