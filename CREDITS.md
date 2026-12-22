# Asset Credits & Optional CC0 Media Slots

FIRELINE: BLACKOUT runs **100% offline** with built-in local SVG/Canvas sample cards and WebAudio synthesized interface cues. No copyrighted stock photos or fake animal recordings are bundled.

## Optional CC0 / Public-Domain Wildlife Images
To display real CC0/public-domain photographs in the **Wildlife & Rescue** one-click sample gallery, save images with these exact filenames under `app/static/images/wildlife/` and record their source URLs below:

- `elephant.jpg` — (slot ready)
- `deer.jpg` — (slot ready)
- `tiger.jpg` — (slot ready)
- `leopard.jpg` — (slot ready)
- `bear.jpg` — (slot ready)
- `monkey.jpg` — (slot ready)
- `wild_boar.jpg` — (slot ready)
- `bird.jpg` — (slot ready)

Recommended CC0 / public-domain sources: Wikimedia Commons (CC0 / Public Domain filter) or Pexels/Unsplash (verify license before bundling).

## Optional CC0 / Public-Domain Animal Audio Calls
Synthesized tones are **never** presented as real animal calls. The **Wildlife Animal Sound Library** plays genuine local WAV/MP3 files placed under `app/static/audio/` and clearly displays `UNAVAILABLE` if a file is absent:

- `elephant_call.mp3` — Elephant trumpet / rumble (slot ready)
- `deer_call.mp3` — Deer alarm bark / call (slot ready)
- `tiger_call.mp3` — Tiger roar / territorial call (slot ready)
- `leopard_call.mp3` — Leopard sawing call / growl (slot ready)
- `bear_call.mp3` — Bear vocalisation / grunt (slot ready)
- `monkey_call.mp3` — Monkey troop / alarm call (slot ready)
- `wild_boar_call.mp3` — Wild boar grunt / snort (slot ready)
- `bird_call.mp3` — Forest bird call (slot ready)

## Bundled Built-in Assets
- Inline SVG wildlife silhouette cards in `app/static/upgrade.js`: Original vector art created for this repository, explicitly labelled `DEMO SAMPLE`.
- WebAudio interface cues (radar ping, packet arrival, late packet, ignition, dispatch, SOS alarm, fire crackle): Synthesized live in the browser via `AudioContext`.
