<p align="center">
  <img src="logo.svg" alt="Better Lyrics for SpotiFLAC logo" width="128" height="128">
</p>

<h1 align="center">Better Lyrics for SpotiFLAC</h1>

> Word-by-word synced lyrics for [SpotiFLAC-Mobile](https://github.com/spotiflacapp/SpotiFLAC-Mobile), ported from the [Better Lyrics](https://github.com/better-lyrics/better-lyrics) ecosystem.

A **lyrics provider extension** for SpotiFLAC that fetches high-quality synced lyrics from three sources, in priority order:

| # | Source | Sync level | Notes |
|---|--------|-----------|-------|
| 1 | **Musixmatch richsync** | 🎤 Word-by-word | Fetched via the public Musixmatch desktop-app API |
| 2 | **Unison** (`unison.boidu.dev`) | Line / word (TTML, LRC, plain) | Better Lyrics' community lyrics platform |
| 3 | **LRCLib** (`lrclib.net`) | Line | Public open lyrics catalog, reliable fallback |

Because SpotiFLAC tries extension lyrics providers **before** all built-in sources, installing this extension effectively upgrades every lyrics download in the app.

---

## ✨ Features

- **Word-by-word lyrics** — Musixmatch "richsync" data with per-word timing
- **Enhanced LRC export** — word timestamps are embedded as `<mm:ss.xx>` tags, so `.lrc` files downloaded by SpotiFLAC are word-synced:

  ```
  [00:27.31]<00:27.31>I've <00:27.63>been <00:27.82>tryna <00:28.17>call
  ```

- **Three-source cascade** — automatically falls back (Musixmatch → Unison → LRCLib) so you almost always get *something*
- **TTML, LRC and plain-text parsing** — including Apple-style TTML from Unison, parsed with no XML DOM needed
- **Duration guard** — rejects wrong-song matches whose length differs too much from your track (configurable tolerance)
- **Automatic token management** — the Musixmatch token is fetched, cached, and renewed on expiry with no user setup
- **Fully configurable** — every source can be toggled individually in the extension's settings

## 📦 Installation

### Direct install (recommended)

1. Download the latest **`better-lyrics.spotiflac-ext`** from
   👉 **[Releases — direct download](https://github.com/asmitsharma-alt/spotiflac-better-lyrics/releases/latest/download/better-lyrics.spotiflac-ext)**
2. Open SpotiFLAC → **Settings → Extensions**
3. Tap **Import** (or **+**) and select the downloaded file
4. Done — lyrics now come from this extension first

> **Upgrading?** Just import the newer file. SpotiFLAC upgrades in place and keeps your settings (downgrades are not allowed by the app).

### Requirements

- SpotiFLAC-Mobile with lyrics-provider extension support (extension API **v1.3+**, app **v3.8.0+** recommended)

## ⚙️ Settings

| Setting | Default | Description |
|---------|---------|-------------|
| Use Musixmatch richsync (word-by-word) | ✅ on | Word-level lyrics, tried first |
| Embed word timestamps (Enhanced LRC) | ✅ on | Writes `<mm:ss.xx>` word tags into each line so exported `.lrc` files are word-synced. **Turn this off** if your in-app lyrics view shows the tags as literal text. |
| Use Unison (Better Lyrics community) | ✅ on | Community-submitted synced lyrics |
| Use LRCLib fallback | ✅ on | Line-synced fallback |
| Duration tolerance (seconds) | 7 | Maximum allowed difference between your track's length and a match's length |

## 🔍 How it works

```
fetchLyrics(track, artist, album, duration)
        │
        ▼
1. Musixmatch  ── token.get → matcher.track.get → track.richsync.get
   │  richsync JSON: [{ts, te, l:[{c, o}], x}] → per-word timing
   │  found? → return WORD_SYNCED lines (Enhanced LRC tags optional)
   ▼
2. Unison ───── GET /lyrics?song=&artist=&duration=&album=
   │  handles ttml / lrc / plain formats
   │  found? → return LINE_SYNCED lines
   ▼
3. LRCLib ───── GET /api/get (exact) → GET /api/search (fuzzy)
   │  prefers synced results matching the track duration
   │  found? → return LINE_SYNCED / UNSYNCED
   ▼
null → SpotiFLAC continues with its built-in providers
```

### Why isn't the main Better Lyrics API included?

The flagship Better Lyrics backend (`lyrics.api.dacubeking.com`, syllable-synced) requires solving a **Cloudflare Turnstile challenge inside a browser iframe** to obtain a JWT, and streams results over **Server-Sent Events**. SpotiFLAC extensions run in a sandboxed, synchronous JavaScript runtime (Goja) with no DOM and no streaming HTTP — so that source is impossible to port. Unison and LRCLib are the two openly accessible sources from the Better Lyrics stack, and Musixmatch richsync covers the word-by-word use case.

## 🛠️ Building from source

An extension is just a ZIP with a different file name:

```powershell
# Windows (PowerShell)
Compress-Archive -Path manifest.json, index.js -DestinationPath better-lyrics.zip -Force
Rename-Item better-lyrics.zip better-lyrics.spotiflac-ext
```

```bash
# Linux / macOS
zip better-lyrics.spotiflac-ext manifest.json index.js
```

No build step, no dependencies — `index.js` is plain ES5-compatible JavaScript targeting SpotiFLAC's Goja sandbox.

## ❓ Troubleshooting

| Problem | Fix |
|---------|-----|
| Extension not in the "lyrics provider priority" list | Expected — extensions always rank **above** the whole built-in list and don't appear in it. Check **Settings → Extensions** instead. |
| Lyrics show `<00:12.34>` tags as text in the app | Turn off **Embed word timestamps** in the extension settings. |
| Always getting line-synced lyrics | Musixmatch may be rate-limiting token requests, or the track has no richsync. Check the extension logs — the cascade falls back gracefully. |
| No lyrics at all | The track may be missing from all three sources. The built-in providers still run after this extension returns nothing. |

## 🙏 Credits

- **[Better Lyrics](https://github.com/better-lyrics/better-lyrics)** by [boidushya](https://github.com/boidushya) and contributors — the original browser extension this project is ported from, and the operator of the **Unison** community lyrics platform (GPL-3.0)
- **[LRCLib](https://lrclib.net)** — free and open synced-lyrics catalog
- **Musixmatch** — richsync word-by-word lyrics data
- **[SpotiFLAC-Mobile](https://github.com/spotiflacapp/SpotiFLAC-Mobile)** — the app and its extension API (MIT)

## ⚖️ License & disclaimer

Licensed under **GPL-3.0** (inherited from Better Lyrics, from which this project is derived).

This extension is for **personal and educational use only**. Lyrics are fetched from third-party services at your own request; all lyrics remain the property of their respective copyright holders. Not affiliated with Better Lyrics, Musixmatch, LRCLib, or SpotiFLAC.
