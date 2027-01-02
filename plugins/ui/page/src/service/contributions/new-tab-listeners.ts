import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { NewTab, type NewTabRequest } from "@usepico/ui/client";
import type { Plugin } from "../plugins.ts";
import { idsIn } from "./loaded.ts";

// What one root of the window gives its components as NewTabRequests.
export interface RootRequests {
  readonly listen: (id: string) => Stream.Stream<NewTabRequest>;
  // Whether a request was given to a stream of the root that has not come back for the next one.
  readonly busy: () => boolean;
  // Ends once no stream of the root is busy.
  readonly whenIdle: Effect.Effect<void>;
  // From now on a request for an id the root listened to waits for the listener of the next root.
  readonly retire: () => void;
}

// What a root gets where no window listens for requests.
export const noRequests: RootRequests = {
  listen: () => Stream.never,
  busy: () => false,
  whenIdle: Effect.void,
  retire: () => {},
};

export class NewTabListeners extends Context.Service<
  NewTabListeners,
  {
    readonly send: (id: string, request: NewTabRequest, fallback: () => void) => boolean;
    readonly root: () => RootRequests;
  }
>()("pico/ui-page/NewTabListeners") {}

// How long a request parked for a retired root waits for a listener, before it runs its fallback.
const parkedFor = "1 second";

// One request as one send gave it to the roots. `roots` counts the roots that hold it unread.
interface Ticket {
  readonly request: NewTabRequest;
  readonly fallback: () => void;
  roots: number;
}

interface Listener {
  readonly queue: Queue.Queue<Ticket>;
  waiting: boolean;
}

interface Root extends RootRequests {
  readonly deliver: (id: string, ticket: Ticket) => boolean;
}

// `fork` runs the timers of parked requests, which end with whatever owns it.
export const makeNewTabListeners = (
  fork: (effect: Effect.Effect<void>) => void = Effect.runFork,
) => {
  const roots = new Set<Root>();
  // The ids a root gave up and no listener has taken since, each held by the token of its latest retirement.
  const vacant = new Map<string, object>();
  const parked = new Map<Ticket, string>();

  const park = (id: string, ticket: Ticket) => {
    parked.set(ticket, id);
    fork(
      Effect.andThen(
        Effect.sleep(parkedFor),
        Effect.sync(() => {
          if (parked.delete(ticket)) ticket.fallback();
        }),
      ),
    );
  };

  const root = (): Root => {
    const listening = new Map<string, Set<Listener>>();
    const waiters = new Set<() => void>();
    const busy = () =>
      [...listening.values()].some((set) =>
        [...set].some((each) => !each.waiting || Queue.sizeUnsafe(each.queue) > 0),
      );
    const settled = () => {
      if (busy()) return;
      for (const resume of waiters) {
        waiters.delete(resume);
        resume();
      }
    };
    const self: Root = {
      deliver: (id, ticket) => {
        const listeners = listening.get(id);
        if (listeners === undefined || listeners.size === 0) return false;
        ticket.roots += 1;
        listeners.forEach((each) => void Queue.offerUnsafe(each.queue, ticket));
        return true;
      },
      busy,
      whenIdle: Effect.callback<void>((resume) => {
        const done = () => resume(Effect.void);
        if (!busy()) return done();
        waiters.add(done);
        return Effect.sync(() => void waiters.delete(done));
      }),
      retire: () => {
        if (!roots.delete(self)) return;
        const token = {};
        const unread = new Map<Ticket, string>();
        for (const [id, set] of listening) {
          if (set.size === 0) continue;
          vacant.set(id, token);
          for (const each of set)
            for (const ticket of Effect.runSync(Queue.clear(each.queue))) unread.set(ticket, id);
        }
        // A request another root also holds runs there; one nobody holds waits for the next root.
        for (const [ticket, id] of unread) {
          ticket.roots -= 1;
          if (ticket.roots === 0) park(id, ticket);
        }
        if (vacant.size === 0) return;
        fork(
          Effect.andThen(
            Effect.sleep(parkedFor),
            Effect.sync(() => {
              for (const [id, each] of vacant) if (each === token) vacant.delete(id);
            }),
          ),
        );
      },
      listen: (id) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const listener: Listener = {
              queue: yield* Queue.unbounded<Ticket>(),
              waiting: false,
            };
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                const listeners = listening.get(id) ?? new Set();
                listeners.add(listener);
                listening.set(id, listeners);
                vacant.delete(id);
                for (const [ticket, each] of parked)
                  if (each === id) {
                    parked.delete(ticket);
                    ticket.roots += 1;
                    Queue.offerUnsafe(listener.queue, ticket);
                  }
              }),
              () =>
                Effect.sync(() => {
                  const listeners = listening.get(id);
                  listeners?.delete(listener);
                  if (listeners?.size === 0) listening.delete(id);
                  settled();
                }),
            );
            return Stream.fromEffectRepeat(
              Effect.gen(function* () {
                listener.waiting = true;
                settled();
                const ticket = yield* Queue.take(listener.queue);
                listener.waiting = false;
                return ticket.request;
              }),
            );
          }),
        ),
    };
    roots.add(self);
    return self;
  };

  return {
    // Answers whether something takes the request. A request for an id whose listener a root gave up
    // waits for the next root's listener, and runs its fallback if none comes.
    send: (id: string, request: NewTabRequest, fallback: () => void) => {
      const ticket: Ticket = { request, fallback, roots: 0 };
      for (const each of roots) each.deliver(id, ticket);
      if (ticket.roots > 0) return true;
      if (!vacant.has(id)) return false;
      park(id, ticket);
      return true;
    },
    root,
    listen: (id: string): Stream.Stream<NewTabRequest> => root().listen(id),
  };
};

export const NewTabListenersLive = Layer.effect(
  NewTabListeners,
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const run = Effect.runForkWith(yield* Effect.context<never>());
    const { send, root } = makeNewTabListeners((effect) => run(Effect.forkIn(effect, scope)));
    return { send, root };
  }),
);

// The value of the NewTab hook over this list of plugins alone, now and after each change of a handler.
export const newTabIn = (plugins: ReadonlyArray<Plugin>) => idsIn(NewTab, plugins);
