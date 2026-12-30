# Development

Crypto Paper Reviewer is a small Python server (`server.py`, `convert.py`) and
a single page (`static/`). It has no build step and no dependencies beyond
Python 3, Node 22 for the tests, and Chrome or Chromium for the browser tests.

## Tests

    node tests/e2e.js                        # the page in headless Chrome: typing, keys, paste, saving, conflicts
    node tests/roundtrip.js ~/papers         # every .tex parses and re-serializes byte for byte
    python3 -m unittest tests.backend_test tests.test_convert_contract
    tests/selftest.py ~/papers/a ~/papers/b  # the page itself, in headless Firefox
    node tests/ui_torture.js [--real]        # bug bounty: every feature on real papers, checked on screen
    python3 -m unittest tests.test_convert_roundtrip   # S -> A -> S and S -> A -> B -> S give S byte for byte
    node tests/tabular_test.js               # table cells: \verb, nested tabulars, comments stay whole
    node tests/tablecore_test.js [folder]    # merge, split, lines, moving rows and columns; every table of the folder reads and writes the same
    node tests/textwidth_test.js             # the width of a column read from the preamble, against pdflatex
    python3 -m unittest tests.test_new_paper # New paper: every venue, anonymous and named, builds
    python3 -m unittest tests.test_venues    # what each venue needs of the front matter and the preamble
    python3 -m unittest tests.test_paperindex # the index of a paper, what goes along with a message, the search tool
    python3 -m unittest tests.test_submit    # the rules of the venues, the findings, the source archive (runs LaTeX)
    python3 -m unittest tests.test_anonymous # the anonymous version of papers with names in many places (runs LaTeX)
    node tests/replace_test.js               # replacing a symbol inside formulas (static/features/replace.js)
    node tests/random_edits.js               # random edits on random papers: nothing else changes (a minute)
    tests/convert_matrix.py --anon           # every fixture into every venue, built (some minutes; name fixtures or --targets for less)

`tests/e2e.js` (`CHROME=…` to choose the browser) runs a real server on a
throwaway paper and acts as a user: key presses, typing, pasting, the dialogs.
Then it compares the files on disk with what was typed. No test makes a sound or
sends text to a voice on the network: start every server and browser of a test
with `SILENT` of `tests/e2e.js` (`PE_LOCAL_VOICES=1` turns the online voices off).
`fakeSpeech(page)` is the stand-in for a voice. Pass words to run only
the tests whose names contain them (`node tests/e2e.js paste`). The whole suite
runs in parts side by side with `E2E_SHARD`:

    for i in $(seq 10); do E2E_SHARD=$i/10 node tests/e2e.js > /tmp/e2e-$i.log & done; wait; tail -qn1 /tmp/e2e-*.log

`tests/selftest.py` with no arguments reads paths from `tests/papers.local`
(not tracked: keep your own papers out of the repository). In the browser,
`?selftest`, `?edittest` and `?uitest` run the same checks by hand.

## Changes to the code while it runs

When the editor's own code changes (an update, a `git pull`), the page reloads
itself at a pause and comes back where it was: the view, the cursor, unsaved
edits, the LaTeX view, the find bar, the diff. A change to `server.py`, `convert.py`
or `contentcheck.py` restarts the server in place, with the same port and paper; never
during a build, and code that does not compile is not started.

## Features in files of their own

A feature that does not change how the page edits or saves goes in its own
files: `static/features/<name>.js` and `.css` (loaded after `app.js`),
`features/<name>.py` (its `/api/…` paths, see `features/__init__.py`) and
`tests/features/<name>.js` (run with `tests/e2e.js`).
`static/features/00-panels.js` gives such features the right side of the page (see
"The frame" below).
`features/<name>.py` may define `setup()`, called once `server` is set.

`tests/features/layout.js` opens every menu and panel, alone and together, at
three window sizes, and fails when a control is covered, cut off or outside the
window. It finds new panels and menus by itself. It cannot tell whether
something looks right, so also look at screenshots of a new feature beside the
others, in both themes.

`static/features/listening.js` is what is seen of reading aloud: the player, the
words at the foot and the page that follows. The voice is `TTS` in `app.js`;
`TTS.now()` is the sentence being read, and the event `reader` says when it
changes.

