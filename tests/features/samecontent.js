// A conversion between venues says that the content is the same, or shows the
// places where it would differ and writes nothing (contentcheck.py).
'use strict';
const fs = require('fs'), path = require('path');
module.exports = ({ eq, has, hasNot, sleep, untouched }) => {
  const press = async (page) => {
    await page.key('p', { ctrl: true, alt: true });
    await page.waitFor(`!!document.querySelector('#md-body .target')`, 8000, 'the paper dialog');
    await page.eval(`(() => { const s = document.querySelector('#md-body .target'); s.focus(); s.value = 'ieee'; s.dispatchEvent(new Event('change')); })()`);
    await sleep(200);
    await page.click(`js:[...document.querySelectorAll('#md-body .convert button')].find((b) => /Convert/.test(b.textContent))`);
  };
  return {
    async 'same content: a conversion says what was compared'(env, page) {
      await press(page);
      await page.waitFor(`!!document.querySelector('#md-body .same')`, 60000, 'the answer');
      has(await page.eval(`document.querySelector('#md-body .same').textContent`), 'The same content as the paper', 'the line');
      const made = fs.readdirSync(path.join(env.paper, 'converted', 'ieee')).filter((f) => f.endsWith('.tex'));
      eq(made.length, 1, 'one new file');
      untouched(env, 'main.tex', 'sections/body.tex');
    },
    async 'same content: a conversion that would change the text writes nothing and shows the places'(env, page) {
      // a converter with a fault: it changes one word of the text
      const fault = path.join(env.dir, 'fault');
      fs.mkdirSync(fault);
      fs.writeFileSync(path.join(fault, 'sitecustomize.py'), [
        'import sys, importlib.abc, importlib.util, os',
        'class F(importlib.abc.MetaPathFinder):',
        '    def find_spec(self, name, path, target=None):',
        '        if name != "convert": return None',
        '        sys.meta_path.remove(self)',
        '        spec = importlib.util.find_spec("convert")',
        '        run = spec.loader.exec_module',
        '        def ex(mod):',
        '            run(mod); real = mod.convert',
        '            def bad(*a, **k):',
        '                t, w = real(*a, **k); i = t.index("\\\\section"); return t[:i] + "<b>Extra</b> words.\\n\\n" + t[i:], w',
        '            mod.convert = bad',
        '        spec.loader.exec_module = ex',
        '        return spec',
        'sys.meta_path.insert(0, F())', ''].join('\n'));
      await env.stopServer();
      const before = process.env.PYTHONPATH;
      process.env.PYTHONPATH = fault;
      try { await env.startServer(); } finally { if (before === undefined) delete process.env.PYTHONPATH; else process.env.PYTHONPATH = before; }
      await page.send('Page.navigate', { url: `http://127.0.0.1:${env.port}/` });
      await sleep(300);
      await page.waitFor(`typeof ORDER !== 'undefined' && ORDER.length > 0 && typeof PANELS !== 'undefined'`, 15000, 'the page');
      await press(page);
      await page.waitFor(`!!document.querySelector('#md-body .differs li')`, 30000, 'the places');
      const said = await page.eval(`document.querySelector('#md-body .convert').textContent`);
      has(said, 'Nothing was written', 'the reason');
      has(said, '<b>Extra</b> words.', 'the place, as text');
      hasNot(said, 'written and built', 'no success');
      eq(fs.existsSync(path.join(env.paper, 'converted')), false, 'nothing written');
      untouched(env, 'main.tex', 'sections/body.tex');
    },
  };
};
