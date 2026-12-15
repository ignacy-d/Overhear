// Service worker: koordynuje popup <-> offscreen (przechwytywanie audio) <-> overlay (napisy na karcie)

async function getState() {
  const { ohState } = await chrome.storage.session.get('ohState');
  return ohState || { active: false, tabId: null };
}
async function setState(s) {
  await chrome.storage.session.set({ ohState: s });
}

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Capture tab audio for live transcription'
  });
}

async function closeOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts.length) await chrome.offscreen.closeDocument();
}

// ---------- narrator (chrome.tts – system/browser voices, separate from tab audio) ----------

let ttsCfg = null;
let ttsQueue = [];
let ttsSpeaking = false;

async function getTtsCfg() {
  if (!ttsCfg) {
    const { ohSettings } = await chrome.storage.local.get('ohSettings');
    ttsCfg = ohSettings || {};
  }
  return ttsCfg;
}

async function duck(on) {
  const s = await getTtsCfg();
  try {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'duck', on: !!(on && s.ttsDuck) });
  } catch (_) {}
}

function stopTts() {
  ttsQueue = [];
  ttsSpeaking = false;
  chrome.tts.stop();
  duck(false);
}

async function speakNext() {
  if (ttsSpeaking || !ttsQueue.length) return;
  const s = await getTtsCfg();
  if (!s.ttsOn) { ttsQueue = []; return; }
  const text = ttsQueue.shift();
  ttsSpeaking = true;
  const base = Number(s.ttsRate) || 1;
  // if lines are waiting, read a bit faster to catch up
  const rate = Math.min(3, ttsQueue.length ? base * 1.25 : base);
  const vol = s.ttsVolume === undefined || s.ttsVolume === '' ? 1 : Number(s.ttsVolume) / 100;
  duck(true);
  chrome.tts.speak(text, {
    voiceName: s.ttsVoice || undefined,
    lang: s.ttsVoice ? undefined : (s.targetLang || 'pl'),
    rate,
    volume: Math.max(0, Math.min(1, vol)),
    enqueue: false,
    onEvent: (e) => {
      if (['end', 'interrupted', 'cancelled', 'error'].includes(e.type)) {
        ttsSpeaking = false;
        if (!ttsQueue.length) duck(false);
        speakNext();
      }
    }
  });
}

async function enqueueTts(text) {
  const s = await getTtsCfg();
  if (!s.ttsOn || !text) return;
  ttsQueue.push(text);
  // keep at most 2 queued lines so the narrator does not drift behind
  while (ttsQueue.length > 2) ttsQueue.shift();
  speakNext();
}

async function toTab(tabId, msg) {
  try {
    await chrome.tabs.sendMessage(tabId, { target: 'overlay', ...msg });
  } catch (_) { /* tab closed or reloaded */ }
}

// remember the audio stream URL played by each tab (used to read track titles)
chrome.webRequest.onResponseStarted.addListener((d) => {
  if (d.tabId < 0 || !/^https?:/.test(d.url)) return;
  const ct = ((d.responseHeaders || []).find(h => h.name.toLowerCase() === 'content-type') || {}).value || '';
  const isAudio = /^audio\/|ogg|aac|mpeg(?!url)/i.test(ct) || (d.type === 'media' && !/video|mpegurl|dash/i.test(ct));
  if (!isAudio || /mpegurl|scpls|x-ms-asf/i.test(ct)) return;
  (async () => {
    await chrome.storage.session.set({ ['media_' + d.tabId]: d.url });
    const st = await getState();
    if (st.active && st.tabId === d.tabId) {
      try { await chrome.runtime.sendMessage({ target: 'offscreen', type: 'streamUrl', url: d.url }); } catch (_) {}
    }
  })();
}, { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other'] }, ['responseHeaders']);

async function start(tabId, streamId, settings) {
  ttsCfg = settings;
  const key = 'media_' + tabId;
  const stored = await chrome.storage.session.get(key);
  settings.streamUrl = stored[key] || null;
  await chrome.scripting.executeScript({ target: { tabId }, files: ['overlay.js'] });
  await ensureOffscreen();
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', streamId, settings });
  await setState({ active: true, tabId });
  await toTab(tabId, { type: 'status', text: 'Listening…' });
}

async function stop() {
  stopTts();
  const st = await getState();
  try { await chrome.runtime.sendMessage({ target: 'offscreen', type: 'stop' }); } catch (_) {}
  await closeOffscreen();
  if (st.tabId != null) await toTab(st.tabId, { type: 'status', text: 'Stopped' });
  await setState({ active: false, tabId: null });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'background') return;
  (async () => {
    try {
      switch (msg.type) {
        case 'start':
          await start(msg.tabId, msg.streamId, msg.settings);
          sendResponse({ ok: true });
          break;
        case 'stop':
          await stop();
          sendResponse({ ok: true });
          break;
        case 'status':
          sendResponse(await getState());
          break;
        case 'live': {
          ttsCfg = msg.settings;
          if (!ttsCfg.ttsOn) stopTts();
          else if (!ttsCfg.ttsDuck) duck(false);
          try {
            await chrome.runtime.sendMessage({
              target: 'offscreen', type: 'audio',
              tabMuted: ttsCfg.tabMuted, tabVolume: ttsCfg.tabVolume
            });
            await chrome.runtime.sendMessage({
              target: 'offscreen', type: 'settings',
              settings: { auddToken: ttsCfg.auddToken, songTitles: ttsCfg.songTitles }
            });
          } catch (_) {}
          sendResponse({ ok: true });
          break;
        }
        case 'nowplaying': {
          const st = await getState();
          if (st.tabId != null) await toTab(st.tabId, { type: 'nowplaying', ...msg.data });
          sendResponse({ ok: true });
          break;
        }
        case 'identify':
          try { await chrome.runtime.sendMessage({ target: 'offscreen', type: 'identify' }); } catch (_) {}
          sendResponse({ ok: true });
          break;
        case 'subtitle':
          enqueueTts(msg.data.translation || msg.data.original);
          // fallthrough – the subtitle still goes to the tab
        case 'info': {
          const st = await getState();
          if (st.tabId != null) await toTab(st.tabId, { type: msg.type === 'info' ? 'status' : 'subtitle', ...msg.data });
          sendResponse({ ok: true });
          break;
        }
        case 'captureEnded':
          await stop();
          sendResponse({ ok: true });
          break;
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message || e) });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const st = await getState();
  if (st.active && st.tabId === tabId) await stop();
});
