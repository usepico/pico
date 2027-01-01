# Drafts

A draft is what the user typed, attached or sent from a session's message field, and what pico does not know the session to hold yet. `Drafts` keeps one per session on this device, and pico/server keeps none.

## Start a session from a draft

A session that only this device knows has a draft with a `start`: the workspace and model pico makes the session with at the first send.

```ts
Effect.gen(function* () {
  const drafts = yield* Drafts;
  yield* drafts.begin(session, workspaceId); // session is a ULID you choose; the model is the one last chosen here
});
```

- A draft with a start stays until `discard`, also while it is blank. `pico/workspaces-ui` discards a blank one that no tab shows, if a tab showed it in this window or it existed when the window started. A blank draft it made just now, whose tab was never shown, stays.
- `pico/composer-ui` makes the session at the first send and sets the start to null. A plugin that has pico make a session of a draft does the same.
- `draftTitle` gives the title pico will give the session of a draft, from its first message or else from its field.

## What happens to a message

A message the user sent is in `messages` until pico has it.

- A message that leaves its draft while it is `Sending` is one pico has. Its text or images go on naming the session until pico does.
- A message that leaves for another reason may be `Failed` first, but a reader cannot rely on seeing it: `Drafts` gives a reader only the newest drafts, and an `Interrupted` message can be discarded without becoming `Failed`. `Interrupted` is what `Sending` becomes once the window that sent it is gone: pico may or may not have recorded it.

## Edit an earlier message

- A draft's `edit` names the earlier message that the field holds (`input`) and keeps what the field held before it (`before`). A message sent from the edit names it in `replaces`.
- A `DraftImage` with `sent` is an image the session already has. The device keeps no bytes for it.

## When a draft goes

- A draft without a start goes once a change empties it, or pico says its session is gone.
- A draft with a start goes at `discard`. `discard` answers whether `restore` can bring the draft back, images included, until the window reloads. It takes away nothing while a message of the draft is `Sending`.

## List drafts

`Drafts.all` lists each draft that holds something or has a start, a blank draft with a start included. The session list of `pico/workspaces-ui` draws a row only for a draft that has a start and is not blank. The row stays, marked as sending, until pico lists the session.

A `Query` built over `Drafts` must leave `persist` off. Otherwise its answer, which holds the text, stays on the device after its draft is gone.

## When pico refuses the id

pico never makes a session of an id it deleted: `pico/loop/create` answers `Deleted` and `pico/workspaces/open` answers `SessionDeleted`. A plugin that has pico make a session of a draft then moves the draft to a new id:

```ts
Effect.gen(function* () {
  const drafts = yield* Drafts;
  const now = yield* drafts.move(oldId, newId); // go on with the id it answers
  return now;
});
```

- `move` gives the whole draft its new id, images included, in one write. It answers the id the draft has after it: `newId`, or the id an earlier move gave, so that each message moves once. It answers the old id and moves nothing when the device cannot store the move.
- Until the draft is gone, `of` and `update` answer for the old id too. Every other operation does as well.
- A draft's `earlier` lists every id it had. A plugin that keys state by session finds the draft of a session with `headOf`.
- `Drafts.moves` tells each move in order while the window runs, and loses none for a reader that is busy. When the window starts, it tells each draft's old ids once, each with the id the draft has now, not the steps in between and not in any order across drafts.
- The desktop window and the phone app point each tab of an old id at the draft's new id.

`atHead` wraps an implementation of `Drafts` so that each operation gets the id its draft has now.
