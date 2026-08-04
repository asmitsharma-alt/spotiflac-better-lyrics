// ============================================================
// Better Lyrics — SpotiFLAC lyrics provider extension  v1.1.0
//
// Sources, in priority order:
//
//   1. Musixmatch richsync — WORD-BY-WORD synced lyrics via the
//      public desktop-app API (token.get -> matcher.track.get ->
//      track.richsync.get). Word timing can be embedded as
//      Enhanced-LRC <mm:ss.xx> tags so exported .lrc files are
//      word-synced.
//   2. Unison — Better Lyrics community platform (TTML/LRC/plain)
//   3. LRCLib — public catalog (line-synced LRC / plain)
//
// The flagship Better Lyrics backend (lyrics.api.dacubeking.com)
// needs a Cloudflare Turnstile browser challenge + SSE streaming,
// which the SpotiFLAC sandbox cannot do, so it is not included.
// ============================================================

var settings = {};

var MXM_BASE = "https://apic-desktop.musixmatch.com/ws/1.1/";
var MXM_APP_ID = "web-desktop-app-v1.0";
var MXM_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";

function initialize(config) {
  settings = config || {};
  log.info("Better Lyrics provider v1.1.0 initialized");
  return true;
}

function cleanup() {}

// ---------- helpers -----------------------------------------

function setting(key, fallback) {
  var v = settings[key];
  return v === undefined || v === null ? fallback : v;
}

function getKeyId() {
  var id = storage.get("unison_key_id");
  if (!id) {
    id = "spotiflac-";
    var chars = "abcdef0123456789";
    for (var i = 0; i < 32; i++) {
      id += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    storage.set("unison_key_id", id);
  }
  return id;
}

function durationOk(candidateSec, wantedSec) {
  if (!candidateSec || !wantedSec) return true;
  var tol = Number(setting("durationTolerance", 7));
  return Math.abs(Number(candidateSec) - Number(wantedSec)) <= tol;
}

// seconds (number) -> "mm:ss.xx"
function fmtLrcTime(sec) {
  if (sec < 0) sec = 0;
  var m = Math.floor(sec / 60);
  var s = sec - m * 60;
  var sStr = s.toFixed(2);
  if (s < 10) sStr = "0" + sStr;
  var mStr = m < 10 ? "0" + m : String(m);
  return mStr + ":" + sStr;
}

// Parse "12.34s", "123", "mm:ss.mmm", "hh:mm:ss.mmm" -> milliseconds
function parseClockToMs(value) {
  if (!value) return null;
  value = String(value).trim();
  var m;
  if (/^[\d.]+s$/.test(value)) return Math.round(parseFloat(value) * 1000);
  if (/^[\d.]+ms$/.test(value)) return Math.round(parseFloat(value));
  m = value.match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/);
  if (m) {
    var h = m[1] ? parseInt(m[1], 10) : 0;
    return Math.round((h * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3])) * 1000);
  }
  if (/^[\d.]+$/.test(value)) return Math.round(parseFloat(value) * 1000);
  return null;
}

function decodeXmlEntities(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
    .replace(/&amp;/g, "&");
}

// ---------- LRC parser ---------------------------------------

function parseLrc(lrcText) {
  var lines = [];
  var raw = String(lrcText).split(/\r?\n/);
  var tsRe = /\[(\d+):(\d+(?:\.\d+)?)\]/g;

  for (var i = 0; i < raw.length; i++) {
    var line = raw[i];
    var text = line.replace(tsRe, "").trim();
    tsRe.lastIndex = 0;
    var m;
    while ((m = tsRe.exec(line)) !== null) {
      var ms = Math.round((parseInt(m[1], 10) * 60 + parseFloat(m[2])) * 1000);
      lines.push({ startTimeMs: ms, words: text, endTimeMs: 0 });
    }
  }

  lines.sort(function (a, b) { return a.startTimeMs - b.startTimeMs; });
  for (var j = 0; j < lines.length; j++) {
    if (!lines[j].endTimeMs) {
      lines[j].endTimeMs = j + 1 < lines.length ? lines[j + 1].startTimeMs : lines[j].startTimeMs + 5000;
    }
  }
  var result = [];
  for (var k = 0; k < lines.length; k++) {
    if (lines[k].words !== "" || result.length > 0) result.push(lines[k]);
  }
  return result;
}

// ---------- TTML parser (line level) --------------------------

function parseTtml(ttml) {
  var lines = [];
  var pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/g;
  var m;
  while ((m = pRe.exec(ttml)) !== null) {
    var attrs = m[1];
    var inner = m[2];

    var beginMatch = attrs.match(/begin="([^"]+)"/);
    var endMatch = attrs.match(/end="([^"]+)"/);
    if (!beginMatch) continue;

    var start = parseClockToMs(beginMatch[1]);
    if (start === null) continue;
    var end = endMatch ? parseClockToMs(endMatch[1]) : 0;

    var text = inner
      .replace(/<br\s*\/?>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    text = decodeXmlEntities(text);
    if (text === "") continue;

    lines.push({ startTimeMs: start, words: text, endTimeMs: end || 0 });
  }

  lines.sort(function (a, b) { return a.startTimeMs - b.startTimeMs; });
  for (var j = 0; j < lines.length; j++) {
    if (!lines[j].endTimeMs) {
      lines[j].endTimeMs = j + 1 < lines.length ? lines[j + 1].startTimeMs : lines[j].startTimeMs + 5000;
    }
  }
  return lines;
}

