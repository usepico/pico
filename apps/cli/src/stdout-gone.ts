import { dlopen, FFIType } from "bun:ffi";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { StdoutClosed } from "./exit-code.ts";

// Values from <sys/poll.h> on macOS and <asm-generic/poll.h> on Linux, which agree on all three.
const POLLRDBAND = 0x80;
const POLLERR = 0x08;
const POLLHUP = 0x10;

// nfds_t is unsigned int on macOS and unsigned long on Linux.
const libcOf = (platform: string) => {
  switch (platform) {
    case "darwin":
      return { path: "libSystem.B.dylib", nfds: FFIType.u32 };
    case "linux":
      return { path: "libc.so.6", nfds: FFIType.u64 };
    default:
      return undefined;
  }
};

const stdoutPoll = (libc: NonNullable<ReturnType<typeof libcOf>>) => {
  const { symbols } = dlopen(libc.path, {
    poll: { args: [FFIType.ptr, libc.nfds, FFIType.i32], returns: FFIType.i32 },
  });
  const pollfd = new Int32Array(2);
  const shorts = new Int16Array(pollfd.buffer);
  return () => {
    pollfd[0] = 1;
    // macOS reports POLLHUP only when events asks for something; coreutils' iopoll.c asks for POLLRDBAND.
    shorts[2] = POLLRDBAND;
    shorts[3] = 0;
    symbols.poll(pollfd, 1, 0);
    return shorts[3] ?? 0;
  };
};

export const stdoutGone: Effect.Effect<never, StdoutClosed> = Effect.suspend(() => {
  const libc = libcOf(process.platform);
  if (libc === undefined) return Effect.never;
  return Effect.try(() => stdoutPoll(libc)).pipe(
    Effect.matchEffect({
      onFailure: () => Effect.never,
      onSuccess: (poll) =>
        Effect.sync(poll).pipe(
          Effect.repeat({
            schedule: Schedule.spaced("100 millis"),
            // macOS answers POLLNVAL for /dev/null, so only POLLERR (Linux) and POLLHUP (macOS) count.
            until: (revents) => (revents & (POLLERR | POLLHUP)) !== 0,
          }),
          Effect.andThen(Effect.fail(new StdoutClosed())),
        ),
    }),
  );
});
