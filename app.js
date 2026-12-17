'use strict';
const NEW_PER_SESSION = 20;
const INTERVALS = [0, 1, 3, 7, 14, 30, 60]; // days until next review, by Leitner box
const GROUP_LABELS = { Vocab: '單字 Vocab', Grammar: '文法 Grammar', Moves: '招式 Moves' };
const $app = document.getElementById('app');
const S = { col: null, decks: null, imported: false, group: +localStorage.getItem('group') || 0, session: null, flipped: false };

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ALLOWED = new Set(['B', 'I', 'U', 'STRONG', 'EM', 'BR', 'SUB', 'SUP', 'SPAN', 'DIV', 'P', 'RUBY', 'RT']);
const DROPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE']);
function parse(html) { const t = document.createElement('template'); t.innerHTML = html; return t.content; }
function sanitize(html) { // keep simple formatting tags only, no attributes
  const walk = node => [...node.childNodes].map(n => {
    if (n.nodeType === 3) return esc(n.textContent);
    if (n.nodeType !== 1 || DROPPED.has(n.tagName)) return '';
    const t = n.tagName.toLowerCase();
    if (!ALLOWED.has(n.tagName)) return walk(n);
    return t === 'br' ? '<br>' : `<${t}>${walk(n)}</${t}>`;
  }).join('');
  return walk(parse(html));
}
const plain = html => parse(html).textContent.trim();
const CAN_SPEAK = 'speechSynthesis' in window;
function speak(text) {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US'; u.rate = 0.85;
  speechSynthesis.speak(u);
}
const sayBtn = html => CAN_SPEAK ? `<button class="say" data-say="${esc(plain(html))}" aria-label="發音 Play">🔊</button>` : '';
let ANIM = new Set(); // words that have an animation in anim/<word>.svg
const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);

// ---------- progress (Leitner boxes, stored on this device) ----------
const PKEY = 'progress-v1';
let progress = JSON.parse(localStorage.getItem(PKEY) || '{}'); // guid -> [box, dueDay]
const saveProgress = () => localStorage.setItem(PKEY, JSON.stringify(progress));
function answer(card, good) {
  const box = good ? Math.min((progress[card.id]?.[0] ?? 0) + 1, INTERVALS.length - 1) : 0;
  progress[card.id] = [box, today() + INTERVALS[box]];
  saveProgress();
}
const isDue = c => progress[c.id] && progress[c.id][1] <= today();
const state = c => !progress[c.id] ? 'new' : progress[c.id][0] ? 'learned' : 'learning';
function stats(cards) {
  let learned = 0, due = 0;
  for (const c of cards) { if (state(c) === 'learned') learned++; if (isDue(c)) due++; }
  return { total: cards.length, learned, due };
}
const bar = st => `<div class="prog"><i style="width:${st.total ? (100 * st.learned / st.total).toFixed(1) : 0}%"></i></div>`;
const summary = st => `<div class="nums"><span><b>${st.learned}</b> / ${st.total} 已學 learned</span><span><b>${st.due}</b> 待複習 due</span></div>${bar(st)}`;

// ---------- saved import (IndexedDB) ----------
function idb(mode, fn) {
  return new Promise((res, rej) => {
    const r = indexedDB.open('emerald-pwa', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('files', mode), q = fn(tx.objectStore('files'));
      tx.oncomplete = () => res(q.result);
      tx.onerror = () => rej(tx.error);
    };
  });
}
const getImported = () => idb('readonly', s => s.get('apkg'));
const setImported = buf => idb('readwrite', s => buf ? s.put(buf, 'apkg') : s.delete('apkg'));
const loadBuiltin = async () => loadApkg(await (await fetch('decks/emerald.apkg')).arrayBuffer());

function useCollection(col, imported) {
  S.col = col; S.imported = imported; S.session = null;
  S.decks = new Map(col.groups.flatMap(g => g.decks.map(d => [String(d.id), d])));
  if (!col.groups[S.group]) S.group = 0;
}

