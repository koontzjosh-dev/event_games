// Copied from Event Games/Slingshot/base/namefilter.js (same list the Google Sheet backend enforces). Edit there, then copy here.
/*! Slingshot name filter — blocks profanity, slurs, sexual/drug/violent terms, hate codes and contact info in player names.
 * Shared by the game (instant feedback) and backend/Code.gs (enforcement; build.py keeps that copy in sync).
 * Word lists are ROT13-encoded so this file doesn't read as a wall of slurs; add your own plain-text words via
 * theme.nameFilter = { block: ['word', ...], allow: ['innocentword', ...] }.
 * check(name) -> { ok: true } | { ok: false, reason: 'language' | 'contact' } */
var NameFilter = (function () {
  'use strict';
  var rot = function (s) { return s.replace(/[a-z]/g, function (c) { return String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97); }); };
  var STRONG = rot('nydnrqn nefrubyr nffpybja nffung nffubyr nffjvcr onqnff onyyont onyyfnpx onfgneq oqfz ornare orurnq ovngpu ovgpu oybjwbo obyybpx obaqntr obare obbo ogpu ohxxnxr ohyyfuvg ohggsnpr ohggubyr ohggcyht pnzrygbr pnztvey pyvg pbpnvar pbpxurnq pbpxfhpx pbaqbz penpxurnq phzfubg phzfyhg phag qnzavg qrrcguebng qvpxsnpr qvpxurnq qvpxjnq qvyqb qvys qvcfuvg qbhpur qehtqrny qhzonff rpfgnfl rerpgvba sntt snttbg snc snccvat sngnff spx sragnaly srgvfu sbbgwbo shpx shx shd sipx tnatonat trabpvqr tvys tbqnza tbqqnza tbbx tebcr tebcvat thazna unaqwbo urvy uragnv urebva uvtuns uvgyre ubybpnhfg ubbxre ubeal ubefrfuvg vaprfg wnpxnff wnpxbss wrexbss wvtnobb wvunq wvmm whatyrohaa xvpxnff xvxr xvyy xvyyzlfrys xvyylbhe xxx xyna ynovn yneqnff yfq znfffubbg znfgheo zrguurnq zvys zbyrfg zbatbybvq zbgures zheqre anxrq anmv arteb avtt avttn avte avccyr afsj ahqr ahqrf ahgfnpx baylsnaf betnfz betl cnrqb crqb crqbcuvy crav5 cravf cuhpx cvzc cbepuzbax cbea cebfgvghg chffl chfl dhrrs enturnq encr encvfg erpghz ergneq ergneqrq evzwbo fnaqavtt fpubbyfubbg fpebghz frysunez frzra frk frkg frkl furznyr fuvvg fuvg fuebbzf fvrturvy fxnax fyhg fznegnff fzrtzn fcnfgvp fcrez fgbarq fgbare fgevccre fhvpvqr greebevfg grfgvpy guerrfbzr gvggvr gvggvrf gvggl gbjryurnq genaal gjng hcfxveg intvan ivnten ivoengbe ihyin jnax jrgonpx juvgrcbjre juvgrcevqr juber knank kkk mvccreurnq').split(' ');
  var WORD = rot('nany nahf nefr nff nffrf onyyf orre ow oybbql obat obbmr ohttre ohgg ohggf puvax pag pbpx pbpxf pbbyvr pbba penc pebgpu phz qnza qvpx qvpxf qbat qehax qhzo qlxr snt sntf sneg snggl szy tgsb tlc uryy ubr ubrf ubzb vqvbg vfvf wnc xabo xlf yrfob yrmmvr yzsnb zrgu zbeba ahgf bzst cvff cvffrq cbb cbbc cevpx chovp fngna fpuybat fug fcnm fcnmm fgsh fghcvq gubg gvg gvgf gheq incr ibqxn jnfgrq jrrq jgs').split(' ');
  var ALLOW = 'analog analogue analysis analyst assassin assassins auspicious babcock banal basement bass bitcoin booboo brass butter buttercup butterfly button buttons buttress canal casement cassandra cassidy cassie cheil chinkapin circumference class classic cockatiel cockatoo cocktail compass conspicuous constitution cucumber cumberland cumulative denigrat dickens dickerson dickinson document drape drapery drapes drappe embassy encyclopedia essex expedition festoon festooned festoonery fire frappe fucoidan georgy glass gobbledegook gobbledygook grape grapefruit grapes grass hancock harass hassle heroine heroines hispanic hitchcock homer homes homestead homework homogeneous homogenized homosapien ignazio killdeer killian killie killington kilt kilter knigge lassie manuscript mass massive micheil middlesex mishit montenegro mushroom mushrooms orthopedic parapet passion peacock pedal pedals pedantic pedestal pedestrian pediatric pedometer penistone petite pimple pimples porgy pussycat pussyfoot pussytoes pussywillow rapeseed rapped rappel rappen rapper rappers raptor rebutt retardant riprap scrape scraper scum scunthorpe scuttle sextant sextet sexton sextuple sheil shiitake shitake shuttle skate skill skilled skiller skillet skillful skills snazz snigger specks speedo spice spicer spick spicy stoneware suspicious sussex swank swanky tassel therapist therapists therapy thorn thorny thoth titan titanic titanium tithe title tittle titus torpedo trapeze trappe unisex washroom washrooms weedwhack whittl woodcock wrappe'.split(' ');
  var NUMS = '69 420 666 1488 8008 80085 58008 5318008 6969'.split(' ');
  var EXACT = rot('fcvp fcvpf').split(' ');
  // look-alike letters from other alphabets -> latin
  var HOMO = { 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'к': 'k', 'м': 'm', 'н': 'h', 'т': 't', 'в': 'b', 'ԁ': 'd', 'ɡ': 'g', 'ո': 'n', 'ı': 'i', 'ß': 'ss', 'æ': 'ae', 'ø': 'o', 'đ': 'd', 'ł': 'l', 'α': 'a', 'ο': 'o', 'ε': 'e', 'ι': 'i', 'κ': 'k', 'ρ': 'p', 'τ': 't', 'υ': 'u', 'χ': 'x', 'η': 'h', 'ϲ': 'c', 'ς': 'c', 'ν': 'v', 'β': 'b', 'μ': 'u', 'ԝ': 'w', 'ս': 'u', 'һ': 'h', 'ɩ': 'i', 'ɑ': 'a' };
  var LEET = { '0': 'o', '!': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '+': 't', '8': 'b', '9': 'g', '6': 'g', '(': 'c', '<': 'c', '€': 'e', '¢': 'c', '£': 'l', '¥': 'y', '#': 'h', '%': 'x' };
  var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  // "fuck" -> f+u+c+k+  so stretched spellings (fuuuck) still match; doubled letters stay required (ass -> a+s{2,})
  var runs = function (w) { return w.replace(/(.)\1*/g, function (m) { return esc(m[0]) + (m.length > 1 ? '{' + m.length + ',}' : '+'); }); };
  var letters = function (s) { return s.replace(/[^a-z]/g, ''); };
  var deleet = function (s, one) { return s.replace(/[01!3-9@$+(<€¢£¥#%|]/g, function (c) { return c === '1' || c === '|' ? one : (LEET[c] || c); }); };
  var cfg;
  function compile(extra) {
    extra = extra || {};
    var strong = STRONG.concat((extra.block || []).map(function (w) { return letters(deleet(String(w).toLowerCase(), 'i')); })).filter(Boolean);
    var allow = ALLOW.concat((extra.allow || []).map(function (w) { return String(w).toLowerCase(); })).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
    var norm = function (w) { return letters(deleet(w, 'i')); };
    strong = strong.map(norm); var words = WORD.map(norm);
    cfg = {
      strong: new RegExp(strong.sort(function (a, b) { return b.length - a.length; }).map(runs).join('|'), 'y'),
      long: new RegExp(strong.filter(function (w) { return w.length >= 5; }).map(runs).join('|'), 'y'),
      word: new RegExp('^(?:' + words.map(runs).join('|') + ')(?:s|es|z|y|ies|er|ers|ed|ing)?$'),
      allow: allow,
    };
  }
  // a bad term counts only if it isn't fully inside an allowed word ("dumbass" is caught even though it contains "bass")
  function hit(re, t) {
    var cover = [];
    cfg.allow.forEach(function (a) { var k = t.indexOf(a); while (k >= 0) { cover.push([k, k + a.length]); k = t.indexOf(a, k + 1); } });
    for (var i = 0; i < t.length; i++) {
      re.lastIndex = i; var m = re.exec(t); if (!m) continue;
      var e = i + m[0].length;
      if (!cover.some(function (c) { return c[0] <= i && e <= c[1]; })) return true;
    }
    return false;
  }
  function clean(s) {
    s = String(s || '').normalize('NFKD').replace(/[̀-ͯ​-‏⁠﻿]/g, '').toLowerCase();
    return s.replace(/[^\u0000-\u007f]/g, function (c) { return HOMO[c] || c; });
  }
  function check(name) {
    if (!cfg) compile();
    var s = clean(name);
    if (!letters(s) && !/\d/.test(s)) return { ok: true };
    // contact info: links, emails, phone numbers (keeps kids from posting their number on a public board)
    if (/https?:|www\.|\.(com|net|org|io|gg|tv|me|co|us|ly)\b|@[a-z0-9_]+\.[a-z]/.test(s) || s.replace(/\D/g, '').length >= 7) return { ok: false, reason: 'contact' };
    var digits = s.replace(/\D/g, '');
    if (NUMS.indexOf(digits) >= 0) return { ok: false, reason: 'language' };
    var raw = s.split(/[\s_\-.,~=:;/\\]+/).filter(Boolean);
    var vars = ['i', 'l'];
    for (var v = 0; v < 2; v++) {
      var toks = raw.map(function (t) { return letters(deleet(t, vars[v])); }).filter(Boolean);
      // s h i t / f.u.c.k typed with spaces: also test runs of 1-letter tokens glued together
      var glued = [], cur = '';
      toks.forEach(function (t) { if (t.length === 1) cur += t; else { if (cur.length > 1) glued.push(cur); cur = ''; } }); if (cur.length > 1) glued.push(cur);
      var all = toks.concat(glued);
      for (var i = 0; i < all.length; i++) {
        var t = all[i];
        if (cfg.word.test(t) || EXACT.indexOf(t) >= 0) return { ok: false, reason: 'language' };
        if (hit(cfg.strong, t)) return { ok: false, reason: 'language' };
      }
      // terms split across words ("Mother Fucker"): long terms only, so "Shi Tzu" stays fine
      if (hit(cfg.long, toks.join(''))) return { ok: false, reason: 'language' };
    }
    return { ok: true };
  }
  return { check: check, configure: compile, isClean: function (n) { return check(n).ok; } };
})();
export default NameFilter;
