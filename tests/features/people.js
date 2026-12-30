// Tests of static/features/people.js: the menu behind the letters of the co-authors.
'use strict';
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, untouched }) => {
  const git = (env, ...args) => execFileSync('git', args, { cwd: env.paper, stdio: 'ignore',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'Ana', GIT_AUTHOR_EMAIL: 'ana@example.org', GIT_COMMITTER_NAME: 'Ana', GIT_COMMITTER_EMAIL: 'ana@example.org' } });
  // two people commented, so the header shows their letters
  const two = async (env, page) => {
    env.write('comments.jsonl', ['Ana', 'Ben'].map((by, i) => JSON.stringify({ id: 'c' + i, t: '2026-12-01T10:00:00Z', by, do: 'comment', at: { file: 'main.tex', kind: 'para', quote: 'lazy dog', before: '', after: '' }, text: 'Which dog? ' + by }) + '\n').join(''));
    await page.waitFor(`CO.threads.length === 2`, 9000, 'the comments');
    await page.waitFor(`!$('#people').hidden`, 4000, 'the letters');
  };
  const shows = (page, text) => page.waitFor(`PANELS.shown === 'coauthors' && $('#panel-coauthors').innerText.includes(${JSON.stringify(text)})`, 8000, 'the panel to show ' + text);
  const pressed = (page) => page.eval(`$('#panel-coauthors .co-views [aria-pressed="true"]').dataset.view`);
  return {
    async 'people: the letters open a menu: since you last read, comments, send'(env, page) {
      git(env, 'init', '-q', '-b', 'main'); git(env, 'add', '-A'); git(env, 'commit', '-qm', 'First version');
      await two(env, page);
      await page.click('#people');
      eq(await page.eval(`[...document.querySelectorAll('#peoplemenu button')].map((b) => b.firstChild.data).join('|')`), 'Since you last read|Comments|Look for their changes|Send to co-authors…', 'the entries');
      has(await page.eval(`$('#people-comments').innerText`), '2 open', 'the count');
      eq(await page.eval(`(() => { const r = $('#peoplemenu').getBoundingClientRect(); document.documentElement.style.overflowY = 'scroll'; return r.right <= document.documentElement.clientWidth - 4; })()`), true, 'its right border is beside the scroll bar');
      await page.click('#people-comments');
      await shows(page, 'Which dog? Ben');
      eq(await page.eval(`$('#peoplemenu').hidden`), true, 'the menu closes');
      await page.click('#people'); await page.click('#people-since');
      await shows(page, 'You have not marked');
      eq(await pressed(page), 'since');
      await page.click('#people'); await page.click('#people-send');
      await shows(page, 'This paper has no shared repository');
      eq(await pressed(page), 'send');
      untouched(env);
    },
    async 'people: from the keyboard, the panel takes the focus; Alt+X has the two views'(env, page) {
      await two(env, page);
      await page.eval(`$('#people').focus()`);
      await page.key('Enter');
      await page.waitFor(`!$('#peoplemenu').hidden`, 3000, 'the menu');
      await page.key('ArrowDown'); await page.key('ArrowDown'); await page.key('Enter');
      await shows(page, 'Which dog? Ana');
      await page.waitFor(`$('#panel').contains(document.activeElement)`, 3000, 'the focus in the panel');
      await page.command('send');
      await shows(page, 'This paper has no shared repository');
      await page.command('since');
      await page.waitFor(`$('#panel-coauthors .co-views [aria-pressed="true"]').dataset.view === 'since'`, 4000, 'since');
      untouched(env);
    },
  };
};
