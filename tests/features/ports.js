// The port of a paper: the words a closed window left come back at the next
// start, and Open… goes to the program that has the paper open.
'use strict';
const fs = require('fs'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
module.exports = ({ eq, has, sleep }) => {
  const ROOT = path.dirname(path.dirname(__dirname));
  const free = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  // a program started as from the menu, without a port, and with no window of its own
  const start = async (env, first, file) => {
    const srv = spawn('python3', ['-u', path.join(ROOT, 'server.py'), file, '--no-open'], { stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, HOME: env.dir, XDG_CONFIG_HOME: path.join(env.dir, 'config'), PE_NO_RELOAD: '1', PE_FIRST_PORT: String(first) } });
    let log = '';
    srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
    for (let i = 0; i < 200; i++) { const m = /on http:\/\/127\.0\.0\.1:(\d+)/.exec(log); if (m) return { srv, port: +m[1], stop: () => new Promise((r) => { srv.once('exit', r); srv.kill(); }) }; await sleep(100); }
    srv.kill();
    throw new Error('did not start: ' + log);
  };
  const paper = (env, name, words) => {
    const file = path.join(env.dir, name, 'main.tex');
    fs.mkdirSync(path.join(env.dir, name, '.paper-editor'), { recursive: true });
    fs.writeFileSync(path.join(env.dir, name, '.paper-editor', 'config.json'), '{"build": "true"}');
    fs.writeFileSync(file, `\\documentclass{article}\n\\begin{document}\n${words}\n\\end{document}\n`);
    return file;
  };
  const windowOn = async (env, page, port) => { const was = env.port; env.port = port; try { return await env.openPage({ cdp: page.cdp }); } finally { env.port = was; } };
  const shut = async (env, page) => {
    const i = env.pages.indexOf(page);
    page.dialogAnswer = true;
    await page.cdp.send('Target.closeTarget', { targetId: env.targets[i] });
    env.pages.splice(i, 1); env.targets.splice(i, 1);
    await sleep(800);
  };
  return {
    async 'ports: words left in a closed window come back when the paper is started again'(env, page) {
      const first = await free(), radish = paper(env, 'radish', 'Radishes are red.'), leek = paper(env, 'leek', 'Leeks are long.');
      const on = [];
      const go = async (f) => { const p = await start(env, first, f); on.push(p); return p; };
      try {
        const a = await go(radish), b = await go(leek);
        eq(a.port, first, 'the usual port');
        let w = await windowOn(env, page, b.port);
        await w.select('Leeks are long', 'end');
        await w.typeKeys(' and green');
        await sleep(3600);
        await shut(env, w);
        await a.stop(); await b.stop();
        // alone now, and the port of last time is taken by something else: it says so
        const block = net.createServer((s) => s.destroy());
        await new Promise((r) => block.listen(b.port, '127.0.0.1', r));
        const c = await go(leek);
        w = await windowOn(env, page, c.port);
        await w.waitFor(`/were not saved/.test($('#banner').innerText)`, 12000, 'it says that there are words elsewhere');
        has(await w.eval(`$('#banner').innerText`), `Port ${b.port}`, 'and where');
        await shut(env, w);
        await c.stop();
        await new Promise((r) => block.close(r));
        const d = await go(leek);
        eq(d.port, b.port, 'the port with the words');
        w = await windowOn(env, page, d.port);
        await w.waitFor(`/Leeks are long and green/.test($('#doc').innerText)`, 8000, 'the words are back');
        await w.save();
        has(fs.readFileSync(leek, 'utf8'), 'Leeks are long and green', 'and saved');
      } finally { for (const p of on) p.srv.kill(); }
    },
    async 'ports: Open… goes to the program that has the paper open'(env, page) {
      const leek = paper(env, 'leek', 'Leeks are long.'), b = await start(env, await free(), leek);
      try {
        const w = await windowOn(env, page, b.port);
        await w.select('Leeks are long', 'end');
        await w.typeKeys(' and green');
        await sleep(3600);
        await page.eval('chooseProjectDirectory()');
        await page.waitFor(`!$('#openbox').hidden`, 4000, 'Open');
        await page.eval(`$('#open-typed').hidden = false; $('#open-folder').focus()`);
        await page.typeKeys(path.dirname(leek));
        await page.key('Enter');
        await page.waitFor(`location.port === '${b.port}' && typeof ORDER !== 'undefined' && ORDER.length > 0`, 12000, 'the window goes to the other program');
        await page.waitFor(`/Leeks are long/.test($('#doc').textContent)`, 8000, 'the paper');
        has(await w.eval(`$('#doc').innerText`), 'Leeks are long and green', 'the first window has its words');
        eq(await (await fetch(`http://127.0.0.1:${env.port}/api/state`)).json().then((s) => s.paper.includes('leek')), false, 'the first program did not open it too');
      } finally { b.srv.kill(); }
    },
  };
};
