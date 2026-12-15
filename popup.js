const FIELDS = ['preset', 'sourceLang', 'mode', 'translator', 'unofficialFallback', 'deeplKey', 'gcloudKey', 'sttBase', 'sttKey', 'sttModel',
  'llmBase', 'llmKey', 'llmModel', 'targetLang', 'minSec', 'maxSec', 'silenceGate',
  'tabMuted', 'tabVolume', 'ttsOn', 'ttsVoice', 'ttsAllVoices', 'ttsRate', 'ttsVolume', 'ttsDuck', 'songTitles', 'auddToken'];
const LIVE = ['tabMuted', 'tabVolume', 'ttsOn', 'ttsVoice', 'ttsRate', 'ttsVolume', 'ttsDuck', 'songTitles', 'auddToken'];

const DEFAULTS = {
  preset: 'free', sourceLang: 'auto', mode: 'translate', translator: 'chrome', unofficialFallback: true,
  deeplKey: '', gcloudKey: '',
  sttBase: 'https://api.groq.com/openai/v1', sttKey: '', sttModel: 'whisper-large-v3-turbo',
  llmBase: 'https://api.groq.com/openai/v1', llmKey: '', llmModel: 'llama-3.3-70b-versatile',
  targetLang: 'en', minSec: 6, maxSec: 12, silenceGate: 0.006,
  tabMuted: false, tabVolume: 100,
  ttsOn: false, ttsVoice: '', ttsAllVoices: false, ttsRate: 1.1, ttsVolume: 100, ttsDuck: true,
  songTitles: true, auddToken: ''
};

const PRESETS = {
  free: {
    sttBase: 'https://api.groq.com/openai/v1', sttModel: 'whisper-large-v3-turbo',
    translator: 'chrome', minSec: 6, maxSec: 12
  },
  groq: {
    sttBase: 'https://api.groq.com/openai/v1', sttModel: 'whisper-large-v3-turbo',
    llmBase: 'https://api.groq.com/openai/v1', llmModel: 'llama-3.3-70b-versatile', translator: 'llm'
  },
  openai: {
    sttBase: 'https://api.openai.com/v1', sttModel: 'gpt-4o-mini-transcribe',
    llmBase: 'https://api.openai.com/v1', llmModel: 'gpt-4o-mini', translator: 'llm', minSec: 4, maxSec: 10
  },
  local: {
    sttBase: 'http://localhost:8000/v1', sttModel: 'Systran/faster-whisper-large-v3',
    llmBase: 'http://localhost:11434/v1', llmModel: 'qwen2.5:7b', sttKey: '', translator: 'chrome', minSec: 4, maxSec: 10
  }
};

const $ = (id) => document.getElementById(id);
const go = $('go'), status = $('status');

function read() {
  const s = {};
  for (const f of FIELDS) s[f] = $(f).type === 'checkbox' ? $(f).checked : $(f).value;
  return s;
}
function fill(s) {
  for (const f of FIELDS) {
    if (s[f] === undefined) continue;
    if ($(f).type === 'checkbox') $(f).checked = !!s[f]; else $(f).value = s[f];
  }
}
function save() { chrome.storage.local.set({ ohSettings: read() }); }

function showVals() {
  $('tabVolumeVal').textContent = $('tabVolume').value + '%';
  $('ttsVolumeVal').textContent = $('ttsVolume').value + '%';
  $('ttsRateVal').textContent = Number($('ttsRate').value).toFixed(2) + '×';
}

async function loadVoices(selected) {
  const voices = await new Promise(r => chrome.tts.getVoices(r));
  const lang = $('targetLang').value;
  const all = $('ttsAllVoices').checked;
  const list = voices
    .filter(v => all || !v.lang || v.lang.toLowerCase().startsWith(lang))
    .sort((a, b) => (a.lang || '').localeCompare(b.lang || '') || a.voiceName.localeCompare(b.voiceName));
  const sel = $('ttsVoice');
  sel.innerHTML = '';
  const def = document.createElement('option');
  def.value = ''; def.textContent = '(default for language)';
  sel.appendChild(def);
  for (const v of list) {
    const o = document.createElement('option');
    o.value = v.voiceName;
    o.textContent = v.voiceName + (v.lang ? ` [${v.lang}]` : '') + (v.remote ? ' ☁' : '');
    sel.appendChild(o);
  }
  if (selected && [...sel.options].some(o => o.value === selected)) sel.value = selected;
  if (!list.length) $('ttsVoice').title = 'No voices for this language – tick “all languages”';
}

function sendLive() {
  save();
  chrome.runtime.sendMessage({ target: 'background', type: 'live', settings: read() }).catch(() => {});
}

