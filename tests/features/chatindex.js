// Tests of what goes along with a message to the agent, the search tool, the
// overview and what an answer took (features/paperindex.py, features/chat.py),
// through the requests of the page, with the fake agent.
'use strict';
const path = require('path'), fs = require('fs');
const FAKE = [process.execPath, path.join(__dirname, '..', 'fake_agent.js')];
process.env.PE_CHAT_AGENTS = JSON.stringify({ claude: FAKE, agy: FAKE });

module.exports = ({ eq, has, hasNot }) => {
  const DOC = '\\documentclass{article}\n\\begin{document}\n' + '\\section{One}\\label{sec:one}\nThe loss is $1/(N+1)$ here.\n\nAnother $x$.\n\n\\section{Two}\nLet $N$ be an integer.\n\\end{document}\n';
  const post = (page, at, body) => page.eval(`fetch('/api/chat${at}', { method: 'POST', headers: { 'X-Token': TOKEN }, body: JSON.stringify(${JSON.stringify(body)}) }).then((r) => r.json())`);
  const start = async (env, page) => {
    env.write('main.tex', DOC); eq((await post(page, '/on', { on: true })).on, true, 'on'); };
  async function send(page, body) {
    let d = await post(page, '/send', { agent: 'agy', ...body });
    if (d.error) return d;
    const id = d.id;
    for (let k = 0; k < 40 && d.state !== 'idle'; k++) d = await page.eval(`fetch('/api/chat/poll?chat=${id}&after=' + ${d.v}).then((r) => r.json())`);
    return page.eval(`fetch('/api/chat/poll?chat=${id}&after=0').then((r) => r.json())`);
  }
  const said = (d) => d.items.filter((x) => x.kind === 'text').map((x) => x.text).join('\n');
  const notes = (d) => d.items.filter((x) => x.kind === 'note').map((x) => x.text).join('\n');

  return {
    async 'chatindex: a quoted sentence brings its paragraph and the other uses of its symbols; a part can be left out'(env, page) {
      await start(env, page);
      const text = '> The loss is $1/(N+1)$\nCONTEXT';
      const seen = await post(page, '/along', { text });
      eq(seen.parts.map((p) => p.id).join(), 'around-1,symbols,outline', 'the parts');
      eq(seen.parts.every((p) => p.size > 0 && p.text && p.label), true, 'each with its size');
      const d = await send(page, { text, along: true, without: ['outline'] });
      eq(d.items[0].along.map((p) => p.id).join(), 'around-1,symbols', 'what was sent stands with the message');
      has(said(d), 'most likely defined at main.tex:', 'the definition');
      has(said(d), 'Let $N$ be an integer.', 'the other use');
      hasNot(said(d), 'Sections and statements of the paper', 'the part that was left out');
      const again = await send(page, { chat: d.id, text, along: true });
      eq(again.items.filter((x) => x.kind === 'user')[1].along.map((p) => p.id).join(), 'outline', 'the same passages are not sent twice in a chat');
      const plain = await send(page, { text });
      hasNot(said(plain), 'most likely defined', 'nothing goes along unless the page asks for it');
      eq(env.read('main.tex'), DOC, 'the file on disk');
    },

    async 'chatindex: unsaved edits are in the index'(env, page) {
      await start(env, page);
      const files = { 'main.tex': DOC.replace('Another $x$.', 'Another $x$, and\n$N$ in an unsaved line.') };
      const d = await post(page, '/along', { text: 'where is $N$ used?', files });
      has(d.parts.find((p) => p.id === 'symbols').text, 'unsaved line', 'the text of the page');
      eq(env.read('main.tex'), DOC, 'the file on disk');
    },

    async 'chatindex: the agent can search its copy, and still runs no command'(env, page) {
      await start(env, page);
      const d = await send(page, { text: 'COMMAND\nSEARCH an integer' });
      has(said(d), 'command: refused', 'a command');
      has(said(d), 'Let $N$ be an integer.', 'the line');
      has(d.items.filter((x) => x.kind === 'tool').map((x) => x.title).join(), 'Search the paper: an integer', 'the step');
      eq(env.read('main.tex'), DOC, 'the file on disk');
    },

    async 'chatindex: the overview is written once, corrected, marked where the paper changed, and only that part written again'(env, page) {
      await start(env, page);
      eq((await post(page, '/paper-overview', {})).missing.join(), 'The whole paper,One,Two', 'none yet');
      const d = await send(page, { text: 'x', write: 'overview' });
      has(notes(d), 'The overview was kept: 3 parts written.', 'kept');
      const file = path.join(env.state, 'overview', 'overview.md');
      has(fs.readFileSync(file, 'utf8'), 'About two, main.tex:7.', 'the file');
      eq(fs.readFileSync(path.join(env.state, 'overview', '.gitignore'), 'utf8'), '*\n', 'git ignores it');
      const have = await post(page, '/paper-overview', {});
      eq(have.changed.length + have.missing.length, 0, 'up to date');
      const mine = await post(page, '/paper-overview', { text: have.text.replace('About one', 'Corrected by hand') });
      has(mine.text, 'Corrected by hand', 'the correction');
      const bad = await post(page, '/paper-overview', { text: 'no parts' });
      has(bad.error, 'keep the lines', 'a text without its marks is refused');
      const files = { 'main.tex': DOC.replace('Let $N$ be an integer.', 'Let $N$ be a natural number.') };
      eq((await post(page, '/paper-overview', { files })).changed.join(), 'Two', 'the section that changed');
      const goes = await post(page, '/along', { text: 'hello', files });
      has(goes.parts[0].text, '(Changed since this was written: it may be wrong.)\n## Two', 'marked');
      const again = await send(page, { text: 'x', write: 'overview', files });
      has(notes(again), '1 part written', 'only that one');
      has(fs.readFileSync(file, 'utf8'), 'Corrected by hand', 'the others stay');
      const none = await send(page, { text: 'x', write: 'overview', files });
      has(none.error, 'up to date', 'nothing to write');
      eq(env.read('main.tex'), DOC, 'the file on disk');
    },
  };
};
