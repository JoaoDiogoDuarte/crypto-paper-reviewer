// Red lines under misspelled words that leave the words of the trade alone:
// in the paragraph with the cursor, the program marks them itself, as the
// browser's own checker knows neither "ciphertext" nor the names in the
// bibliography.  It asks what the keys Ctrl+. and Ctrl+, ask (spellCheck in
// app.js); where that has no dictionary, the browser's lines stay.
//
//   SPELL.known(word)   a word of the trade, an acronym, or a name in the bibliography
'use strict';
{
  // words of cryptography and of papers that general dictionaries lack
  const TERMS = new Set(`abelian adversarially aggregatable appended appendices arithmetization arithmetize arxiv asymptotics authenticator authenticators backdoored benchmark
    benchmarking benchmarks bijectively bilinear biometric bitlength bitlengths bitstring bitstrings bitwise blockchain blockchains blockcipher
    blockciphers bootstrappable ciphersuite ciphersuites ciphertext ciphertexts circuitry clawfree codeword codewords coercible coprime coset cosets
    cryptanalyse cryptanalysis cryptanalytic cryptanalyze cryptographer cryptographers cryptographic cryptographically cryptography cryptosystem
    cryptosystems dataset datasets decapsulate decapsulated decapsulates decapsulating decapsulation decapsulations decapsulator decisional decrypt
    decrypted decrypter decrypting decryption decryptions decryptor decrypts deduplication deniability deniable derandomization derandomize derandomized
    derandomizing determinantal differentiability discretization distinguisher distinguishers eigenvalue eigenvalues eigenvector eigenvectors encapsulate
    encapsulated encapsulates encapsulating encapsulation encapsulations encapsulator encrypter encryptions encryptor endianness endomorphism endomorphisms
    enumerable eprint equivocable equivocate equivocation existentially exponentiate exponentiation exponentiations extractability extractable extractor
    extractors factorizations falsifiable feistel forgeability forgeable galois gaussian gaussians generalizes hardcode hardcoded hashable hermitian
    homomorphic homomorphically homomorphism homomorphisms hybrids hyperplane hyperplanes indifferentiability indifferentiable indistinguishability
    indistinguishable indistinguishably injective injectively injectivity instantiable instantiation instantiations intractability invertibility invertible
    isogenies isogenous isogeny keygen keyless keypair keypairs keyspace keystream keystreams lattices lemmata lossiness malleability malleable
    measurability memoryless metadata microbenchmark microbenchmarks middlebox minimax moduli modulus multicast multiexponentiation multilinear multiparty
    multiplicatively multiset multisets multisignature multisignatures multivariate namespace negligibly nonadaptive nonce nonces noninteractive
    nonmalleability nonmalleable nontrivial nonuniform nonzero obfuscator obfuscators obliviousness offline online oracles pairings parallelizable
    parameterization parameterize parameterized parameterizes parametrization parametrized passcode permutations plaintext plaintexts polylogarithmic
    polynomially postprocessing precomputation precomputations precompute precomputed preimage preimages prepend prepended prepends preprint preprints
    preprocess preprocessing pretrained probabilistically programmability programmable provability provable provably prover provers pseudocode pseudonymity
    pseudorandom pseudorandomly pseudorandomness puncturable punctured puncturing quantified quasilinear querier rationals reducibility reduction
    reductions relinearization rerandomizable rerandomization rerandomize rerandomized rerandomizes resampled resampling resharing rewindable rewinding
    rewound runtime runtimes rushing samplable sampleable semantically semihonest sigma signcryption simulatability simulatable simulators solvability
    soundness sponge stateful statefulness stateless subexponential subexponentially subgroup subgroups sublinear submodule subprotocol subprotocols
    subroutine subroutines subset subsets succinctness superpolynomial surjective surjectivity symmetrically testbed thresholded thresholdize throughput
    tightness timestamp timestamped timestamps tokenized traceability transcripts transferability trapdoor trapdoors tuple tuples tweakable unbiased
    unbounded unclonability unclonable uncomputable undeniability unencrypted unforgeability unforgeable uninstantiable unlinkability unlinkable
    unobservability unpredictability untraceability untraceable updatable verifiability verifiable verifiably verifier verifiers website wellformed
    wellformedness whitebox witnesses workflow workflows zeroization zeroize zeroized`.split(/\s+/));
  const base = (w) => w.replace(/['’]s?$/, '');
  // names that schemes, assumptions and theorems are called by
  const PEOPLE = new Set(`Abe Bellare Bernstein Blum Boneh Brakerski Camenisch Canetti Cramer Damgard Damgård Diffie Dilithium Elgamal ElGamal Feistel Fiat Fischlin Fujisaki Gentry Goldreich Goldwasser Groth Hellman Impagliazzo Kiltz Kyber
    Lamport Lindell Lysyanskaya Merkle Micali Miller Naor Okamoto Paillier Pedersen Peikert Pointcheval Rabin Regev Rackoff Rivest Rogaway Schnorr Shacham Shamir Shor Shoup Vaikuntanathan Vaudenay Vercauteren Winternitz Yao Yung`.split(/\s+/));
  // the names in the bibliography, and the other words with a capital there
  let names = new Set(), of = null;
  const MARKS = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', v: '\u030c', c: '\u0327', u: '\u0306', H: '\u030b', r: '\u030a', k: '\u0328' };
  const LETTERS = { o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ss: 'ß', ae: 'æ', AE: 'Æ', aa: 'å', AA: 'Å', i: 'i' };
  const letters = (s) => s.replace(/\\(?:(["'`^~=.])\s*|([vcuHrk])(?=[\s{\\])\s*)(?:\{\s*\\?([A-Za-z])\s*\}|\\?([A-Za-z]))/g, (m, a, b, x, y) => ((x || y) + MARKS[a || b]).normalize('NFC'))
    .replace(/\\(ss|ae|AE|aa|AA|o|O|l|L|i)(?![A-Za-z])(?:\{\}|\s+)?/g, (m, a) => LETTERS[a]);
  const take = (into, src) => { for (const w of cleanTex(letters(src)).match(SPELL_WORD) || []) if (/^\p{Lu}/u.test(w)) into.add(base(w)); };
  // (the .bib files too: before the first build there is no printed bibliography)
  async function readNames() {
    const now = DOC && DOC.path + '\n' + AUXVER;
    if (!DOC || of === now) return;
    of = now;
    const found = new Set();
    for (const s of Object.values(DOC.bib || {})) take(found, String(s));
    try {
      const r = await fetch('/api/checks');
      if (r.ok) for (const t of Object.values((await r.json()).bib || {})) for (const m of t.matchAll(/^[ \t]*(?:author|editor|title)\s*=\s*(.*(?:\n(?![ \t]*(?:[\w-]+\s*=|\}|@)).*)*)/gim)) take(found, m[1]);
    } catch (e) { of = null; }
    names = found;
  }
  SPELL.known = (word) => {
    const w = base(word), low = w.toLowerCase();
    return /^\p{Lu}{2,}s?$/u.test(w) || TERMS.has(low) || (/s$/.test(low) && TERMS.has(low.slice(0, -1))) || PEOPLE.has(w) || (/^\p{Lu}/u.test(w) && names.has(w));
  };

  // ------------------------------------------------- the lines in the page

  let off = !(window.CSS && CSS.highlights), run = 0, timer = 0;
  const clear = () => { if (!off) CSS.highlights.delete('misspelled'); };
  async function check() {
    const n = ++run, ed = hostOf(getSelection().focusNode);
    if (off) return;
    if (!ed || document.activeElement !== ed || !mcUsable(ed) || ed.spellcheck === false) { clear(); return; }
    // (what stands at a formula or a reference with no space between is a piece of a word)
    const text = mcText(ed), words = [...text.matchAll(SPELL_WORD)].filter((m) => text[m.index - 1] !== '\uFFFC' && text[m.index + m[0].length] !== '\uFFFC');
    let bad;
    await readNames();
    try { bad = await spellCheck(words.map((m) => m[0])); } catch (e) { if (!(e instanceof TypeError)) { off = true; CSS.highlights.delete('misspelled'); document.documentElement.classList.remove('own-spelling'); } return; }
    if (n !== run) return;
    if (document.activeElement !== ed || mcText(ed) !== text) { soon(); return; }
    document.documentElement.classList.add('own-spelling');       // the browser's lines go
    const s = getSelection(), caret = s.isCollapsed ? mcOff(ed, s.focusNode, s.focusOffset) : -1;
    // not the word that is being written
    const ranges = words.filter((m) => bad.has(m[0]) && !(caret > m.index && caret <= m.index + m[0].length)).map((m) => mcRange({ ed, a: m.index, f: m.index + m[0].length }));
    if (ranges.length) CSS.highlights.set('misspelled', new Highlight(...ranges)); else clear();
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(check, 250); };
  document.addEventListener('selectionchange', soon);
  $('#doc').addEventListener('input', soon);
  $('#doc').addEventListener('focusout', () => { run++; clear(); soon(); });
}