`static/features/spoken.js` turns formulas, references, citations, games and tables into
words. A formula is read from KaTeX's MathML by rules on its structure;
`tests/spoken-formulas.json` holds 140 formulas with what is said of each. After a
change of a rule read what `spoken: the list of formulas` says differently, and
change the list only where the new words are better.

`static/features/voicepage.js` is the page Reading aloud of Settings and what it
decides (`SPEECH`). Anything that sends text of the paper to a voice asks
`SPEECH.may(voiceSendsTo(voice))` first, and `/api/tts` refuses an online voice
without the user's yes for that paper (`features/listening.py`).

`static/features/looseline.js` keeps the line before a formula that did not fit on it
from being stretched: it puts a line break (`.lineends`) into the formula's chip where
the browser broke the line anyway. What a chip shows is not its source, so no text changes.

`static/features/laid.js` lays the pages out ahead while nothing else happens, so that a
fast scroll shows text; `blocks-laid` tells what was laid out. Something that measures
blocks as they come into view reads all of them first and writes after, and leaves
alone what has the size it was measured with: one layout for each paragraph empties the page.

`app.js` tells features what happened with events on the
document: `paper-drawn`, `paper-saved` and `diff-drawn`. `BLOCK_TOOLS` adds a
button to the tools of each block, and `SAVE_INSTEAD` takes over a save.

`mergeView(files, options)` in `static/features/mergeview.js` shows what a merge
of two sets of changes gives, and lets the reader choose where both changed the
same words. `askMerge` puts it into a question. The merge itself is
`static/features/mergeview-core.js`, which needs no page. A step of the undo that
took text from disk keeps the version it came from (`stepDisk` in `app.js`).

`features/paperindex.py` reads the paper without a model: sections, statements
and labels, what each proof refers to, macros, and for each symbol every use and
the place that most likely defines it. It works on the texts it is given, so
unsaved edits are in it. `along()` chooses what goes with a message to the agent:
the paragraphs around the selection or a quoted sentence, the statements they
refer to, the other uses of their symbols, and a map of the paper, within a limit
and with a list of what was cut. `/api/chat/along` shows that choice, and
`/api/chat/send` makes it when the page sends `along: true`, less the parts in
`without`. The overview (`/api/chat/paper-overview`, and `write: 'overview'` when
sending) is written by the agent, kept in `.paper-editor/overview/overview.md`
with a mark for each section, and only the sections that changed are written
again. What an answer took (steps, tokens, seconds, price) is in `spent` of its
message. The chat panel sends `along: 'pointed'`: the passages go only when the
message points at something (`static/features/chatadd.js`). It does not offer the
overview yet. Files of the author wait in `.paper-editor/chat/uploads/` and go into
`.attached/` of the chat's copy, which is never compared with the paper. The tests are
`tests/test_paperindex.py` and `tests/features/chatindex.js`. Keys that arrive while a
proposal is accepted or drawn again are tested in `tests/features/chatkeys.js`, which
holds the answers of the server back to force the order.

`static/features/proposals.js` shows what the agent proposes. Over the blocks a
proposal changes lies a copy of them (`.prop-text`), beside the `.seg` and not in it,
and the blocks are hidden (`.prop-under`), so `commit`, saving and undoing never see
it. It is drawn again after `paper-drawn`. Code that looks for text in `#doc` finds the
hidden blocks as before; `segOf` of a node in the copy is null (inside a caption or a
title it is the block). `/api/chat/check` builds the agent's copy in the sandbox of
`PaperBuild` and answers when that is done.

`features/belong.py` says which changed lines are one change: near ones are joined
into one proposal, the others name in `needs` the proposals they cannot do without.
`accept` and `reject` always take what belongs together. `/api/chat/settle` answers
with `step`, what the decision did to the copy; the page keeps it in the step of the
undo (`with` or `deed`), and Ctrl+Z sends it to `/api/chat/unsettle`. Tested in
`tests/test_belong.py`.