// ---------- provider 1: Musixmatch richsync -------------------

function mxmGetToken(forceNew) {
  if (!forceNew) {
    var cached = storage.get("mxm_token");
    if (cached) return cached;
  }
  var resp = http.get(MXM_BASE + "token.get?app_id=" + MXM_APP_ID, { "User-Agent": MXM_UA });
  if (!resp.ok) {
    log.warn("Musixmatch token.get HTTP " + resp.statusCode);
    return null;
  }
  try {
    var json = JSON.parse(resp.body);
    var header = json.message.header;
    if (header.status_code !== 200) {
      log.warn("Musixmatch token.get status " + header.status_code + " hint=" + (header.hint || ""));
      return null;
    }
    var token = json.message.body.user_token;
    if (!token || token.indexOf("UpgradeOnly") !== -1) return null;
    storage.set("mxm_token", token);
    return token;
  } catch (e) {
    return null;
  }
}

// GET a Musixmatch endpoint; retries once with a fresh token on 401.
function mxmCall(pathAndQuery, retried) {
  var token = mxmGetToken(retried === true);
  if (!token) return null;

  var url = MXM_BASE + pathAndQuery + "&app_id=" + MXM_APP_ID + "&usertoken=" + encodeURIComponent(token);
  var resp = http.get(url, { "User-Agent": MXM_UA });
  if (!resp.ok) return null;

  var json;
  try {
    json = JSON.parse(resp.body);
  } catch (e) {
    return null;
  }

  var status = json.message && json.message.header ? json.message.header.status_code : 0;
  if (status === 401 && retried !== true) {
    storage.remove("mxm_token");
    return mxmCall(pathAndQuery, true);
  }
  if (status !== 200) return null;
  return json.message.body;
}

function fetchFromMusixmatch(trackName, artistName, durationSec) {
  // 1. Match track -> track_id + has_richsync
  var body = mxmCall(
    "matcher.track.get?q_track=" + encodeURIComponent(trackName) +
    "&q_artist=" + encodeURIComponent(artistName)
  );
  if (!body || !body.track) return null;

  var track = body.track;
  if (!durationOk(track.track_length, durationSec)) {
    log.info("Musixmatch match rejected: duration " + track.track_length + "s vs " + durationSec + "s");
    return null;
  }
  if (!track.has_richsync) {
    log.info("Musixmatch: no richsync for this track");
    return null;
  }

  // 2. Fetch richsync body
  var rsBody = mxmCall("track.richsync.get?track_id=" + track.track_id);
  if (!rsBody || !rsBody.richsync || !rsBody.richsync.richsync_body) return null;

  var rich;
  try {
    rich = JSON.parse(rsBody.richsync.richsync_body);
  } catch (e) {
    return null;
  }
  if (!rich || !rich.length) return null;

  // 3. Convert to SpotiFLAC lines.
  //    Each richsync entry: { ts, te, l: [{c: chunk, o: offsetSec}], x: "line text" }
  var embed = setting("embedWordTimestamps", true);
  var lines = [];
  for (var i = 0; i < rich.length; i++) {
    var entry = rich[i];
    if (!entry || typeof entry.ts !== "number") continue;

    var text;
    if (embed && entry.l && entry.l.length) {
      text = "";
      for (var j = 0; j < entry.l.length; j++) {
        var chunk = entry.l[j];
        if (!chunk || typeof chunk.c !== "string") continue;
        if (chunk.c.trim() === "") {
          text += chunk.c;
        } else {
          text += "<" + fmtLrcTime(entry.ts + (chunk.o || 0)) + ">" + chunk.c;
        }
      }
    } else {
      text = entry.x || "";
    }

    if (text === "") continue;
    lines.push({
      startTimeMs: Math.round(entry.ts * 1000),
      words: text,
      endTimeMs: typeof entry.te === "number" ? Math.round(entry.te * 1000) : 0
    });
  }

  for (var k = 0; k < lines.length; k++) {
    if (!lines[k].endTimeMs) {
      lines[k].endTimeMs = k + 1 < lines.length ? lines[k + 1].startTimeMs : lines[k].startTimeMs + 5000;
    }
  }

  if (!lines.length) return null;
  return {
    lines: lines,
    syncType: embed ? "WORD_SYNCED" : "LINE_SYNCED",
    instrumental: false,
    plainLyrics: "",
    provider: "Musixmatch richsync (Better Lyrics)"
  };
}

// ---------- provider 2: Unison --------------------------------

