// The paper is laid out ahead of the reader (static/features/laid.js): a fast scroll shows text.
'use strict';
const LINE = (k) => `Words of paragraph ${k} say that $x_{${k}} \\le 2^{n}$ holds for every adversary, and they go on so that the paragraph has more than one line, as it has in a paper, with $\\Pr[G_{${k}}] = 1$ at its end.`;
const paper = () => '\\documentclass{article}\n\\usepackage{amsmath,amsthm}\n\\newtheorem{theorem}{Theorem}\n\\begin{document}\n'
  + Array.from({ length: 160 }, (_, k) => (k % 20 ? '' : `\\section{Part ${k}}\n\n`) + (k % 5 ? LINE(k) : `\\begin{theorem}\n${LINE(k)}\n\\end{theorem}`)).join('\n\n') + '\n\\end{document}\n';
module.exports = ({ eq, sleep }) => {
  async function open(env, page) {
    env.write('main.tex', paper());
    await page.eval('load(true)');
    await page.waitFor(`ORDER.some((s) => s.edit && s.src.includes('paragraph 159 '))`, 9000, 'the paper');
  }
  const ready = (page) => page.waitFor(`document.querySelectorAll('.page').length > 5 && !document.querySelector('.page:not(.known), .page.laying')`, 12000, 'all pages laid out ahead').catch(() => {});   // (that they are is not the check)
  const drawn = (k) => `ORDER.find((s) => s.edit && s.src.includes("paragraph ${k} ")).edit.querySelector(".chip").checkVisibility({ contentVisibilityAuto: true })`;
  return {
    async 'laid: in a scroll the paper far ahead is drawn already, and typing ends that'(env, page) {
      await open(env, page); await ready(page);
      await page.eval('scrollTo(0, 0)'); await sleep(1800);
      eq(await page.eval(drawn(150)), false, 'drawn in rest');
      await page.eval('scrollBy(0, 300)'); await sleep(100);
      eq(await page.eval(`[${[40, 90, 150].map(drawn)}].join()`), 'true,true,true', 'drawn in a scroll');
      await page.select('Words of paragraph 6 ', 'end'); await page.typeKeys('x'); await sleep(60);
      eq(await page.eval(drawn(150)), false, 'drawn while typing');
    },
    async 'laid: what was measured once is not measured again when it comes back into view'(env, page) {
      await open(env, page); await ready(page); await sleep(500);
      await page.eval(`(() => { const was = Element.prototype.getBoundingClientRect; window.SEEN = 0; Element.prototype.getBoundingClientRect = function () { if (this.classList.contains('base')) window.SEEN++; return was.call(this); }; window.unspy = () => { Element.prototype.getBoundingClientRect = was; }; })()`);
      await page.eval(`(async () => { for (let i = 0; i < 40; i++) { scrollBy(0, i < 20 ? 700 : -700); await new Promise((r) => requestAnimationFrame(r)); } })()`);
      await sleep(400);
      eq(await page.eval('(unspy(), SEEN)'), 0, 'pieces of formulas measured in the scroll');
      eq(await page.eval(`[...document.querySelectorAll('#doc .para.thm')].filter((p) => !p.parentElement.querySelector(':scope > .tint')).length`), 0, 'statements without their colour');
      eq(await page.eval(`[...document.querySelectorAll('.lineends + .lineends')].length`), 0, 'two breaks at one place');
    },
    async 'laid: a font that comes in has only the lines near the window measured, not the whole paper'(env, page) {
      await open(env, page); await page.waitFor(`document.fonts.status === 'loaded'`, 9000, 'the fonts'); await sleep(300);
      eq(await page.eval(`(async () => { const was = Element.prototype.getBoundingClientRect, far = new Set(); Element.prototype.getBoundingClientRect = function () { const r = was.call(this); if (this.classList.contains('base') && r.top > innerHeight + 2000) far.add(this); return r; };
        document.fonts.dispatchEvent(new Event('loadingdone')); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); Element.prototype.getBoundingClientRect = was; return far.size; })()`), 0, 'pieces of formulas far away measured');
    },
    async 'laid: a paper just opened is not read again for the build it came with'(env, page) {
      await open(env, page);
      eq(await page.eval(`(async () => { let at = null; const f = () => { at = AUXVER === DOC.auxver; }; document.addEventListener('paper-drawn', f, { once: true }); AUXVER = -1; await load(false); return at; })()`), true, 'known when the paper is drawn');
    },
    async 'laid: the text on screen stays where it is while the rest is laid out'(env, page) {
      await open(env, page); await sleep(500);
      await page.eval(`if (anchorHold) anchorHold(); ORDER.find((s) => s.src.includes('paragraph 82 ')).el.scrollIntoView({ block: 'center' })`); await sleep(400);
      if (await page.eval(`!document.querySelector('.page:not(.known)')`)) throw new Error('all laid out before the check began');
      const at = () => page.eval(`Math.round(ORDER.find((s) => s.src.includes('paragraph 82 ')).el.getBoundingClientRect().top)`);
      const before = await at();
      eq(before > 0 && before < 800, true, `in view, at ${before}`);
      await ready(page); await sleep(300);
      const after = await at();
      eq(Math.abs(after - before) <= 2, true, `the paragraph went from ${before} to ${after}`);
    },
  };
};
