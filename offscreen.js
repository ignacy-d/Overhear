// Offscreen document: captures tab audio, cuts it into chunks at natural pauses,
// sends them to Whisper (OpenAI-compatible API), translates and returns subtitles.

let ctx = null, stream = null, workletNode = null, settings = null;
let chunks = [], chunkSamples = 0, chunkEnergy = 0, chunkBlocks = 0;
let queue = [], busy = false;
let lastOriginal = '', lastTranslation = '';
let outGain = null, ducked = false;
const DUCK_LEVEL = 0.25; // tab volume drops to 25% while the narrator speaks

function applyGain() {
  if (!outGain || !ctx || !settings) return;
  const vol = settings.tabMuted ? 0 : (Number(settings.tabVolume ?? 100) / 100) * (ducked ? DUCK_LEVEL : 1);
  outGain.gain.setTargetAtTime(vol, ctx.currentTime, 0.12);
}

const TARGET_SR = 16000;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  if (msg.type === 'start') {
    start(msg.streamId, msg.settings)
      .then(() => sendResponse({ ok: true }))
      .catch(e => { info('Start error: ' + e.message); sendResponse({ ok: false, error: e.message }); });
    return true;
  }
  if (msg.type === 'stop') { stop(); sendResponse({ ok: true }); }
  if (msg.type === 'audio') {
    if (settings) { settings.tabMuted = msg.tabMuted; settings.tabVolume = msg.tabVolume; }
    applyGain(); sendResponse({ ok: true });
  }
  if (msg.type === 'duck') { ducked = !!msg.on; applyGain(); sendResponse({ ok: true }); }
  if (msg.type === 'streamUrl') { setStreamUrl(msg.url); sendResponse({ ok: true }); }
  if (msg.type === 'identify') { identifySong(true); sendResponse({ ok: true }); }
  if (msg.type === 'settings') { if (settings) Object.assign(settings, msg.settings); sendResponse({ ok: true }); }
});

function send(type, data) {
  chrome.runtime.sendMessage({ target: 'background', type, data }).catch(() => {});
}
function info(text) { send('info', { text }); }

async function start(streamId, s) {
  settings = s;
  lastOriginal = ''; lastTranslation = '';
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false
  });
  stream.getAudioTracks()[0].addEventListener('ended', () => send('captureEnded', {}));

  ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  // tabCapture mutes the tab – we play it back through our own volume control.
  // Transcription taps the signal BEFORE that control, so muting the tab keeps subtitles working.
  outGain = ctx.createGain();
  src.connect(outGain).connect(ctx.destination);
  ducked = false;
  applyGain();

  await ctx.audioWorklet.addModule('capture-worklet.js');
  workletNode = new AudioWorkletNode(ctx, 'capture');
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(workletNode);
  workletNode.connect(mute).connect(ctx.destination);
  workletNode.port.onmessage = (e) => onBlock(e.data);

  recent = []; recentSamples = 0;
  if (settings.songTitles !== false && settings.streamUrl) setStreamUrl(settings.streamUrl);
}

function stop() {
  try { workletNode && workletNode.disconnect(); } catch (_) {}
  try { stream && stream.getTracks().forEach(t => t.stop()); } catch (_) {}
  try { ctx && ctx.close(); } catch (_) {}
  ctx = stream = workletNode = outGain = null;
  chunks = []; chunkSamples = 0; chunkEnergy = 0; chunkBlocks = 0;
  queue = [];
  stopIcy();
  recent = []; recentSamples = 0;
}

// ---------- chunking ----------

function rms(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
  return Math.sqrt(s / arr.length);
}

function onBlock(block) {
  if (!ctx) return;
  // rolling buffer of the last ~12 s – used for song recognition
  recent.push(block); recentSamples += block.length;
  while (recentSamples - recent[0].length > ctx.sampleRate * 12) recentSamples -= recent.shift().length;
  const r = rms(block);
  chunks.push(block);
  chunkSamples += block.length;
  chunkEnergy += r;
  chunkBlocks++;

  const dur = chunkSamples / ctx.sampleRate;
  const avg = chunkEnergy / chunkBlocks;
  const minSec = Number(settings.minSec) || 4;
  const maxSec = Number(settings.maxSec) || 10;

  // cut at a natural pause (energy dip vs. chunk average) so words are not split
  const isPause = r < Math.max(0.004, avg * 0.35);
  if (dur >= maxSec || (dur >= minSec && isPause)) flushChunk(avg);
}