// ---------- card rendering ----------
function renderCard(c, flipped) {
  const f = n => sanitize(c.f[n] ?? '');
  const block = (label, body, cls = '') => `<div class="block ${cls}"><div class="label">${label}</div>${body}</div>`;
  if (c.kind === 'vocab') {
    const front = `<div class="word">${f('Word')}${sayBtn(c.f.Word)}</div><div class="meta">${c.f.Phonetic ? `<span class="phon">/${f('Phonetic')}/</span>` : ''}${c.f.POS ? `<span class="pos">${f('POS')}</span>` : ''}<span class="lvl">${f('Level')}</span></div>`;
    if (!flipped) return front;
    const word = plain(c.f.Word).toLowerCase();
    return front + '<hr>' + (ANIM.has(word) ? `<img class="anim" src="anim/${encodeURIComponent(word)}.svg" alt="">` : '')
      + `<div class="gloss">${f('Gloss')}</div>`
      + block('例句 Example', `<p class="en">${f('ExampleEN')}${sayBtn(c.f.ExampleEN)}</p><p class="zh">${f('ExampleZH')}</p>`)
      + block('遊戲原句 In the game', `<p class="en">${f('GameSentence')}</p><div class="loc">📍 ${f('Location')} · ${f('Section')}</div>`, 'game');
  }
  if (c.kind === 'grammar') {
    const n = practiceOf(c).length;
    const front = `<div class="structure">${f('Structure')}</div><div class="meta"><span class="lvl">${f('Level')}</span></div>`
      + (n ? `<a class="btn practice" href="#practice/${locate(c)}">✏️ 練習 Practice（${n} 題）</a>` : '')
      + block('遊戲原句 In the game', `<p class="en">${f('GameSentence')}</p>`, 'game');
    if (!flipped) return front;
    return front + `<hr><div class="expl">${f('Explanation')}</div>`
      + block('例句 Example', `<p class="en">${f('ExampleEN')}${sayBtn(c.f.ExampleEN)}</p><p class="zh">${f('ExampleZH')}</p>`)
      + `<div class="loc">📍 ${f('Location')} · 遊戲中出現 ${f('Frequency')} 次</div>`;
  }
  if (c.kind === 'move') {
    const front = `<div class="word">${f('Move')}${sayBtn(c.f.Modern || c.f.Move)}</div><div class="meta">`
      + `${c.f.Modern ? `<span class="phon">today: ${f('Modern')}</span>` : ''}<span class="lvl">${f('Type')}</span></div>`;
    if (!flipped) return front;
    return front + `<hr><div class="gloss">${f('MoveZH')}</div>`
      + block('拆字 Words', `<p class="en words">${f('Words')}</p>`)
      + block('遊戲說明 In the game', `<p class="en">${f('Description')}</p><p class="zh">${f('DescriptionZH')}</p><div class="loc">📍 ${f('FirstMet')}</div>`, 'game');
  }
  const [first, ...rest] = c.f._order;
  const front = `<div class="word">${f(first)}</div>`;
  if (!flipped) return front;
  return front + '<hr>' + rest.filter(n => plain(c.f[n] ?? '')).map(n => block(esc(n), `<p>${f(n)}</p>`)).join('');
}
const FRONT = { vocab: 'Word', grammar: 'Structure', move: 'Move' }, BACK = { vocab: 'Gloss', grammar: 'Level', move: 'MoveZH' };
const frontText = c => plain(c.f[FRONT[c.kind] ?? c.f._order[0]] ?? '');
const backText = c => plain(c.f[BACK[c.kind] ?? c.f._order[1]] ?? '');

