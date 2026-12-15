// Subtitle overlay injected into the tab (Shadow DOM keeps page CSS out)
(() => {
  if (window.__ohOverlay) { window.__ohOverlay.show(); return; }

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;width:min(900px,92vw);';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .box{background:rgba(12,12,14,.88);color:#fff;border-radius:12px;font-family:system-ui,sans-serif;
           box-shadow:0 8px 30px rgba(0,0,0,.4);overflow:hidden;backdrop-filter:blur(6px)}
      .bar{display:flex;align-items:center;gap:6px;padding:6px 10px;background:rgba(255,255,255,.06);
           cursor:move;user-select:none;font-size:12px;color:#aaa}
      .bar .st{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .bar button{background:rgba(255,255,255,.1);color:#ddd;border:0;border-radius:6px;padding:3px 8px;
           font-size:12px;cursor:pointer}
      .bar button:hover{background:rgba(255,255,255,.2)}
      .lines{padding:8px 14px 12px;max-height:40vh;overflow-y:auto}
      .line{margin:6px 0;opacity:.55;transition:opacity .2s}
      .line:last-child{opacity:1}
      .orig{font-size:calc(var(--fs) * .7);color:#9ab}
      .tr{font-size:var(--fs);line-height:1.3}
      .lat{font-size:10px;color:#666;margin-left:6px}
      .np{display:none;align-items:center;gap:8px;padding:6px 12px;font-size:13px;background:rgba(80,140,255,.12);color:#cfe0ff;flex-wrap:wrap}
      .np.on{display:flex}
      .np b{color:#fff}
      .np a{color:#9cc2ff;font-size:12px;text-decoration:none}
      .np a:hover{text-decoration:underline}
      .np .src{color:#7a8aa6;font-size:11px}
      .line.song .tr{font-size:calc(var(--fs) * .75);color:#9cc2ff}
      .hide-orig .orig{display:none}
      .min .lines{display:none}
    </style>
    <div class="box" style="--fs:20px">
      <div class="bar">
        <span>👂</span><span class="st">Starting…</span>
        <button data-a="orig" title="Show/hide original text">Orig</button>
        <button data-a="smaller" title="Smaller text">A−</button>
        <button data-a="bigger" title="Larger text">A+</button>
        <button data-a="song" title="What song is this? (AudD)">🎵</button>
        <button data-a="save" title="Download full transcript (.txt)">⬇</button>
        <button data-a="min" title="Collapse">▁</button>
        <button data-a="close" title="Hide">✕</button>
      </div>
      <div class="np"></div>
      <div class="lines"></div>
    </div>`;
  document.documentElement.appendChild(host);

  const box = root.querySelector('.box');
  const lines = root.querySelector('.lines');
  const st = root.querySelector('.st');
  let fs = 20;
  const log = [];
  const MAX_LINES = 6;

  root.querySelector('.bar').addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.a;
    if (!a) return;
    if (a === 'orig') box.classList.toggle('hide-orig');
    if (a === 'smaller') { fs = Math.max(12, fs - 2); box.style.setProperty('--fs', fs + 'px'); }
    if (a === 'bigger') { fs = Math.min(48, fs + 2); box.style.setProperty('--fs', fs + 'px'); }
    if (a === 'min') box.classList.toggle('min');
    if (a === 'close') host.style.display = 'none';
    if (a === 'save') download();
    if (a === 'song') chrome.runtime.sendMessage({ target: 'background', type: 'identify' });
  });

  // drag by the bar
  let drag = null;
  root.querySelector('.bar').addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    const r = host.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    host.style.transform = 'none';
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    host.style.left = (e.clientX - drag.dx) + 'px';
    host.style.top = (e.clientY - drag.dy) + 'px';
    host.style.bottom = 'auto';
  });
  window.addEventListener('mouseup', () => { drag = null; });

  function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

  function add(d) {
    const time = new Date().toLocaleTimeString();
    log.push({ time, ...d });
    const el = document.createElement('div');
    el.className = 'line';
    const main = d.translation || d.original;
    el.innerHTML =
      (d.translation ? `<div class="orig">${esc(d.original)}</div>` : '') +
      `<div class="tr">${esc(main)}<span class="lat">${d.latency}s</span></div>`;
    lines.appendChild(el);
    while (lines.children.length > MAX_LINES) lines.firstChild.remove();
    lines.scrollTop = lines.scrollHeight;
  }

  const np = root.querySelector('.np');
  function showSong(d) {
    host.style.display = '';
    const q = encodeURIComponent(d.title);
    const extra = [d.album, d.year].filter(Boolean).join(', ');
    np.innerHTML = `🎵 <b>${esc(d.title)}</b>${extra ? ` <span class="src">(${esc(extra)})</span>` : ''}` +
      ` <a href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">YouTube</a>` +
      ` <a href="https://open.spotify.com/search/${q}" target="_blank" rel="noopener">Spotify</a>` +
      (d.link ? ` <a href="${esc(d.link)}" target="_blank" rel="noopener">link</a>` : '') +
      ` <span class="src">source: ${esc(d.source || '')}</span>`;
    np.classList.add('on');
    st.textContent = 'Live';
    const time = new Date().toLocaleTimeString();
    log.push({ time, original: '🎵 ' + d.title, translation: '' });
    const el = document.createElement('div');
    el.className = 'line song';
    el.innerHTML = `<div class="tr">🎵 ${esc(d.title)}</div>`;
    lines.appendChild(el);
    while (lines.children.length > MAX_LINES) lines.firstChild.remove();
    lines.scrollTop = lines.scrollHeight;
  }

  function download() {
    const txt = log.map(l => `[${l.time}]\n${l.original}${l.translation ? '\n→ ' + l.translation : ''}\n`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
    a.download = `overhear-transcript-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    a.click();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.target !== 'overlay') return;
    if (msg.type === 'subtitle') { host.style.display = ''; add(msg); st.textContent = 'Live'; }
    if (msg.type === 'status') st.textContent = msg.text;
    if (msg.type === 'nowplaying') showSong(msg);
  });

  window.__ohOverlay = { show() { host.style.display = ''; } };
})();
