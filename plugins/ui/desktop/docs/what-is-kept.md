# What the window keeps

| What                                            | Where                                                                                                           | How long                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------- |
| The layout: Spaces, Panels and tabs             | The device database of the home, in a session partition of its own. pico/server never sees it.                  | Until the row is replaced. |
| Window size, position, maximized or full screen | The app's user data, one value for all homes, since a position only means something on this machine's displays. | Until changed.             |
| The order of recently used tabs                 | Memory.                                                                                                         | Until the window closes.   |
| Closed tabs and Spaces                          | Memory, newest first.                                                                                           | Until the window closes.   |

A closed tab that showed a blank draft begins the draft again when it reopens.