The chat (`features/chat.py`, `static/features/chat.js`) is tested with
`tests/fake_agent.js`, which speaks the protocols of both tools and does what
the message says; the tests never start the real ones. `PE_CHAT_AGENTS` names
other commands for the agents, and `PE_CHAT_NO_SANDBOX=1` leaves out bwrap.

The reader of a PDF (`features/referee.py`, `static/features/referee.js`) opens
the page on a stand-in `review.tex` in `~/.config/paper-editor/referee/<hash>/`,
with `class="referee"` on the body. `features/pdflinks.py` reads the links and the
outline, which poppler's tools leave out. While a PDF is open, `refuses()` stops the
requests that ask a service on the network: a new one of these goes in its list `AWAY`.
Its server side alone is tested with `python3 -m unittest tests.test_referee`.

The diagrams are in `static/features/diagrams-core.js` (reads and edits a protocol
or a TikZ picture as text, without a page; each edit changes only the characters it is
about), `static/features/diagrams.js` (the two tabs) and `features/diagrams.py`
(typesets one picture and says where its nodes are). `addFigTab()` in `app.js` gives
the figure window a tab from a feature's own file, and `ADD_MENU` an entry in the
**+** menu.

Games are written on the page by `static/features/games.js`. It moves the body of the
figure window into the figure's block (`FV.page` is set while it stands there), so both use
one editor. `sync()` puts what is written into the page's text on every `commit()`, and a
step of the editor is a step of the paper's undo, which remembers the line it was in.

`static/features/nextgame.js` adds the next games: `/next`, `/oracle` and `/reduction`,
the shading of what changes, and the hops (Ctrl+Alt+F). A group is a game with its
oracles; it is copied and compared as one. The shading is never written to the paper.

`static/features/tables.js` does the same for tables: `/table`, the bar over the cells and
a click on a cell. The cells are those of the figure window (`cellField`, `cellKey`), so a
cell nobody edits keeps its source. `why(src)` says why a table is not edited there.
What is done to the grid (merge, split, lines, moving, the width, reading CSV) is in
`static/features/tablecore.js`, which runs without a page: `grid(t)` gives the cells by row and
column, with `under` for those a `\multirow` covers. In `tables.js`, `act(change, …)` makes one
change and one step of undo, and puts a missing package into the preamble in the same step.
`paint()` draws a table for the page and for its preview, so nothing moves when it is opened.

The checks for cryptography papers are in `static/features/checks-core.js`,
which runs without a page. To see what they say about a paper on disk (it is
only read):

    node tests/checks_on.js path/to/main.tex            # how many of each kind
    node tests/checks_on.js path/to/main.tex game-set   # the findings of a kind, or: all

The panel Submission reads its rules from `features/submission-venues.json`. For a new
venue, read its page, and give `source`, `read` (the day) and in `unconfirmed` each rule that you
did not find there. `tests/test_submit.py` builds a paper and its archive:

    python3 -m unittest tests.test_submit

## The frame, and how a feature stands in it

`static/frame.css` holds the colours, sizes and type, and one look for buttons, cards, lists, menus and strips.
`static/frame.js` holds the header, the left column, the place of the text, the views and Alt+X.
`static/features/00-panels.js` holds the right side.
A feature writes no colour of its own. It takes `--ground`, `--card`, `--ink`, `--faded`, `--hair` (a line for the eye only), `--edge` (the edge of a control), `--salient` (links and what is chosen), `--popout` (needs attention), `--critical`, `--ok`, `--result`, `--definition`, `--ai` and `--author-1` to `--author-3`, and both themes follow.

**The right side** holds one thing at a time.

```js
addPanel({ id: 'notes', title: 'Notes', group: 'review', keys: ['C-M-9'], open(el) { /* draw into el */ }, close() {} });
setPanelBadge('notes', 3);
```

`group: 'review'` puts it behind Review in the header, as one of its tabs, and its count is added to the number at the word.
`group: 'chat'` puts it behind AI chat. Without a group it is an entry of the § menu.
`openPanel(id)`, `closePanel()` and `togglePanel(id)` do what they say. Esc closes it and gives the cursor back to the text.
The element is kept, with the place it was scrolled to. The right side is 360 px wide; the text moves only when there is no room beside it, and the line in view stays where it is.
A field that stays at the bottom, as in a chat: put a `.panel-scroll` and after it a `.panel-foot` into the element.

