# @usepico/tree-ui

Draws a file tree or a nested list in a reply as a tree whose branches open and close.

![A reply with a file tree, the lib branch closed](docs/tree.png)

## How it behaves

- It draws a code fence marked `tree` whose text is the output of the `tree` command, in box-drawing or ASCII characters, or a markdown list nested by indentation.
- A branch at the third level or deeper starts closed. A click opens or closes a branch.
- A fence that is not a tree stays an ordinary code block.

## Watch out

- A list counts only when every line that is not blank is a list item. A task item (`- [ ]`) or any other line leaves the fence a code block.
