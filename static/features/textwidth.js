// The width of the text and of a column as LaTeX sets them, read from the class, its
// options and the preamble, without a build.  Checked against pdflatex for each
// form (tests/textwidth_test.js); null where the source does not tell it.
(function (root) {
  'use strict';
  const UNIT = { pt: 1, in: 72.27, cm: 28.4528, mm: 2.84528, bp: 1.00375, pc: 12, em: 10, ex: 4.3, truein: 72.27, truecm: 28.4528, truemm: 2.84528 };
  const PAPER = { letterpaper: [614.295, 794.97], legalpaper: [614.295, 1011.78], executivepaper: [523.96, 758.84], a4paper: [597.508, 845.047], a5paper: [421.1, 597.508], b5paper: [500.77, 711.32] };

  function dim(s) {
    const m = /^\s*(\d*\.?\d+)\s*([a-z]+)\s*$/.exec(String(s));
    return m && UNIT[m[2]] ? +m[1] * UNIT[m[2]] : null;
  }
  // "a, b={c,d}" -> [['a', null], ['b', 'c,d']]
  function options(s) {
    const out = [];
    let depth = 0, from = 0;
    for (let i = 0; i <= s.length; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
      else if (i === s.length || (s[i] === ',' && !depth)) {
        const [k, ...v] = s.slice(from, i).split('='), val = v.join('=').trim().replace(/^\{([\s\S]*)\}$/, '$1');
        if (k.trim()) out.push([k.trim(), v.length ? val : null]);
        from = i + 1;
      }
    }
    return out;
  }
  // the options given to geometry, in order; null when the paper does not load it
  function geometryOf(src) {
    const load = /\\usepackage\s*(?:\[((?:[^\][{}]|\{[^{}]*\})*)\])?\s*\{[^}]*\bgeometry\b[^}]*\}/.exec(src);
    if (!load) return null;
    let all = load[1] || '';
    for (const m of src.matchAll(/\\geometry\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) all += ',' + m[1];
    return options(all);
  }
  // { width, paper, sep, two } with what geometry changes; undefined: it cannot be told
  function geometry(opts, paper, twoside) {
    let left = null, right = null, width = null, bind = 0, sep = null, two = null, scale = .7;
    const pair = (v) => { const p = String(v).split(','); return p.length > 1 ? [dim(p[0]), dim(p[1])] : [dim(v), dim(v)]; };
    let land = false, bad = false;
    const need = (v) => { if (v === null) bad = true; return v; };
    for (const [k, v] of opts) {
      if (PAPER[k]) paper = PAPER[k];
      else if (/^[abc]\d+paper$|^(screen|ansi\w+)$/.test(k)) bad = true;
      else if (k === 'paper') { const p = PAPER[v] || PAPER[v + 'paper']; if (p) paper = p; else bad = true; }
      else if (k === 'paperwidth') paper = [need(dim(v)), paper[1]];
      else if (k === 'paperheight') paper = [paper[0], need(dim(v))];
      else if (k === 'papersize') paper = pair(v).map(need);
      else if (k === 'landscape') land = v !== 'false';
      else if (k === 'portrait') land = v === 'false';
      else if (k === 'pass') return null;
      else if (k === 'twocolumn') two = v !== 'false';
      else if (k === 'onecolumn') two = v === 'false';
      else if (k === 'twoside') twoside = v !== 'false';
      else if (k === 'columnsep') sep = need(dim(v));
      else if (k === 'bindingoffset') bind = need(dim(v));
      else if (/^include(mp|all)$/.test(k) && v !== 'false') bad = true;
      else if (/^(left|lmargin|inner|innermargin)$/.test(k)) left = need(dim(v));
      else if (/^(right|rmargin|outer|outermargin)$/.test(k)) right = need(dim(v));
      else if (k === 'margin') { left = right = need(pair(v)[0]); }
      else if (k === 'hmargin') [left, right] = pair(v).map(need);
      else if (/^(width|textwidth|totalwidth)$/.test(k)) width = need(dim(v));
      else if (/^(total|text|body)$/.test(k)) width = need(pair(v)[0]);
      else if (k === 'scale' || k === 'hscale') { scale = parseFloat(v); width = null; if (!(scale > 0)) bad = true; }
      else if (/^(hdivide|divide|hmarginratio|marginratio|ratio|reset)$/.test(k)) bad = true;
    }
    if (bad) return undefined;
    const P = (land ? Math.max(...paper) : paper[0]) - bind;
    if (left !== null && right !== null) width = P - left - right;
    else if (width === null && (left !== null || right !== null)) {
      if (twoside) return undefined;
      width = P - (left ?? right) - P * (1 - scale) / 2;
    } else if (width === null) width = P * scale;
    return width > 0 ? { width, sep, two } : undefined;
  }

  // One column of the paper, or the whole text (star), in pt: { room, two, scale }, where
  // scale is the size of its letters to those of 10 pt.  docclass is "class/options".
  function of(docclass, src, star) {
    const [cls, opts = ''] = (docclass || 'article').split('/'), list = opts.split(',').map((o) => o.trim()), has = (o) => list.includes(o);
    const plain = /^(article|report|book|elsarticle|amsart|llncs|IEEEtran)$/.test(cls);
    const scale = cls === 'IEEEtran' || plain ? (has('12pt') ? 1.17 : has('11pt') ? 1.095 : 1) : 1;
    const text = src.replace(/\\begin\{(figure\*?)\}[\s\S]*?\\end\{\1\}/g, '');       // columns inside a figure are its own
    if (/\\(newgeometry|begin\s*\{multicols\*?\}|addtolength\s*\{?\s*\\(textwidth|hsize))/.test(text) || /\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\b(typearea|vmargin|anysize|a4|savetrees)\b/.test(src)) return null;
    let two, width, sep = 10;
    if (cls === 'IEEEtran') {
      two = !has('onecolumn') && !list.some((o) => /^draftcls/.test(o)); sep = 12;
      width = two || !list.some((o) => /^draftcls/.test(o)) ? 516 : 469.8;
    } else if (cls === 'acmart') {
      two = list.some((o) => /^(sigconf|sigplan|siggraph|sigchi)$|=(sigconf|sigplan|siggraph|sigchi)$/.test(o));
      if (geometryOf(src)) return null;
      return { room: two ? (star ? 570 : 271) : 419, two, scale: 1 };
    } else if (cls === 'elsarticle') {
      two = has('twocolumn') || has('5p'); sep = has('5p') ? 18 : has('3p') ? 24 : 10;
      width = has('5p') ? 522 : has('3p') ? 468 : has('1p') ? 384 : null;
    } else two = has('twocolumn');
    const paper = PAPER[list.find((o) => PAPER[o])] || PAPER.letterpaper;
    if (width === undefined || width === null) {
      if (cls === 'amsart') width = 360;
      else if (cls === 'llncs') width = two ? null : 347;
      else if (/^(article|report|book|elsarticle)$/.test(cls)) width = two ? Math.floor(paper[0] - 2 * 72.27) : has('12pt') ? 390 : has('11pt') ? 360 : 345;
      else width = two || has('iicol') ? null : { iacrcc: 388, iacrj: 388, iacrtrans: 388, 'lipics-v2021': 398, svjour3: 371, 'sn-jnl': 363 }[cls] ?? null;
    }
    const geo = geometryOf(src);
    if (geo) {
      const g = plain ? geometry(geo, paper, has('twoside') || cls === 'book') : undefined;
      if (g === undefined) return null;
      if (g) { width = g.width; sep = g.sep ?? sep; two = g.two ?? two; }
    }
    const full = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{[^}]*\bfullpage\b[^}]*\}/.exec(src);
    if (full) {
      if (!plain) return null;
      width = paper[0] - 2 * (/\bcm\b/.test(full[1] || '') ? 42.68 : 72.27);
    }
    if (/\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\ba4wide\b/.test(src)) {
      if (cls !== 'article' || two) return null;
      width = has('12pt') ? 460.7 : has('11pt') ? 442.7 : 424.6;
    }
    const set = [...src.matchAll(/\\(?:setlength\s*\{?\s*\\textwidth\s*\}?\s*\{([^}]*)\}|textwidth\s*=?\s*(\d[\d.]*\s*[a-z]{2}))/g)].pop();
    if (set) width = dim(set[1] ?? set[2]);
    const gap = [...src.matchAll(/\\(?:setlength\s*\{?\s*\\columnsep\s*\}?\s*\{([^}]*)\}|columnsep\s*=?\s*(\d[\d.]*\s*[a-z]{2}))/g)].pop();
    if (gap) sep = dim(gap[1] ?? gap[2]);
    if (width === null || sep === null) return null;
    if (/\\twocolumn(?![A-Za-z])/.test(src)) { if (/\\onecolumn(?![A-Za-z])/.test(src)) return null; two = true; }
    else if (two && /\\onecolumn(?![A-Za-z])/.test(src)) return null;
    return { room: two && !star ? (width - sep) / 2 : width, two, scale };
  }
  const api = { of, options };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TEXTWIDTH = api;
})(typeof window !== 'undefined' ? window : this);