**A card** is one thing to judge or answer:

```html
<section class="card" tabindex="0">
  <div class="card-head"><span class="av a2" aria-hidden="true">M</span>Mina<span class="when">yesterday</span></div>
  …
  <div class="card-acts"><button class="primary">Reply</button><button class="quiet">Mark read</button></div>
</section>
```

A card has one `button.primary` at most, for what is done most. `aria-current="true"` marks the card whose place is shown in the text.
Lines to choose from are `.row-list > .row-item`, the chosen one with `aria-selected="true"`. Small filters are `.pills > button[aria-pressed]`. What an empty place says is a `.state`.

**The strip** under the header is for what has to be known, such as a save that was held back: `strip('mykey', 'Not saved: …', [['Go to it', run]], { kind: 'critical' })`, and `unstrip('mykey')` when it is settled (static/features/strip.js). It comes back when a passing message has covered it, and closing it is an answer. What only confirms something is a `toast(text)`.

**The left column:** `leftTab({ id, title, draw(el) })` adds a tab.

**F6** goes round the parts in `PARTS` (`static/features/focus.js`), and `goPart(name)` goes to one. The menu of the co-authors is `static/features/people.js`.

**A command** is an entry of `ACTION_DEFS` (then `applyKeymap()`). Alt+X finds it by its name and by `ALIASES[id]`, the other and old names; `SHORT[id]` is its name in that list when the full one is long. Every action has to be reachable this way.

**A dialog** takes the focus, closes with Esc and gives the focus back. The page does this for the boxes listed in `MODALS` in `app.js`.

**A question** is asked in the page, never with `confirm()` or `prompt()`: `await sure(title, text, yes)` gives true or false (`yes` is the word on the button), `await askLine(title, value, yes)` a line or null, `await ask({ title, text, buttons })` the button chosen. They are asynchronous. A call without `await` goes on before the answer, so check every caller when one of them is put into older code. In the tests `page.dialogAnswer` answers `sure()`, `window.ANSWER` is the line, and `page.askAnswer` names the button.

**Settings** are pages (`static/dialogs.js`):

```js
settingsPage({ id: 'chat', title: 'AI chat', draw(page) { page.append(setLine('Agent', control, 'Why one would change it')); } });
writingSwitch({ text: 'Close brackets', get: () => PAIRS.on, set: (on) => setPairs(on) });   // a line of "While you type"
```

`draw` runs each time the page is shown, so it clears what it drew before. `pickOne({ label, choices, value, run })` chooses one of a few, `switchBtn(text, on, run)` turns one thing on or off. A setting works at once; no page has a button to save it.

**An empty place** says what will stand there and how to begin: `emptyState(title, text, action)`. When something could not be read, say that, and not that there is nothing.

`node tests/e2e.js layout:` opens every panel and menu at three sizes and fails when a control is covered, cut off or outside the window. A new panel is found by itself.

## Rename

`static/features/renamecore.js` (`RENAME.find`) lists the places of a symbol, a
macro or a label in a set of texts, with what each stands in and whether it is
ticked by itself; it needs no page. `static/features/rename.js` is the panel, and
`renameThis({ what: { kind: 'label', name }, choices: [], at: null })` opens it
for a given name. `features/rename.py` tells a section where the symbol means
something else. The change goes through `applyEdits` (blockmenu.js), one step.

## Cards and the statement in view

`static/features/inview.js`. `paperMap()` has the statements and proofs of the
paper as it is now (each proof with the statement it proves), kept until a text
changes; `usesOfLabel` says where a label is used. `openCard({ parts, go, anchor })`
shows a card, `go` is what Alt+. does while it is open.
`features/symbolcard.py` finds the sentences that say what a symbol is, on the
index of paperindex.py. The number of uses is `usesOf` (rename.js), so it is
that of Rename.

Replace all is `replaceAllMatches()` in app.js; its two ends are
`static/features/replaceleft.js`: `placesLeft()` searches the files after the
change and names what still stands there, `restOf()` finds a symbol where the
page has no formula to search (the lines of a `\procedure`), as Rename does,
and `findFiles()` gives the files the bar searches in the LaTeX view, where a
match is `{ file, a, b }`.