// ---------- grammar practice ----------
function practiceOf(c) { // questions from the card's hidden Practice field (see pipeline/PRACTICE_INSTRUCTIONS.md)
  try { const q = JSON.parse(c?.f.Practice || '[]'); return Array.isArray(q) ? q : []; } catch { return []; }
}
function locate(c) { // "deckId/index" for a card, for the practice route
  for (const [id, d] of S.decks) { const i = d.cards.indexOf(c); if (i >= 0) return `${id}/${i}`; }
  return '';
}
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function practiceView(card) {
  const qs = shuffle(practiceOf(card)).map(q => q.type === 'order'
    ? { ...q, pool: shuffle(q.tiles.map((t, k) => ({ t, k }))), placed: [] }
    : { ...q, opts: shuffle(q.options.map((o, k) => ({ o, k, fb: q.feedback[k] }))) });
  const P = { i: 0, score: 0, done: false };
  const close = () => history.length > 1 ? history.back() : (location.hash = '#');
  const draw = () => {
    const q = qs[P.i], head = `<header class="bar"><button class="icon" id="close" aria-label="關閉 Close">✕</button>`
      + `<h1 class="count">${P.i < qs.length ? `練習 ${P.i + 1} / ${qs.length}` : '練習 Practice'}</h1><span></span></header>`;
    if (!q) {
      $app.innerHTML = head + `<div class="done"><div class="big">${P.score >= 8 ? '🎉' : P.score >= 5 ? '👍' : '💪'}</div>`
        + `<h2>${P.score} / ${qs.length}</h2><p>${esc(plain(card.f.Structure ?? ''))}</p>`
        + `<button class="btn primary" id="again">再練一次 Again</button><button class="btn" id="back">返回卡片 Back</button></div>`;
      $app.querySelector('#again').onclick = () => practiceView(card);
      $app.querySelector('#back').onclick = close;
    } else {
      const fbFor = k => q.opts.find(x => x.k === k)?.fb ?? '';
      let body = '', foot = '';
      if (q.type === 'order') {
        const tile = (x, where) => `<button class="tile" data-${where}="${x.k}">${esc(x.t)}</button>`;
        body = `<p class="prompt">${esc(q.zh)}</p><div class="line ${P.done ? (P.right ? 'right' : 'wrong') : ''}">${q.placed.map(x => tile(x, 'out')).join('') || '<span class="hint">點下面的字 Tap the words</span>'}<span class="end">${esc(q.end)}</span></div>`
          + `<div class="pool">${q.pool.map(x => tile(x, 'in')).join('')}</div>`;
        if (P.done) {
          const full = q.tiles.join(' ') + q.end;
          body += `<div class="feedback ${P.right ? 'right' : 'wrong'}">${P.right ? '✓ 正確！' : '✗ 正確答案：'}<p class="en">${esc(full)}${sayBtn(esc(full))}</p><p>${esc(q.explain)}</p></div>`;
        } else foot = `<button class="btn primary" id="check" ${q.pool.length ? 'disabled' : ''}>檢查 Check</button>`;
      } else {
        const s = q.type === 'gap' && P.done ? esc(q.sentence).replace('___', `<b>${esc(q.options[q.answer])}</b>`)
          : esc(q.sentence).replace('___', '<span class="blank">＿＿＿</span>');
        body = (q.type === 'meaning' ? `<p class="en sent">${s}${sayBtn(esc(q.sentence))}</p><p class="prompt">${esc(q.question)}</p>`
          : `<p class="prompt">選出正確的答案 Choose the right words</p><p class="en sent">${s}</p>`)
          + `<div class="opts">${q.opts.map(x => `<button class="opt ${P.done ? (x.k === q.answer ? 'right' : x.k === P.pick ? 'wrong' : 'dim') : ''}" data-k="${x.k}" ${P.done ? 'disabled' : ''}>${esc(x.o)}</button>`).join('')}</div>`;
        if (P.done) body += `<div class="feedback ${P.right ? 'right' : 'wrong'}">${P.right ? '✓ ' : '✗ '}${esc(fbFor(P.pick))}`
          + (P.right ? '' : `<p>✓ ${esc(q.options[q.answer])}：${esc(fbFor(q.answer))}</p>`)
          + (q.type === 'gap' ? `<p class="zh">${esc(q.zh)}</p>` : '') + '</div>';
      }
      if (P.done) foot = `<button class="btn primary" id="next">${P.i + 1 < qs.length ? '下一題 Next' : '看結果 Results'}</button>`;
      $app.innerHTML = `<div class="viewer">${head}<main class="card practice-q">${body}</main><footer class="actions">${foot}</footer></div>`;
      const finish = right => { P.done = true; P.right = right; if (right) P.score++; draw(); };
      $app.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { P.pick = +b.dataset.k; finish(P.pick === q.answer); });
      if (!P.done) {
        $app.querySelectorAll('[data-in]').forEach(b => b.onclick = () => { const k = +b.dataset.in; q.placed.push(q.pool.find(x => x.k === k)); q.pool = q.pool.filter(x => x.k !== k); draw(); });
        $app.querySelectorAll('[data-out]').forEach(b => b.onclick = () => { const k = +b.dataset.out; q.pool.push(q.placed.find(x => x.k === k)); q.placed = q.placed.filter(x => x.k !== k); draw(); });
      }
      $app.querySelector('#check')?.addEventListener('click', () => finish(q.placed.map(x => x.t).join(' ') === q.tiles.join(' ')));
      $app.querySelector('#next')?.addEventListener('click', () => { P.i++; P.done = false; scrollTo(0, 0); draw(); });
      $app.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say));
    }
    $app.querySelector('#close').onclick = close;
  };
  draw();
}

