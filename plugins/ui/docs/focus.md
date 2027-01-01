# Where the focus goes

A component declares where the focus belongs with two attributes. The page moves the focus; a component never reads `document.activeElement` to decide.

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

In the desktop window, opening a tab (when the person is not typing in a field) or showing one by a shortcut, a reveal or `focus: true` sets one intent: the tab's content. While the intent is set, the window moves the focus to the home whenever the tab's content changes or becomes visible, so a home that appears later, or a tab that dockview shows a frame later, still gets it. A shortcut that shows a tab with no home yet puts the focus on the tab's title meanwhile.

The person ends the intent by pressing in the window, by moving the focus anywhere else, or by typing in the home. The page cannot see a press inside an HTML frame, so a focus that a script moves into a frame ends the intent and every claim like a click into it. Keys typed before the focus has landed in the home do not end it. The phone app sets no intent: opening a page takes no focus.

A command that opens a tab claims the intent when it starts, before its answer and its tab exist, and its open request carries the claim. A claim is the time the command started. The tab takes the focus only if the person has not pressed, used Tab or moved into an HTML frame since then, so only the person ends a claim: a click, a Tab or a move into a frame ends every claim under way, so the tab then opens without the focus. Typed keys do not, and neither does a search box or menu that closes and gives the focus back while the command runs. With two commands under way, each tab takes the focus when its answer comes, in whichever order; a command that fails or opens nothing leaves no trace. A `Layout.open` from a component carries no claim and behaves as an open does after a click. The phone app makes no claim.

An intent whose tab has no home ends at the first change of the tab after 10 s, unless the focus is inside the tab by then.

## Rule 2: a focused element went away

When the element with the focus is removed, disabled or hidden (`display: none` or `visibility: hidden`), so that the focus falls to the page, the window or the phone app moves it to the heir of the tab that element was in. If the tab has no heir yet, the window waits for one, and stops when the person moves the focus or presses.

On the phone a tap does not focus a button, so a control marked `data-focus-handover` counts as the element the person used: when it goes away with the focus on the page, the heir takes the focus. Rule 2 runs in the microtask of the change that removed the element, because iOS opens the keyboard only for a focus inside the tap's own microtasks; rule 1 runs one task later.

The window looks at an element that still has the focus only when it loses it: a field that stays focused while the page changes around it costs nothing. An element that is hidden or disabled while focused is handed over when the browser blurs it, at the next rendering update.

An element that lost the focus while still shown and enabled, such as a click on empty space, went nowhere: nothing moves. Neither does a focus in a tab or Space that the person switched away from: a Space that is not shown keeps its boxes but is `visibility: hidden` and `inert`, and the window acts on none of its tabs. A part of a tab that becomes `inert` while its own menu or form returns the focus is left to that menu or form.

## What it means for a component

| Situation                                            | Declare                                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| a field the person should type in when the tab opens | `data-autofocus` on it                                               |
| a card that replaces the field the person typed in   | `data-focus-heir` on its heading                                     |
| a card that goes away                                | nothing: the heir of the tab takes over when the focus was inside it |
| a move whose target you know, such as Next           | call `focus()` on the target yourself                                |

A menu, popover or dialog returns the focus to its opener itself; the rules ignore that.