The held statement lies over the text. `chromeBottom()` and the scroll padding
(`--held-height`) count it with the bars, so whatever brings a place into view
keeps it clear of both. Where the cursor's line would be under it, it hides.

## Typing

`static/features/typing.js` turns typed marks into structure (`# `, `Theorem. `,
`\section{…}`, `**bold**`, `TODO: ` and the like). Each trigger is tried only at
its own key, so an ordinary letter costs nothing; `node tests/typing_delay.js`
measures it on a paper of 50 pages, and with `50 90 reading` while the paper is
read aloud. What was typed is put in the text first and
the change is one step after it (`fire`), so the first Ctrl+Z or Backspace gives
back exactly what was typed.

A letter can also wait for the style sheet. A rule such as
`body:has(#box:not([hidden])) #other > *` makes the browser go through the whole
paper after any change of the page (a label, a badge), about 0.1 s on 50 pages.
Start the rule at the element itself, `#other:has(~ #box:not([hidden])) > *`, or
set a class.

An entry of the `/` list comes from a feature's own file:

    addSlash({ id: 'game', label: 'Game', words: ['figure'], hint: '', named: true,
      inside: false,            // offered in a theorem or a proof too
      when: () => true,         // left out while this is false
      run: (name) => putBlock('\\begin{figure}…' + PLACEHOLDER + '…') });

`words` are other words that find it, `named` lets the rest of the line be its
name (LaTeX, given to `run`), and a second argument names the entry it goes
before. `run` is called with the cursor on the empty line, inside one step of
undo. `putBlock(src)` puts LaTeX there and leaves the cursor where `PLACEHOLDER`
stood; `run` gives false when nothing could be made, and what was typed is back.
`intoPreamble(line, after)` adds a line to the preamble in the same step
(call it in `structuralHere`). `openList` draws a list at the cursor with the
same keys.

`static/features/formula.js` writes a formula in its place. It takes the drawer's
textarea (`openDrawer`, `FORMULA_BOX` in `app.js`) for the formulas of the text;
the figure window, citations and other LaTeX keep the drawer. The box holds what
is between the marks, so read `drawerSource()` for the LaTeX as it would be
applied, not `#drawer-src`. `formulaSource(src, text)` gives the source for a
new text and returns `src` itself when nothing was changed.

`contentcheck.py` compares a converted paper with its original before anything
is written (`plan_convert` in `server.py`): pure functions on text, which share no
code with `convert.py`, so that a fault there cannot hide itself. Its docstring
lists what it promises. Whatever `convert.py` leaves out it must hand over with
its exact text (`left`), and the author reads it in the messages. When the check
refuses a conversion, repair `convert.py`; do not loosen the check.

`static/features/symbols.js` writes symbols typed as characters as LaTeX:
`symbolsToLatex(text, keep)` is called by `ser`, `UNI_MATH` and `MATH_LETTERS`
are its tables, `joinFormulas` puts the pieces of a paste into one formula, and
`loadSymbols` adds amssymb to the preamble when a symbol needs it.

