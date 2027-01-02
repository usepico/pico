# @usepico/composer-ui

Shows the box where you write a message: text, images, the model picker and Send.

![The composer with its four parts numbered](docs/parts.png)

| Part            | What it is                                                                                                   | Change it with                         |
| --------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| 1 Panel         | a card above the field, such as the line that [`ask`](../ask/README.md) leaves when its questions are closed | the hook `panels` and a `PanelView`    |
| 2 Popup         | a list that opens while you type, such as after `@`                                                          | the hook `popups` and a `PopupHandler` |
| 3 Message field | the text you write, with its chips and images                                                                | replace the Feature `Composer`         |
| 4 Bottom row    | attach, model picker, send                                                                                   | the hook `row` and an `ItemView`       |

## How it behaves

- The field at the bottom holds the draft of its session. An edit in a message row holds its own text, and a refused image is shown under the field that refused it.
- Send turns into Stop while a run is open and the field is empty.
- A message that could not be sent stays until you retry it or discard it.
- A new chat becomes a session at its first send.
- An edit from [`rewind-ui`](../rewind-ui/README.md) is a second composer in the message's row. The field at the bottom folds while it is open.

## Watch out

- Find the field with `[data-message-field]`. It is not a `textarea`: it has no `value` or `setSelectionRange`, and its caret comes from `getSelection()`.
- Replacing the whole `Composer` means taking over sending, Stop and the workspace question. Read [Replace the composer](docs/replace-the-composer.md) first.
- Rules for code that shows the composer, and for chips, are in [Extend the composer](docs/extend-the-composer.md).
- A panel that takes the field's place, such as the card of [`ask`](../ask/README.md), must follow the description of the hook `panels` in [src/api.ts](src/api.ts). `Gives` moves no focus.
