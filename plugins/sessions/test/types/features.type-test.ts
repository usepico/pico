// Compiled by `bun run typecheck` and never run.
import { SessionChat, SessionTree } from "@usepico/sessions/features";
import { SessionId } from "@usepico/transcript/api";
import { Layout } from "@usepico/ui/client";

export const opensChat = Layout.open(
  SessionChat,
  { session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1") },
  { where: "beside" },
);
// @ts-expect-error a chat without the session it shows
export const noSession = Layout.open(SessionChat, {});
// @ts-expect-error a session that is a plain string, not a SessionId
export const plainSession = Layout.open(SessionChat, { session: "01KDVDNA006WS0A7AS7VS1T4T1" });
export const opensTree = Layout.open(SessionTree, {});