`static/features/formulakeys.js` adds to that box: the list of commands
(`MATHS_NAMES` and the paper's macros), the line that defines an unknown macro
(`unknownCommands`, `commandKnown`), and equations over several lines
(`alignLines` puts the `&`, `numberFormula` gives or takes the number).
`FX.done()` is Enter or `$` in the box: it asks for unknown macros, then leaves.
`applyDrawer` calls `FX.before(src)` after it has taken the step of undo; there
the new macros go into the preamble (`macroIntoPreamble`: after the last
definition, in `main.tex` or in the file of notation it reads), so that one
Ctrl+Z takes back the formula and its macro.

`static/features/deadkeys.js` turns ², î and ã, as dead keys give them, into ^2,
^i and ~a, only where `inMaths(text, at)` says so. What AltGr types reaches every
listener without Ctrl and Alt (top of `app.js`), so no shortcut has to look for it.

`citing.js` opens the same list for `[@`, `\cite{` (and its kin) and `\cref{`
(and its kin). What is typed stays in the text and is the search; `put` turns
it into the command in one step of undo. `/api/citefind` (`features/citing.py`)
never waits for cryptobib: while its index is made, or it is still downloaded,
the answer is from the small `.bib` files and says so (`reading`). Only Tab
sends the words to Crossref and arXiv. A list of another kind gives `openList`
its own `id`, `cls`, `foot` and `key(e)`.

A hole, `% TODO: …`, is a comment that the page shows and lets the author write
in (`holeOf` in `app.js`).

## Changing the structure

`static/features/papertext.js` reads the texts of the files without a page:
environments, labels with every place that refers to them, and the numbers
LaTeX will give (`count`; where it cannot be told whether a counter steps, the
counter is `lost` and gives no number, since none is better than a wrong one). `static/features/blockmenu.js` plans a change as a list
of edits `{ file, from, to, text }`, so that it can say beforehand what will
change, and `applyEdits(edits, at)` makes them one step of undo with the cursor
where it was. A change made from a panel has no cursor in the paper: its step
takes `at` along (`place`), and one from the find bar takes the cursor from
before the bar (`caretBeforeFind`), so that an undo goes back there.

`static/features/numbers.js` keeps the numbers between two builds. `count` steps
the counters as LaTeX does, in the text without the parts that the version leaves
out; `liveNumbers()` runs before each drawing and, through `numbersSoon()`, after
a pause in the typing. It counts the text of the last build as well (`good.json`
of the repair feature, sent as `DOC.numbers.built`): a counter that came out
otherwise than in the `.aux` is not believed, and its new labels show their names.
The results go into `DOC.aux.labels` and `DOC.aux.cites`, so everything that
prints a number has them; `numberState(key, cite)` gives `ok`, `wait`, `name` or
`gone`. Citations are numbered by BibTeX alone (`features/numbers.py`), run on an
`.aux` of the keys in the cache folder. `takeNumbers()` puts the numbers of a
build in while its user types; `load()` follows at the next pause. After an undo
they are as before. In an entry of `openList`, `head`, `mark(row, box)`,
`place(box)` and `closed()` are optional.

## Structure and failed builds

`static/features/repair-scan.js` reads the marks of a source that come in
pairs; it needs no page, so Node can use it. `STRUCT.broken(was, now)` compares
two texts, so a file that the reader never understood raises no alarm. Every
edit of the page calls `snapshot()`, which sends the event `paper-edit`, and
`repair.js` compares the files right after it. `features/repair.py` holds the
table of LaTeX errors (`HINTS`), the lock around a build and the last version
that built (`.paper-editor/cache/good.json`).

A step of the undo holds the whole text of every file. When the page takes a
changed text from the disk (`load()`), `FOLLOW.mark` (`static/features/follow.js`)
notes it on the older steps, and `FOLLOW.step` puts it into a step before
`restore()` goes back to it: `Ctrl+Z` never takes a co-author's words out.

    REPAIR_SEEDS=1,2,3 REPAIR_OPS=26 REPAIR_BUILD=1 node tests/e2e.js 'repair: random'

makes random edits beside every kind of mark, runs LaTeX after each and prints
the edit that broke the paper. Run one seed a process, side by side.

## Torture and property tests

`tests/random_edits.js` tests the first promise of the editor, that saving
never changes text that was not edited. Each seed gives a paper with odd
spaces, comments and line ends, and a row of edits made with real keys. The
test makes the same edits on the source text (`Model`, which knows nothing of
the page) and compares every file byte by byte, in the page after each edit and
on disk after each save. It prints its seed. `node tests/random_edits.js 1234
600` runs ten minutes from seed 1234, and `PAPERS=1 node tests/random_edits.js
1234` only that paper.

All torture tests use in-memory LaTeX, synthetic fixtures or temporary project
directories; **they never modify your manuscript**.

Quick:

    python3 -m unittest tests.backend_test tests.test_convert_contract tests.torture_conversion
    node tests/roundtrip.js tests/fixtures
    node tests/sentences.js
    node tests/torture.js --seeds=1,7,42,99 --cases=700
    E2E_SEEDS=17 E2E_OPS=18 node tests/e2e.js 'save torture:'

Intensive:

    TORTURE_CONVERSION_CASES=100 TORTURE_BACKEND_OPS=200 python3 -m unittest -v tests.backend_test tests.torture_conversion
    node tests/torture.js --seeds=1,7,42,99,2026,8192 --cases=2000
    E2E_SEEDS=1,2,3,4,17,31 E2E_OPS=100 node tests/e2e.js 'save torture:'
    node tests/e2e.js

The parser fuzzer generates valid and incomplete LaTeX. It checks exact token
and segment round trips, including accents, equations, tables and games. A
failure prints the seed, the case and the source that reproduces it. The
metadata fuzzer generates seven kinds of front matter and checks titles,
authors, affiliations, keywords, abstract, running title and
acknowledgements. Conversion is tested for every target class, named and
anonymous. Backend tests use the real HTTP API: concurrent and repeated saves,
stale hashes, history, invalid paths, metadata overrides, missing classes,
output folders and overwrites. Browser fuzzing simulates editing, undo, save
conflicts and outside changes, and prints the seed and operation trace on a
failure.

## CI

There is none. The project has no GitHub Actions workflows; run the quick
and intensive commands above locally before pushing.

## Electron window

`./run` opens the editor in the Electron window of `shell/` by default
(`--browser chrome-app` gives the Chrome app window). Without its application menu,
every key reaches the page, including the ones Chrome keeps for itself
(Ctrl+W, Ctrl+Tab, Ctrl+T, Ctrl+N). F12 opens the developer
tools. `desktopName` in `shell/package.json` names the visible desktop entry,
so the window shares the launcher's icon in the dock.

    npm install --prefix shell
    node shell/node_modules/electron/install.js    # if npm skipped the download
    shell/node_modules/electron/dist/electron shell --probe          # which reserved keys reach a hidden page
    shell/node_modules/electron/dist/electron shell --smoke <URL>    # the editor in a hidden window: loaded, console errors, whether prompt dialogs fit

Without Electron installed, the default falls back to the Chrome app
window. `shell/preload.js` supplies `prompt()` (Electron has none) and a find
for Ctrl+F in the source view. `shell/icon.png` is made from
`static/icon.svg` with `rsvg-convert -w 256`, since Electron reads no SVG. The window keeps its profile in `~/.config/paper-editor/electron-profile`.

## Debugging TeX builds

`PAPER_EDITOR_DEBUG=1 ./run /path/to/paper` keeps the full `latexmk` output,
the main document's `.log`/`.aux`, and the temporary `figs.tex`/`figs.log`/
`figs.aux` in `<paper>/.paper-editor/debug/`, one timestamped folder per
build. Debug data can contain paper text and is excluded from Git. Failed
figure builds print the TeX error in the terminal. If an aborted build left an
unreadable main `.aux`, the editor keeps its old contents under
`.paper-editor/cache/bad-aux/` and retries `latexmk -g` once. The editor waits
while another `latexmk` works in the folder, but that one does not wait for the editor.

## Internals worth knowing

- History snapshots live in `.paper-editor/history`. Deleting one, or
  clearing them all, never touches source files or Git commits.
- Two-column mode is a reading flow: it groups source blocks into
  approximate spreads instead of copying the PDF's page breaks.
- The game editor blocks moves across LaTeX layout wrappers so minipages and
  column breaks stay valid. Its undo history is separate from the paper's.
- `tests/convert_matrix.py` generates the venue variants used by the
  fixture-based conversion tests.

## Screenshots and demos

`tests/record_demos.js` records every GIF of `docs/demos` and every picture of
`docs/screenshots`, by driving headless Chrome over a built copy of
`docs/demo-paper`. It needs latexmk and ffmpeg. Record again after a change to
how the page looks:

    node tests/record_demos.js                 # everything, one after the other
    node tests/record_demos.js game-editor     # those whose name contains a word
    for i in 1 2 3 4 5 6; do DEMO_SHARD=$i/6 node tests/record_demos.js & done; wait   # six at a time

The demos run in real time, so the parallel form is much faster. Each run first waits
about a minute until the new browser profile can hyphenate. A demo that
cannot do one of its steps prints `FAIL` with the reason.