function flushChunk(avgRms) {
  const total = chunkSamples, sr = ctx.sampleRate;
  const parts = chunks;
  chunks = []; chunkSamples = 0; chunkEnergy = 0; chunkBlocks = 0;

  const gate = Number(settings.silenceGate) || 0.006;
  if (avgRms < gate) return; // silence – skip

  const pcm = new Float32Array(total);
  let off = 0;
  for (const p of parts) { pcm.set(p, off); off += p.length; }

  const wav = encodeWav(downsample(pcm, sr, TARGET_SR), TARGET_SR);

  // if the API falls behind, drop the oldest chunk to stay live
  if (queue.length >= 4) {
    queue.shift();
    info('API is falling behind – skipped a chunk');
  }
  queue.push({ wav, t: Date.now(), dur: total / sr });
  pump();
}

function downsample(input, inRate, outRate) {
  if (inRate === outRate) return input;
  const ratio = inRate / outRate;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = start; j < end; j++) s += input[j];
    out[i] = s / Math.max(1, end - start);
  }
  return out;
}

function encodeWav(samples, sr) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------- queue: STT -> translation ----------

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length && ctx) {
    const item = queue.shift();
    try {
      const original = await transcribe(item.wav);
      if (!original || isHallucination(original)) continue;

      let translation = '';
      if (settings.mode === 'translate' || settings.mode === 'llm') translation = await translate(original);

      lastOriginal = original;
      if (translation) lastTranslation = translation;
      send('subtitle', {
        original,
        translation,
        mode: settings.mode,
        latency: ((Date.now() - item.t) / 1000).toFixed(1)
      });
    } catch (e) {
      info('Error: ' + e.message);
    }
  }
  busy = false;
}

function authHeaders(key) {
  return key ? { Authorization: 'Bearer ' + key } : {};
}