async function init() {
  const { ohSettings } = await chrome.storage.local.get('ohSettings');
  const st0 = { ...DEFAULTS, ...(ohSettings || {}) };
  fill(st0);
  await loadVoices(st0.ttsVoice);
  showVals();
  for (const f of FIELDS) $(f).addEventListener('change', save);
  for (const f of LIVE) {
    $(f).addEventListener('input', () => { showVals(); sendLive(); });
    $(f).addEventListener('change', sendLive);
  }
  $('targetLang').addEventListener('change', () => loadVoices($('ttsVoice').value));
  $('ttsAllVoices').addEventListener('change', () => loadVoices($('ttsVoice').value));
  $('ttsTest').addEventListener('click', () => {
    const s = read();
    chrome.tts.stop();
    const TEST = { pl: 'Test lektora. Tak będą brzmiały tłumaczenia.', de: 'Dies ist ein Test der Sprecherstimme.', fr: 'Ceci est un test de la voix du narrateur.', es: 'Esta es una prueba de la voz del narrador.' };
    chrome.tts.speak(TEST[s.targetLang] || 'This is a test of the narrator voice.', {
      voiceName: s.ttsVoice || undefined,
      lang: s.ttsVoice ? undefined : s.targetLang,
      rate: Number(s.ttsRate) || 1,
      volume: (Number(s.ttsVolume) || 0) / 100
    });
  });

  $('preset').addEventListener('change', () => {
    const p = PRESETS[$('preset').value];
    if (p) {
      // reuse the STT key for the LLM when both are Groq
      const keep = { ...p };
      if (p.sttKey === undefined && !$('llmKey').value && p.llmBase && p.llmBase.includes('groq')) keep.llmKey = $('sttKey').value;
      fill(keep);
      showTrBox();
      save();
    }
  });
  $('sttKey').addEventListener('change', () => {
    if ($('preset').value !== 'local' && !$('llmKey').value) { $('llmKey').value = $('sttKey').value; save(); }
  });

  $('translator').addEventListener('change', showTrBox);
  $('mode').addEventListener('change', showTrBox);
  showTrBox();

  const st = await chrome.runtime.sendMessage({ target: 'background', type: 'status' });
  setUi(st && st.active);
}

function showTrBox() {
  $('trBox').classList.toggle('hidden', $('mode').value !== 'translate');
  for (const el of document.querySelectorAll('.trbox')) el.classList.toggle('hidden', el.id !== 'box-' + $('translator').value);
}

function setUi(active) {
  go.classList.toggle('on', !!active);
  go.textContent = active ? '■ Stop' : '▶ Start on this tab';
}

go.addEventListener('click', async () => {
  status.textContent = '';
  const st = await chrome.runtime.sendMessage({ target: 'background', type: 'status' });
  if (st && st.active) {
    await chrome.runtime.sendMessage({ target: 'background', type: 'stop' });
    setUi(false);
    status.textContent = 'Stopped.';
    return;
  }

  const s = read();
  save();
  if (!s.sttBase || !s.sttModel) { status.textContent = 'Fill in the speech-to-text settings.'; return; }
  if (s.mode === 'translate') {
    if (s.translator === 'llm' && (!s.llmBase || !s.llmModel)) { status.textContent = 'Fill in the LLM settings.'; return; }
    if (s.translator === 'deepl' && !s.deeplKey) { status.textContent = 'Paste your DeepL API key.'; return; }
    if (s.translator === 'gcloud' && !s.gcloudKey) { status.textContent = 'Paste your Google Cloud API key.'; return; }
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    if (s.mode === 'translate' && s.translator === 'chrome') warmChromeTranslator(s);
    const r = await chrome.runtime.sendMessage({
      target: 'background', type: 'start', tabId: tab.id, streamId, settings: s
    });
    if (!r || !r.ok) throw new Error(r && r.error || 'unknown error');
    setUi(true);
    status.textContent = 'Running – subtitles will appear on the page.';
  } catch (e) {
    status.textContent = 'Error: ' + e.message;
  }
});

// Chrome's built-in translator downloads a language pack on first use, which requires a user gesture.
// We trigger the download here (the popup has user activation); translation itself runs offscreen.
async function warmChromeTranslator(s) {
  if (!('Translator' in self)) {
    status.textContent = 'No built-in translator in this Chrome (needs 138+).' + (s.unofficialFallback ? ' Using fallback.' : '');
    return;
  }
  const srcs = s.sourceLang && s.sourceLang !== 'auto' ? [s.sourceLang] : ['fr', 'de', 'ru'];
  for (const src of srcs) {
    if (src === s.targetLang) continue;
    try {
      const av = await Translator.availability({ sourceLanguage: src, targetLanguage: s.targetLang });
      if (av === 'downloadable' || av === 'downloading') {
        Translator.create({
          sourceLanguage: src, targetLanguage: s.targetLang,
          monitor(m) { m.addEventListener('downloadprogress', e => {
            status.textContent = `Downloading language pack ${src}→${s.targetLang}: ${Math.round(e.loaded * 100)}%`;
          }); }
        }).catch(() => {});
      }
    } catch (_) {}
  }
}

init();