// ---------- views ----------
function render() {
  const [view, a, b] = location.hash.slice(1).split('/');
  S.flipped = false;
  scrollTo(0, 0);
  if (view === 'deck' && S.decks.has(a)) return deckView(S.decks.get(a));
  if (view === 'browse' && S.decks.has(a)) return cardView({ mode: 'browse', deck: S.decks.get(a), i: +b || 0 });
  if (view === 'study' && (S.decks.has(a) || S.col.groups[+a?.match(/^g(\d+)$/)?.[1]])) return studyView(a);
  if (view === 'practice' && S.decks.has(a) && practiceOf(S.decks.get(a).cards[+b]).length) return practiceView(S.decks.get(a).cards[+b]);
  if (view === 'menu') return menuView();
  homeView();
}

function homeView() {
  const g = S.col.groups[S.group];
  const st = stats(g.decks.flatMap(d => d.cards));
  const tabs = S.col.groups.length > 1
    ? `<nav class="seg">${S.col.groups.map((x, i) => `<button data-g="${i}" class="${i === S.group ? 'on' : ''}">${esc(GROUP_LABELS[x.name] ?? (x.name || 'Decks'))}</button>`).join('')}</nav>` : '';
  $app.innerHTML = `
    <header class="bar"><h1>${esc(S.col.title)}</h1><a class="icon" href="#menu" aria-label="設定 Settings">⋯</a></header>
    ${tabs}
    <section class="summary">${summary(st)}
      <a class="btn primary" href="#study/g${S.group}">開始學習 Study</a>
      <p class="hint">先複習到期的卡片，再依遊戲順序學 ${NEW_PER_SESSION} 張新卡。<br>Reviews first, then ${NEW_PER_SESSION} new cards in game order.</p>
    </section>
    <ul class="list">${g.decks.map(deckRow).join('')}</ul>`;
  $app.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {
    S.group = +b.dataset.g; localStorage.setItem('group', S.group); homeView();
  });
}

function deckRow(d) {
  const st = stats(d.cards), m = d.name.match(/^(\d+)\s+(.*)$/);
  return `<li><a href="#deck/${d.id}"><span class="num">${m ? m[1] : '•'}</span>
    <span class="name">${esc(m ? m[2] : d.name)}<small>${st.learned} / ${st.total}${st.due ? ` · <em>${st.due} 待複習</em>` : ''}</small>${bar(st)}</span>
    <span class="chev">›</span></a></li>`;
}

