# Demos

The paper in these recordings is `docs/demo-paper`, and a script drives the
editor and draws the pointer. [Development](development.md#screenshots-and-demos)
says how to record them again. The [guide](guide.md) describes each feature.

## Writing

### Type into the paper, make a phrase bold, save

The edit lands in the `.tex` file, with `\textbf{…}`, and the PDF rebuilds.

![Type into the paper, make a phrase bold, save](demos/typing-and-saving.gif)

### Undo and redo

![Undo and redo](demos/undo-redo.gif)

### Headings, statements and formulas by typing

`## ` at the start of a line makes a subsection, and `Lemma (Short blocks). ` a lemma with a title.

![Headings, statements and formulas by typing](demos/writing-by-typing.gif)

### A formula in a sentence

`$` opens it and `$` or `Enter` ends it. `Ctrl+M` does the same, and makes a formula of a selection.

![A formula in a sentence](demos/inline-maths.gif)

### Displayed equation with `Ctrl+Shift+M`, applied and saved with `Ctrl+S`

![Displayed equation with Ctrl+Shift+M, applied and saved with Ctrl+S](demos/displayed-equation.gif)

### Go to a macro's definition, and back

`Ctrl`+click a command in a formula or in the LaTeX view. `Alt+←` comes back to the formula.

![Go to a macro's definition, and back](demos/definition.gif)

### Cite by searching the bibliography

![Cite by searching the bibliography](demos/citation.gif)

### Refer by searching the labels

![Refer by searching the labels](demos/reference.gif)

### Several cursors with `Ctrl+>`

Each press marks the next occurrence of the word. One `Ctrl+Z` takes the edit back everywhere.

![Several cursors with Ctrl+>](demos/multiple-cursors.gif)

### Find and replace

![Find and replace](demos/find-and-replace.gif)

### New section with `Ctrl+Alt+1`

![New section with Ctrl+Alt+1](demos/section-heading.gif)

### The LaTeX view, at the same place

`Ctrl+Alt+E` opens it at the cursor, and `Esc` goes back.

![The LaTeX view, at the same place](demos/source-editing.gif)

## Games and tables

### Edit a game line by line

Click a line and type. `if $c > q$` becomes a block with its end. The picture that LaTeX makes comes with the build after a save.

![Edit a game line by line](demos/game-editor-editing.gif)

### Edit a table cell by cell

Click a cell and type. `Tab` from the last one adds a row.

![Edit a table cell by cell](demos/table-cells.gif)

## Getting around

### Follow a reference or a citation, and go back

`Ctrl`+click, then `Alt+←`.

![Follow a reference or a citation, and go back](demos/reference-jump.gif)

### The contents sidebar

`Alt+O` lists the headings and the results, filtered as you type.

![The contents sidebar](demos/contents-sidebar.gif)

### Colours, text size and columns

They are in **Settings…**, under **Look**.

![Colours, text size and columns](demos/look.gif)

## Reviewing

### Comment on a word

`Ctrl+Alt+Shift+C`, the comment, `Ctrl+Enter`. Your co-authors get it with the next commit.

![Comment on a word](demos/comment.gif)

### What changed since the last save

![What changed since the last save](demos/diff.gif)

### The file changes on disk while you edit

The editor shows the changed places, yours and those on disk; **Merge** keeps
both, and nothing is written until you save.

![The file changes on disk while you edit](demos/outside-change.gif)

## Converting

### To anonymous LNCS, built and opened

![To anonymous LNCS, built and opened](demos/venue-conversion.gif)
