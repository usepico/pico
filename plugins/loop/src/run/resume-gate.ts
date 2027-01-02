import * as PubSub from "effect/PubSub";
import type { SessionId } from "@usepico/transcript/api";

export const resumeGate = (changes: PubSub.PubSub<void>) => {
  let decided = false;
  let resume = false;
  const awake = new Set<SessionId>();
  const allows = (session: SessionId) => resume || awake.has(session);
  return {
    decide: (answer: boolean) => {
      decided = true;
      resume = answer;
      PubSub.publishUnsafe(changes, undefined);
    },
    allows,
    holds: (session: SessionId) => decided && !allows(session),
    wake: (session: SessionId) => {
      if (resume) return false;
      awake.add(session);
      PubSub.publishUnsafe(changes, undefined);
      return true;
    },
  };
};

export type ResumeGate = ReturnType<typeof resumeGate>;