async function transcribe(wav) {
  const base = settings.sttBase.replace(/\/+$/, '');
  const fd = new FormData();
  fd.append('file', wav, 'chunk.wav');
  fd.append('model', settings.sttModel);
  fd.append('response_format', 'json');
  fd.append('temperature', '0');

  let endpoint;
  if (settings.mode === 'whisper_en') {
    endpoint = '/audio/translations';
  } else {
    endpoint = '/audio/transcriptions';
    if (settings.sourceLang && settings.sourceLang !== 'auto') fd.append('language', settings.sourceLang);
  }
  // previous text as a prompt – better proper nouns and sentence continuity
  if (lastOriginal) fd.append('prompt', lastOriginal.slice(-200));

  const res = await fetch(base + endpoint, { method: 'POST', headers: authHeaders(settings.sttKey), body: fd });
  if (!res.ok) throw new Error(`STT ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.text || '').trim();
}

// ---------- translation providers ----------
// chrome      – Chrome built-in Translator API (official, on-device, free)
// deepl       – DeepL API (official; free plan or paid)
// gcloud      – Google Cloud Translation v2 (official, paid with monthly free tier)
// llm         – any OpenAI-compatible chat model (Groq, OpenAI, OpenRouter, Ollama…)
// google_free – undocumented translate.googleapis.com endpoint (unofficial, may break)

const LANG_NAME = (code) => {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch (_) { return code; }
};
const srcLang = () => (settings.sourceLang && settings.sourceLang !== 'auto' ? settings.sourceLang : null);

async function translate(text) {
  let tr = settings.translator || 'chrome';
  if (tr === 'google') tr = 'google_free'; // settings from older versions
  if (srcLang() && srcLang() === settings.targetLang) return '';
  if (tr === 'chrome') {
    try { return await translateChrome(text); }
    catch (e) {
      if (!settings.unofficialFallback) throw new Error('Chrome translator: ' + e.message);
      if (!translate._warned) { info('Chrome translator unavailable (' + e.message + ') – using fallback'); translate._warned = true; }
      return translateGoogleFree(text);
    }
  }
  if (tr === 'deepl') return translateDeepL(text);
  if (tr === 'gcloud') return translateGCloud(text);
  if (tr === 'llm') return translateLLM(text);
  return translateGoogleFree(text);
}

async function translateGoogleFree(text) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t' +
    `&sl=${srcLang() || 'auto'}&tl=${encodeURIComponent(settings.targetLang)}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Google (unofficial) ' + res.status);
  const data = await res.json();
  return (data[0] || []).map(x => x[0]).join('').trim();
}

const DEEPL_TARGET = { en: 'EN-GB', pt: 'PT-PT', zh: 'ZH-HANS' };
async function translateDeepL(text) {
  const key = (settings.deeplKey || '').trim();
  const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com';
  const body = { text: [text], target_lang: DEEPL_TARGET[settings.targetLang] || settings.targetLang.toUpperCase() };
  if (srcLang()) body.source_lang = srcLang().toUpperCase();
  if (lastOriginal) body.context = lastOriginal.slice(-500);
  const res = await fetch(host + '/v2/translate', {
    method: 'POST',
    headers: { 'Authorization': 'DeepL-Auth-Key ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (res.status === 456) throw new Error('DeepL: monthly quota used up');
  if (!res.ok) throw new Error(`DeepL ${res.status}: ${(await res.text()).slice(0, 150)}`);
  const data = await res.json();
  return (data.translations?.[0]?.text || '').trim();
}

async function translateGCloud(text) {
  const body = { q: text, target: settings.targetLang, format: 'text' };
  if (srcLang()) body.source = srcLang();
  const res = await fetch('https://translation.googleapis.com/language/translate/v2?key=' + encodeURIComponent((settings.gcloudKey || '').trim()), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`Google Cloud ${res.status}: ${(await res.text()).slice(0, 150)}`);
  const data = await res.json();
  const t = data.data?.translations?.[0]?.translatedText || '';
  return t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

const chromeTranslators = new Map();
let langDetector = null;

async function detectLang(text) {
  if (!('LanguageDetector' in self)) throw new Error('set the source language manually');
  if (!langDetector) langDetector = await LanguageDetector.create();
  const [top] = await langDetector.detect(text);
  if (!top || top.detectedLanguage === 'und') throw new Error('could not detect language');
  return top.detectedLanguage;
}

async function translateChrome(text) {
  if (!('Translator' in self)) throw new Error('Translator API not available');
  const src = settings.sourceLang && settings.sourceLang !== 'auto' ? settings.sourceLang : await detectLang(text);
  const tgt = settings.targetLang;
  if (src === tgt) return text;
  const key = src + '>' + tgt;
  if (!chromeTranslators.has(key)) {
    const av = await Translator.availability({ sourceLanguage: src, targetLanguage: tgt });
    if (av !== 'available') throw new Error(`language pair ${key}: ${av}`);
    chromeTranslators.set(key, await Translator.create({ sourceLanguage: src, targetLanguage: tgt }));
  }
  return (await chromeTranslators.get(key).translate(text)).trim();
}

async function translateLLM(text) {
  const base = settings.llmBase.replace(/\/+$/, '');
  const src = settings.sourceLang && settings.sourceLang !== 'auto' ? LANG_NAME(settings.sourceLang) : 'the source language';
  const body = {
    model: settings.llmModel,
    temperature: 0.2,
    max_tokens: 500,
    messages: [
      {
        role: 'system',
        content:
          `You translate live radio subtitles from ${src} into ${LANG_NAME(settings.targetLang)}. ` +
          `Output ONLY the translation, no comments, no quotes. Keep proper names. ` +
          `Input may be an incomplete fragment of a sentence – translate it naturally as a fragment. ` +
          `If the input is noise, music or meaningless, output an empty string.`
      },
      {
        role: 'user',
        content:
          (lastOriginal ? `Previous fragment (context only, do NOT translate):\n${lastOriginal}\n\n` : '') +
          `Translate:\n${text}`
      }
    ]
  };
  const res = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(settings.llmKey) },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}

// On music/silence Whisper often hallucinates stock subtitle phrases
const HALLUCINATIONS = [
  /sous-?titr/i, /untertitel/i, /subtit(le|ulos)/i, /napisy/i, /субтитр/i,
  /amara\.org/i, /продолжение следует/i,
  /thank(s| you) for watching/i, /merci d'avoir regard/i, /danke fürs zuschauen/i,
  /спасибо за просмотр/i, /dziękuję za (uwagę|obejrzenie)/i,
  /^\W*(musique|music|musik|музыка|muzyka)\W*$/i, /^[\s♪♫.,!?-]*$/
];

function isHallucination(t) {
  if (HALLUCINATIONS.some(r => r.test(t))) return true;
  if (lastOriginal && t === lastOriginal) return true;
  // loop: the same word repeated many times
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 6 && new Set(words).size <= 2) return true;
  return false;
}


// ---------- now playing ----------
// 1) Free: ICY metadata from the stream (most Icecast/Shoutcast stations send "Artist - Title").
// 2) Fallback: AudD audio fingerprinting (Shazam-like) – on demand only, the free quota is small.

let recent = [], recentSamples = 0;
let icyUrl = null, icyTimer = null, icyFails = 0, lastSong = '', icyBusy = false;

function setStreamUrl(url) {
  if (!url || url === icyUrl || (settings && settings.songTitles === false)) return;
  icyUrl = url; icyFails = 0;
  pollIcy();
  if (!icyTimer) icyTimer = setInterval(pollIcy, 20000);
}

function stopIcy() {
  if (icyTimer) clearInterval(icyTimer);
  icyTimer = null; icyUrl = null; lastSong = '';
}

// Some stations send IDs or junk instead of "Artist - Title" (e.g. "9266 - 9266")
function isRealTitle(t) {
  if (/^(-|\s|unknown|n\/a)*$/i.test(t)) return false;
  if (!/\p{L}/u.test(t)) return false;                       // no letters at all
  const parts = t.split(' - ').map(x => x.trim().toLowerCase());
  if (parts.length === 2 && parts[0] === parts[1]) return false; // "X - X"
  return true;
}

function catBytes(parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function decodeMeta(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch (_) { return new TextDecoder('windows-1250').decode(bytes); }
}

async function pollIcy() {
  if (!icyUrl || icyBusy) return;
  icyBusy = true;
  const ac = new AbortController();
  const timeout = setTimeout(() => ac.abort(), 10000);
  try {
    const res = await fetch(icyUrl, { headers: { 'Icy-MetaData': '1' }, signal: ac.signal, cache: 'no-store' });
    const metaint = parseInt(res.headers.get('icy-metaint') || '0', 10);
    const station = res.headers.get('icy-name') || '';
    if (!metaint || !res.body) {
      ac.abort();
      if (++icyFails === 2) { info('This station sends no track titles – use the 🎵 button'); stopIcy(); }
      return;
    }
    icyFails = 0;
    const reader = res.body.getReader();
    let parts = [], total = 0, pos = 0, blocks = 0;
    // read up to 3 metadata blocks (an empty block = title unchanged)
    while (blocks < 3) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value); total += value.length;
      let all = null;
      while (true) {
        const lenPos = pos + metaint;
        if (total <= lenPos) break;
        all = all || catBytes(parts);
        const L = all[lenPos] * 16;
        if (total < lenPos + 1 + L) break;
        blocks++;
        if (L > 0) {
          const text = decodeMeta(all.subarray(lenPos + 1, lenPos + 1 + L)).replace(/\0+$/, '');
          const m = text.match(/StreamTitle='([\s\S]*?)';/);
          const title = m ? m[1].trim() : '';
          if (title && title !== lastSong && isRealTitle(title)) {
            lastSong = title;
            send('nowplaying', { title, station, source: 'station' });
          }
          blocks = 99; // got the title – done
          break;
        }
        pos = lenPos + 1 + L;
      }
    }
    ac.abort();
  } catch (e) {
    if (e.name !== 'AbortError' && ++icyFails >= 3) stopIcy();
  } finally {
    clearTimeout(timeout);
    icyBusy = false;
  }
}

async function identifySong(manual) {
  if (!ctx || !recentSamples) { info('No audio to recognise yet'); return; }
  if (!settings.auddToken) {
    info('Add a free AudD token in settings (audd.io) to recognise songs');
    return;
  }
  info('🎵 Listening…');
  const pcm = catBytesF32(recent, recentSamples);
  const wav = encodeWav(downsample(pcm, ctx.sampleRate, TARGET_SR), TARGET_SR);
  const fd = new FormData();
  fd.append('file', wav, 'clip.wav');
  fd.append('api_token', settings.auddToken);
  fd.append('return', 'spotify');
  try {
    const res = await fetch('https://api.audd.io/', { method: 'POST', body: fd });
    const data = await res.json();
    if (data.status === 'error') throw new Error(data.error && data.error.error_message || 'AudD error');
    const r = data.result;
    if (!r) { info('🎵 No match – try again during the chorus'); return; }
    const title = `${r.artist} - ${r.title}`;
    lastSong = title;
    send('nowplaying', { title, album: r.album || '', year: (r.release_date || '').slice(0, 4), link: r.song_link || '', source: 'AudD' });
  } catch (e) {
    info('🎵 Recognition error: ' + e.message);
  }
}

function catBytesF32(parts, n) {
  const out = new Float32Array(n); let o = 0;
  for (const p of parts) { out.set(p.subarray(0, Math.min(p.length, n - o)), o); o += p.length; if (o >= n) break; }
  return out;
}
