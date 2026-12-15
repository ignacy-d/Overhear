# Changelog

## 2.0.1
- Ignore junk track titles some stations send instead of "Artist - Title" (e.g. numeric IDs like `9266 - 9266`).

## 2.0.0 – Overhear
- Renamed from *Radio Live Translate*; works on any browser tab, not only radio.
- English UI.
- New translation providers: DeepL API and Google Cloud Translation (official), alongside Chrome built-in, LLM and the unofficial Google endpoint.
- Chrome built-in translator is now the default; the unofficial Google endpoint is opt-in (fallback checkbox) and clearly labelled.
- Translator-specific settings appear only for the selected provider.
- README with setup guides for every provider, privacy notes and limitations.

## 1.2.0
- **Now playing**: track titles read from internet radio streams (Icecast/Shoutcast ICY metadata), shown above the subtitles with YouTube/Spotify links.
- 🎵 button: on-demand song recognition via AudD (audio fingerprinting) for stations without titles.
- Track titles are included in the exported transcript.

## 1.1.0
- **Narrator**: reads translations aloud with system/browser voices (voice, speed, volume).
- Separate controls for tab audio and narrator – muting the tab no longer mutes subtitles or narration.
- Optional ducking: tab volume drops while the narrator speaks.
- Narrator catches up automatically (slight speed-up, skips the oldest lines).

## 1.0.0 – Radio Live Translate
- Captures audio from a single tab and transcribes it with Whisper (any OpenAI-compatible API; Groq free tier by default).
- Chunks audio at natural pauses to avoid cutting words.
- Translation via Google (free endpoint), Chrome built-in translator or an LLM.
- Draggable subtitle overlay with original + translation, font size controls and `.txt` transcript export.
- Filter for typical Whisper hallucinations on music and silence.
