// understand-mode 検索（Cmd/Ctrl+F）
// ボードは #world を transform でずらして動かしているので、ブラウザ標準の検索では該当箇所に飛べない。
// 代わりに自前で探し、見つけた箇所が画面の中央に来るようにパンする。app.js のあとに読み込む。
// 色付けは CSS Custom Highlight API。DOM を書き換えないので、付箋の蛍光ペン（mark.anc）とぶつからない。

const searchBar = $('#search-bar'), searchInput = $('#search-input'), searchCount = $('#search-count');
let searchHits = [], searchAt = -1, searchTimer = null;

document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'f' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
  // 検索欄にいるときにもう一度押したら、ブラウザ標準の検索に渡す
  if (!searchBar.hidden && document.activeElement === searchInput) return;
  e.preventDefault();
  openSearch();
});

function openSearch() {
  searchBar.hidden = false;
  const sel = String(getSelection()).trim();
  if (sel && !sel.includes('\n') && sel.length <= 60) searchInput.value = sel;
  searchInput.focus(); searchInput.select();
  runSearch(true);
}
function closeSearch() {
  searchBar.hidden = true;
  searchHits = []; searchAt = -1;
  if (window.CSS && CSS.highlights) { CSS.highlights.delete('search'); CSS.highlights.delete('search-current'); }
}

searchInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(true), 150); });
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); stepSearch(e.shiftKey ? -1 : 1); }
  else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
});
$('#search-next').onclick = () => stepSearch(1);
$('#search-prev').onclick = () => stepSearch(-1);
$('#search-close').onclick = closeSearch;

// 探す順：本筋 → 付箋（作った順）。たたんだ付箋は本文が描かれていないので、中身のデータで当たりを見る
function collectHits(q) {
  const hits = [];
  textRanges(mainBody, q).forEach((r) => hits.push({ id: 'main', range: r }));
  S.order.forEach((id) => {
    const st = S.stickies[id];
    const box = document.getElementById('st-' + id);
    if (box && !st.folded && !isHidden(st)) {
      textRanges(box, q).forEach((r) => hits.push({ id, range: r }));
    } else if (stickyText(st).toLowerCase().includes(q)) {
      hits.push({ id, folded: true });
    }
  });
  return hits;
}
function stickyText(st) {
  return [st.title, st.anchorText, st.memo, ...(st.messages || []).map((m) => m.text)].filter(Boolean).join('\n');
}

// root の中の文字を、太字やリンクの境目をまたいでも見つけられるよう、つなげてから探す
function textRanges(root, q) {
  const nodes = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('textarea, input, button, script, style, .st-input, .st-resize-x, .st-resize-y')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n; (n = w.nextNode());) nodes.push(n);
  const flat = nodes.map((n) => n.data).join('').toLowerCase();
  const starts = [];
  let pos = 0;
  nodes.forEach((n) => { starts.push(pos); pos += n.data.length; });
  const locate = (off, end) => {
    // end のときは「その位置で終わる」ノードを選ぶ（次のノードの先頭ではなく）
    let i = starts.length - 1;
    while (i > 0 && (end ? starts[i] >= off : starts[i] > off)) i--;
    return { node: nodes[i], offset: off - starts[i] };
  };
  const out = [];
  for (let at = flat.indexOf(q); at >= 0 && q; at = flat.indexOf(q, at + q.length)) {
    const a = locate(at, false), b = locate(at + q.length, true);
    const r = document.createRange();
    r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset);
    out.push(r);
  }
  return out;
}

function runSearch(fromStart) {
  const q = searchInput.value.trim().toLowerCase();
  searchHits = q ? collectHits(q) : [];
  searchAt = searchHits.length ? 0 : -1;
  if (fromStart && searchAt >= 0) goToHit(); else paintHits();
}

// 付箋の描き直し（rehighlight など）で Range が古くなる。探し直して、いまの箇所（何番目の付箋の何個目か）を引き継ぐ
function refreshHits() {
  const cur = searchHits[searchAt];
  const nth = cur ? searchHits.filter((h, i) => i < searchAt && h.id === cur.id).length : 0;
  searchHits = collectHits(searchInput.value.trim().toLowerCase());
  const first = cur ? searchHits.findIndex((h) => h.id === cur.id) : -1;
  if (first < 0) return (searchAt = searchHits.length ? 0 : -1, false);
  const last = searchHits.length - 1 - [...searchHits].reverse().findIndex((h) => h.id === cur.id);
  searchAt = Math.min(first + nth, last);
  return true;
}