function deckView(d) {
  $app.innerHTML = `
    <header class="bar"><a class="icon" href="#" aria-label="返回 Back">‹</a><h1>${esc(d.name)}</h1></header>
    <section class="summary">${summary(stats(d.cards))}
      <div class="row"><a class="btn primary" href="#study/${d.id}">學習 Study</a><a class="btn" href="#browse/${d.id}/0">瀏覽 Browse</a></div>
    </section>
    <ul class="cards">${d.cards.map((c, i) => `<li><a href="#browse/${d.id}/${i}"><span class="dot ${state(c)}"></span><b>${esc(frontText(c))}</b>${c.f.POS ? `<i class="pos">${esc(plain(c.f.POS))}</i>` : ''}<span>${esc(backText(c))}</span></a></li>`).join('')}</ul>`;
}

function studyView(scope) {
  if (!S.session || S.session.scope !== scope) {
    const cards = scope[0] === 'g' ? (S.col.groups[+scope.slice(1)]?.decks.flatMap(d => d.cards) ?? []) : (S.decks.get(scope)?.cards ?? []);
    const fresh = cards.filter(c => !progress[c.id]).slice(0, NEW_PER_SESSION);
    S.session = { scope, queue: [...cards.filter(isDue), ...fresh], done: 0, back: scope[0] === 'g' ? '#' : `#deck/${scope}` };
  }
  cardView({ mode: 'study' });
}

function cardView(o) {
  let card, counter, back, n = 0;
  if (o.mode === 'study') {
    const s = S.session;
    if (!s.queue.length) return doneView();
    card = s.queue[0]; counter = `剩 ${s.queue.length} 張`; back = s.back;
  } else {
    n = o.deck.cards.length; o.i = Math.min(Math.max(o.i, 0), n - 1);
    card = o.deck.cards[o.i]; counter = `${o.i + 1} / ${n}`; back = `#deck/${o.deck.id}`;
  }
  const browse = o.mode === 'browse', f = S.flipped;
  $app.innerHTML = `
    <div class="viewer">
      <header class="bar"><a class="icon" href="${back}" aria-label="關閉 Close">✕</a><h1 class="count">${counter}</h1><span class="dot ${state(card)}"></span></header>
      <main class="card ${f ? 'flipped' : ''} ${card.kind}" id="card">${renderCard(card, f)}</main>
      <footer class="actions">
        ${browse ? `<button class="nav" data-go="-1" ${o.i === 0 ? 'disabled' : ''} aria-label="上一張">‹</button>` : ''}
        ${f ? `<button class="btn again" data-a="0">再一次 Again</button><button class="btn good" data-a="1">記得 Got it</button>`
            : `<button class="btn primary" data-flip>顯示答案 Show</button>`}
        ${browse ? `<button class="nav" data-go="1" ${o.i === n - 1 ? 'disabled' : ''} aria-label="下一張">›</button>` : ''}
      </footer>
    </div>`;
  const $ = q => $app.querySelector(q);
  const go = d => { if (o.i + d >= 0 && o.i + d < n) location.replace(`#browse/${o.deck.id}/${o.i + d}`); };
  const flip = () => { if (!S.flipped) { S.flipped = true; cardView(o); } };
  $('#card').onclick = flip;
  $app.querySelector('.practice')?.addEventListener('click', e => e.stopPropagation());
  $app.querySelectorAll('[data-say]').forEach(b => b.onclick = e => { e.stopPropagation(); speak(b.dataset.say); });
  if (!f) $('[data-flip]').onclick = flip;
  $app.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(+b.dataset.go));
  $app.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
    const good = b.dataset.a === '1';
    answer(card, good);
    S.flipped = false;
    if (browse) return o.i < n - 1 ? go(1) : (location.hash = back);
    const s = S.session;
    s.queue.shift();
    if (good) s.done++; else s.queue.push(card); // missed cards come back later in this session
    cardView(o);
  });
  if (browse) { // swipe left/right to move between cards
    let x0 = null;
    $('#card').ontouchstart = e => { x0 = e.touches[0].clientX; };
    $('#card').ontouchend = e => {
      const dx = e.changedTouches[0].clientX - (x0 ?? 0);
      if (x0 !== null && Math.abs(dx) > 60) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
      x0 = null;
    };
  }
}

