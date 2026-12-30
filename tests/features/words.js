// One word for one thing: what is suggested, by a co-author or the assistant, is
// a suggestion everywhere; and what the finder (Alt+X) calls the commands.
'use strict';
const { execFileSync } = require('child_process');
module.exports = ({ eq, has, hasNot }) => ({
  async 'words: a suggestion is called that in every command, and "track changes" finds it; no two commands have one name'(env, page) {
    eq(await page.eval(`ACTION_DEFS.map((d) => d[1]).filter((t) => /propos(al|e)/i.test(t)).join('|')`), '', 'no command says proposal');
    await page.key('x', { alt: true });
    await page.type('track changes');
    await page.waitFor(`/Suggest changes/.test($('#palette').innerText)`, 4000, 'track changes finds it');
    await page.key('Escape');
    const twice = await page.eval(`(() => { const n = ACTION_DEFS.filter((d) => /^(chat|co|review|panel-chat|suggest)/.test(d[0])).map((d) => shortName(d[0], d[1])); return n.filter((x, i) => n.indexOf(x) !== i).join('|'); })()`);
    eq(twice, '', 'each has its own name');
  },
  async 'words: the History tab of a paper with commits says that it lists the saves, and where the commits are'(env, page) {
    const says = async () => { await page.eval(`showLeftTab('contents'); showLeftTab('history')`); await page.waitFor(`$('.sb-empty')`, 5000, 'the empty list'); return page.eval(`$('.sb-empty').textContent`); };
    hasNot(await says(), 'commits', 'no Git');
    const git = (...a) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.org', '-c', 'commit.gpgsign=false', ...a], { cwd: env.paper, stdio: 'ignore' });
    git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'First version');
    await page.eval(`showLeftTab('contents'); $('.sb-empty') && $('.sb-empty').remove()`);
    const t = await says();
    has(t, 'You have not saved in this program yet'); has(t, 'The Git commits of the paper are under Show what changed');
  },
});