function stepSearch(dir) {
  if (!searchInput.value.trim()) return;
  const kept = refreshHits();
  if (!searchHits.length) { paintHits(); return; }
  if (kept) searchAt = (searchAt + dir + searchHits.length) % searchHits.length;
  goToHit();
}

function goToHit() {
  const hit = searchHits[searchAt];
  if (hit.folded) {
    // たたんだ付箋を開いてから、その中で最初に見つかった箇所へ。開いた直後は配置が決まっていないので2フレーム待つ
    focusSticky(hit.id);
    requestAnimationFrame(() => requestAnimationFrame(() => goToOpened(hit.id)));
    return;
  }
  showHit(hit);
}
function goToOpened(id) {
  searchHits = collectHits(searchInput.value.trim().toLowerCase());
  const i = searchHits.findIndex((h) => h.id === id && !h.folded);
  if (i < 0) {
    // 中身では当たったが、画面の文字では見つからない（Markdown の記号をまたぐなど）ときは、付箋そのものへ
    searchAt = Math.max(0, searchHits.findIndex((h) => h.id === id));
    centerOn(document.getElementById('st-' + id).getBoundingClientRect());
    paintHits();
    return;
  }
  searchAt = i;
  showHit(searchHits[i]);
}
function showHit(hit) {
  revealInScrollers(hit.range);
  centerOn(hit.range.getBoundingClientRect());
  paintHits();
  // 付箋を開いた直後などは、あとから中身の配置が変わって位置がずれる。数フレームのあいだ測り直して合わせる
  let tries = 4;
  const settle = () => {
    if (searchHits[searchAt] !== hit || !hit.range.startContainer.isConnected) return;
    const r = hit.range.getBoundingClientRect(), b = board.getBoundingClientRect();
    if (Math.abs(r.top + r.height / 2 - (b.top + b.height / 2)) > 8 || Math.abs(r.left + r.width / 2 - (b.left + b.width / 2)) > 8) {
      revealInScrollers(hit.range);
      centerOn(hit.range.getBoundingClientRect());
    }
    if (--tries > 0) requestAnimationFrame(settle);
  };
  requestAnimationFrame(settle);
}

// 付箋の本文や横に長いコードなど、中でスクロールする箱にいるときは、先にその箱を動かす
function revealInScrollers(range) {
  for (let n = range.startContainer.parentElement; n && n !== world; n = n.parentElement) {
    const cs = getComputedStyle(n);
    const r = range.getBoundingClientRect(), b = n.getBoundingClientRect();
    if (/auto|scroll/.test(cs.overflowY) && n.scrollHeight > n.clientHeight && (r.top < b.top || r.bottom > b.bottom)) {
      n.scrollTop += (r.top - b.top - b.height / 2) / S.zoom;
    }
    if (/auto|scroll/.test(cs.overflowX) && n.scrollWidth > n.clientWidth && (r.left < b.left || r.right > b.right)) {
      n.scrollLeft += (r.left - b.left - b.width / 2) / S.zoom;
    }
  }
}

function centerOn(rect) {
  const b = board.getBoundingClientRect();
  board.scrollTop = 0; board.scrollLeft = 0; // ブラウザが #board をずらしていたら戻す
  S.pan.x += b.left + b.width / 2 - (rect.left + rect.width / 2);
  S.pan.y += b.top + b.height / 2 - (rect.top + rect.height / 2);
  applyView(); save();
}

function paintHits() {
  const live = searchHits.filter((h) => h.range);
  searchCount.textContent = searchInput.value.trim() ? `${searchHits.length ? searchAt + 1 : 0} / ${searchHits.length}` : '';
  searchBar.classList.toggle('none', !!searchInput.value.trim() && !searchHits.length);
  if (!(window.CSS && CSS.highlights)) return;
  CSS.highlights.set('search', new Highlight(...live.map((h) => h.range)));
  const cur = searchHits[searchAt];
  if (cur && cur.range) CSS.highlights.set('search-current', new Highlight(cur.range));
  else CSS.highlights.delete('search-current');
}

// 付箋に回答が届くなどして描き直されたら、色付けだけ付け直す（画面は動かさない）
new MutationObserver(() => {
  if (searchBar.hidden || !searchInput.value.trim()) return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { refreshHits(); paintHits(); }, 200);
}).observe(world, { childList: true, subtree: true, characterData: true });
