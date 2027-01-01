# Where the focus goes

A component declares where the focus belongs with two attributes. The page moves the focus; a component does not need to read `document.activeElement` to decide.

```ts
h.input.attrs({ "aria-label": "Message", "data-autofocus": "" }); // the tab's home
h.h2.attrs({ tabindex: "-1", "data-focus-heir": "" }).children(text); // takes over when what the person used is gone
```

Both lookups run inside one tab's content (the `.pico-tab` element), in document order.

| Name | Lookup                                       | Used for                                     |
| ---- | -------------------------------------------- | -------------------------------------------- |
| home | the first `[data-autofocus]`                 | a tab the person opened or a shortcut showed |
| heir | the first `[data-focus-heir]`, else the home | an element that had the focus and went away  |

An element needs `tabindex="-1"` to take the focus if it is not a control.

## Rule 1: a tab opened or shown

In the desktop window, opening a tab sets one intent: the tab's content. It does so only when the person has acted just now and is not typing in a field. Showing a tab by a shortcut, a reveal or `focus: true` sets the same intent with no such check, except that a tab which already holds the focus keeps it and sets no intent; with `focus: true`, a reveal or Ctrl+Tab the focus still goes to the home if there is one.

While the intent is set, the window moves the focus to the home at each change it sees, so a home that appears later, or a tab that dockview shows a frame later, still gets it. A change is an element added or removed anywhere in the page, a change of `hidden`, `disabled`, `style`, `class`, `inert`, `data-autofocus` or `data-focus-heir`, or a change of the tab's size. A shortcut that shows a tab with no home yet puts the focus on the tab's title meanwhile.

The person ends the intent by pressing in the window, by moving the focus anywhere else, or by any key pressed once the focus is in the tab, a shortcut included. The page cannot see a press inside an HTML frame, so a focus that a script moves into a frame ends the intent and every claim like a click into it. Keys pressed before the focus is in the tab do not end it, except a Tab that moves the focus to another element. The phone app sets no intent: opening a page takes no focus.

A command that opens a tab claims the intent when it starts, before its answer and its tab exist, and its open request carries the claim. A claim is the time the command started. The tab takes the focus only if the person has not pressed, used Tab or moved into an HTML frame since then: a click, a Tab or a move into a frame ends every claim under way, and the tab then opens without the focus. Typed keys do not, and neither does a search box or menu that closes and gives the focus back while the command runs. With two commands under way, each tab takes the focus when its answer comes, in whichever order; a command that fails or opens nothing leaves no trace. A `Layout.open` from a component carries no claim and behaves as an open does after a click. The phone app makes no claim.

An intent waits 10 s for a home that can take the focus. After that, the next such change ends it unless the focus is inside the tab. Once the focus has landed in the home the intent has no limit. When that home is removed and the tab has no other home, a new 10 s starts. If another home is already there, the focus moves to it and there is still no limit.

## Rule 2: a focused element went away

When the element with the focus is removed, disabled or hidden (`display: none` or `visibility: hidden`), so that the focus falls to the page, the window or the phone app moves it to the heir of the tab that element was in. If the tab has no heir yet, the window waits for one, and stops when the person moves the focus or presses. While an intent is set, even one that has landed, the window waits for a home and does not use the heir, so an heir with no home beside it takes over only after the intent has ended.

On the phone a tap does not focus a button, so a control marked `data-focus-handover` counts as the element the person used: when it goes away with the focus on the page, the heir takes the focus. Rule 2 runs in the microtask of the change that removed the element, because iOS opens the keyboard only for a focus inside the tap's own microtasks; rule 1 runs one task after a change of the document, and at once when a tab opens or is shown or its size changes.

The window looks at an element that still has the focus only when it loses it: the window does not check a field that keeps the focus while the page changes around it. An element that is hidden or disabled while focused is handed over when the browser blurs it, at the next rendering update.

An element that lost the focus while still shown and enabled, such as a click on empty space, went nowhere: nothing moves. Neither does a focus in a tab or Space that the person switched away from: a Space that is not shown keeps its boxes but is `visibility: hidden` and `inert`, and the window acts on none of its tabs. A part of a tab that becomes `inert` while its own menu or form returns the focus is left to that menu or form.

## What it means for a component

| Situation                                            | Declare                                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| a field the person should type in when the tab opens | `data-autofocus` on it                                               |
| a card that replaces the field the person typed in   | `data-focus-heir` on its heading                                     |
| a card that goes away                                | nothing: the heir of the tab takes over when the focus was inside it |
| a move whose target you know, such as Next           | call `focus()` on the target yourself                                |

A menu, popover or dialog returns the focus to its opener itself, and rule 2 ignores that. Moving the focus into a menu ends a pending intent.