function doneView() {
  const { back, done } = S.session;
  S.session = null;
  $app.innerHTML = `
    <header class="bar"><a class="icon" href="${back}" aria-label="關閉 Close">✕</a><h1></h1></header>
    <div class="done"><div class="big">🎉</div><h2>完成！Done</h2>
      <p>${done ? `這次學了 ${done} 張卡片。<br>You finished ${done} cards.` : '現在沒有要學的卡片。<br>Nothing to study right now.'}</p>
      <a class="btn primary" href="${back}">返回 Back</a></div>`;
}

function menuView() {
  const count = S.col.groups.reduce((t, g) => t + g.decks.reduce((u, d) => u + d.cards.length, 0), 0);
  $app.innerHTML = `
    <header class="bar"><a class="icon" href="#" aria-label="返回 Back">‹</a><h1>設定 Settings</h1></header>
    <ul class="list menu">
      <li><label class="row-btn">匯入 Anki 牌組 Import .apkg<input type="file" id="file" hidden></label></li>
      ${S.imported ? '<li><button class="row-btn" id="builtin">改用內建 Pokémon Emerald 牌組 Use built-in deck</button></li>' : ''}
      <li><button class="row-btn danger" id="reset">重設學習進度 Reset progress</button></li>
    </ul>
    <p class="note">目前牌組 Current deck：${esc(S.col.title)}（${count} 張 cards）</p>
    <p class="note">學習進度只存在這支手機上。<br>Progress is saved on this device only.</p>`;
  const $ = q => $app.querySelector(q);
  $('#file').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    $app.innerHTML = '<div class="loading">匯入中… Importing…</div>';
    try {
      const buf = await file.arrayBuffer();
      const col = await loadApkg(buf);
      await setImported(buf);
      useCollection(col, true);
      location.hash = '';
    } catch (err) {
      console.error(err);
      alert({
        newFormat: '這是新版 Anki 格式。請在 Anki 匯出時勾選「Support older Anki versions」。\nThis .apkg uses the new Anki format: re-export it with "Support older Anki versions".',
        notApkg: '這不是 .apkg 檔案。\nThis is not an .apkg file.',
      }[err.message] ?? '無法匯入這個檔案。\nCould not import this file.');
      menuView();
    }
  };
  if (S.imported) $('#builtin').onclick = async () => {
    await setImported(null);
    useCollection(await loadBuiltin(), false);
    location.hash = '';
  };
  $('#reset').onclick = () => {
    if (!confirm('確定要清除所有學習進度嗎？\nDelete all progress?')) return;
    progress = {}; saveProgress(); S.session = null;
    location.hash = '';
  };
}

// ---------- start ----------
(async () => {
  $app.innerHTML = '<div class="loading">載入中… Loading…</div>';
  try {
    const buf = await getImported();
    if (buf) useCollection(await loadApkg(buf), true);
  } catch (e) { console.warn('saved import failed, using built-in deck', e); }
  try {
    if (!S.col) useCollection(await loadBuiltin(), false);
  } catch (e) {
    console.error(e);
    $app.innerHTML = '<div class="loading">載入失敗 Could not load the deck.</div>';
    return;
  }
  ANIM = new Set(await fetch('anim/index.json').then(r => r.json()).catch(() => []));
  addEventListener('hashchange', render);
  render();
})();
