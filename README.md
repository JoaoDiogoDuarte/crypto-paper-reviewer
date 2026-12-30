# Crypto Paper Reviewer

> [!WARNING]
> **This project is vibe-coded: an AI coding assistant wrote practically all
> of the code, tests and documentation.** I steered it and used it on my own
> papers, but I did not review every line, so expect rough edges. It works
> for me; it may not work for you. No support, no stability promises. The
> one thing it is tested hard for: saving never changes text you did not
> edit. Keep your paper under Git (or another backup) anyway.

Review a LaTeX paper as the paper itself. Your `.tex` files are shown as the
rendered paper, with typeset maths and the numbers of the PDF. You fix
things in place, and each save writes back only what you changed, then
rebuilds the PDF.

It is for people who write cryptography papers in LaTeX, alone or with
co-authors in one Git repository. It knows security games and pseudocode
(cryptocode, algorithmicx), cryptobib, and the classes of IACR, LNCS, IEEE, ACM,
USENIX, Springer Nature and LIPIcs. It runs on your own computer; there is no account and no server.

![A paper open for review](docs/screenshots/editor-light.png)

**[Install](#install)** · **[Use](#use)** · **[Limits](#limits)** · **[Demos](docs/demos.md)** · **[Guide](docs/guide.md)**

## What it does

**Fix text in place.** Type into the paper, make a phrase bold, save. The edit
lands in the `.tex` file the sentence came from, and the PDF rebuilds.

![Editing a sentence in place, then saving](docs/demos/typing-and-saving.gif)

**Edit games line by line, on the page.** Click a line of a game and type.
`if`, `for` and `return` typed as words become blocks, and `/next` on an empty line
copies the game as the next one. Tables are edited cell by cell in the same way.

![Two games side by side, with a line being edited](docs/screenshots/game-editor.png)

**Edit formulas with a live preview.** A click on a formula opens its LaTeX, and
`Enter` applies it.

![A formula open in its place](docs/screenshots/formula-editor.png)

**See the PDF or the source beside your place.** The PDF opens beside the text,
at the line of the cursor. The LaTeX view opens at the same sentence, and goes back to it.

![The PDF beside the text](docs/screenshots/pdf-beside.png)

And also:

- **Write a paper from its first line**: new papers for each venue, and headings,
  theorems, lists and formulas made by typing.
- **Cite and refer by searching** your `.bib`, Crossref or arXiv, and the
  paper's labels. Rename a symbol, a macro or a label in all files at once.
- **Work with co-authors through Git**: comments, suggestions, what changed since
  you last read, and a choice when two people changed the same sentence.
- **See what you changed**: a diff, a history of every save, and a merge when
  another program changes a file.
- **Look for slips**: games and variables that do not exist, symbols used before
  they are introduced, citations without an entry.
- **Full and short versions** from one source, each built to its own PDF.
- **Before you submit**: check the paper against the rules of a venue, look for
  names in an anonymous version, and make the source archive.
- **Convert to another venue**, optionally anonymous.
- **Read aloud**, with maths read as words.
- **Review a PDF** you were sent, and write the report beside it.
- **Ask an AI assistant** (Claude or Antigravity) about the paper. This is off until you turn it
  on for a paper; what it changes is a suggestion that you accept or reject.

The [demos](docs/demos.md) show many of these, and the [guide](docs/guide.md)
describes every feature, the keys and the settings.

<details><summary>Dark theme</summary>

![The same paper in the dark theme](docs/screenshots/editor-dark.png)

</details>

## Install

It is made and used on Linux. The code has branches for macOS that nobody has
tested, and Windows is not supported. You need:

- **Python 3**. It is used with 3.14; nothing in the code needs more than 3.8,
  but older versions than 3.14 have not been tried.
- **A TeX installation** with `latexmk` and `pdfcrop`, and the packages and the class of your paper.
- **poppler**, for `pdftoppm` and `pdftotext`.
- **Chrome or Chromium**. Firefox works too, with fewer keys reaching the editor.

Then get the program (the download is about 14 MB):

    git clone https://github.com/JoaoDiogoDuarte/crypto-paper-reviewer.git
    cd crypto-paper-reviewer

That is enough to start: there is nothing to build, and Python needs no packages. All else is optional:

| For | Install |
| --- | --- |
| a window of its own, in which every key reaches the editor (`Ctrl+W` and `Ctrl+Tab` too) | `npm install --prefix shell` (this downloads Electron and needs Node.js); if npm skips the download, `node shell/node_modules/electron/install.js` |
| comments, suggestions and sending to co-authors | `git` |
| spelling with cryptography words known | `hunspell` and a dictionary (the Electron window needs neither) |
| SVG pictures dropped into a paper | `rsvg-convert` |
| the AI chat | the command-line tool `claude` or `agy`, signed in, and `bwrap` for its sandbox |

Reading aloud works with the voices of your browser. For better ones that run on your computer:

    python3 -m venv .venv
    .venv/bin/pip install edge-tts piper-tts kokoro-onnx soundfile
    .venv/bin/python get_voices.py        # downloads about 700 MB of voice models

## Use

    ./run                                # the first screen: recent papers, a new one, a folder, a PDF
    ./run ~/papers/my-paper              # a paper's folder (finds the main file)
    ./run ~/papers/my-paper/main.tex     # or its main file
    ./run ~/papers/submission.pdf        # a PDF to review
    ./run --install-desktop              # adds it to the applications menu (Linux)

To try it without a paper of your own, start `./run` and press **Look at an example paper**.
You get a copy to change as you like. For your own paper, commit it in Git first.

The editor opens in a window of its own and can be reached only from your computer
(it listens on `127.0.0.1` and refuses requests addressed to any other host).
**Open…** in the § menu goes to another paper, and **Help** there says how to do the
most common things. Closing the window stops the editor, once a build in progress has
finished; `Ctrl+C` in the terminal stops it too. If you start it again on a paper that is
open already, you get another window of the program that runs, and **Open…** goes to that
program too.

It keeps its settings, history and caches for a paper in `<paper>/.paper-editor`, which
Git ignores, and your own settings in `~/.config/paper-editor`.

| Option | Meaning |
| --- | --- |
| `--main other.tex` | the main file, when the folder has several documents |
| `--browser electron` | the Electron window (the default; a Chrome app window when Electron is not installed) |
| `--browser chrome-app` | Chrome or Chromium as an app window |
| `--browser chrome` | Chrome or Chromium as a normal window |
| `--browser system` | your default browser |
| `--no-open` | open nothing; visit the address it prints yourself |
| `--keep-running` | go on when the window is closed (always so with `--no-open`) |
| `--port 8766` | another port. By default a paper keeps the one it had last, since the browser keeps unsaved edits per port; a new paper gets 8765, or a free one |
| `--cwd DIR` | the folder LaTeX runs in (the default is that of the main file) |
| `--state DIR` | where the paper's settings, history and caches go |

With `--port`, `--no-open`, `--keep-running`, `--cwd` or `--state` a program of its own is always started.

## Limits

- The page is not the PDF. It has the numbers, the structure and the look of the class, but
  its lines break elsewhere. Read the PDF before you submit.
- LaTeX that the page cannot show stands as its source or as a picture, and is edited
  as LaTeX. Slides (`beamer`) open in the LaTeX view only.
- The checks find slips, not errors of reasoning, and they can be wrong or miss something. This also
  holds for the search for names in an anonymous version.
- The rules of venues change every year. Each has its source and the day it was read;
  look at the venue's page as well.
- Two people do not type in one paper at the same time: what they exchange is commits.
- These send something out of your computer, and only when you use them: the AI chat, online voices, the
  search of Crossref and arXiv (the words you search for), fetching cryptobib, and Git.

## Development

Tests, how to debug TeX builds and how to record the pictures again are in
[docs/development.md](docs/development.md).

## License

The program itself is under [MIT No Attribution](LICENSE): do anything with it, no
notice required.

Two folders hold the work of others, which keeps its own licence:

- `classes/`: LaTeX classes and styles of IACR, LIPIcs and Springer Nature. Their
  licences (LPPL and CC0) are listed in [classes/README.md](classes/README.md).
- `static/vendor/`: KaTeX (MIT), and the fonts Inter and Fira Mono (SIL Open Font
  License) and Latin Modern (GUST Font License). The text of each licence stands beside the files.
