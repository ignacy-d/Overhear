# 👂 Overhear

**Live subtitles, translation and narration for any browser tab.**

Overhear is a Chrome extension that listens to the audio of one tab – an internet radio station, a live stream, a YouTube video, a foreign news channel – transcribes it with Whisper, translates it, and shows subtitles on top of the page. Optionally it reads the translation aloud and tells you which song is playing.

Example: open a French station on [radio.garden](https://radio.garden), press **Start**, and follow the broadcast in English or Polish in real time.

> 🎬 *Demo GIF goes here* (`docs/demo.gif`)

---

## Features

- **Any tab, any site** – radio, YouTube, Twitch, news live streams, podcasts, browser calls.
- **Speech-to-text with Whisper** via any OpenAI-compatible API (Groq free tier, OpenAI, or your own local server).
- **Translation providers** – Chrome built-in (on-device), DeepL, Google Cloud Translation, any LLM, or the unofficial Google endpoint.
- **Smart chunking** – audio is cut at natural pauses, so words are not split in half.
- **Hallucination filter** – drops the stock phrases Whisper invents on music and silence.
- **Narrator** – reads translations aloud using system/browser voices, with its own volume, speed and automatic ducking of the tab audio.
- **Independent volume controls** – mute the tab and keep the narrator, or the other way round.
- **Now playing** – shows the current track from internet radio streams (free, from the stream's ICY metadata), plus an optional 🎵 button for audio fingerprinting via AudD.
- **Transcript export** – download the whole session (original + translation + songs) as `.txt`.
- **No backend** – everything runs in your browser; your API keys stay in local browser storage.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the project folder.
4. Pin the 👂 icon.

Works in Chrome, Edge and Brave (desktop).

## Quick start (free)

1. Create a free API key at [console.groq.com](https://console.groq.com) → **API Keys** → **Create API Key**. No card needed.
2. Open a tab with audio, e.g. a station on radio.garden.
3. Click 👂 → preset **Free: Groq Whisper + Chrome built-in translator** → paste the key → choose source and target language.
4. Press **Start on this tab**. The first subtitles appear after ~10 seconds.

## Providers

### Speech-to-text (Whisper)

| Provider | Base URL | Model | Notes |
|---|---|---|---|
| **Groq** (default) | `https://api.groq.com/openai/v1` | `whisper-large-v3-turbo` | Fast; generous free tier (rate-limited). |
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o-mini-transcribe` | Paid. |
| **Local** | `http://localhost:8000/v1` | e.g. `Systran/faster-whisper-large-v3` | Any OpenAI-compatible server, e.g. [speaches](https://github.com/speaches-ai/speaches). Free and offline; a GPU is recommended. |

### Translation

| Translator | Cost | Setup |
|---|---|---|
| **Chrome built-in** (default) | Free, on-device | Nothing. Requires Chrome 138+ on desktop. Each language pack downloads once on first use. |
| **DeepL API** | Free plan / paid | Sign up at [deepl.com/pro-api](https://www.deepl.com/pro-api), copy the key from your account (free keys end with `:fx`). Best quality for European languages. |
| **Google Cloud Translation** | Paid, with a monthly free allowance | Google Cloud Console → create a project → enable **Cloud Translation API** → **Credentials → Create API key**. Restrict the key to the Cloud Translation API and set a **budget alert**. |
| **LLM** | Depends on provider | Any OpenAI-compatible chat endpoint: Groq (`llama-3.3-70b-versatile`), OpenAI (`gpt-4o-mini`), OpenRouter, or Ollama (`http://localhost:11434/v1`, start it with `OLLAMA_ORIGINS="chrome-extension://*" ollama serve`). Handles sentence fragments best. |
| **Google (unofficial)** | Free | Uses the undocumented `translate.googleapis.com` endpoint. No key, but it is not an official API: it can be rate-limited or stop working at any time. Personal use only. Also used as an optional fallback when the Chrome translator is unavailable. |

### Song recognition (optional)

- **Stream titles** – free and automatic for most internet radio stations (Icecast/Shoutcast `StreamTitle`). If no title shows up, switch the station once *after* pressing Start so the extension can see the stream URL.
- **AudD** – for stations without titles or for other sites. Get a token at [audd.io](https://audd.io) and press 🎵 in the subtitle bar. It only runs when you click, to save the free quota.

## How it works

```
tab audio ──tabCapture──► offscreen document
                            ├─► playback through own gain node (tab volume / mute / ducking)
                            └─► AudioWorklet → mono PCM
                                   │  cut at natural pauses (energy dip), min/max length
                                   ▼
                              16 kHz WAV chunk ──► Whisper API ──► hallucination filter
                                                                       │
                                                         translation provider
                                                                       ▼
                               subtitle overlay (Shadow DOM) ◄── background ──► narrator (chrome.tts)
```

- `popup.*` – settings and start/stop
- `background.js` – coordination, narrator queue, stream URL detection
- `offscreen.*`, `capture-worklet.js` – capture, chunking, WAV encoding, API calls, ICY metadata
- `overlay.js` – subtitles on the page

## Tips & limitations

- **Latency** is roughly chunk length + 1–2 s of API time. Shorter chunks are faster but less accurate.
- **Set the source language** when you know it – auto-detection on short chunks is sometimes wrong.
- **Music** is the main source of noise; spoken content works far better than songs.
- **Fullscreen video** hides the overlay – use theatre mode instead.
- **DRM-protected sites** (e.g. Netflix) may give the extension silence.
- Do **not** set the volume to 0 in the site's own player – the extension would capture silence. Mute the tab from Overhear instead.
- If you transcribe a call, tell the other participants.

## Privacy

Audio chunks are sent only to the speech-to-text provider you configure, and text only to the translation provider you choose. With a local Whisper server and the Chrome built-in translator nothing leaves your computer. The extension has no server and collects no data. API keys are stored in `chrome.storage.local` on your machine.

## Disclaimer

Not affiliated with Radio Garden, Google, DeepL, Groq, OpenAI or AudD. Radio Garden is used only as an example of a site this works with. You are responsible for complying with the terms of the services and API providers you use.

## Changelog

See [CHANGELOG.md](CHANGELOG.md). The project started as a personal tool for following foreign radio on radio.garden and grew into a general-purpose tab subtitler.

## About this project

Built with AI assistance (Claude). Problem definition, architecture decisions, testing and product direction are my own.

## License

MIT – see [LICENSE](LICENSE).

---

## 🇵🇱 Po polsku

Overhear to rozszerzenie do Chrome'a, które słucha dźwięku z jednej karty (radio internetowe, transmisja, YouTube, zagraniczna telewizja), zamienia mowę na tekst Whisperem, tłumaczy i pokazuje napisy na stronie. Opcjonalnie czyta tłumaczenie lektorem i pokazuje tytuł granej piosenki.

**Szybki start za darmo:** darmowy klucz z [console.groq.com](https://console.groq.com) → `chrome://extensions` → Tryb dewelopera → Załaduj rozpakowane → ikona 👂 → zestaw *Free* → wklej klucz → **Start on this tab**.

Tłumaczenie domyślnie robi wbudowany tłumacz Chrome'a, który działa na komputerze i jest darmowy. Lepsze tłumaczenie daje DeepL (darmowy plan) albo model językowy, a wszystkich dostawców opisują sekcje powyżej.