function fetchFromUnison(trackName, artistName, albumName, durationSec) {
  var url =
    "https://unison.boidu.dev/lyrics" +
    "?v=" +
    "&song=" + encodeURIComponent(trackName) +
    "&artist=" + encodeURIComponent(artistName) +
    "&duration=" + Math.round(durationSec || 0);
  if (albumName) url += "&album=" + encodeURIComponent(albumName);

  var resp = http.get(url, { "x-key-id": getKeyId() });
  if (!resp.ok) {
    if (resp.statusCode !== 404) log.warn("Unison request failed with status " + resp.statusCode);
    return null;
  }

  var json;
  try {
    json = JSON.parse(resp.body);
  } catch (e) {
    return null;
  }

  var data = json && json.data ? json.data : json;
  if (!data || !data.lyrics || !data.format) return null;
  if (!durationOk(data.duration, durationSec)) return null;

  var lines = null;
  if (data.format === "ttml") {
    lines = parseTtml(data.lyrics);
  } else if (data.format === "lrc") {
    lines = parseLrc(data.lyrics);
  } else if (data.format === "plain") {
    return {
      lines: [],
      syncType: "UNSYNCED",
      instrumental: false,
      plainLyrics: String(data.lyrics),
      provider: "Better Lyrics (Unison)"
    };
  }

  if (lines && lines.length > 0) {
    return {
      lines: lines,
      syncType: "LINE_SYNCED",
      instrumental: false,
      plainLyrics: "",
      provider: "Better Lyrics (Unison)"
    };
  }
  return null;
}

// ---------- provider 3: LRCLib --------------------------------

function lrclibResultToLyrics(rec) {
  if (!rec) return null;
  if (rec.instrumental) {
    return {
      lines: [],
      syncType: "LINE_SYNCED",
      instrumental: true,
      plainLyrics: "",
      provider: "LRCLib (Better Lyrics)"
    };
  }
  if (rec.syncedLyrics) {
    var lines = parseLrc(rec.syncedLyrics);
    if (lines.length > 0) {
      return {
        lines: lines,
        syncType: "LINE_SYNCED",
        instrumental: false,
        plainLyrics: "",
        provider: "LRCLib (Better Lyrics)"
      };
    }
  }
  if (rec.plainLyrics) {
    return {
      lines: [],
      syncType: "UNSYNCED",
      instrumental: false,
      plainLyrics: rec.plainLyrics,
      provider: "LRCLib (Better Lyrics)"
    };
  }
  return null;
}

function fetchFromLrclib(trackName, artistName, albumName, durationSec) {
  var headers = { "User-Agent": "SpotiFLAC-BetterLyrics-Ext/1.1.0 (https://github.com/better-lyrics/better-lyrics)" };

  var url =
    "https://lrclib.net/api/get" +
    "?track_name=" + encodeURIComponent(trackName) +
    "&artist_name=" + encodeURIComponent(artistName) +
    "&duration=" + Math.round(durationSec || 0);
  if (albumName) url += "&album_name=" + encodeURIComponent(albumName);

  var resp = http.get(url, headers);
  if (resp.ok) {
    try {
      var rec = JSON.parse(resp.body);
      var out = lrclibResultToLyrics(rec);
      if (out) return out;
    } catch (e) { /* fall through to search */ }
  }

  var searchUrl =
    "https://lrclib.net/api/search" +
    "?track_name=" + encodeURIComponent(trackName) +
    "&artist_name=" + encodeURIComponent(artistName);

  resp = http.get(searchUrl, headers);
  if (!resp.ok) return null;

  var results;
  try {
    results = JSON.parse(resp.body);
  } catch (e) {
    return null;
  }
  if (!results || !results.length) return null;

  var best = null;
  for (var i = 0; i < results.length; i++) {
    var r = results[i];
    if (!durationOk(r.duration, durationSec)) continue;
    if (r.syncedLyrics) { best = r; break; }
    if (!best) best = r;
  }
  if (!best) {
    for (var j = 0; j < results.length; j++) {
      if (results[j].syncedLyrics) { best = results[j]; break; }
    }
  }
  return lrclibResultToLyrics(best);
}

// ---------- SpotiFLAC entry point ------------------------------

function fetchLyrics(trackName, artistName, albumName, durationSec) {
  if (!trackName || !artistName) return null;

  if (setting("useMusixmatch", true)) {
    try {
      var mxm = fetchFromMusixmatch(trackName, artistName, durationSec);
      if (mxm) {
        log.info("Lyrics found via Musixmatch richsync (word-by-word)");
        return mxm;
      }
    } catch (e) {
      log.error("Musixmatch provider error: " + String(e));
    }
  }

  if (setting("useUnison", true)) {
    try {
      var unison = fetchFromUnison(trackName, artistName, albumName, durationSec);
      if (unison) {
        log.info("Lyrics found via Unison");
        return unison;
      }
    } catch (e) {
      log.error("Unison provider error: " + String(e));
    }
  }

  if (setting("useLrclib", true)) {
    try {
      var lrclib = fetchFromLrclib(trackName, artistName, albumName, durationSec);
      if (lrclib) {
        log.info("Lyrics found via LRCLib");
        return lrclib;
      }
    } catch (e) {
      log.error("LRCLib provider error: " + String(e));
    }
  }

  return null;
}

// ---------- register -------------------------------------------

registerExtension({
  initialize: initialize,
  cleanup: cleanup,
  fetchLyrics: fetchLyrics
});
