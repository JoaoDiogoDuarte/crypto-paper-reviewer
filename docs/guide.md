# Guide

How to use Crypto Paper Reviewer in detail. Installing and starting it are
in the [README](../README.md); recorded examples are in the [demos](demos.md).

- [Intended workflow](#intended-workflow)
- [Open a paper, or start one](#open-a-paper-or-start-one)
- [Reading the paper](#reading-the-paper)
- [Writing](#writing)
- [Sections, blocks and files](#sections-blocks-and-files)
- [Full and short versions](#full-and-short-versions)
- [Figures, games and tables](#figures-games-and-tables)
- [Saving and reviewing](#saving-and-reviewing)
- [Chat with Claude or Antigravity](#chat-with-claude-or-antigravity)
- [Working with co-authors](#working-with-co-authors)
- [Reviewing a PDF](#reviewing-a-pdf)
- [Before you submit](#before-you-submit)
- [Accessibility](#accessibility)
- [Keys](#keys)
- [Papers from other people](#papers-from-other-people)
- [Settings](#settings)
- [Settings for a paper](#settings-for-a-paper)
- [Reading aloud](#reading-aloud)
- [Converting between venues](#converting-between-venues)
- [Not done yet](#not-done-yet)

## Intended workflow

The editor is for the **reviewing and polishing** stage: the paper exists,
builds, and you want to read it as a reader would and fix what you find,
without hunting for the line in the source. It is not a replacement for your
text editor for writing the preamble or macros from scratch.

1. **Keep the paper in Git** and commit before a session. The editor never
   touches text you did not edit, but Git is your real safety net, and
   [the diff](#diff) can compare with the last commit.
2. **Start the editor** on the paper's folder (`./run ~/papers/my-paper`), or with
   no folder for the [first screen](#open-a-paper-or-start-one). If the paper has not been
   built yet, press **Build the PDF** in the § menu: the page takes its numbers from
   LaTeX's `.aux`, so that they match the PDF.
3. **Read through the paper**, in one or two columns, with the PDF beside it, or
   [read aloud](#listen): listening catches errors your eyes skip. Overfull and
   underfull boxes are marked on the blocks that cause them.
4. **Fix things in place**: typos, wording, a missing citation (`Ctrl+Alt+C`), a
   reference (`Ctrl+Alt+R`), a formula, a game or a table (click it).
5. **Save** (`Ctrl+S`). Only the blocks you changed are written back, to the
   file they came from. If the LaTeX of your edits could be
   [tidied](#tidying-on-save), it asks first. The PDF is built again in the background.
6. **Check what you did** with **Show what changed** (`Ctrl+Alt+V`), then commit in Git
   as usual, or [send it to your co-authors](#sending-to-co-authors). [History](#history) has
   every save if you need to go back.
7. **For a venue**, convert the paper with **Convert to another venue…** in the § menu, and look
   through [Before you submit](#before-you-submit).

You can keep your usual editor open at the same time: when a file changes on
disk the paper reloads, and if you had unsaved edits in that file you choose
what happens: see [Outside changes](#outside-changes). Do not run a second `latexmk` on
the same paper while the editor is building.

## Open a paper, or start one

**The first screen** comes when the program starts without a folder, and with
**Open…** (`Ctrl+O`). It offers:

- **New paper**: a title, a venue, and you write.
- **Open a folder…**: the folder with the `.tex` files of a paper, chosen in the
  desktop's own window (zenity or kdialog on Linux). Without one, you type or
  paste its place. In a folder with
  [several documents](#a-folder-with-several-documents) you choose one.
- **Review a PDF…**: read a submission and [write the report](#reviewing-a-pdf).
- **Recent papers**: a click, or the number `1` to `9`, opens one. The × beside a
  paper, or `Delete` on it, takes it off the list; its files stay.
- **Look at an example paper**: a copy of your own, to try anything in.

**New paper…** (`Ctrl+Alt+Shift+N`) asks for the title and the venue. Type a few
letters of the venue to find it; its class is one of those of
[*Convert*](#converting-between-venues). **Anonymous** makes the version for
double-blind review: one `\ifanon` switch near the top of `main.tex` gives the
anonymous or the named version, with the class options the venue needs. The line
below says which folder is made. **Change…** beside it chooses another place or
name, and what to do about cryptobib: a Git submodule (in a new repository, or in
the one the folder is in), a plain copy, or none. `Enter` makes the paper, with
`main.tex`, `sections/01-introduction.tex`, `sections/02-conclusion.tex` and
`references.bib`, and the cursor waits in the introduction. cryptobib arrives
while you write; a message says when it is there or that it could not be fetched.
Authors, keywords and the abstract are written on the page.

**Help** (§ menu) lists what one does in a paper, with what to type for it. A
question of the program is answered with its buttons; `Esc` always leaves
everything as it was, and the cursor goes back to its place.

### A folder with several documents

A folder may hold a paper and its slides, a letter, or two editions of one
paper. Opened from the first screen or as `./run FOLDER`, it asks which one,
by title, file name and class. The one opened last comes first, else the paper
before slides and letters; `Enter` takes it, the arrows go to the others. A file
name (`./run FOLDER/talk.tex`, or `--main talk.tex`) goes straight there.

The file that is open then stands beside the title, in the header. Press it to
go to another document, a [converted copy](#converting-between-venues) too. The
§ menu has the same choice, and `Alt+X` finds *Go to another document*. A
preamble that several documents read is not offered: it is no document. Where it
chooses the class with an `\if`, the paper is shown with the class that the open
document gets, and **Settings…**, **This paper** says which and in which file.

## Reading the paper

One row stands above the text:

- **§**, the menu: open a paper or start one, paper details, build, submission,
  versions and EasyCrypt, settings, keys, help.
- The title, the file where the folder has several documents, and the section you
  are in.
- **Search or command** (`Alt+X`): type a few words to go to a section, a
  theorem or a label, or to run any command by its name, such as *footnote* or
  *two columns*. Each command shows its key.
  `Esc` closes the search and leaves everything as it was: a formula, a footnote,
  a table cell or a line of a game goes on where the cursor stood. A command that
  cannot act there says why.
- **Continuous**, **Pages** and **PDF**: the text as one long page, on sheets
  close to those of the PDF, or [the PDF beside the text](#the-pdf-beside-the-text).
  `Ctrl+Alt+Shift+L` changes between the first two.
- **Read aloud**, **Review** (comments, what the checks found, build errors),
  **AI chat**, **Structure** and **LaTeX**.
- The first letters of the co-authors, when there are two or more. They show
  the names with [what each did last](#who-is-who), and open
  **Since you last read**, **Comments**, **Look for their changes** and
  **Send to co-authors…**.
- **Save**, which says **Saved** when nothing waits. It writes the `.tex` files
  that you edited and then builds the PDF. Git is not touched: nothing is
  committed or sent.

At the foot of the left column, **1 file edited** lists the files that wait to
be saved and the words that changed in them. Press it, or find *What is not
saved yet* with `Alt+X`.

The left column (`Alt+O`) has four tabs: **Contents**, **Results** (theorems,
lemmas and definitions), **Files** and **History**.

### The page

Everything the main file `\input`s or
`\include`s, in order, with section, theorem, equation and citation
numbers taken from LaTeX's own `.aux`, so they match the PDF. A file read
within a sentence, a formula or a table shows there, in its place; its words
are changed in that file. Page breaks
follow the PDF: from SyncTeX when the build writes it, otherwise (a
`Makefile` build without `-synctex`) by finding each block's text in the
PDF's text. Figures, tables and games are shown as images cut from a
build of their own; natbib, biblatex and hand-written `thebibliography`
reference lists are rendered. `quote` and `quotation` environments are
shown as indented block quotes, and are edited in place like paragraphs.

### Looks

Headings, run-in heads and captions follow the class: small
capitals, centred, in IEEEtran, and bold at the left in llncs, article and
others. The page marks in the margin (`page 4`) say where the text is in
the last PDF; a figure or table may stand on a later page than its mark.

### Layout

**Settings…** in the § menu, under **Look**: light, dark or follow-the-system
colours (`Ctrl+Alt+G`; `Alt+X` and **Dark colours** gives dark at once); one or two columns (`Ctrl+Alt+W`); a colour-blind friendly mode for change and mark
colours (`Ctrl+Alt+K`); tints behind results and definitions; the size of the paper's text
(**A−** / **A+**, or click the percentage for the usual size) and the length of
its lines in one column. The text size, width, columns and what the diff
compares with are kept for each paper, and a paper opened for the first time
starts with the last ones chosen.

### From the keyboard

`F6` goes round the parts of the window: the text, the left column, the PDF,
the right side, a message under the header, and the header. `Shift+F6` goes the
other way. Each part is as you left it, and the cursor returns to its place in
the text. What is not shown is passed over. A panel opened with its keys takes
the keyboard, and `Esc` closes it and goes back to the text; opened with the
mouse, it leaves the cursor where it is.

In a narrow window the panels lie along the bottom, under the lines of the text,
and the left column lies over the text (`Alt+O` shows it). Below 620 px some words of the header go: their keys and
`Alt+X` still work.

### Structure and labels

**Structure** in the header (`Ctrl+Alt+I`) writes in the margin what each part
of the text is in LaTeX: the environment (abstract, itemize, theorem, equation)
with a thin line along its text, its `\label`, the switches of a version
(`\iffull`) and the file where the text goes on. No line of the text moves. A
click on a name puts the cursor at its start, and a click on a label copies it.
In a narrow window the names stand at the right of the text, or the left column
gives way; `Alt+O` shows it over the page.

### Word count

Beside the file name: the words of the text, headings and
captions (an inline formula counts as one word, citations as none); with a
selection, how many of them are selected. Text that this version of the paper
leaves out is not counted; point at the number to see how much there is.
Beside them stands how many pages the PDF had when it was last built.

### Text that is not in the PDF

The part of an `\iffull … \else … \fi`
that this version leaves out is grey, with the tag *not in the PDF* at its
start (point at the tag to read which switch). It is edited as any text.
`Ctrl+Alt+Shift+H` hides it, so that the page reads as the PDF does; see
[Full and short versions](#full-and-short-versions).

### Follow references and go back

`Ctrl`+click (`Cmd`+click) a reference or a
citation to go to Lemma 4, the equation, the figure or the reference
entry. The ← and → buttons at the left of the header bar (or `Alt+←`,
`Alt+→`, or the mouse's back and forward buttons) go back and forward
over every jump: a reference, a box warning, a change of the diff, a find
match, an entry of the left column. The cursor comes back too.

### See what a reference or a symbol stands for

`Alt+.` shows a card under the reference, citation or formula at the cursor.
`Alt+.` again goes there, and `Alt+←` comes back. `Esc`, or going on typing,
closes the card.

- At **Lemma 2** the card has the statement (four lines at most) and where it is
  used: in the proofs of which theorems, and in which sections. Each is a link.
  An equation, a figure, a section and an entry of the references have a card too.
- In the words of a statement it shows where that statement is used.
- At **σ** the card has the sentence that says what σ is, where it stands, and
  how many places use it: the number that [Rename](#rename) would change. If the
  paper gives it two meanings, both are shown, that of this section first. If the
  card says *perhaps defined in*, the sentence only makes it likely ("makes at
  most $q$ queries"). If nothing says it, the card says so.
- For a formula with several symbols, `Tab` goes into the card, and `←` and `→`
  choose the symbol.

The sentences are found by the program, with no AI. The mouse resting on a
reference or a symbol opens the same card; **Settings → Writing → Cards
under the mouse** turns that off.

### Keep the statement in view during its proof

`Alt+H` in a proof holds the statement it proves at the top of the text. It is
there while you are in the proof and the statement itself is out of sight, and in
the next proof it is that of the next statement. It gives way to the line with
the cursor. Of a long statement it shows four lines; `Alt+H` again shows all of
it, and once more lets it go. If a proof does not stand after its statement,
write `\begin{proof}[Proof of \cref{thm:main}]`, so that the editor knows
which one it is.

### Look up a definition

`Ctrl`+click (`Cmd`+click) a command such as
`\Adv` while you edit a formula, or in the LaTeX view, to go to its
`\newcommand` (or `\def`, `\DeclareMathOperator`, …) in the LaTeX view;
`Alt+.` shows what the command at the cursor stands for, and pressed again goes
there. What you had written
in the formula is applied first, and `Alt+←` comes back to it, open as it
was. Over the figure window, the definition is shown in a message instead.

### Build problems

Overfull and underfull boxes from the `.log` are shown as marks in the margin
of the blocks they come from (point at one to read it).

**Build the PDF** in the § menu (`Ctrl+Alt+B`) builds again. **Build from
scratch** in Settings, under **This paper** (`Ctrl+Alt+Shift+B`), first sets the `.aux`,
`.bbl` and other build files aside, in the editor's cache: that mends a damaged
`.aux`. A build that stops on a truncated `.aux` is retried once without it.

### The PDF beside the text

**PDF** in the header, or `Ctrl+Alt+D`, shows the pages that LaTeX made at the
right of the text. The line of the cursor is marked on the page, and its
sentence in the text. A click on a page puts the cursor at that place of the
text; a click on the title, an author, a figure, a table or a line of a game
shows that place, and the line stays marked. With the keyboard in the
pages, `Enter` goes to the text and `Escape` back to the cursor.

The top of the pane says how old the PDF is, that a build is running, or that
the last one failed (the old pages stay). *Not in this PDF yet* means that the
sentence at the cursor is newer than the PDF. The margins are left out, so that
the words are larger; **Whole page** shows them. The arrow opens the PDF in a
tab, to search or print it. **Continuous** or **Pages** closes the pane, and so
does `Ctrl+Alt+D`.

### When the PDF cannot be built

When LaTeX fails, a line under the header says what is wrong, in which file and
on which line, and the block has a red mark in the margin. The line goes when the
PDF is built. Beside it stand:

- **Show**, which goes to the block, or to the line in the LaTeX view when the page
  does not show it, such as a line of the preamble or of a `.bib`;
- **Show the LaTeX**;
- **Fix**, where the repair is a safe one;
- **What to do**, which opens the panel **Build** (`Ctrl+Alt+Shift+X`).

The panel has:

- the error in plain words, and a button that corrects it where that is safe:
  a misspelt command, a package that is not loaded, an `&` or a `#` in the
  text;
- the marks that no longer pair up (`\iffull` and `\fi`, `{` and `}`,
  `\begin` and `\end`, `$`), with a button that puts back the one that went;
- each place changed since the last version that built, the most likely cause
  first. **Go back** puts one of them back as it was, and **Go back to the
  last version that built** puts back all of them and nothing else;
- what LaTeX says in its own words, and the whole log.

Every button shows the change before it makes it, `Ctrl+Z` takes it back, and
nothing is written to the files before you save.

An error in a file that LaTeX or BibTeX writes (`.aux`, `.bbl`, `.out`) is not
yours to correct: the editor sets the file aside and builds once more. If the
error comes back from the bibliography, the message names the entry of the
`.bib`. The editor runs one build of a paper at a time, and waits while another
`latexmk` or `pdflatex` works in the same folder (Linux), since two at once
damage these files. If a build fails and LaTeX names no error, the message ends with
the last lines of what `latexmk` printed, and says in which folder of the editor's
cache the whole output is kept (the last five such builds).

### Listen

Read aloud from the sentence at the cursor (or the start of the
selection), phrase by phrase, with the phrase highlighted and maths read as
words; with nothing selected or clicked it starts at the top of the paper.
While it reads, a player stands under **Read aloud**: the sentence before
and after, pause, stop, slower and faster, and **Voice**, which opens that page
of Settings. At the foot of the window stand the words that are said, with
the section or the theorem they are in; `…` means that more follows, and the
lines move up as they are said.

The page follows the sentence and keeps it in the upper part of the window. It
waits while you type or scroll. When you scroll to another place it stays
there and reads on; **Back to the sentence** at the foot, or any key of the
player, leads back. Alt+X also finds *Read from here* (the cursor, or the last
place clicked), *Read from the start of the section*, *Read from the beginning
of the paper*, *Read faster* and *Read slower*.

**Revising while you listen.** The first letter you type pauses the voice, and
so does any other change, undo included. `Alt+P` goes on from the start of the
sentence you changed, also when it is a few sentences back; after a change
further away it goes on where it was. The foot says which. A save does not
interrupt the voice. Three keys take the sentence being read, and the voice
waits while you write:

- `Alt+T` leaves a hole after it: a `% TODO:` note, which is not in the PDF and
  not read. `Enter` ends the note and the voice goes on. When nothing is read,
  the hole is left at the cursor. A formula you are editing is kept and closed first.
- `Ctrl+Alt+Shift+C` comments on it.
- `Alt+A` adds it to the message to the AI chat.

Words you select while it reads go before the sentence. See *Reading aloud* below for the voices.

## Writing

### Commands

Nothing but the text is needed to write: headings, lists, formulas, citations
and references have [keys](#keys), and `Alt+X` finds each of them by its name.
In an open menu (also those of a block and of a file's name), `↑` and `↓` move
through the entries and `Enter` chooses; the cursor stays in the text.

### Text and paragraphs

Type directly. A paper with nothing in it shows **Start writing here**: click it, or
just type. `Enter` starts a new paragraph, `Backspace` at
the start of one joins it to the previous one, `Delete` at the end of one
takes the next one in; a comment that stands between the two in the `.tex`
file stays there. In a theorem, a proof or a quotation, `Enter` on an
empty last line goes on after it. `Enter` at the start of a heading makes a
paragraph above it. `Backspace` at its start makes it one level higher, and a
section text, and says so; in an empty heading it removes it.
`Alt+Shift+Up` and `Alt+Shift+Down` move the paragraph, list item or block at
the cursor. The arrows go on from one block into the next. An undo puts the
cursor back where it was before the change. Bold, emphasis and italic
have keys. Over several paragraphs or list items, bold and
emphasis go on each of them, and a list command makes the paragraphs its
items.

### Edits never leave half of a pair

`\iffull`, `\else`, `\fi`, `\begingroup` and the start and end of a theorem or
a list show little or nothing on the page. An edit that would take one of them
and leave its partner keeps it, and a message says so: cutting, typing over a
selection, moving a paragraph, find and replace. A copy leaves such a half out.
A paragraph beside an `\else` or `\fi` moves, and becomes a theorem, within its
own version; other blocks go over the whole `\iffull … \fi`. A comment behind a
table row or an `\input` moves with it.
Bold stops at `\else` or `\fi` and starts again after it. An edit that cannot
be mended in this way is undone, and the message says why.

LaTeX typed by hand or edited in the LaTeX view may still leave a pair open.
Saving then writes the files as always and says at once what is missing and
where. **Put it back** shows the smallest change that pairs it up again, **Show
me** goes there, and **Undo that edit** takes back the edit that broke it and
keeps the later ones.

### Bold and emphasis

`Ctrl+B`, the words, `Ctrl+B` again and you go on in
plain text. With the cursor in a word it takes the word; among bold words it
makes them plain.

### Formulas and other LaTeX

Maths, references, citations and any LaTeX the editor does not
render are *chips*: click one to edit its source with a live preview.
`Enter` applies what is on one line (a formula, a reference, a footnote, a
title), `Ctrl+Enter` anything; a click elsewhere applies it too, `Ctrl+S`
applies it and saves the paper, and `Esc` drops the change. With the cursor
beside a formula, `Ctrl+M` edits that formula. A formula with a brace left
open is not applied, and the editor says so (`Ctrl+S` still saves the rest).
A long formula (many lines) is drawn when you stop typing for a moment.
`Ctrl+\` inserts any LaTeX.

A displayed formula or a heading made from selected words keeps the words.
After a formula that ends a theorem, the cursor has a line of its own under it,
and what you type there goes after the formula, inside the theorem.
A `\begin{lemma}` changed to `\begin{theorem}` in this way changes its `\end`
as well, as one step of undo.

### Writing by typing

A paper can be written from its first page without the mouse. The marks below
work on a line of their own, as you type them; `Ctrl+Z` or `Backspace` straight
after gives back exactly what you typed. The same words inside a sentence stay
words.

| You type | You get |
|---|---|
| `# `, `## `, `### ` | a section, a subsection, a subsubsection; at the start of a heading `#` makes it lower and `Backspace` higher |
| `Theorem. `, `Lemma. `, `Definition. `, `Proof. ` … | that statement; `Theorem (Counter mode). ` gives it a title |
| `- `, `1. ` | a list |
| `$` | a formula in the line: type it, `$` or `Enter` ends it. *Settings, Writing* turns this off |
| `$$` | a displayed equation, also in the middle of a sentence |
| `**bold**` | bold |
| `TODO: ` | a note to yourself until `Enter`, written as a `%` comment: it is not in the PDF |
| `/` | a list of all of these; go on typing to narrow it, and the rest of the line is the name. In a new list item: an equation, a citation, a reference or a note for later |
| `[@` or `\cite{` | a list of papers from your `.bib` and cryptobib; `Tab` asks Crossref and arXiv |
| `\cref{` | a list of what can be referred to; what has no label gets one |
| `\section{…}`, `\begin{…}` | the same as in LaTeX |

`Enter` on an empty last line leaves a statement, a proof or a list. A kind of
statement the paper does not define yet is added to the preamble, and a message
says so. `Ctrl+Home` and `Ctrl+End` go to the start and the end of the text.
In a new paper the first letter takes the place of *Write here.* Where the paper ends with a game
or a table, `Ctrl+End` stops on it and `Enter` goes on below.

In an equation, `Enter` applies, `Shift+Enter` starts another line (lined up at
the relation signs), `Alt+Enter` then `N` numbers it, and `Esc` drops the
change. `\` and a letter list the commands, the paper's own first. A command
nobody defines is underlined, and `Enter` asks for its definition, which goes
to the preamble. Accents typed with dead keys work in formulas, so `^` and `~`
come out as on any keyboard.

### Symbols and quotes

A symbol typed or pasted as a character is written as LaTeX when the paper is
built with pdfLaTeX: `x ≤ y` becomes `$x \le y$`, `α ∈ ℤ` becomes
`$\alpha \in \mathbb{Z}$`, and `−1` becomes `$-1$`. If a symbol needs the
package amssymb and the paper does not load it, it goes into the preamble and a
message says so. Characters the paper already had stay as they are. A letter
that pdfLaTeX cannot print, such as 中, is named when you save.

A `"` typed in the text opens or closes the quote, and is saved as ` `` ` or
`''`. A paragraph that already has plain `"` keeps to them, and so does a paper
in German or with `\MakeOuterQuote`.

### LaTeX typed by hand

**LaTeX typed by hand** becomes what it says at its last character:
`$x$`, `\(x\)`, `\[x\]`, `$$x$$`, `\emph{…}`, `\cref{…}`, `\cite{…}`,
`\footnote{…}` and the paper's own macros.

### Lists

`Enter` in an item starts the next one, `Enter` in an empty last item leaves
the list. `Backspace` at the start of an item joins it to the one before (the
first item goes out of the list), and takes an empty item away; `Delete` at
the end joins the next one. The term of an `\item[Term]` that is joined stays as
words. Items that are selected with all their text and deleted go whole, and typing over them leaves
one item for the new words. A list pasted in the middle of an item parts it there. Two lists of one
kind with nothing between them become one with `Backspace` at the start of the second, or
`Delete` at the end of the first. `Tab` and `Shift+Tab` nest an item, or every
selected item, and take it out. `- `, `1. ` or `1) ` typed at the start of a
paragraph makes a list of it. `Shift+Enter` makes a paragraph break inside an
item. *Numbered list* and *Bulleted list*, with the cursor or a selection in a
list, turn that list into the other kind. An item that is cut takes its `\label`
along. **Keys…** can give a key to *New list item* and *Delete the list item*.

### Title and authors

The title and the authors stand at the top of the
page, as in the PDF. A click on the title edits it in place (`Enter`
keeps it, `Esc` does not): every `\title` with that text changes, in the
main file or a preamble it reads, and `pdftitle` too, and the paper's
metadata follows. A running title is left alone. A click on an
author's name, an affiliation or an address edits it in the same way; a
name left empty takes its author out. Only what you type is written: line
breaks and spacing stay. A title or name with a `%` comment in it opens in the
LaTeX view instead, so that the comment is never printed. In an open name,
`Alt+Shift+Up` and `Alt+Shift+Down` move the author before or after the next
one, with all that is said of them. The **+** beside the authors adds one
from a line such as `Ann Author, University of Examples, ann@x.org`, written
as the class has it (IEEEtran, llncs, iacrcc, iacrtrans, acmart, LIPIcs,
article). A click beside the names opens their LaTeX in the LaTeX view.

### Titles of theorems and proofs

Click *Theorem 1* (or *Proof*) and type
the title between the brackets; left empty, there is none.

### Footnotes

**Footnotes** show their number; click it to edit the text. A footnote made
of the selection takes its words, and `Esc` gives them back.
Text cut or copied on the page and pasted into a footnote keeps its formulas,
references, lists and comments; a figure, a table or a label cannot stand in
one, and a message says what was left out.

### Citations and references

Search your `.bib` files by key,
title, author or year (cryptobib's 90k entries take about 40 ms), or
Crossref and arXiv, which add the entry to your `.bib` with a
cryptobib-style key (`C:BelRog93`). `Ctrl+Enter` picks several. With the
cursor beside a citation, the pick joins it (`[3, 7]`). Search labels by
number, type or text. Theorems, headings, figures, tables and displayed
equations without a label are in the list too: picking one writes its label
(and gives an equation in `\[…\]` a number). With the drawer open on a
reference, **Ref** changes it. Papers that do not load cleveref get `\ref`.

### Numbers without a build

The page works out the numbers from the text: sections, statements, equations,
figures, tables, algorithms and list items, and citations in the order of the
bibliography style. A new theorem, reference or citation has its number at
once. A number has one of three looks:

| Look | Meaning |
|---|---|
| plain | the last build gave it, and the text still fits |
| a dotted line below | from the source; the next build confirms it |
| a wavy line and a **?** | no label, or no entry in the `.bib`, has this name |

Where only LaTeX can tell a number (a counter that a macro sets), the name of
the label or the key stands there with a dotted line, and a button under the
title builds. While a build runs the dotted lines fade in and out (with reduced
motion they are dashed), and at its end each turns plain in its place, also
while you type. After a build that fails they keep waiting.

Click a reference with a wavy line: the box says what is missing and offers the
nearest names. A button under the title steps through them. A grey one is in a
part that this version of the paper leaves out (`\iffull … \fi`). The tooltip
says which.

### When the PDF is built

**Settings…** in the § menu, page **Writing**, **Build the PDF**: after each save,
or only when you ask. With the second a save writes the files and nothing else. The header then
says that the PDF is out of date; click it, or press `Ctrl+Alt+B`, to
save and build. The search of commands has the setting too. With either setting the
key, and the clean build with `Ctrl+Alt+Shift+B`, save your edits first.

### Selecting across paragraphs

Drag (also from the margin), `Shift`+click
and `Shift`+arrows go on from one paragraph into the next, over headings,
figures and files, and the page scrolls when the mouse is held near its top
or bottom. A triple click selects the paragraph with its formulas;
`Ctrl+Shift+Home` and `Ctrl+Shift+End` select to the start and the end of
the paper. Copy, cut, `Delete`, typing and paste act on exactly what is
selected: headings and figures that are selected whole go, and two
paragraphs are joined. The title commands and the start or end of an
environment that is selected only in part stay.

### Copy

A copy pastes as formatted text into Word, Google Docs or an
e-mail, with formulas as `$…$`. **Copy as LaTeX** (`Ctrl+Shift+X`) copies the LaTeX source of the selection, or of the line, to paste
in another program.

### Paste

Signs that print nothing, such as zero-width spaces and those that turn the
writing direction, are left out of a paste from another program.

Text from Word, Google Docs, a web page or an e-mail keeps its
paragraphs, headings, lists, tables, bold, emphasis and code, and its
formulas where the page carries their LaTeX. Plain text keeps its
paragraphs, and lists (`- `, `1. `) and Markdown become LaTeX. The broken
lines, hyphens and ligatures of a PDF are joined. A link keeps its address
as `\href{…}{…}` if the paper loads hyperref; if not, only its words are pasted. Formulas in the text
(`$…$`, `\[…\]`) become formulas, and Unicode maths symbols are written as
LaTeX for pdfLaTeX papers. LaTeX keeps its lines; a `\begin`, `\end` or
brace without its partner is pasted as text (a theorem that was copied
only in part, in the editor, is pasted as its words), and a `\label` that the paper
already has is left out. A list pasted into a list item gives items of that
list, and words pasted into a heading or a caption are one line, without
comments and labels, which a message names. A section cannot stand in a proof,
a statement or a list: pasted there, it goes behind it, or in front of it when
the cursor is at its start; at the start of a heading it goes in front of the
heading. Text
copied from another paper open in the editor brings the definitions of the
macros it uses, which go into the preamble if they are missing. For the
text without its formatting, use `Ctrl+Shift+V` and pick *What is on the
clipboard, as text only*. One `Ctrl+Z` takes a paste back.

### Multiple cursors

As in Emacs's multiple-cursors: `Ctrl+>` selects
the word at the cursor and marks its next occurrence (whole words only;
with a selection, the next occurrence of the selected text), and each
press marks one more; `Ctrl+Alt+>` marks the previous one, `Ctrl+<` and
`Ctrl+Alt+<` drop the last and the first cursor. After `Ctrl+Shift+C`,
`Ctrl+Shift+A` marks every occurrence in the paper (in the find bar: every
match of the search, maths searches included), `Ctrl+Shift+D` every
occurrence in the paragraph and, pressed again, in the paper (at once if
the paragraph has no other),
`Ctrl+Shift+C` puts a cursor on each line of the selection (as drawn),
`Ctrl+Shift+L` one on each line of its LaTeX source (with one sentence
per line, each sentence), and
`0` inserts 0, 1, 2, … at the cursors. All of them can be chosen from the
search (`Alt+X`) too, and **Keys…** can move them. `Ctrl+Shift`+click adds a cursor (or
takes away the one there). Typing, `Backspace`, `Delete`, the arrows,
`Home`, `End`, `Ctrl+A`/`Ctrl+E`, bold, emphasis, maths over selections,
brackets over selections, copy, cut and paste then act at every cursor; a
copy takes one line per cursor, and a paste of as many lines as there are
cursors puts one line at each. An edit at all the cursors is one step of
undo. What changes the page's structure (`Enter`, `Backspace` at a
paragraph's start, headings, moving sections) asks for one cursor.
`Esc`, `Ctrl+G`, a click or an undo go back to one cursor; a save, a
build or a change on disk keeps the cursors whose paragraph did not
change. The
LaTeX view has the same keys, on lines of the file; there `Ctrl+Z`
takes back an edit at all the cursors at once and brings the cursors back.

### Find and replace

**Find and replace** (`Ctrl+F`, `Ctrl+H`) in the text, with regular
expressions (`$1`, `$&` in the replacement), case and whole-word options.
Without **Aa** a capital is kept: where `lemma` becomes `claim`, `Lemma`
becomes `Claim`.
The page goes to the first match from where you were. `Enter` in the
replacement replaces and goes to the next match, `Ctrl+Enter` replaces
all, and `Ctrl+Z` in the bar takes the last replacement back. `Esc`
closes the bar with the match selected, or with the cursor where it was if
you searched for nothing. A `$…$` in either field is maths. In the LaTeX
view the same bar searches the file shown (or all files, see below), and what
it replaced there can be undone from the paper too.

Inside a formula only the symbol that matches changes, and the rest of the
formula, its label and its spacing stay. The title, the names of theorems,
games, table cells and footnotes are searched too. **All** also changes a
symbol in the lines of a game where no `$` stands, which **Replace**, one by
one, does not reach.

What **All** left as it was is then listed in the bar, by the reason: in the
preamble, the authors, listings, comments, a part this version leaves out,
beside another letter (`$qx$`), in another font (`$\mathcal{q}$`). `ArrowDown`
goes into the list, `Enter` goes to the place (in the LaTeX view where the
page does not show it), and `Ctrl+H` comes back. A place changed by hand
leaves the list. Words in labels, citations and commands are only counted:
`F2` renames a label or a macro. To choose the places of a symbol before
anything changes, use `F2`.

In the LaTeX view, **All files** makes the bar search every `.tex` file of
the paper. `Enter` goes on from one file to the next, and **All** replaces in
all of them, as one step of undo. It leaves the names of files, packages and
citations, and says how many. A `.bib` file is searched when it is the one
open.

### Undo and spelling

**Undo and redo** across everything above, and spelling suggestions from
the browser (right-click).

In the paragraph with the cursor, misspelled words have a red line. Words of
cryptography ("ciphertext", "decapsulation"), acronyms, and the names in your
bibliography are not marked. `Ctrl+.` corrects a word, and `Ctrl+,` lists the
suggestions and adds a word to the paper's dictionary. This needs hunspell or
the desktop window; without them the browser's own checker marks the words.

### Rename

`F2` renames what is at the cursor in all files of the paper: a symbol, a macro
with its definition, or a label with its references. It works after a formula or
a reference, in the formula editor and in the LaTeX view; in the words of a
statement it takes the label of the statement. A formula with several symbols
shows them to choose from. The first field takes any other name.

Nothing changes until you say so. The right side lists the places, by what they
stand in, and marks them in the page.

| Key | What it does |
|---|---|
| `Enter` or `↓` in the field | to the list |
| `↑` `↓` | from line to line |
| `→` `←` | open and close a group |
| `Space` | leave out, or take in, the group or the place |
| `Enter` on a place | show it in the page; the list stays |
| `Ctrl+Enter` | rename; `Ctrl+Z` takes it all back in one step |

Only the symbol changes, not the formula around it, and never a longer name that
contains the short one. These places are listed and not ticked:

- comments, `\verb` and listings;
- the letter in another font (`\mathcal{q}`), beside another letter (`aq` may be
  one word), or with a name at its foot (`q_{enc}`);
- a section whose words say that the letter is something else there;
- `.tex` files of the folder that are not part of the paper. The `.bib` is ticked.

If the new name stands for something already, the panel says where. A label, a
macro of the paper or a command of LaTeX that exists already is refused, and so
is a macro that a `.sty` file defines, since the page does not change that file.

## Sections, blocks and files

### Adding blocks

The `+` beside a block adds one after it: a paragraph,
heading, list, theorem (the kinds the paper uses), proof, table, formula,
listing, figure or file.

### Change what a block is

`Alt+Enter` opens the menu of the block at the cursor; so does **Change this
block…** in the **+** menu beside it. A letter does what it says at once, or
choose with the arrows and `Enter`:

| | |
|---|---|
| `T` `L` `P` `C` `D` `R` | theorem, lemma, proposition, corollary, definition, remark |
| `M` | main text |
| `A` | the proof, the figure or the table goes to the appendix, a figure or table with the comment right above it; a proof inside an `\iffull` takes the `\iffull` along, so it stays in the versions it was in |
| `N` | number on or off, also of a heading |
| `Del` | delete it, a statement with its proof |

A paragraph turns into a statement in the same way. The other kinds that the
paper uses, such as a claim, are in the list without a letter.

The foot of the menu says what would change: which references read differently
and which other statements get another number. `\begin` and `\end` change
together. `Lemma~\ref{lem:x}` becomes `Theorem~\ref{thm:x}`, and the label is
renamed only if its first part names the kind, as `lem:` does. A kind that the
paper does not define yet gets its `\newtheorem`. “Lemmas” in the plural is left
as it is; the menu says where to look.

The proof moves into a section of its own at the end of the appendix, which is
made if there is none, and “The proof is in Appendix A.” stays in its place.
A number stays while something refers to it.

A figure or a table goes to the end of the appendix in the same way, out of its
file too; the references to it follow. Nothing is left in its place.

`Alt+Shift+Up` and `Alt+Shift+Down` move the block: a statement with its proof,
a figure or a table, and a heading with its section (a section also with
`Ctrl+Alt+Up` and `Ctrl+Alt+Down`, after a click on it in the Contents). Nothing lands
between a statement and its proof. In a proof of several paragraphs they move
the paragraph, from the first place to the last; from there a further press
moves the statement and its proof.

Each of these is one step of `Ctrl+Z`. The page shows the new numbers at once;
the PDF has them after the next build.

### Headings and sections

Add a section, subsection or `\paragraph` heading at the
cursor; hover a block and use the plus sign to add a paragraph, heading or
displayed equation after it, or the cross to delete a heading. The other signs beside a heading
move its section up or down or merge it with the previous one; **Split
section** (`Alt+X`) divides the current one at the cursor. Undo brings a deleted or
merged heading back. Deleting a heading asks only when references name its
label. A section moved with **Up** or **Down** (or `Ctrl+Alt+↑` / `↓`) keeps
its place on the screen and the cursor, so pressing again moves it further.

### One file per section

**To file** in a heading's tools
(`Ctrl+Alt+Y`) moves a section into `sections/<label or title>.tex`
(beside the main file), read with `\input` where it was. A section that has
its file already (also below a `\FloatBarrier` or a page break) has no such
button. A file that is read twice stands on the page twice, as in the PDF: the
second is only to be read, and follows what you change in the first. Contents
lists both, each with its own numbers; a reference has the number of the last, as
in the PDF. **Files…**
(`Ctrl+Alt+N`) does it for every section at once (**One file per
section**), makes a new section file or an empty file, adds images, and
lists the paper's files with **Show**, **Edit LaTeX**, **Rename…** (every
`\input` of it is updated), **Put text back…** (its text goes back where
it is read) and, for files the paper does not read, **Add to paper** and
**Move to trash…** (to `.paper-editor/trash`). A file the preamble reads is
listed as such and cannot go to the trash. The first block of each file shows
its name in its tools, with the same menu. When the sections live in
`sections/`, a section split off or added inside one gets a file of its
own, and **Up**/**Down** move whole section files. New files are written
when you save (a new `new-section.tex` is named after its title then);
Undo takes them out, and a new file nothing reads is never written. If you
undo the move after a save, the files stay on disk, unread; moving the
sections out again uses the same files. A renamed file keeps its new name
when you bring back an older save from the history: its earlier text goes
into the renamed file.

### LaTeX view

**LaTeX** in the header (`Ctrl+Alt+E`) shows the `.tex`
and `.bib` files of the folder with line numbers and colours, at the line
of the block the cursor was in; a list on the left switches files (the
document's own, other `.tex` files, the bibliographies); the ✎ beside a
file, a double-click or `F2` on it renames it in place (every `\input` of
it, or `\bibliography` naming it, follows; `Esc` keeps the name); the ✕ beside a
file (or **Delete…** above the text) moves it to the editor's trash, after
taking its `\input`, or its name in `\bibliography`, out of the paper and
saving (the main file stays). A file of the
document edited there is the same text as the paper view; other files are
saved with `Ctrl+S` like the rest. `Esc` or **Back to the paper** returns
to the block of the current line. **Wrap** (on by default) wraps long
lines; the line numbers follow. **Open in your editor** (`Ctrl+Alt+Z`,
also in the paper, at the block of the cursor) opens the file at the
cursor's line in your own editor (`external_editor` below; Emacs by
default). **Preview only** makes the view read only: you edit in your
editor, and the view follows the files on disk, scrolled to a change
made off screen. The view opens with the cursor at the same character as in
the paper (or at the block at the top, when the cursor is off screen), and
goes back the same way, each line where its block was on the screen. After
a file the paper does not show (a `.bib`), the paper is where you left it.

![The LaTeX view](screenshots/source-view.png)

A talk (`beamer`) opens too, but its slides are not shown as slides: a
message under the header says so and leads to the first slide in this view.
Each file keeps its cursor and scroll while you look at others. `Ctrl+Z`
goes on past the opening of a file, and shows the file that changes. Very
large files (cryptobib's `crypto.bib`) show their first 2 MB, read only
and not wrapped.
A bar beside the line numbers marks the lines changed since the last save
(green added, orange changed, a red notch where lines were taken out);
**Go to…** lists the file's headings (or a `.bib`'s entries) to jump to;
`Alt+G` (or a click on the line and column) goes to a line; `Ctrl+/`
comments the region out with `%` or back in; a bracket or `$` typed over a
selection wraps it.

## Full and short versions

One source can print a full and a short version, or a named and an anonymous
one. **§ → Versions** (`Ctrl+Alt+Shift+V`) opens the panel for them.

### Put text in one version

`Ctrl+Alt+7` puts the paragraph, figure or listing at the cursor in the full
version only, `Ctrl+Alt+8` in the short version only, and `Ctrl+Alt+9` in both
again. The ◐ button beside a block has the same three choices.

- With the cursor in a heading, the whole section goes.
- With the cursor in a list item, that item goes (the whole list, when it is the only one).
- With words or sentences selected in a paragraph, only those go.
- With a selection over several blocks, all of these blocks go, whole.
- A theorem or proof with several paragraphs goes whole from its first or last
  one. From a paragraph in the middle, only that paragraph goes.

The source gets `\iffull … \fi`, or `\iffull\else … \fi` for the short version.
Blocks next to each other share one `\iffull … \fi`, and taking one out of the
middle splits it. `Ctrl+Z` takes each change back, and nothing is written before
you save.

A paper without a switch is offered one: `\newif\iffull` and `\fulltrue` go after
`\documentclass`, so its PDF stays the same.

### Which version is printed

The panel lists the switches of the paper, with a button for each value.
`Ctrl+Alt+6` changes between full and short. This changes the switch in the
source, for example `\fulltrue` to `\fullfalse`; save to build that version.

### Hide what this version leaves out

`Ctrl+Alt+Shift+H`, or the box in the panel, hides the grey text. A small mark
says where text is hidden: click it, or press `Enter` on it, to show that part,
and again to hide it. The choice is kept for each paper.

Hidden text is shown when find or a reference goes to it, and when a selection
includes it. `Backspace` or `Delete` next to it shows it first and deletes
nothing. The diff always shows it, and reading aloud steps over it.

### Build every version

**Build the ticked versions** makes one PDF for each version in
`.paper-editor/versions/`, such as `main-full-anonymous.pdf`, and shows its number
of pages; click the number to open the PDF. The builds use copies, so no source
file changes, and edits not saved yet are included. A star at the number says
that the paper has changed since. The words of each version are beside it.

With one or two switches the list has every combination. With more, it has the
version printed now and those that differ from it in one switch.

These builds run `latexmk` (with XeLaTeX or LuaLaTeX if the `build` setting or the
`Makefile` names it), not the `Makefile`.

### References between versions

A reference in the short version to a theorem that only the full version has
prints ??. The panel lists these references, with their number on its tab;
click one to go to it. You are also told when a block you move causes one.

### Switches the editor reads

| In the paper | Set by |
| --- | --- |
| `\iffull … \else … \fi` | `\newif\iffull`, `\fulltrue` |
| `\iftoggle{full}{…}{…}` | etoolbox: `\newtoggle{full}`, `\toggletrue{full}` |
| `\ifbool{full}{…}{…}` | etoolbox or ifthen: `\newbool{full}`, `\setboolean{full}{true}` |
| `\begin{full} … \end{full}` | the comment and versions packages: `\includecomment{full}`, `\excludeversion{full}` |
| `\ifnum\full=1 … \fi` | `\def\full{1}` |
| `\ifdefined\full … \fi` | `\def\full{}`, or the command line |

Text you move is written in the way the paper does it already. A name such as
`short`, `conf` or `submission` is read as the short version being on. With several
switches, the panel has a list to choose the one that the block keys use.

Three limits: a switch that changes within the text has no single value, so it is
only shown; code listings cannot stand in `\iftoggle{…}{…}`; and a paper with only a
`full` environment has no way to write text for the short version alone.

## Figures, games and tables

### Games and pseudocode

Type `/game` on an empty line. An empty game stands there, the cursor in it, and you write
one line after the other; no dollars are needed. A paper that loads no package
for games is asked once which one it should have. A game already in the
paper opens where it stands: click a line of it, or its typeset picture.
`Esc` leaves the line, then `↓` goes to the caption and `Enter` to a paragraph below.
The line you type is shown typeset under its game, or
what is wrong with it (a brace left open).

![Two games side by side, with a line being edited](screenshots/game-editor.png)

On an empty line of a game:

| You type | You get |
|---|---|
| `/next` | the next game: a copy of this one and its oracles, with the next number |
| `/oracle` | an empty oracle under the game |
| `/reduction` | a copy of the game as a reduction |
| `/one`, `/two`, `/three` | so many games beside each other |

Where the titles of two games differ only in their number (`\procedure{Game $G_1$}{…}`
after `\procedure{Game $G_0$}{…}`), the lines that differ from the game before are
shaded, and a line that is gone is struck through. This is only on the screen, never in
the paper. A title that is an underlined line of an `algorithmic` does not count. `Ctrl+Alt+F`
in a game shows two games beside each other: `←` `→` go to the hop before
and after, `↑` `↓` to a line, `Enter` edits it and `Esc` goes back. A line of cryptocode
that is too wide for its column runs into the next game in the PDF; the page
marks it and offers fewer games in a row. The width is read from the class and
the preamble (`geometry` and `fullpage` too); where they do not
tell it, nothing is said. A comment behind the `\\`
of a line goes where that line goes; it shows when the mouse rests on the line.

- `Enter` starts a new line, `↑` `↓` go from line to line and from game to
  game, `Backspace` at the start of a line joins it to the one before,
  `Alt+↑` `Alt+↓` move the line (a block moves whole).
- Words become blocks when you leave the line: `if x_1 = 0`, `else if …`,
  `else`, `for …`, `while …`, `repeat`, `return …`; the end of the block is
  added. `Enter` on an empty last line, or `Shift+Tab`, leaves the block;
  `Tab` puts a line into the block that ends above it.
- `x \gets y_1`, `c > q` and `|S|` typed without dollars get them, since `<`,
  `>` and `|` print as other characters outside maths. A paper with
  `\usepackage[T1]{fontenc}` prints them right: they stay as typed.
- `// text` at the end of a line is its comment (`\Comment`). `Tab` completes
  a command.
- `Shift+↑` `Shift+↓`, or dragging the mouse, selects lines. Copy, cut and
  paste take whole lines when nothing in the line is selected.
  `Ctrl+Shift+K` deletes the line; your keys for the LaTeX view
  (duplicate, delete, cut line …) work here too.
- The menus at the bottom colour the line or the selected lines (xcolor)
  and put them in an algpseudocodex box (`\BeginBox[gbox=one]`) or take
  them out. Click the edge of a box to restyle, grow, shrink or remove it.
- **Copy** in a game's title makes the next hybrid: the copy follows the
  game, with the next number in its title and the cursor there.
  **+ Game** adds an empty game, oracle or procedure after the one with
  the cursor.
- Choose 1–4 columns, then drag a game by ⠿ into any cell (or `Alt+arrows`
  in its title); a cell can hold several games one under the other. The
  grid is written as top-aligned minipages, and a `multicols` wrapper such
  as `\begin{games}{2}` is set to one column.

`Ctrl+Alt+F` a second time, or ✎ beside the figure, opens it in a window, with the tabs
**Image**, **Text** (the text of the rendered figure), **Games**, **LaTeX** (the
source) and **Changes**.
Closing the window (**Done**, `Esc`, `Ctrl+Enter`) keeps the changes in the
paper, where `Ctrl+Z` takes them back; **Discard** drops them. `Ctrl+S`
saves and leaves the window open.

### Protocols and drawings

Double-click a figure with a diagram. One typed in the running text opens
with a click and the button **Diagram**.

**Protocol** shows `\pseudocode` with messages (cryptocode), and tables whose
cells hold arrows, with a column for each party. Click a cell and type its
LaTeX. Everything the editor does not understand stays as you wrote it; a
cell with a comment inside is edited in **LaTeX**.
- `Enter` makes a new step, `Ctrl+Alt+Shift+M` a message, `Tab` in a message
  goes to the text under the arrow. `Ctrl+Alt+Shift+T` turns the arrow round.
- The arrows go from cell to cell, `Alt+↑` `Alt+↓` move the line, `Delete`
  deletes it.
- The buttons add a line, a dotted line with a text, a frame, a block
  (`for`, `while`, `if`), and a party.

**Drawing** shows a TikZ picture beside its source. LaTeX typesets that
picture alone while you work, and an error leads to its line. The nodes that
have coordinates of their own can be edited on the picture:
- Drag a node, or move it with the arrow keys (`Shift` for bigger steps). Its
  coordinates change in the source, with your units and your number of
  decimals. A dragged node stops in line with the others; hold `Alt` to stop
  that.
- Double-click a node or a line, or press `Enter` on it, for its label.
- `N` or a double-click on an empty place makes a node, drawn like the one
  chosen. `C` draws a line to the next node you click. `Delete` deletes.

Loops, macros and fixed lines are edited in the source, and the window says
so. The same holds for `tikzcd` and other kinds of pictures.

**New diagram** (`Ctrl+Alt+Shift+D`, or **+** beside a block) puts one of these
after the block: a two-party protocol (cryptocode or a table), a commutative
diagram, game hops, a tree, a sponge, a Feistel round. It offers to load the
package the diagram needs.

### Tables

Type `/table` on an empty line, or choose **Table…** in a **+** menu. A grid of
squares asks for the size: the arrows or the mouse choose it, `Enter` alone gives three rows
and two columns, and `/table 4x3` gives four rows and three columns at once. A
table already in the paper opens where it stands, with a click on a cell. Cells
you do not change keep their source as it is; a table that
cannot be edited here says why.

`Tab` goes to the next cell and `Enter` to the one below, and both add a row at
the end. `Esc` leaves the table.

- **Selecting.** Drag over cells, or `Shift` with the arrows or a click. The
  thin handle over a column or beside a row takes all of it, `Ctrl+A` the whole
  table. `Delete` empties the selected cells.
- **The bar** above the table works on the selection, or on the cell with the
  cursor: a row or a column more, left, centre or right, bold, italic, **Merge** and
  **Split**, **Lines** (above, below, under some columns; the lines of booktabs or
  plain ones), **More** and **Delete**. `Ctrl+Alt+F` goes to the bar. The
  packages this needs are added to the preamble in the same step.
- **Moving.** Drag a row or a column by its handle, or press `Alt` and an arrow.
  The **+** at the pointer, on an edge between two of them, adds one there.
- **Data.** Cells copied from a spreadsheet or a web page, and CSV, fill
  the table from the cursor on, and it grows as needed; `%`, `&`, `_` and `#` are escaped,
  formulas in dollars stay. Pasted on an empty line of the text, they offer a table.
  Paragraphs pasted into a cell are joined in that cell.
  Copied cells go into a spreadsheet. **More** has *From a CSV file…*
- **Width.** A table wider than its column says so under it, and can be made to
  fit (long cells wrap) or go across both columns.

✎ beside a table opens it in a window, with its **LaTeX**; merging, lines and the
selection are only on the page. A table without a `\label` shows the number LaTeX
will give it, or `?` when that is only known after the next build.

### Images

Drop or paste an image into the text, or use **Figure from an
image…** in a block's **+** menu: it is copied to `figures/` and placed in
a figure after that block, which a line marks while you drag (the editor
offers to load `graphicx` if the paper does not). The image shows at once.
An SVG is stored as a PDF, which LaTeX can read (this needs
`rsvg-convert`). Double-click the figure, or press ✎, to set its **Width**
in the **Image** tab.

### Moving figures and tables, captions

**↑** and **↓** beside a figure or
table, or `Ctrl+Alt+Up/Down` in its caption, move it past the next block of
its file. If it has no caption, its **+** menu adds one with a label.

### Code listings

**Code listings** (`lstlisting`, `minted`, `verbatim` and the
environments in `code_envs`) are edited in their box.

### Listings from files

`\lstinputlisting` and the paper's macros around
it (such as `\ecsnippet{File.ec}{name}`, which reads the range between
`(*> name *)` and `(*< name *)`) show the code itself, highlighted with the
paper's `\lstdefinelanguage`; **LaTeX** in the block's tools shows the
command. Files may be anywhere in the project's Git work tree.

## Saving and reviewing

### Saving is exact

Only the blocks you changed are rewritten, in the
file they came from; the file's permissions are kept and the write is
atomic. What you type in the paper is written as LaTeX: `%` as `\%`, dashes as
`--` and `---`, quotes as ` `` '' `. A failed save keeps your edits on the page, and says so in red above the text, before a build that failed too, until a save goes through (**Save again**).

### Tidying on save

When you save, the editor can also tidy the LaTeX of what you wrote since the
last save (the *house rules*):

| Rule | As typed | Tidied | At first |
| --- | --- | --- | --- |
| a tie before `\cite` and `\ref` | `in \cite{A}` | `in~\cite{A}` | on |
| no double spaces | `the  proof` | `the proof` | on |
| one sentence per line | `It holds. We stop.` | two lines | off (on in papers made with **New paper…**) |

It asks first, and shows each place as typed and as tidied. **Save tidied** and
**Save as typed** save; **Do not save yet** (`Esc`) writes nothing and keeps
your edits. `Ctrl+Z` takes the tidying back in one step, and a place you put
back is not asked about again. Tick **Do the same from now on in this paper** to
stop the question; **Settings → Writing** brings it back.

Text you did not write stays as it is: words, spaces and ties that were in the
file before, a paragraph you only moved, `\verb`, comments and formulas. With one
sentence per line, only the sentences you edited are put on lines of their own.
Lines written in the LaTeX view are left as you wrote them. Suggestions are kept as
typed. **Cite** and **Ref** write the tie themselves, and when you delete a word,
one of the two spaces around it goes once the cursor leaves the place.

### Change bars

Edited blocks get a bar in the margin; hover it to see
the change and **Revert** that block alone.

### Diff

**Show what changed** (`Ctrl+Alt+V`) shows every change since the last save, since the editor opened,
since the last Git commit, or since **any earlier commit** of the paper's
folder, with previous/next buttons and a map of the changes beside the scroll
bar. Its controls are in a bar under the header: what to compare with,
**Prev**, **Next** and **Done** (`Esc` leaves too). A click on a block edits
it there: that block is drawn as usual, and its changes are drawn again when
you leave it (`Esc`, or a click outside the text). Saving and undo keep the
diff open. **Revert** on a change (or `Ctrl+Alt+Backspace` on the current one)
puts that block back as it was in the version compared with; Undo brings the
change back. After a commit made outside the editor, the reload button beside
**Next** reads the commits again and recomputes the diff.

### History

**History** lists every save, each keeping the text it replaced, and can
restore the text before a save or as saved. It opens on the last save (`Ctrl+Alt+T`); `↑` and
`↓` go through the others. **Delete this save…** and **Delete all…** empty the list;
the paper and its Git commits stay as they are.

### Outside changes

If a file changes on disk (another editor, another tab, `git pull`) the paper
reloads. If you had unsaved edits in that file, a line under the header says so and
stays until it is settled. A save of such a file is refused, and the line says
what was written, and who changed the file when Git knows. **Go to the 1 clash**
is there when both changed the same sentence: you settle it [in the
page](#when-both-changed-the-same-sentence). **Show both and merge** (**Other ways**,
when there is a clash) shows what putting the two together gives before anything changes:

- how many places you changed, and how many changed on disk;
- the changed places of the merged paper, drawn as text. Each change says
  **yours** (solid line) or **on disk** (dashed line); **LaTeX** shows the source;
- first, the places where both changed the same words, side by side. Choose
  **Mine**, **On disk** or **Both** with `1`, `2`, `3` or a click.

| Answer | Key | What it does |
|---|---|---|
| **Merge** | `M` | keeps both, as unsaved edits; nothing is written until you save |
| **Keep mine** | `O` | saves your version now; the one on disk stays in History |
| **Take the one on disk** | `R` | drops your unsaved edits in that file |
| **Take it, back up mine** | `B` | the same, after writing your version to `name.tex.editor-backup-…` beside it |
| **Later** | `Esc` | changes nothing; a line under the header says what waits, **Show both and merge** in it brings the question back, and the next save asks again |

`Ctrl+Z` takes back a merge, and brings back the edits that **Take the one on
disk** dropped. A save after that asks again, so the version on disk is not
written over. If the file changes once more while the question is open, the
preview is made again before anything is merged.

The changes are merged word by word: two edits of one sentence go together when
they touch different words, so read such a sentence in the preview. A formula, a
citation or an `\emph{…}` counts as one word. The same preview opens for a `.bib`
edited in the LaTeX view, for a suggestion or a change of the chat whose words
you have changed since, and, only to read, when a pull could not merge.

A save never overwrites a file that changed since it was read. **Reload the
document from disk** (`Ctrl+Alt+L`) rereads everything and asks before dropping your edits.

### The line under the header

What you have to know stands there until it is over: a save held back because
a file changed on disk, a PDF that was not built (**Show** goes to
the place), or the program not answering. In the last case your edits stay in
the window: start the program again, then save.

It also names what is wrong with the files:

- a file that reads itself, alone or through another (`\input{main}` in
  `main.tex`): the page shows the rest, **Take it out** removes the line;
- a file that is gone from the folder or cannot be read: your text stays in the
  window, **Write it again** writes it to the old name;
- a read-only file: it is written only after **Save all the same**;
- a Git merge left open (`<<<<<<<`), a file that is no text, and a paper without
  its `\documentclass`.

File names that LaTeX cannot read (with `%`, `#`, `~`, `"` and the like) are
refused. A whole LaTeX document pasted into the text brings its text and the
commands it uses, not its title and the rest of its preamble.

### Unsaved edits survive a crash

Every few seconds the edited files are
kept in the browser; if the page closes or crashes before you save, they
are back as unsaved edits when the paper opens, and a line under the header
counts them: "12 edits from 22:41 are back." **Keep** leaves them unsaved,
**Drop** goes back to the files on disk (`Ctrl+Z` undoes that), and **Show the
changes** opens the diff. If a file changed on disk since, the edits wait
(**Put back** / **Drop**), and the next save shows how the two go together.

Two windows on one paper each keep their own unsaved edits. When you start the
program on a paper that is open already, you get another window of the program that
runs. If two programs do work in one folder, neither writes over what the other
saved: the second is told that the file changed.

### House-rule warnings

**House-rule warnings** (a bracketed `\cref`, say) come with **Show**,
which steps through every block where the rule holds, and **Don't warn
again**. Every message under the bars closes with its × or `Esc`.

### Everything to look at

**All**, the first tab of **Review**, lists the comments, the suggestions, the
serious findings of the checks, the suggestions of the assistant and a failed
build in the order of the text. The number at **Review** is the number of its
lines. `F8` goes to the next one after the cursor and `Shift+F8` to the one
before: its words are marked in the paper, and the focus is on its card. A formula,
a table cell or a line of a game gets a frame, and a small arrow stands where
something is to come in. The marks are only on the screen, never in your text.
`Enter` presses the dark button of the card, `Tab` reaches the others, and
`Up` and `Down` change the card. `Esc` gives the cursor and the view back as
they were before the first `F8`. `Alt+N` and `Alt+Shift+N` do the same for the
comments and suggestions alone.

### Checks for cryptography papers

**Checks** (**Review** in the header, `Ctrl+Alt+Shift+K`) opens a panel that reads the source,
with your unsaved edits, and lists what looks wrong. A click on a finding goes
to the place, a second click to the next place of the same finding, and
`Ctrl`+click to the line in the source. Where a correction is safe there is a
button for it: the macro for what is typed out, the key in the bibliography
that differs only in capitals or signs. It is one edit, which `Ctrl+Z` takes
back.

What is never used has **Delete**: an unused macro, a label that nothing refers
to (only the `\label` goes, not the figure or the lemma), an entry that is never
cited. It goes with its own line, and nothing else changes. Before that it is
looked for again in every file of the folder: files that the paper does not
read, other documents that read the same file, classes and packages. If it is
used there, it stays, and the message says where. A `.bib` that other documents
read asks first. **Delete all** shows the list before anything goes.

Two names for one thing have a button for each, such as **Use \Ranges** and
**Use \Relation**: two macros, two spellings, two entries for one paper. The
places are shown first, and the one you choose is then written in all files of
the paper, but not in comments and verbatim text. The name that is left over can
be deleted after that. Each is one edit, and nothing is written to the files
before you save.

The findings that are wrong whatever you meant, such as a citation without an
entry or a game that does not exist, are also counted at **Review**; the rest
is only listed here.
In the list, `Up` and `Down` move, `Enter` goes there and `Delete` ignores.

| Group | What is reported |
| --- | --- |
| Games | a variable that one game sets and the next only uses, or that nothing introduces; an oracle that the adversary has and the paper does not define; a flag that is set and never read; a set that grows and has no start; a colour mark on a line that did not change, or a changed line without the mark that the others have |
| Proofs | an advantage that a game hop costs and the theorem lacks, or the other way round; a proof that names a game the paper does not have; a claim with no proof and no word on where it is; a figure, table, algorithm, lemma or labelled equation that is never referred to |
| Notation and terms | `\mathcal{A}` typed out where a macro prints it; two macros for one symbol; a symbol used in a section before the one that introduces it; two spellings of one term (key-encapsulation mechanism, key encapsulation mechanism); an acronym used before it is written out; an unused macro |
| Citations | a citation without an entry in the bibliography; an entry that is never cited; two entries with one DOI, or with the same title, authors and year |

A finding that ends in a question is one the check cannot be sure of. **×**
ignores one finding and **Turn off** a whole check, both for this paper only
(they are kept in `.paper-editor/checks.json`). The end of the list says how
many are hidden and brings them back.

**Compare games** shows two games side by side, with the lines that differ
marked by a sign and a colour. It starts with the first game hop. **Next hop**
goes through the proof, and the two lists choose any two games. Games are read
from `algorithmic`, `gameenv`, `\procedure`, `\procedureblock` and
`\pseudocode`. A block titled "Games G₀–G₃" whose line comments name the games
they belong to is split into its games.

**Bounds** shows the bound of a theorem beside what each game hop of its proof
costs, when the proof writes the hops as `|Pr[G_0] − Pr[G_1]| ≤ …`. A term that
stands on one side only is marked. Terms are compared as they are written, so
two forms of one number (`q(q-1)/2` and a binomial) count as different.

### EasyCrypt

**EasyCrypt** (§ menu, `Ctrl+Alt+Shift+E`) puts the claims of the paper beside
their counterparts in the `.ec` files of its project. No `.ec` file is ever
changed. **Claims** lists the theorems, lemmas, definitions and games. Open one
to see the formal item suggested for it, and why. **Link** confirms it,
**Choose…** looks through every item, and **No counterpart** says that there is
none. A comment above a lemma that names the label (`(* thm:main *)`) makes the
suggestion certain. The links are kept in `easycrypt-links.json` in the paper's
folder. A sign beside each linked statement shows its state, and a click on it
opens the formal statement.

| State | Meaning |
| --- | --- |
| Proved | the last check replayed its file and every file of the project that it loads, and its proof reaches no admit |
| Checked in part | its file was replayed, but a file it loads was not, or an admit nearby may be used by `smt`, a hint or a clone |
| Not checked | no check of the present text of its file |
| Admitted, Axiom | the proof uses `admit`, itself or through a lemma it names; or it is declared without a proof |
| Proof not finished, Check failed | a proof without `qed`; or EasyCrypt refused it |
| Formal statement changed | the statement, or a definition it rests on, is not the one you confirmed |

A check starts only when you ask for it, runs in the background on a copy of
the files, and can be stopped. EasyCrypt replays only the file it is given, so
**Check it and the files it uses** runs it on each file in turn. The panel says
which file was replayed, when, and with which version. It also reports a file
that ends inside a proof or before the axioms of a `clone … proof *` are
realised, which EasyCrypt accepts without a word. Admits and axioms are found
by reading the text of the files, so read a surprising answer against the file.

**Listings** reports each `\lstinputlisting` or `\ecsnippet` whose file, mark or
lines are not there any more. For line numbers, **These lines are right**
remembers the text, and the panel offers new numbers when it moves.
**Coverage** shows which claims have a counterpart, and copies the table as
LaTeX or inserts it after the paragraph with the cursor.

### Report a problem

**Report a problem** (`Ctrl+Alt+Q`): type a line about what went
wrong; the last 10 minutes of what you pressed and clicked, what the
editor did (draws, saves, builds, messages, errors) and every scroll with
its cause (one nobody asked for is marked as a jump) are written to
`.paper-editor/debug/report-<time>.jsonl` with the end of the LaTeX log.
The running record is `.paper-editor/debug/trace.jsonl`. Typed text is not
kept, only how much was typed, and nothing leaves your machine.

## Chat with Claude or Antigravity

`Alt+C` (or **AI chat** in the header) opens a chat about the paper at the right
of the page. Its settings are on the page **AI chat** of Settings (see below). The agent works on a copy of the paper; if that copy cannot be used any more, the next message gets a new one, with the suggestions that are still open. What it changes there is
shown in the page as suggestions, and only the ones you accept become part of the
paper.

### Turn it on

The chat is off until you press **Turn on for this paper**. From then on, what
you write in it, and any file of the paper the agent reads, goes to Anthropic
(Claude) or Google (Antigravity). **Turn off for this paper**, in the menu with the
name of the chat, ends that and keeps the chats.
The choice is yours and is kept in `~/.config/paper-editor/chat.json`, so a
paper you get from someone else never comes with the chat on.

The editor has no sign-in of its own. It runs the command-line tools `claude`
([Claude Code](https://code.claude.com)) or `agy` (Antigravity) under your
account: install one, run it once in a terminal, and sign in there. Use counts
against your plan or your bill with them.

### Agent, model and thinking

The button under the message, such as **Claude · Medium**, has the assistant, the
model, and how long it thinks before it answers. It also says what the chat has used. Thinking is medium until you choose another level: a higher one is
slower and uses more. The models are the ones the tool offers to your account, with the names it gives
them. **(default)** stands at the one the tool takes by itself. Orchestrators,
where the tool has them, stand in a group after the ordinary models. Each model
has its own thinking levels, and some have none. When a model lacks the level you
chose before, the nearest one is used, and the list says so. The choice is
remembered for each agent, for every paper. The model can change in the middle
of a chat. A chat stays with its agent, so choosing the other one starts a new
chat.

### Write a message

- `Enter` sends, `Shift+Enter` starts a new line, and **Stop** ends an answer.
- A message you have not sent yet is kept, with what you added to it, also when you
  reload the page.
- The line above the field says what the assistant reads or does now. Its steps
  are kept as one line in the chat; click it to see them.
- After **Stop**, an answer without a word or one that was cut off, or when there is no connection, **Edit and send again** puts your
  message back into the field, with what you had added to it.
- **Copy** under an answer copies it, with its formulas as LaTeX.
- `Alt+A` adds what you point at to the message: the selection, the open
  formula, or the block at the cursor. In a lemma or another statement it adds the
  whole statement. The speech bubble beside a block adds that block (a figure,
  say), and beside a heading it adds the whole section. In the LaTeX view `Alt+A`
  adds the selected lines. Each piece is named as in the paper, such as
  **Lemma 2, proof**, and is sent with its file and lines. After sending,
  short pieces stand under your question as the page shows them.
- A selection also shows a small bar: **Add to chat**, **Comment**, and **Read from
  here**. It goes away when you type.
- `@` in the message lists the statements, sections, figures and tables. Type a
  few letters of the name or title, choose with the arrows and `Enter`; `Esc`
  closes the list. The name stays in your sentence, such as "shorten **Lemma 2**".
- Files of your own go with the message when you drop them on the panel, paste
  them into the message, or choose **File from this computer…** under **+**: PDF,
  pictures (PNG, JPEG, GIF, WebP) and text, up to 20 MB each. They are put into the
  chat's copy, never into your paper.
- **+** also adds the selection or, after a build that failed, its error.
- When the message points at something, the editor sends passages of the paper with
  it: the text around, the statements it refers to, where else its symbols are used,
  and the list of sections. The line **With 4 passages of the paper** in the message
  opens the list, with the length of each; untick what should not go. The chat
  keeps a list of what went.
- **Prompts** has messages to start from: proofread the section at the cursor,
  check notation and references, play the referee, set up a new paper. The
  assistant judges a proof only when you ask, as with **Play the referee**. You can change the text
  before sending it. **Save this message as a prompt…** keeps your own.
- The agent sees the page as it is, with your unsaved edits.
- Places in an answer are links. They have the name you see in the paper, such as
  **Theorem 4.1** or **“Introduction”**; the file and the line are in the tooltip.

The name of the chat at the top opens the list of the paper's chats. They can be
continued after the editor is closed. **Delete this chat** removes it and its copy.

### Settings of the chat

**Settings**, page **AI chat**, has the choices above and these. They hold for all
your papers, and count from the next message.

- **Can suggest changes**. Off, the assistant answers in words only, and its copy of
  the paper is read-only. Suggestions that already stand in the paper stay until you
  accept or reject them.
- **Build a copy to check its changes**. Off, the card of a suggestion says nothing about
  the build.
- **Get related passages with a message**. Off, only what you add yourself goes with it,
  and the assistant looks up the rest.
- **Search the web (Claude)** is off at first. The words it searches for leave your
  computer and can contain words of your paper. It is never on for a PDF you review.
- **Always tell it**: what goes with every message, such as "British English".
- **Your prompts**: add, change or delete them.
- **Show a bar at a selection**: this one is kept in the browser. `Alt+A` and the other
  keys work without the bar.

### Accept, edit or reject what it suggests

What the assistant wants to change stands in the paper itself, at its place: new
words in purple and underlined, old ones struck through, with the word
**Suggestion** beside them. It is not in your paper yet: saving, building and undoing
leave it out, and closing the panel hides it.

- Click into a suggestion, or press **Edit**, and write in it before you accept it.
  `Ctrl+Z` there takes back your words only, `Ctrl+Enter` accepts, `Esc` goes to
  the card. After `Ctrl+Enter` the cursor stays in the text, and you can write on.
  Your wording is kept when you reload the page, and when the next answer changes
  the same lines. Where both changed the same words, yours stand above the
  suggestion, with **Use my words**.
- Click beside the suggestion to write in the rest of the paragraph as usual. The
  suggestion comes back when you leave the paragraph.
- A change of a table is told in the card: which cell, by its row and column, or that
  the rows are the same in another order. The page goes to the table and
  marks the cell.
- What else the page cannot show as text (the preamble, a `.bib` entry)
  stands in the card as LaTeX, and **Edit** opens it there.

The card, in the chat and in **All** of **Review**, shows the words **Before** and
**After** with a few words around them, or says **Added** or **Removed**, with the
formulas typeset. A long change is folded until you press **Show all of it**.
**LaTeX** shows what changes in the source.

The card in the chat also gives the reason, and what the editor checked: whether a copy
with every suggestion in it builds and has no new **??**, which lines change, and the
number of pages. The build needs `latexmk` and the sandbox described below.
**Accept** puts the suggestion into the page as an unsaved edit, and nothing is written
before you save. **Reject** drops it, and the assistant is told so with your next
message. `Ctrl+Z` takes either back: the suggestion stands there again, to be decided
anew.

Changes that make sense only together, such as rows of a table in another order, are
one suggestion. When their places are far apart, or in two files (a citation and its
`.bib` entry, a label and the references to it), the card says which suggestions belong
together, and they are accepted or rejected together.

With several suggestions, `Alt+Page Down` and `Alt+Page Up` go to the next and the
previous one. In the card `A` accepts, `E` edits, `R` rejects, and the left and right
arrows step. The letters work once you have gone to the card with these keys, `Tab`,
`Esc` or a click on it, never while you are writing. **Accept all** is there for prose. Formulas, statements, proofs, games and
LaTeX are accepted one at a time; the button then names the others, such as
**Accept 1, 3 and 4**. A suggestion you have not decided on stays through the
next message.

You can go on editing while the agent works, and while a suggestion is being accepted:
the cursor stays where you write. An accepted change is merged with
your edits. A suggestion goes along when its file gets another name. If you edited the same
lines, the change is not accepted and says so;
**Compare and choose…** shows your words beside the suggested ones.

Changes to `.tex` and `.bib` files, and new ones, can be accepted. If the agent
changes another file, such as a style, the chat names it and leaves the paper's
file as it is.

### What the agent can reach

With `bwrap` ([bubblewrap](https://github.com/containers/bubblewrap), Linux) the
agent runs in a sandbox. It sees the copy, the installed programs and its own
sign-in, and not the rest of your home folder. It can write only to the copy and
to temporary files, and its network connection goes only to its maker's
addresses. Claude can run commands there, such as LaTeX. Antigravity cannot,
since its sign-in is in the system's keyring and a command could read that. It
can ask the editor to build the copy instead, and gets the errors and warnings
back. It is told to do that only when your message asks for a build, because each
build makes the answer slower. It can also search the `.tex` and `.bib` files of
the copy, so that it need not read whole files. The build runs in a sandbox of its own, with the copy read only, no
network and no keyring. It uses `latexmk`, not the `build` command of the paper's
settings. Antigravity also needs `xdg-dbus-proxy`. Your own instructions for Claude
(`~/.claude/CLAUDE.md`) apply, and your hooks, plugins and MCP servers do not.

Without `bwrap` the agent can read and edit files and cannot run commands. It is
then only the tool itself that keeps it to the copy.

A `.bib` file or a section from someone else can contain text written to mislead
an agent. Read each change before you accept it.

The chats and copies are in `.paper-editor/chat/`, which Git ignores.

## Working with co-authors

The **Co-authors** panel (`Ctrl+Alt+Shift+O`, or **Review** in the header) is for a paper that
several people write in one Git repository. There is no server and no account:
what you exchange is commits.

### Comments

Where the window has room at the right of the text, the open comments stand
there, each at the height of its words, and are answered and resolved in place.
When many stand together, all but the one you chose are shown short, and of more
than ten on one block only the first three: a button (**97 more**) opens the
others in the panel. It is the same with the boxes of suggestions under a block
(**97 more suggestions**). The panel, and **All**, show fifty at a time. With less
room, or with a panel open, they are in the panel, and a click on the bar at
the right of a paragraph opens it.

Select a text, or put the cursor in a block, and press `Ctrl+Alt+Shift+C` (or
**Comment** in the panel); `Ctrl+Enter` posts it. It works on a formula open in
the LaTeX box too, and the speech bubble among a block's buttons comments on
that block, such as a figure. A selection over several paragraphs is marked in
the first one. The text commented on is tinted and its block has a bar at the
right; a click on the bar, or on the text while the panel is open, finds the
comment.

Each comment can be answered, resolved and opened again, and you can edit or
delete your own. `Alt+N` and `Alt+Shift+N` go to the next and the previous
one; in the panel, `Up`, `Down` and `Enter` do. The list shows the open
comments, yours, the closed ones, or all. Your name is the `user.name` of Git;
**Change** sets another for every paper on this computer.

Two people may have the same name. A random number, made once on your computer
and written beside your name in `comments.jsonl`, tells you apart; it says nothing
about you or the computer. What you wrote at another computer then counts as
another person's until you press **They are mine** under **Co-authors** in
Settings. For commits Git's own author address is compared, and never shown. If
you commit under two addresses, a `.mailmap` in the repository joins them.

A comment keeps its place when the text before it, around it or in it is
edited, here or in another editor, and when its paragraph moves to another
file. When its text is deleted it is listed under **Lost their place**, with
the text it was on.

Comments are kept in `comments.jsonl` in the paper's folder, never in the
`.tex` files: one line for each comment, reply or decision, and lines are only
added. What you delete is hidden, but its line stays in the file. Commit the
file to share it. The first comment adds the line `comments.jsonl merge=union`
to `.gitattributes`, so that Git keeps the lines of both sides when two people
commented at once. Leave the file out of what you send to a venue or to arXiv.

### Suggestions

**Suggest changes** (`Ctrl+Alt+Shift+S`) turns what you type into suggestions. A
bar under the header says so while it is on. Edit the paper as usual: when
you leave a block, or press `Ctrl+S`, the block goes back to its text and the
change stands under it with your name, the deleted words struck through and
the new ones underlined. Nothing of it is in the `.tex` files; until the change
is recorded, the button at the right says **Suggest** in place of **Save**. New and deleted
paragraphs are suggestions too; a new file cannot be one. Changes in two
sentences of a paragraph are two suggestions, so each can be accepted or
rejected for itself; more changes to the same sentence join its suggestion. A
green mark in the paragraph shows where added words go.

**Accept** puts a suggestion in the paper as an edit: `Ctrl+Z` takes it back,
and saving keeps it and closes the suggestion. **Reject** closes it; on your
own suggestion it takes it back. `Ctrl+Z` opens it again, and it stays under
**Closed**, where **Open again** does the same later. The panel has **Accept all** and **Reject
all**. When the block has changed since, the two changes are merged word by
word; if both changed the same words, the editor shows them side by side to
choose from.

### Who is who

A co-author has the name that Git has for them, the same in the header, on
comments and in what changed. Commits from one address are one person, and so is
one name written in two ways (*João Duarte*, *Joao D. Duarte*). Addresses are
only compared, never shown. Where the names do not tell, as with a user name that
the paper does not have, **Settings…**, **Co-authors** asks once who it is: one of
the authors, you, or somebody else. **Undo** there takes the answer back.

### Since you last read

The letters of the co-authors in the header open **Since you last read**, and
the menu says how many commits are new. The first time, press **Mark as read
now** after a full reading: the list starts there. If you never did, it starts
at the paper as you had it before you first got changes. It is kept on this
computer, for you alone.

Every change of a co-author is a card, in the order of the text: who, when,
where, the words taken out and put in, and the first line and the reason of the
commit. The paper shows the same changes. In a formula only the signs that
changed are marked, not the whole formula twice. `F8` and `Shift+F8` go
through the changes, and `Esc` brings you back to where you were.

- **Reply to Mina** (`Enter`) opens a field in the card; `Ctrl+Enter` posts it as
  a comment at the change. It goes to your co-authors with the next Send.
- **Mark read** takes the change off the list. With the last one, or with **Mark
  all read**, the paper is read up to the commit you were shown. **Show
  again** and **Not yet** take that back.
- **Ask the chat** puts the change, before and now, with its reason, along with
  your question to the AI chat.

Your own changes are counted under the list. **Changes by** shows one author
only, and **Compared with** takes any other commit.

### Sending to co-authors

**Send to co-authors…**, behind the letters in the header, sends what you
changed through the Git repository of the paper. The card names the places
("Lemma 2, Table 1") of each changed file; a click goes there. Untick a file to
keep it back. Your comments and answers go along. New files are offered too:
those the paper reads are ticked, the others are under a line of their own.

Write **Why**: your co-authors read it beside each change, in Since you last
read. The first line is the title, what follows is the explanation. Without a
reason the places are named instead. **Send** (`Ctrl+Enter`) saves first if it
must, makes one commit of the ticked files and pushes it. The editor never
forces a push, and leaves alone what you staged yourself in other files.

If a co-author was quicker, nothing is committed: the card shows what they sent
and offers **Get them**, and what you wrote as the reason stays. **Look for
their changes**, also in the menu behind the letters, asks the server without
sending; the editor never does so by itself, and **Stop** ends the wait. **Read them** then goes through
what came, change by change; the offer stays there until you have opened it. `Ctrl+Z` afterwards takes back what you typed
yourself, and nothing of theirs. Edits you have not saved are saved first (the button says so), and
what you did not send yet is put together with theirs (**History** keeps the
version from before). Where you both changed the same sentence, you choose first:
see [When both changed the same sentence](#when-both-changed-the-same-sentence).

Some things cannot be put together sentence by sentence. The card then asks,
one question after the other, and changes nothing before the last answer:

- **You both moved the same section** (or paragraph, or `\input` line) to
  different places: it stands once, where you say, with the changes of both in
  its text.
- **One of you took a file out and the other changed it**: it is taken out, or
  kept. If its text was put into another file, your changes go there and
  nothing is asked. Comments of both are always kept.
- **You both changed a picture** or another file that is not text of the paper:
  one of the two is taken. If yours was in no commit, it stays beside theirs
  with `-mine` in its name.

If a co-author took a commit back from the shared repository (a name that should
not have been in it, for example), it would come back with your next Send. The
card says so first: **Take out here too** removes it here as well, also from
what you send, and leaves what you wrote yourself; **Keep it, send it again**
does as it says.

If a merge was begun in a terminal and is only half done (`git stash pop`,
`git revert` and others leave `<<<<<<<` in the files), nothing is sent or
fetched. The card names the file and the line; put it in order and save.

What you changed and did not send yet goes along when a co-author renamed the
file, or put its text into another one. If your words have no clear place in the
new text, or you both made a new file of the same name, nothing happens until
you press the button that keeps your file: it stays in the folder, beside
theirs. A commit they corrected and pushed by force is replaced, and your own
commits then stand on the new one. If they renamed the branch, the card offers
to go over to it.

When a send does not get through (no connection, a refused password), the card
says why, and your work and the reason stay. Passwords and keys are Git's own:
run `git push` once in a terminal, and sending works here from then on.

A paper without a shared repository offers **Set one up**: make an empty one at
GitHub, GitLab or another server and paste its address. If your co-authors have
a repository already, clone it and open the paper there.

### When both changed the same sentence

The editor never decides between two versions, and never puts Git's conflict
marks into the paper. This happens when a file changed on disk under your
unsaved edits (**Go to the 1 clash** in the line under the header), and with
**Get them** in Send. The sentence is marked in the text, and a card has your
version and the other in full, with the words marked that differ. An equation is
drawn, with the signs marked that differ. Of a table the card shows only the
cells that differ, each with its row and column.

| Key | Button | |
|---|---|---|
| `T` or `Enter` | **Take Mina's** | their sentence (**Take the one on disk**, when Git does not say whose it is) |
| `K` | **Keep mine** | your sentence |
| `W` | **Write it** | write it yourself, in LaTeX, starting from yours; `Ctrl+Enter` uses it |
| `F8`, `Shift+F8` | | the next and the one before; an answer can be changed until the last is given |
| `Esc` | | leaves; nothing has changed, and the line or the card brings you back |

With the last answer everything goes together at once, with what each of you
changed elsewhere, and a save that was held back is done. After **Get them** it
is in Git's merge and goes to your co-authors with the next Send. `Ctrl+Z`
takes all of it back. Both versions of each file stay whole in **History**, as
an entry of their own (**Your version and Mina's**), and either can be brought back.

### Notes in the text

The tab **Notes** lists the notes that are in the `.tex` files: `\todo`,
`\fixme` and the commands of the `todonotes` and `fixme` packages, margin
notes, `% TODO` lines, and commands of the paper that print a note, such as a
`\ana{…}` that sets a name in colour. The note of a command such as `\todoada`
is called **Note of Ada**. **Move to the comments** takes one out
of the text, as an edit, and makes a comment of it.

## Reviewing a PDF

A paper you have only as a PDF can be read, marked and reviewed. Open it with
`./run paper.pdf`, with **Review a PDF** in the Open window (`Ctrl+O`), or with
`Ctrl+Alt+Shift+P`. This needs poppler (`pdftotext` and `pdftoppm`).

- The arrows move a cursor by words and lines, and `Shift` chooses text. `S`
  chooses the sentence, then the paragraph. The mouse works too.
- `1` to `5` write a note on the text: question, error, typo, unclear, praise.
  `Ctrl+Enter` keeps it. `[` and `]` go through the notes, `Enter` changes one.
- `L` goes to the next link and shows what it leads to, `Enter` follows it, and
  `Alt+Left` goes back. `O` is the outline, `/` the search, `G` a page.
- `M` opens the notes and `R` the review, where the notes stand under the
  headings of a report. Write before, between and after them. `Alt+Up` and
  `Alt+Down` move a piece. Copy the whole review or one heading, or save it, as
  Markdown or plain text. **Comments for the committee** is left out of the whole. `Esc`
  leaves a field of the review; `R` then closes the panel.

Line numbers are the ones printed in the margin, or else count the lines from
the top of the page. The notes are saved as you write, in
`~/.config/paper-editor/referee/`, and the PDF is never changed. When you open a
new version of the paper, the editor offers to take over the notes and says
which ones to check.

Nothing of the PDF leaves your computer. The chat is off for each PDF until you
turn it on there. Many venues forbid giving a submission to an AI service.
**Delete review…** in the § menu deletes all that was kept, except the PDF.

## Before you submit

The panel **Submission** (`Ctrl+Alt+Shift+U`, or the § menu) checks the paper and
its PDF against the rules of a venue, and makes the source archive. It changes
the paper only when you press a button that says so.

### Check against a venue

Choose the venue. What is against a rule, or broken, stands on a card with one
button; what is in order has a tick, such as **15.6 of 16 pages**. Below, under
**To look at**, are the places that may be as you want them.

| Group | What is looked for |
| --- | --- |
| Pages and format | pages as the venue counts them, class and its options, paper size, page and line numbers, required sections |
| Anonymity | in all files of the paper, also figures and styles: names, addresses and affiliations, acknowledgements, grants, thanks, "our previous work", links with a user name, the author field of the PDF and of its figures, paths |
| Margins and spacing | packages and lengths that change the layout, negative space, line spacing, smaller references |
| Build and leftovers | ??, undefined citations and references, overfull boxes (12pt or more too wide is to fix: it stands in the next column or in the margin), fonts not embedded, Type 3 fonts, `\todo`, TODO |
| In the source only | comments, names in them, text after `\end{document}`, `\iffalse` |

- **Go there** puts the cursor at the place, and again at the next one; `Ctrl`+click opens the source. **p. 3** opens the PDF there.
- `F8` and `Shift+F8` go through the list and show each place in the page. `Enter` is the dark button of the card, `Delete` or
  **Ignore** drops it for this paper, and `Esc` brings the cursor back to where you wrote. The ignored ones are at the end.
- Some cards correct the text, as one edit that `Ctrl+Z` takes back: a missing class option, page or line
  numbers, `\appendix` before the first appendix, a negative `\vspace`.
- **Leave it out** is for acknowledgements, in whichever file they stand. They stay in the source, between
  `\ifanon\else` and `\fi`, and only the named version prints them. A paper without such a switch gets one:
  write `\anonfalse` instead of `\anontrue` for the final version, or turn it in [Versions](#full-and-short-versions).
- **Make an anonymous version** opens the conversion with **Anonymous** ticked, for a class that the venue takes.
- First names and surnames are also looked for alone: in the text, in comments, in the PDF, and in the names of your own
  commands, such as `\todoada`. A first name that is also a word (Grace, Mark) stands under **To look at**, as do names in
  the references: you decide, and nothing is taken out by itself. The tick "No names" comes when none is left.
- Notes printed by commands of your own, such as `\todoada{…}`, count as notes left, like `\todo`.
- If the PDF has the full path of a figure, **Build again** makes one with a relative path.
- The names come from the front matter. Add others, such as a project or a lab, in the field below the list.
- If the paper has an anonymous version, a button prints that one.
- Edits not saved yet are read. The pages, the fonts and what is printed come from
  the last PDF, and the panel says when it is older than the text.

**How pages are counted.** Each page that has text of a part that counts is one page,
so a page shared by the last words and the references counts. Text after the
references counts as an appendix. Without SyncTeX (a `Makefile` may build without it) the end is found by the
headings, and the number is marked "About". The decimal says how full the last page is; with two columns there is none.

A check can miss a leak. It does not look into pictures, and it does not know that a dataset or a method is known to be yours. Read the PDF once with the eyes of a reviewer.

### The rules

**Rules of the venue** lists them with their source and the day it was read. A rule
marked *not confirmed* was not found on the page of the venue. Rules change every
year: look at the page before you submit.

**Edit the rules** opens them as text (`Ctrl+Enter` saves). Your version is kept for all your papers in
`~/.config/paper-editor/submission-venues.json`, and **Back to the shipped rules** drops it.
Give it another `id` to add a venue:

| Field | Meaning |
| --- | --- |
| `pages`, `total_pages` | the limit, and the limit with everything; `null` for none |
| `not_counted` | `references`, `appendices`, `acknowledgements`, `ethics`, `open-science`, `ai` |
| `anonymous`, `page_numbers`, `line_numbers`, `strict_layout` | `true` or `false` |
| `classes`, `options`, `style` | classes allowed, options needed, a style that must be loaded |
| `paper` | `a4` or `letter` |
| `sections`, `recommended_sections` | words that a heading must have |
| `unconfirmed`, `notes`, `source`, `read` | names of the rules in doubt, remarks, the page, the day you read it |

### Make the source archive

**Make the archive** waits for a build that runs, and writes a `.zip` to `.paper-editor/submission/` with only the
files LaTeX read: sources, figures, the `.bbl`, and the classes and styles that a TeX
installation does not have. Then it unpacks it in a new folder, builds it
there without your own TeX folder, and compares the text of the two PDFs. The card then says
**14 files, builds alone**. Nothing is uploaded; **Show the file** opens its folder.
**What goes in** has two choices:

- **Leave out the comments** removes them, also `comment` environments and text after
  `\end{document}`. Listings and `% !TeX` lines stay, and so do comments in `.sty` and `.cls` files.
- Without **With the .bib files** the `.bbl` alone gives the references. A `.bib` can hold notes and paths.
- The original that a converted paper keeps at its end, your comments and
  the editor's own files are never in the archive.
- For an anonymous venue, what only the named version prints is left out of the files.
- The places in them that may still name you are listed, with their lines:
  names, paths, grants, thanks, links and the author field of a figure. Below them are the names
  that were looked for and what was not searched: the text inside pictures, and names in the references.

## Accessibility

- Every bar, panel and dialog closes with its × (top right) or `Esc`; focus
  moves into a dialog when it opens, `Tab` stays inside it, and focus comes
  back where it was when it closes.
- A **Skip to the paper** link comes first; the paper is a labelled region.
- `Alt+↓`/`Alt+↑` move the cursor to the next or previous block,
  `Ctrl+Alt+PageDown`/`PageUp` to the next or previous heading; screen
  readers hear which block it is.
- With *reduce motion* set in the system, nothing glides or animates; in
  forced colours (high contrast), chips, change bars, diff marks and the
  reading highlight are drawn with system colours; on touch screens the
  block tools always show and buttons are larger.

## Keys

| Key | Action |
| --- | --- |
| `Ctrl+S` | save (applies an open formula first) |
| `Ctrl+Z`, `Ctrl+Shift+Z` / `Ctrl+Y` | undo, redo |
| `Ctrl+B`, `Ctrl+I`, `Ctrl+Shift+I` | bold, emphasis, italic |
| `Ctrl+M` | inline maths: a new formula, the one beside the cursor, or the selection becomes one (`$` does the same; *Settings, Writing* turns that off) |
| `Ctrl+Shift+M` | displayed equation |
| `(` `)` `[` `]` `{` `}` `"` `'` over a selection | wrap the selection |
| `Enter` / `Backspace` at a paragraph's start / `Delete` at its end | new paragraph / join paragraphs |
| `Alt+Shift+Up` / `Alt+Shift+Down` | move the paragraph or the list item |
| `Enter`, `Backspace`, `Tab`, `Shift+Tab` in a list | new item (leaves the list from an empty one), join or remove, nest, un-nest |
| `Ctrl+Alt+1`, `2`, `3` | section, subsection, paragraph heading; in the heading of a lower level, or in the title of a `\paragraph`, that heading becomes one |
| `Ctrl+Alt+C`, `Ctrl+Alt+R` | cite, reference |
| `Ctrl+\` | insert any LaTeX |
| `F6`, `Shift+F6` | the next, previous part of the window |
| `Ctrl+F`, `Ctrl+H` | find, find and replace |
| `Ctrl+A`, `Ctrl+E` | start, end of line (`Shift` selects) |
| `Ctrl+D`, `Alt+W`, `Alt+Shift+W`, `Ctrl+P` | delete the line, cut / copy the region or the line, duplicate (a list item of one line goes, or doubles, as an item; Emacs style; in the window of its own `Ctrl+W` copies too, a browser closes its tab with it) |
| `Ctrl+Q`, `Ctrl+Backspace` | delete the character before, delete back to the previous space |
| `Ctrl++` | expand the selection: word, line, paragraph |
| `Ctrl+>`, `Ctrl+Alt+>` | multiple cursors: mark the next, previous occurrence of the word at the cursor or of the selection |
| `Ctrl+<`, `Ctrl+Alt+<` | drop the last, the first cursor |
| `Ctrl+Shift+C`, then `Ctrl+Shift+A` / `D` / `C` / `L`, or `0` | cursors on every occurrence (in the find bar: every match) / in the paragraph, then the paper / on each line of the selection / on each line of its source; insert 0, 1, 2, … |
| `Ctrl+Shift`+click | add a cursor, or take away the one there |
| `Ctrl+Shift+X` | copy the selection (or the line) as LaTeX source |
| `Ctrl+Shift+V` | the kill ring: pick one of the last 30 copies and cuts (of the paper and the LaTeX view) to paste, by words of its text |
| `Ctrl+.` | spelling: correct the misspelled word at or before the cursor with the first suggestion; pressed again at once, the next suggestion (and at the end the word as it was); one `Ctrl+Z` takes it back |
| `Ctrl+,` | spelling: the suggestions for that word, listed at it (`1`–`9` or Enter pick one; the last entry adds the word to the paper's dictionary, `.paper-editor/words.txt`); pressed again, the misspelled word before it |
| `Ctrl+Shift+C`, then `Ctrl+Shift+F` | latexindent: indent the file shown in the LaTeX view, or in the paper the file of the block at the cursor (the paper's `localSettings.yaml` or `.latexindent.yaml` applies); one `Ctrl+Z` takes it back |
| `Alt+R`, `Alt+P`, `Alt+S` | read aloud, pause or go on, stop |
| `Alt+T` | leave a hole (TODO) after the sentence being read, or at the cursor |
| `Alt+X` | find any command, section or result by its name |
| `Ctrl+G` | cancel: close what is on top, or drop the selection |
| `Ctrl+Alt+Left`, `Ctrl+Alt+Right`, or `Alt+Shift+Left`, `Alt+Shift+Right` | previous, next sentence |
| `Ctrl+Alt+S` | split the section at the cursor |
| `Ctrl+Alt+A` | add a block after the one at the cursor |
| `Ctrl+F` with `$…$` | maths in the search: `hello $x$` finds "hello" then a formula with the token `x` (not `\max`), `$=x$` the formula `x`, `$$` any formula; the `$x$` box turns on with a `$`; a list under the bar shows each match in its context, the arrows move the page through it, and Enter then stays at that match |
| `Ctrl+Shift+F` | find in the source of every `.tex` and `.bib` file: lines that hold all the words, by file and line; a pick opens the LaTeX view there |
| `Alt+.` | show what the reference, citation or symbol at the cursor stands for, and where a lemma is used; again: go there ([Cards](#see-what-a-reference-or-a-symbol-stands-for)); `Ctrl`+click on a command goes to its definition at once |
| `Alt+H` | hold the statement being proved in view; all of it, if it is long; let it go |
| `Alt+O` | the left column: the headings (Contents) or the theorems, lemmas and definitions with their labels (Results), filtered by words in any order; Enter or a click goes there, `Alt+←` comes back; in the LaTeX view, the headings of the file and their lines |
| `F2` | rename the symbol, macro or label at the cursor in all files: the places are listed first, `Ctrl+Enter` renames ([Rename](#rename)); in the left column (Results), the label of the selected entry |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓` | move the section at the cursor up / down |
| `Ctrl+Alt+J` | merge the heading at the cursor into the previous one of its level: its text follows, its label moves to that heading, and a box keeps it one level down; sections in files of their own can merge their files too |
| `Ctrl+Alt+Shift+J` | merge the next heading of this level into the one at the cursor |
| `Ctrl+Alt+X` | delete the block at the cursor: a heading (the text under it stays, also with the cursor in the title of a `\paragraph`), a paragraph, a listing, a figure or a table; the ✕ beside a block does the same, and beside a `\paragraph` takes its title, then its text |
| `Ctrl+Alt+Backspace` | revert the block at the cursor to the last save |
| `Ctrl+Alt+F` | open the figure or table at the cursor in the viewer; in a game on the page, the hops; in a table on the page, its bar; a second time, the viewer |
| `Ctrl+Alt+Shift+D` | a new diagram after the block at the cursor |
| `Ctrl+Alt+Shift+M`, `Ctrl+Alt+Shift+T` in a diagram | a new message, turn the arrow round |
| `Ctrl`+click a reference or citation, `Alt+←`, `Alt+→` | go to what it names, back, forward |

In the LaTeX view the same Emacs-style keys edit the text as in a code
editor: `Ctrl+A` / `Ctrl+E` (start or end of the code on the line, then of
the line; `Shift` selects), `Ctrl+D` delete line, `Ctrl+P` duplicate,
`Alt+Shift+W` / `Alt+W` copy / cut the region or the line, `Ctrl+Q`,
`Ctrl+Backspace`, `Tab` / `Shift+Tab` indent / unindent, `Enter` keeps the
indentation; `Ctrl+Z` is the text's own undo. `Ctrl+Alt+C` and `Ctrl+Alt+R` write
the citation or the reference into the LaTeX. All of them are under **Keys…**.
Brackets typed at the cursor come in pairs (`(`, `[`, `{`, and after a
backslash `\(\)`, `\[\]`, `\{\}`): a closing bracket typed before the same
one steps over it, and Backspace between an empty pair takes both. In the
paper view this is off, and **Close brackets and braces** in **Settings → Writing** turns it on
for `(` and `[`. As you type, a list completes `\` and a letter (the
preamble's macros, the commands the paper uses, common ones), `\begin{`
(the `\end` comes too), the labels in `\cref{…}` and the like, and the keys of
the `.bib` files in `\cite{…}`: Up and Down choose, Enter or Tab take one,
Escape closes the list. After a command typed in full (`\item`) Enter is a
new line; after a `\begin{…}` typed by hand it adds the missing `\end`.

Everything in the header and the § menu has a key too (all `Ctrl+Alt+…`, and all
listed and changeable under **Keys…**):

| Key | Action |
| --- | --- |
| `Ctrl+Alt+M` | the § menu |
| `Ctrl+O` (or `Ctrl+Alt+O`) / `Ctrl+Alt+T` / `Ctrl+Alt+L` | open a paper, save history, reload from disk |
| `Ctrl+Alt+Shift+N` | a new paper (also **New paper…** in the § menu and on the first screen): title, venue, anonymous version, folder, cryptobib |
| `Ctrl+Alt+E` / `Ctrl+Alt+I` | LaTeX view, Structure |
| `Ctrl+Alt+Z` | open the file at the cursor's line in your own editor |
| `Ctrl+Alt+B` / `Ctrl+Alt+Shift+B` | build the PDF now, clean build |
| `Ctrl+Alt+Shift+X` | the panel Build: why the PDF was not built, and ways to mend it |
| `Ctrl+Alt+D` | the PDF beside the text |
| `Ctrl+Alt+P` / `Ctrl+Alt+,` / `Ctrl+Alt+H` | paper metadata and conversion, keys, help |
| `Ctrl+Alt+G` / `Ctrl+Alt+W` / `Ctrl+Alt+K` | colour scheme, one or two columns, colour-blind colours |
| `Ctrl+Alt+Shift+L` | Continuous or Pages |
| `Ctrl+Alt+N` / `Ctrl+Alt+Y` | the files of the paper, the section at the cursor to a file of its own |
| `Ctrl+Alt+Shift+P` | review a PDF |
| `Ctrl+Alt+Shift+E` | the panel EasyCrypt |
| `Ctrl+Alt+Q` | report a problem |
| `Ctrl+Alt+-` / `Ctrl+Alt+=` / `Ctrl+Alt+0` | smaller, larger, reset paper text size; in the LaTeX view, the size of the LaTeX |
| `Ctrl+Alt+7` / `Ctrl+Alt+8` / `Ctrl+Alt+9` | the block at the cursor, the section or the selection in the full version only, the short one only, both |
| `Ctrl+Alt+6` | print the other version (changes the switch in the source) |
| `Ctrl+Alt+Shift+H` | hide or show the text this version leaves out |
| `Ctrl+Alt+Shift+V` | the Versions panel |
| `Ctrl+Alt+V`, then `Ctrl+Alt+[` / `Ctrl+Alt+]` | diff of what changed, previous / next change |
| `Ctrl+Alt+U` | reading speed and voice |
| `Alt+C` | the chat with an agent: open or close it |
| `Alt+A` | add the selection, the open formula or the block at the cursor to the chat |
| `Ctrl+Alt+Shift+K` | the panel Checks |
| `F8` / `Shift+F8` | next / previous comment, check, suggestion or build error; `Esc` goes back |
| `Ctrl+Alt+Shift+U` | the panel Submission |
| `Ctrl+Alt+Shift+O` | the Co-authors panel |
| `Ctrl+Alt+Shift+C` | comment on the selection, the formula or the block |
| `Ctrl+Alt+Shift+S` | suggest changes instead of editing, on or off |
| `Alt+N` / `Alt+Shift+N` | next / previous comment, suggestion or note |

While a dialog is open its own keys work: `Enter` confirms it, `Esc` leaves it, and
the numbers `1` to `6` choose the tabs of the figure window.

**Keys…** in the § menu changes them: find the action or the key in the box at
the top, press **Change**, then the new key. It works at once; **Default**
takes one change back. A letter without `Ctrl` or `Alt` is refused, since it
could no longer be typed. Spelling: right-click, *Add to
Dictionary*.

## Papers from other people

A paper you downloaded can bring files that start programs on your computer:
a `Makefile`, a `latexmkrc`, or commands in its `.paper-editor.json`. The
editor does not run them until you allow it. Before the first build that would
use them it asks, once for the folder, and shows what each file says:

- **Build without them** builds the PDF with plain `latexmk`.
- **Allow for this folder** uses them from then on.

You can go on writing while the question is open. If you close it, the line
under the title says **PDF: waiting for your answer**, and a click there opens
it again. To change the answer, use **Build permissions…** in Settings, under **This paper**.
When such a file is added later, the editor asks again. The answer is kept on
your computer, not in the paper's folder. Papers of your own that have a
`Makefile` ask once too.

The question covers these files only. LaTeX itself reads what the paper tells
it to, and an unpacked archive can hold a `.git` folder with settings of its
own, so open a paper you do not trust at all in a virtual machine.

Other things that papers in the wild need:

- A formula KaTeX cannot show, such as a `tikzcd` diagram, is typeset by
  LaTeX and shown as a picture.
- A figure or command that LaTeX cannot typeset alone says why. The others are
  still drawn.
- A formula without a `\label` shows its number when it can be counted from
  the numbers of the last build, and no number otherwise.
- A paper that needs XeLaTeX or LuaLaTeX is built with it.
- When a `.bib` file is missing or has a mistake, the PDF is built with the
  citations that are there, and the message names the problem.

## Settings

**Settings…** in the § menu has one page for each kind. A change works at once;
`Esc`, the × or a click beside the sheet closes it.

| Page | What is on it |
| --- | --- |
| **Reading aloud** | the voice and the speed; a phrase to try; how your macros are said; what is read; what leaves your computer; reading from the cursor, the section or the beginning |
| **AI chat** | the agent and what it may do ([Turn it on](#turn-it-on)) |
| **Look** | light, dark or as the system; the size of the text; the length of the lines; the tint of results and definitions; two columns; colour-blind colours |
| **Writing** | what happens while you type, such as closing brackets; [when the PDF is built](#when-the-pdf-is-built); what a save [tidies](#tidying-on-save); the language of the spelling check |
| **Keys** | every action and its key. Find it in the box at the top by its name or its key, press **Change**, then the new key; **Reset all** goes back to the first ones |
| **Co-authors** | your name on comments, and what is shared |
| **This paper** | its main file and class, conversion to another venue, building the PDF now or from scratch, and what a build may run |

What is said to be for this paper is kept in its folder; the rest holds for every paper.

## Settings for a paper

Each paper keeps its settings, save history and caches in its own
`.paper-editor/` folder (add `.paper-editor/` to the paper's `.gitignore`,
except perhaps `config.json`). The configuration is optional; it is read
from `.paper-editor.json` next to the main file, then
`.paper-editor/config.json` (a file that sets some house rules keeps the
defaults of the others), and these are the defaults:

    {
      "house_rules": {"tie_before": ["cite", "ref"], "flag_bracketed_cref": true, "one_sentence_per_line": false, "on_save": "ask"},
      "key_style": "cryptobib",
      "bib_add_to": null,
      "build": null,
      "code_envs": ["ecblock"],
      "external_editor": null,
      "spell_lang": "en-GB"
    }

| Key | Meaning |
| --- | --- |
| `house_rules.on_save` | `ask` before [tidying](#tidying-on-save) what you wrote, `always` tidy or `never` (**Settings → Writing** sets it) |
| `house_rules.tie_before` | commands that get a `~` before them in text you wrote |
| `house_rules.flag_bracketed_cref` | warn about `(\cref{…})`: refer in prose instead |
| `house_rules.one_sentence_per_line` | put each sentence you wrote or edited on a line of its own (on in papers made with **New paper…**, which write it to `.paper-editor.json`); the other sentences keep their layout, and maths, comments, `\verb`, `\url`, `\footnote`, tables and pictures are never split |
| `house_rules.abbreviations` | abbreviations of the paper whose period never ends a sentence, such as `["Constr."]`, besides the built-in list (`e.g.`, `i.e.`, `cf.`, `et al.`, `Fig.`, `Thm.` and many more, with misspelt forms such as `c.f.` and `et. al.`, which the editor names after saving and never changes) |
| `key_style` | key style for entries added from Crossref or arXiv |
| `bib_add_to` | the `.bib` file that receives them (default: the smallest one the paper uses) |
| `build` | the build command, run in the main file's directory (default: `make` if there is a `Makefile` and you [allowed it](#papers-from-other-people), otherwise `latexmk -pdf -synctex=1`) |
| `code_envs` | more environments to show as editable code boxes |
| `external_editor` | the command of **Open in your editor**, a list in which `{file}`, `{line}` and `{col}` are replaced, e.g. `["code", "-g", "{file}:{line}:{col}"]` (default: `emacsclient -n -a emacs +{line}:{col} {file}`, else VS Code, else the system's opener) |
| `spell_lang` | the language the spelling of the text is checked in, such as `en-US` (the browser needs that dictionary; the Electron window has `en-GB` and the system's languages) |

Metadata you correct in **Convert to another venue…** is kept in
`.paper-editor/metadata.json`, with earlier versions. It is what a conversion
writes, and never changes this paper: edit its title and authors at the top of
the page.

Your key bindings (**Keys…** in the § menu) are shared by every paper and
kept in `~/.config/paper-editor/keys.json`.

## Reading aloud

Most voices of the browser run on your computer; Settings lists the others
under *Online*. The voices below are optional:

| Voice | Needs | Text leaves your machine? |
| --- | --- | --- |
| Kokoro, Piper | `.venv` with `kokoro-onnx`, `piper-tts`, `soundfile`, then `get_voices.py` | no |
| Edge | `edge-tts` in `.venv` | yes, to Microsoft |
| Azure | `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` in the environment | yes, to Microsoft |
| Google | `GOOGLE_TTS_API_KEY` in the environment | yes, to Google |

Without a choice of yours, only a voice on this computer is used; if there is
none, Settings, *Reading aloud*, shows the command that installs one. A voice that
sends the text away has to be chosen in Settings, and before it reads a paper
you are asked once whether the text of that paper may be sent. The answer is
kept with your own settings, not in the paper's folder. **Settings…**,
*Reading aloud*, *What leaves this computer* shows it and takes it back. While
it reads, the sentence and the next two are sent.

On the same page, write a phrase with formulas and macros under *Try a phrase*:
the line below shows the words, and **Hear it** or Enter says them. With an
online voice this sends the phrase, but nothing of the paper. *What is read*
switches displayed equations, citations and footnotes on and off. Notes for the
authors, also by a command of the paper such as `\todoada{…}`, are never read.

`./run` uses `.venv` automatically when it exists.

Maths is read by its meaning, displayed equations included: `\Pr[x \sample S]`
as "the probability that x is sampled from S", `|X|` as "the size of X", `q(q-1)`
as "q times the quantity q minus 1" but `F(x)` as "F of x" (`p(x+1)` too, when the
paper calls `p` a function, a polynomial or a permutation), and
`\mathbf{Adv}^{\mathsf{prf}}_F(\A)` as "the advantage of A in the game PRF against
F". The paper's own macros are read as what they print. To have one said in your
own words, press **Change** beside it in **Settings…**, *Reading aloud*, *Your
macros*, and write for example `the advantage of #2 in the game #1`. The words
are kept in `.paper-editor/config.json`, and your `.tex` files stay as they are.
Or end the line of its definition with a comment, which your co-authors get too
(words from Settings come first):

    \newcommand{\Win}[2]{\mathsf{Win}_{#1}(#2)} % say: the event that #2 wins against #1

A game or a table is announced ("Figure 1, with two games") and its caption is
read. **Read it out** at the foot of the window, or *Read the game or table out*
in Alt+X, reads its lines. References are read by their names, also before the
first build, and citations briefly: "citing Bellare and others", or "cited"
where the sentence names the authors already. The list of references is not
read. A formula that LaTeX knows and the page does not is announced as one that
cannot be read.

Media keys and the system's media controls pause, resume and
skip; when something else pauses the sound (a headset taken off), the
buttons follow. A sentence a voice cannot read is skipped with a note;
three in a row stop reading with the reason.

## Converting between venues

**Convert to another venue…** in the § menu (`Ctrl+Alt+P`) shows the title,
authors, affiliations, keywords and abstract it detected, lets you correct
them, and converts the paper to IEEEtran, llncs, iacrj, iacrcc, iacrtrans,
USENIX Security, Springer Nature's sn-jnl, acmart, LIPIcs or article,
optionally anonymous. It reads the front matter of all of these and of
svjour3. It says what the target class needs (an ORCID, a country, a licence,
…), marks in red only what you left unfinished, and writes a new main file under `converted/<venue>/`, built at once; your
section files are reused unchanged. [styles.md](styles.md) explains what
differs between the classes.

- **Your content stays as it is.** Before anything is written, the new file is
  compared with your paper. The text is the same, byte for byte, except for the
  commands of the class, such as `\title` and `\maketitle`. The title and the
  abstract have the same symbols in the same order, every word of the authors and
  the keywords is there, your macros are unchanged, and the labels, references
  and citations are the same. If anything differs, nothing is written, and you
  see each place: its line, what the paper has and what the new file would have.
  What the new class has no place for, such as a date or a running title, is
  listed word for word. A note of an author, or a second address, becomes a note
  to the title. All of it stays in the original, which the new file keeps at its
  end. The check does not say that the PDF looks as the venue wants: read it.
- **While it runs** you can close the window: the conversion goes on, and a message says
  what it wrote.
- **The copy is not the paper.** A line under the header says so when a copy is open, with
  **Open the paper**. What you type in the copy stays there, except in the section files that
  both read. When a copy has words that the paper does not have, the paper says which.
- **What no longer fits** is listed after the build: each figure, table or
  formula that runs out of its column in the new PDF, with its line and by how
  much. In two columns, `figure*` instead of `figure` gives it the whole width.
- **Anonymous versions** use the class's own mechanism where there is one,
  and drop the PDF author field, `\thanks` and the acknowledgements in every
  file of the paper. Your files are not changed: a section file that has
  acknowledgements gets a copy without them in `converted/<venue>/<name>-files/`,
  and the new main file reads the copy. Convert again after you change the paper.
  The messages then list each place that may still name you, with its file and
  line, and the pages of the new PDF: names of the authors, also a first name or a
  surname alone or in the name of a command, notes, addresses, institutions, grant
  numbers, thanks, links to repositories. They also say which names were looked
  for, and what was not searched, such as the text inside a picture. What you
  wrote about your own work in the first person is yours to check. The new `.tex`
  file ends with a comment that holds the original, names included: submit the
  PDF, or [make the source archive](#make-the-source-archive), which leaves it
  out.
- **Your preamble** is kept, except for what the venue decides: packages that
  set the margins are dropped, and the fonts too for acmart and USENIX.
  natbib's `\citet` and `\citep` print as `\cite`, except for sn-jnl, acmart and
  article, and the citations of biblatex are defined for BibTeX. If the class
  already has a command that your preamble (or a `.sty` file of yours) defines,
  yours is used. For llncs, `\newtheorem*` becomes `\spnewtheorem*`. The messages after the conversion say what changed.
- **Class files** that TeX Live lacks or has only since 2026 (`iacrj`,
  `iacrcc`, `iacrtrans`, `lipics-v2021`, Springer Nature's
  `sn-jnl`, with their `.bst` files) come with the editor, in
  [`classes/`](../classes/README.md) with their licences. Others must be
  installed; for LNCS use Springer's [llncs package](https://ctan.org/pkg/llncs) (it
  includes `splncs04.bst`).
- **Round trips.** A converted file remembers the file it came from.
  Converting it back gives the original byte for byte, with your edits to
  the converted text carried over; converting it to a third venue starts
  from the original, so no compatibility shims pile up.
- **IACR:** [`iacrj`](https://github.com/IACR/latex) is the class IACR now
  recommends for its three journals; the older `iacrcc` and `iacrtrans` stay
  as targets. The journal is an option in the first lines of the new file:
  `journal=cic`, `tosc` or `tches`. The final version also needs a
  `textabstract`, the abstract as plain text.
- **USENIX Security** has a style, `usenix.sty`, without a stated licence, so
  you install it yourself: take it from the
  [template](https://www.usenix.org/sites/default/files/conference-files/usenixsecurity2026_latex_templates.zip)
  and put it in the folder of the paper, or in `~/texmf/tex/latex/usenix/`.
  The conference requires two appendices before the references, "Ethical
  Considerations" and "Open Science": a new paper has them, and a conversion
  says when they are missing.
- **Springer Nature** journals (Journal of Cryptology, Designs, Codes and
  Cryptography): the first author with an email becomes the corresponding
  author. The references are numbered; another style is another class option,
  such as `sn-basic`.
- **acmart** can lose a figure from the last page. If a reference to a figure
  stays undefined, add the class option `balance=false`.

## Not done yet

svjour3 as a target of a conversion (Springer now uses `sn-jnl`).
