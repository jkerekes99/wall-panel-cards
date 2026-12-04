/* =====================================================================
 * Media tab: wp-media (Music Assistant: now playing, lyrics, speakers,
 * library, search, per-person profiles). Everything goes through Home Assistant:
 * the Music Assistant integration's `username` field makes browse, search and play
 * run as the chosen MA user, so each person's own Spotify account is used.
 * ===================================================================== */
const WPMU_SEL_KEY = "wall-panel-media-player";
const wpmuIsMa = (s) => !!s && (s.attributes.app_id === "music_assistant" || s.attributes.source === "Music Assistant Queue");
const wpmuActive = (s) => !!s && ["playing", "paused", "buffering"].includes(s.state) && wpmuIsMa(s) && !!s.attributes.media_title;
function wpmuPos(s, speed = 1) {
  const a = s?.attributes || {}; let p = num(a.media_position) ?? 0;
  if (s?.state === "playing" && a.media_position_updated_at) p += ((Date.now() - Date.parse(a.media_position_updated_at)) / 1000) * (speed || 1);
  return a.media_duration ? Math.max(0, Math.min(p, a.media_duration)) : Math.max(0, p);
}
// Podcast episodes can play faster or slower (Music Assistant allows 0.5–3×); these are the steps the button cycles.
const WPMU_SPEEDS = [1, 1.25, 1.5, 2, 3];
// Spoken or live content (podcast episodes, audiobooks, radio) has no lyrics, so the Lyrics button hides for it.
const wpmuNoLyrics = (s) => /:\/\/(podcast_episode|audiobook|chapter|radio)\//.test(s?.attributes?.media_content_id || "");
const wpmuIsEpisode = (s) => /:\/\/podcast_episode\//.test(s?.attributes?.media_content_id || "");
const wpmuTime = (t) => { if (t == null || !isFinite(t)) return "–:––"; t = Math.max(0, Math.round(t)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60; return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`; };
// The id part of a media uri ("spotify--abc://track/<id>" → "<id>"): Music Assistant matches start_item on it, and it is
// the same for every account, while the uri's provider instance differs per account.
// Lighten a #rgb/#rrggbb colour towards white (canvas gradients can't take color-mix()).
const wpmuMix = (hex, k) => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim()); if (!m) return hex;
  let h = m[1]; if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const c = [0, 2, 4].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) + (255 - parseInt(h.slice(i, i + 2), 16)) * k)); return `rgb(${c.join(",")})`; };
const wpmuItemId = (uri) => (uri || "").split("/").pop();
const wpmuArt = (s) => s?.attributes.entity_picture_local || s?.attributes.entity_picture || "";
const wpmuArtists = (it) => (it?.artists || []).map((x) => x.name).filter(Boolean).join(", ");
// "Artist - Title" (browse_media track titles) → [artist, title]
const wpmuSplit = (t) => { const i = (t || "").indexOf(" - "); return i > 0 ? [t.slice(0, i), t.slice(i + 3)] : ["", t || ""]; };
// Hand a speaker to the Media tab (the Overview mini player's Open). The Media tab otherwise starts on its default_player,
// so the stored choice only counts for a few seconds.
function wpmuSelect(entity) { try { localStorage.setItem(WPMU_SEL_KEY, JSON.stringify({ e: entity, t: Date.now() })); } catch (_) {} window.dispatchEvent(new CustomEvent("wp-media-select", { detail: { entity } })); }
function wpmuHandoff() { try { const v = JSON.parse(localStorage.getItem(WPMU_SEL_KEY) || "null"); return v && Date.now() - v.t < 15000 ? v.e : null; } catch (_) { return null; } }

/* ---------- lyrics (LRCLIB, the same source Music Assistant uses) ---------- */
const wpmuLyricsCache = new Map();
async function wpmuLyrics(artist, title, album, duration) {
  const key = `${artist}|${title}`.toLowerCase();
  if (wpmuLyricsCache.has(key)) return wpmuLyricsCache.get(key);
  const base = "https://lrclib.net/api";
  const q = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  let res = null;
  try {
    const r = await fetch(`${base}/get?${q({ artist_name: artist, track_name: title, album_name: album, duration: duration ? Math.round(duration) : "" })}`);
    if (r.ok) res = await r.json();
    if (!res || (!res.syncedLyrics && !res.plainLyrics)) {
      const r2 = await fetch(`${base}/search?${q({ artist_name: artist, track_name: title })}`);
      if (r2.ok) { const list = await r2.json(); res = list.find((x) => x.syncedLyrics) || list.find((x) => x.plainLyrics) || null; }
    }
  } catch (_) { res = null; }
  let out = null;
  if (res?.syncedLyrics) {
    const lines = [];
    for (const ln of res.syncedLyrics.split("\n")) {
      const m = ln.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/); if (!m) continue;
      lines.push({ t: +m[1] * 60 + +m[2], text: m[3].trim() });
    }
    out = { synced: true, lines };
  } else if (res?.plainLyrics) out = { synced: false, lines: res.plainLyrics.split("\n").map((text) => ({ t: null, text: text.trim() })) };
  else if (res?.instrumental) out = { synced: false, instrumental: true, lines: [] };
  wpmuLyricsCache.set(key, out);
  return out;
}

const WPMU_TABS = [
  { id: "playlists", name: "Playlists", icon: "lu:list-music" },
  { id: "liked", name: "Liked Songs", icon: "lu:heart" },
  { id: "albums", name: "Albums", icon: "lu:disc-3" },
  { id: "artists", name: "Artists", icon: "lu:users-round" },
  { id: "podcasts", name: "Podcasts", icon: "lu:podcast" },
  { id: "radio", name: "Radio", icon: "lu:radio" },
  { id: "recent", name: "Recent", icon: "lu:history" },
];
const WPMU_LIB = {
  playlists: { media_type: "playlist", order_by: "name" },
  liked: { media_type: "track", order_by: "timestamp_added_desc" },
  albums: { media_type: "album", order_by: "timestamp_added_desc" },
  artists: { media_type: "artist", order_by: "name", album_artists_only: false },
  podcasts: { media_type: "podcast", order_by: "name" },
  radio: { media_type: "radio", order_by: "name" },
  recent: { media_type: "track", order_by: "last_played_desc" },
};
const WPMU_PAGE = 60;

class WpMedia extends WpBase {
  getCardSize() { return 12; }
  setConfig(config) {
    if (!config.config_entry_id) throw new Error("wp-media: config_entry_id (the Music Assistant integration entry) is required");
    if (!config.players?.length) throw new Error("wp-media: players is required");
    this._config = config; this._lastHtml = null;
    this._cache = new Map(); this._stack = []; this._tab = this._tab || "playlists"; this._prof = undefined;
    if (this.shadowRoot && this._hass) { this._built = false; this._build(); }
  }
  connectedCallback() {
    if (!this._selL) { this._selL = (e) => { if (this._players().some((p) => p.entity === e.detail.entity)) { this._sel = e.detail.entity; this._npSig = null; this._updateNp(); } }; window.addEventListener("wp-media-select", this._selL); }
    if (!this._tick) this._tick = setInterval(() => this._onTick(), 500);
    // pick up a speaker chosen on another tab (mini player "Open") while this card was off screen
    const v = wpmuHandoff(); if (v && this._players().some((p) => p.entity === v) && v !== this._sel) { this._sel = v; this._npSig = null; this._updateNp?.(); }
  }
  disconnectedCallback() { cancelAnimationFrame(this._vizRaf); this._vizRaf = null; this._vizClose(); clearTimeout(this._vizOffT); clearInterval(this._tick); this._tick = null; window.removeEventListener("wp-media-select", this._selL); this._selL = null; }
  set hass(hass) {
    const first = !this._hass; this._hass = hass;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.toggleAttribute("dark", wpIsDark(hass, this._config));
    if (first || !this._built) this._build();
    const prof = this._profile().username;
    if (prof !== this._prof) { this._prof = prof; this._stack = []; this._search = null; const si = this.shadowRoot.getElementById("q"); if (si) si.value = ""; this._renderHead(); this._loadLib(); }
    this._updateNp();
    if (this._sheet === "speakers") this._renderSheet();
  }
  get hass() { return this._hass; }
  _players() { return this._config.players.map((p) => (typeof p === "string" ? { entity: p } : p)); }
  // The speaker's icon: its dashboard icon, else the icon set for it in Music Assistant (ma_icon), else MA's default speaker.
  _picon(p) { return p.icon || `ma:${p.ma_icon || "speaker"}`; }
  _pname(p) { return p.name || this._hass?.states[p.entity]?.attributes.friendly_name || p.entity; }
  _profiles() { return this._config.profiles?.length ? this._config.profiles : [{ name: "Default", username: "" }]; }
  _profile() {
    const ps = this._profiles(), ent = this._config.profile_entity && this._hass?.states[this._config.profile_entity];
    const v = ent?.state || this._localProf;
    return ps.find((p) => p.name === v || p.username === v) || ps[0];
  }
  _setProfile(p) {
    if (this._config.profile_entity) this._hass.callService("input_select", "select_option", { entity_id: this._config.profile_entity, option: p.name });
    else { this._localProf = p.name; this.hass = this._hass; }
  }
  _selEntity() {
    const ps = this._players();
    if (!this._sel) {
      const hand = wpmuHandoff(), def = this._config.default_player;
      this._sel = (ps.find((p) => p.entity === hand) || ps.find((p) => p.entity === def) || ps[0]).entity;
    }
    return this._sel;
  }
  _st() { return this._hass.states[this._selEntity()]; }
  /* ---------- services ---------- */
  async _ma(service, data, target) {
    const r = await this._hass.callService("music_assistant", service, { config_entry_id: target ? undefined : this._config.config_entry_id, ...data }, target, false, true);
    return r?.response;
  }
  _user() { const u = this._profile().username; return u ? { username: u } : {}; }
  // browse_media lists run as Home Assistant, so their uris carry the first account's provider instance; play them
  // through the current profile's own instance (profiles[].provider) so playback and history stay on that account.
  _own(uri) {
    const mine = this._profile().provider; if (!mine || typeof uri !== "string") return uri;
    const dom = mine.split("--")[0], m = uri.match(/^([a-z0-9_]+)(--[A-Za-z0-9]+)?:\/\//);
    return m && m[1] === dom ? mine + uri.slice(m[0].length - 3) : uri;
  }
  async _play(media_id, opts = {}) {
    const ent = this._selEntity();
    media_id = Array.isArray(media_id) ? media_id.map((u) => this._own(u)) : this._own(media_id);
    if (!opts.enqueue || opts.enqueue === "play" || opts.enqueue === "replace") this._setBusy("play");
    if (opts.shuffle != null) await this._hass.callService("media_player", "shuffle_set", { entity_id: ent, shuffle: opts.shuffle }).catch(() => {});
    const data = { entity_id: ent, media_id, ...this._user() };
    if (opts.media_type) data.media_type = opts.media_type;
    if (opts.enqueue) data.enqueue = opts.enqueue;
    if (opts.radio) data.radio_mode = true;
    if (opts.start_item) data.start_item = opts.start_item;
    this._toast(opts.enqueue === "next" ? "Playing next" : opts.enqueue === "add" ? "Added to queue" : opts.radio ? "Starting radio…" : "Starting…");
    try { await this._hass.callService("music_assistant", "play_media", data); }
    catch (e) { this._busy = null; this._npSig = null; this._updateNp(); this._toast(`Couldn't play: ${e.message || e}`, true); }
  }
  /* Loading feedback: the play button spins from a tap until the speaker reacts (or 25 s pass). */
  _bsig(s) { const a = s?.attributes || {}; return { st: s?.state, id: a.media_content_id || a.media_title || "" }; }
  _setBusy(kind) {
    const s = this._st(); this._busy = { kind, ent: this._selEntity(), at: Date.now(), ...this._bsig(s) };
    clearTimeout(this._busyT); this._busyT = setTimeout(() => { this._busy = null; this._npSig = null; this._updateNp(); }, 25000);
    this._npSig = null; this._updateNp();
  }
  _busyDone(s) {
    const b = this._busy; if (!b) return true;
    if (b.ent !== this._sel) return true;
    const n = this._bsig(s);
    if (b.kind === "play") return n.st === "playing" && (n.id !== b.id || b.st !== "playing");
    if (b.kind === "skip") return n.id !== b.id && n.st !== "buffering";
    return n.st !== b.st && n.st !== "buffering";                              // toggle
  }
  _mpBusy(service, kind) { this._setBusy(kind); return this._mp(service).catch((e) => { this._busy = null; this._npSig = null; this._updateNp(); this._toast(`${e.message || e}`, true); }); }
  _mp(service, extra = {}) { return this._hass.callService("media_player", service, { entity_id: this._selEntity(), ...extra }); }

  /* ---------- skeleton ---------- */
  _build() {
    this._built = true;
    const r = this.shadowRoot;
    r.innerHTML = `<style>${WP_PALETTE}${WPMU_CSS}</style>
      <div class="wrap" id="wrap">
        <section class="card np" id="np">

          <header class="nph"><div class="ttl">${icon("lu:audio-lines")}<h2>Now Playing</h2></div>
            <div class="nphr"><button class="spk" data-act="speakers"><span id="spkico"></span><span id="spkname"></span>${icon("mdi:chevron-down", "dd")}</button>
            <button class="fs" data-act="full" id="fsbtn" aria-label="Full screen"></button></div></header>
          <div class="stage" id="stage"></div>
          <div class="meta" id="meta"></div>
          <canvas class="viz" id="viz" aria-hidden="true"></canvas>
          <div class="lyrbox" id="lyrbox"></div>
          <div class="prog" id="prog"><div class="bar" data-act="seek"><i id="fill"></i></div><div class="times"><span id="tpos">–:––</span><span id="tdur">–:––</span></div></div>
          <div class="ctl" id="ctl"></div>
          <div class="foot"><div class="vol">${icon("lu:volume-1")}<input type="range" min="0" max="100" step="1" id="vol"><b id="volv"></b></div>
            <div class="spdw" hidden><button class="pill spd" data-act="speed" id="spdbtn" aria-label="Playback speed" aria-haspopup="menu" aria-expanded="false" hidden></button><div class="spdmenu" id="spdmenu" role="menu" hidden></div></div>
            <button class="pill" data-act="lyrics" id="lybtn">${icon("lu:mic-vocal")}Lyrics</button></div>
          <div class="next" id="next" data-act="queue" role="button" aria-label="Open the queue"></div>
        </section>
        <section class="card lib" id="lib">
          <header class="libh">
            <div class="prof" id="prof"></div>
            <label class="search">${icon("lu:search")}<input id="q" type="search" placeholder="Search songs, artists, albums, playlists" autocomplete="off" enterkeyhint="search"><button class="clr" data-act="clear" aria-label="Clear">${icon("lu:x")}</button></label>
          </header>
          <nav class="ltabs" id="ltabs"></nav>
          <div class="body" id="body"></div>
        </section>
      </div>
      <div id="sheet"></div><div class="toast" id="toast"></div>`;
    r.addEventListener("click", (e) => this._click(e));
    r.addEventListener("pointerdown", (e) => { if (this._sheet === "queue") this._qmDragStart(e); });
    const vol = r.getElementById("vol");
    vol.addEventListener("input", () => { this._volDrag = Date.now(); r.getElementById("volv").textContent = `${vol.value}%`; clearTimeout(this._volT); this._volT = setTimeout(() => this._mp("volume_set", { volume_level: vol.value / 100 }), 250); });
    vol.addEventListener("change", () => { this._volDrag = Date.now(); });
    const q = r.getElementById("q");
    q.addEventListener("input", () => { clearTimeout(this._qT); const v = q.value.trim(); this._qT = setTimeout(() => this._doSearch(v), v.length > 1 ? 700 : 0); });
    q.addEventListener("keydown", (e) => { if (e.key === "Enter") { clearTimeout(this._qT); this._doSearch(q.value.trim()); q.blur(); } });
    this._renderHead();
    this._npSig = null;
    this._renderBody();
  }
  // Full-screen player: Now Playing takes the whole card area (the nav bar stays); "Library" brings the song picker back.
  _setFull(on) {
    this._full = !!on;
    this.shadowRoot.getElementById("wrap")?.classList.toggle("full", this._full);
    this._set("fsbtn", this._full ? `${icon("lu:minimize-2")}<span>Library</span>` : icon("lu:maximize-2"));
    this.shadowRoot.getElementById("fsbtn")?.setAttribute("aria-label", this._full ? "Back to library" : "Full screen");
    this._npSig = null; this._updateNp();
  }
  /* ---------- podcast playback speed ----------
   * Shown only while a podcast episode plays. Music Assistant keeps the speed on the queue item (and carries it to the
   * next episode); Home Assistant doesn't expose it, so it is read from and set through Music Assistant's own API. */
  _noteSpeed(q) {
    const sp = Number(q?.playback_speed ?? q?.current_item?.extra_attributes?.playback_speed);
    if (q?.queue_id && isFinite(sp) && sp > 0) { this._spd = { qid: q.queue_id, id: q.current_item?.queue_item_id, v: sp }; this._renderSpeed(); }
  }
  _spdFor(s) { const sp = this._spd; return sp && wpmuIsEpisode(s) && sp.qid === s.attributes.active_queue ? sp.v : 1; }
  _renderSpeed() {
    const b = this.shadowRoot.getElementById("spdbtn"); if (!b) return;
    const s = this._st(), show = wpmuActive(s) && wpmuIsEpisode(s) && (!!this._vizToken() || this._apiReady());
    b.hidden = !show; b.parentElement.hidden = !show; if (!show) { this._spdMenu(false); return; }
    const v = this._spdFor(s), txt = `${+v.toFixed(2)}×`;
    if (b._t !== txt) { b._t = txt; b.innerHTML = `${icon("mdi:speedometer")}<span>${txt}</span>`; }
    b.classList.toggle("on", v !== 1);
    if (this._spdOpen) this._spdMenu(true);
  }
  /* Speed menu: a small list that pops up from the speed button. */
  _spdMenu(open) {
    const m = this.shadowRoot.getElementById("spdmenu"), b = this.shadowRoot.getElementById("spdbtn"); if (!m || !b) return;
    this._spdOpen = !!open; m.hidden = !open; b.setAttribute("aria-expanded", String(!!open)); b.classList.toggle("open", !!open);
    if (!open) return;
    const cur = this._spdFor(this._st()), sig = String(cur);
    if (m._sig !== sig) {
      m._sig = sig;
      m.innerHTML = `<div class="smh">Playback speed</div>` + WPMU_SPEEDS.map((v) => { const on = Math.abs(v - cur) < 0.01;
        return `<button class="smi ${on ? "on" : ""}" role="menuitemradio" aria-checked="${on}" data-act="setspeed" data-v="${v}"><span>${v === 1 ? "1× · Normal" : `${v}×`}</span>${on ? icon("lu:check", "tick") : ""}</button>`; }).join("");
    }
  }
  async _setSpeed(next) {
    const s = this._st(); if (!wpmuIsEpisode(s) || !(next > 0)) return;
    const qid = s.attributes.active_queue, cur = this._spdFor(s);
    if (Math.abs(next - cur) < 0.01) return;
    const prev = this._spd; this._spd = { ...(prev || {}), qid, v: next }; this._renderSpeed();      // show it straight away
    try {
      if (this._vizToken()) await this._maCall("player_queues/set_playback_speed", { queue_id: qid, speed: next });
      else throw new Error("Speed control needs the Music Assistant token");
      this._toast(`Playback speed ${next}×`);
    } catch (e) { this._spd = prev; this._renderSpeed(); this._toast(`Couldn't change speed: ${e.message || e}`, true); }
    setTimeout(() => this._loadNext(), 1200);
  }

  /* ---------- full-screen meter ----------
   * Real levels from Music Assistant's MilkDrop Visualizer plugin: its relay (/milkdrop_visualizer on the MA webserver)
   * streams the waveform MA is decoding for the speaker, 1024 samples per frame, stamped with the server time the audio
   * is heard. The tablet syncs its clock to the server, holds the frames until they are due and runs a small FFT on
   * each one: about 40 frames a second, nothing heavy. The meter only appears while real frames arrive; it connects
   * only while it is on screen and the speaker plays, and needs visualizer_token (an MA token) in the card config. */
  // The MA token: visualizer_token in the card config, or the "token" attribute of visualizer_token_entity (a template
  // sensor fed from secrets.yaml); a leading "Bearer " is dropped so the rest_command's secret can be reused.
  _vizToken() {
    const e = this._config.visualizer_token_entity, raw = e ? this._hass?.states[e]?.attributes.token : this._config.visualizer_token;
    return typeof raw === "string" ? raw.replace(/^Bearer\s+/i, "").trim() : "";
  }
  _vizWanted() {
    return !!this._vizToken() && !this._vizAuthFail && this._full && !this.shadowRoot.getElementById("wrap")?.classList.contains("lyon")
      && this._st()?.state === "playing" && !!this._st()?.attributes.active_queue && document.visibilityState !== "hidden";
  }
  _vizSync() {
    const want = this._vizWanted(), pid = want ? this._st().attributes.active_queue : null, r = this._rel;
    if (want && (!r || r.pid !== pid)) { this._vizClose(); this._vizOpen(pid); }
    if (!want && r) {                                   // let a short pause or track change ride, then hang up
      clearTimeout(this._vizOffT); this._vizOffT = setTimeout(() => { if (!this._vizWanted()) this._vizClose(); }, 8000);
    } else clearTimeout(this._vizOffT);
    if (this._rel && !this._vizRaf) this._vizRaf = requestAnimationFrame((t) => this._vizFrame(t));
  }
  _vizBase() {
    if (this._config.ma_url) return this._config.ma_url.replace(/\/$/, "");
    try { return new URL(this._st()?.attributes.entity_picture || Object.values(this._hass.states).find((x) => wpmuIsMa(x) && x.attributes.entity_picture)?.attributes.entity_picture).origin; } catch (_) { return ""; }
  }
  _vizOpen(pid) {
    const base = this._vizBase(); if (!base) return;
    const rel = this._rel = { pid, frames: [], sync: [], live: false, timers: [] };
    const ws = rel.ws = new WebSocket(`${base.replace(/^http/, "ws")}/milkdrop_visualizer?player=${encodeURIComponent(pid)}`);
    ws.binaryType = "arraybuffer";
    const nowUs = () => Math.round(performance.now() * 1000);
    const ping = () => ws.readyState === 1 && ws.send(JSON.stringify({ type: "client/time", payload: { client_transmitted: nowUs() } }));
    ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token: this._vizToken() }));
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
        if (m.type === "auth_ok") { let n = 0; const burst = setInterval(() => { ping(); if (++n >= 8) { clearInterval(burst); rel.timers.push(setInterval(ping, 5000)); } }, 250); rel.timers.push(burst); }
        else if (m.type === "server/time" && m.payload) {
          const p = m.payload, t4 = nowUs(); if (![p.client_transmitted, p.server_received, p.server_transmitted].every(Number.isFinite)) return;
          rel.sync.push({ off: (p.server_received - p.client_transmitted + (p.server_transmitted - t4)) / 2, d: (t4 - p.client_transmitted - (p.server_transmitted - p.server_received)) / 2 });
          if (rel.sync.length > 40) rel.sync.shift();
          rel.off = rel.sync.reduce((a, b) => (b.d < a.d ? b : a)).off;
        } else if (m.type === "stream/clear" || m.type === "stream/end") rel.frames = [];
        return;
      }
      const buf = ev.data; if (buf.byteLength !== 9 + 1024) return;      // waveform frames only (type 22); beats are ignored
      const v = new DataView(buf); if (v.getUint8(0) !== 22) return;
      const ts = Number(v.getBigInt64(1, false)), f = rel.frames;
      if (f.length && ts < f[f.length - 1].ts) { const i = f.findIndex((x) => x.ts > ts); f.splice(i < 0 ? f.length : i, 0, { ts, s: new Uint8Array(buf, 9) }); }
      else f.push({ ts, s: new Uint8Array(buf, 9) });
      if (f.length > 4096) f.splice(0, f.length - 4096);                  // frames arrive up to ~100 s ahead of the speaker
    };
    ws.onclose = (ev) => {
      rel.timers.forEach((t) => clearInterval(t)); if (this._rel !== rel) return;
      this._rel = null; this._vizShow(false);
      if (ev.code === 4001) { this._vizAuthFail = true; return; }          // bad token: stop trying
      setTimeout(() => this._vizSync(), 3000);
    };
  }
  _vizClose() { const r = this._rel; this._rel = null; if (r) { r.timers.forEach((t) => clearInterval(t)); try { r.ws.close(); } catch (_) {} } this._vizShow(false); }
  _vizShow(on) { this.shadowRoot.getElementById("wrap")?.classList.toggle("vizon", !!on); }
  // 1024-point FFT (radix-2, in place) with tables built once.
  _fft(re, im) {
    const N = re.length, T = (this._fftT ||= (() => { const rev = new Uint16Array(N), c = new Float32Array(N / 2), s = new Float32Array(N / 2), bits = Math.log2(N);
      for (let i = 0; i < N; i++) { let x = i, r = 0; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
      for (let i = 0; i < N / 2; i++) { c[i] = Math.cos((-2 * Math.PI * i) / N); s[i] = Math.sin((-2 * Math.PI * i) / N); }
      const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
      return { rev, c, s, win }; })());
    for (let i = 0; i < N; i++) { const j = T.rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half, tr = re[b] * T.c[k] - im[b] * T.s[k], ti = re[b] * T.s[k] + im[b] * T.c[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  _vizFrame(t) {
    this._vizRaf = null;
    const rel = this._rel, c = this.shadowRoot.getElementById("viz"); if (!c || !this.isConnected) return;
    const v = this._viz ||= { lv: [], pk: [], re: new Float32Array(1024), im: new Float32Array(1024), lastTs: 0 };
    let frame = null;
    if (rel && rel.off != null) {                                          // newest frame that is due now
      const now = performance.now() * 1000 + rel.off, f = rel.frames; let i = 0;
      while (i < f.length && f[i].ts <= now) i++;
      if (i) { frame = f[i - 1]; f.splice(0, i - 1); if (now - frame.ts > 250000) frame = null; }
    }
    const W = c.clientWidth, H = c.clientHeight, N = Math.max(24, Math.min(56, Math.floor((W || 600) / 14)));
    if (v.lv.length !== N) { v.lv = Array(N).fill(0); v.pk = Array(N).fill(0); v.edges = null; }
    let target = null;
    if (frame && frame.ts !== v.lastTs) {
      v.lastTs = frame.ts; const T = this._fftT, re = v.re, im = v.im;
      for (let i = 0; i < 1024; i++) { re[i] = ((frame.s[i] - 128) / 128) * (T ? T.win[i] : 1); im[i] = 0; }
      this._fft(re, im);
      if (!v.edges) {                                                     // log-spaced bands, 40 Hz – 16 kHz at 44.1 kHz
        v.edges = []; for (let b = 0; b <= N; b++) v.edges.push(Math.max(1, Math.round((40 * Math.pow(16000 / 40, b / N)) / (44100 / 1024))));
      }
      target = [];
      for (let b = 0; b < N; b++) {
        const lo = v.edges[b], hi = Math.max(lo + 1, v.edges[b + 1]); let p = 0;
        for (let k = lo; k < hi && k < 512; k++) p = Math.max(p, re[k] * re[k] + im[k] * im[k]);
        const db = 10 * Math.log10(p / (256 * 256) + 1e-12) + 4.5 * Math.log2((v.edges[b] + 1) / 2);   // +4.5 dB/oct tilt so highs show
        target.push(Math.min(1, Math.max(0, (db + 58) / 52)));
      }
      if (!rel.live) { rel.live = true; this._vizShow(true); }
    }
    let moving = false;
    for (let i = 0; i < N; i++) {
      const tg = target ? target[i] : frame ? v.lv[i] : 0;
      v.lv[i] += (tg - v.lv[i]) * (tg > v.lv[i] ? 0.6 : 0.18);           // fast attack, gentle release
      v.pk[i] = Math.max(v.lv[i], v.pk[i] - 0.008);
      if (v.lv[i] > 0.004 || v.pk[i] > 0.004) moving = true;
    }
    if (W && H) {
      const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      if (!v.col || (v.colAt = (v.colAt || 0) + 1) % 120 === 0) { const cs = getComputedStyle(this); v.col = cs.getPropertyValue("--wp-accent").trim() || "#2563eb"; v.trk = cs.getPropertyValue("--wp-track").trim() || "rgba(128,128,128,.2)"; }
      const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const gap = 5, bw = (W - gap * (N - 1)) / N, r = Math.min(bw / 2, 4), base = H - 2, top = H - 10;
      const grad = g.createLinearGradient(0, H, 0, 0); grad.addColorStop(0, v.col); grad.addColorStop(1, wpmuMix(v.col, 0.5));
      for (let i = 0; i < N; i++) {
        const x = i * (bw + gap), h = Math.max(4, v.lv[i] * top);
        g.fillStyle = v.trk; g.beginPath(); g.roundRect(x, base - 4, bw, 4, 2); g.fill();
        g.fillStyle = grad; g.beginPath(); g.roundRect(x, base - h, bw, h, r); g.fill();
        if (v.pk[i] > 0.02) { g.fillStyle = v.col; g.globalAlpha = 0.7; g.fillRect(x, base - v.pk[i] * top - 6, bw, 2.5); g.globalAlpha = 1; }
      }
    }
    if (this._rel || moving) this._vizRaf = requestAnimationFrame((tt) => this._vizFrame(tt));
  }
  _set(id, html) { const el = this.shadowRoot.getElementById(id); if (el && el._h !== html) { el._h = html; el.innerHTML = html; } return el; }

  /* ---------- now playing ---------- */
  _updateNp() {
    if (!this._built) return;
    const s = this._st(), a = s?.attributes || {};
    const active = wpmuActive(s), lyOK = !wpmuNoLyrics(s), showLy = !!this._showLyrics && lyOK;
    if (this._busy && this._busyDone(s)) { this._busy = null; clearTimeout(this._busyT); }
    // Some speakers (AirPlay groups) stop instead of pausing: the queue keeps its place, so show that track and resume it.
    const rk = `${this._sel}|${s?.state}`;
    if (!active && s && wpmuIsMa(s) && this._rqKey !== rk) { this._rqKey = rk; this._rq = null; this._loadQueue(); }
    if (active) this._rqKey = null;
    const rq = !active && this._rq?.ent === this._sel ? this._rq : null;
    const sig = [this._sel, s?.state, a.media_title, a.media_artist, a.media_album_name, wpmuArt(s), a.shuffle, a.repeat, a.volume_level, a.is_volume_muted, a.media_duration, showLy, this._full, this.hasAttribute("dark"), !!this._busy, this._qualK, rq?.item?.queue_item_id].join("|");
    const curP = this._players().find((p) => p.entity === this._sel) || { entity: this._sel };
    this._set("spkname", $esc(this._pname(curP))); this._set("spkico", icon(this._picon(curP)));
    this._set("fsbtn", this._full ? `${icon("lu:minimize-2")}<span>Library</span>` : icon("lu:maximize-2"));
    if (!this._volDrag || Date.now() - this._volDrag > 2500) {
      const v = this.shadowRoot.getElementById("vol"), lv = Math.round((a.volume_level ?? 0) * 100);
      if (v && +v.value !== lv) v.value = lv; this._set("volv", `${lv}%`);
    }
    if (sig === this._npSig) return;
    const trackChanged = `${a.media_title}|${a.media_artist}` !== this._trackKey;
    this._npSig = sig;
    const mi = rq?.item?.media_item, art = active ? wpmuArt(s) : mi?.image || "";
    if (!active && mi) {
      this._set("stage", `<div class="art"><img src="${$esc(art)}" alt="" onload="this.parentNode.style.setProperty('--ar',Math.min(5,Math.max(.2,this.naturalWidth/this.naturalHeight||1)))" onerror="this.parentNode.classList.add('empty');this.remove()">${!art ? icon("lu:music") : ""}</div>`);
      this._set("meta", `<b class="tt">${$esc(mi.name || wpmuSplit(rq.item.name)[1])}</b><span class="ta">${$esc(wpmuArtists(mi) || wpmuSplit(rq.item.name)[0])}${mi.album?.name ? ` · ${$esc(mi.album.name)}` : ""}</span><span class="paused">Paused · tap play to resume</span>`);
    } else if (!active) {
      this._set("stage", `<div class="art empty">${icon("lu:music")}</div>`);
      this._set("meta", `<b class="tt">Nothing playing</b><span class="ta">${s ? `${$esc(this._pname({ entity: this._sel }))} is ${s.state === "off" ? "off" : "idle"}` : "Speaker unavailable"}. Pick something from the library.</span>`);
    } else {
      // lyrics take the artwork's place, except full screen, where they sit beside it (#lyrbox)
      const side = showLy && this._full;
      if (showLy) { if (trackChanged || !this._ly || this._ly.key !== this._lyKey(s)) this._loadLyrics(s); else this._renderLyrics(); }
      if (!showLy || side) this._set("stage", `<div class="art"><img src="${$esc(art)}" alt="" onload="this.parentNode.style.setProperty('--ar',Math.min(5,Math.max(.2,this.naturalWidth/this.naturalHeight||1)))" onerror="this.parentNode.classList.add('empty');this.remove()">${!art ? icon("lu:music") : ""}</div>`);
      this._set("meta", `<b class="tt">${$esc(a.media_title)}</b><span class="ta">${$esc(a.media_artist || "")}${a.media_album_name ? ` · ${$esc(a.media_album_name)}` : ""}</span>${this._qualHtml(a)}`);
    }
    if (trackChanged) { this._trackKey = `${a.media_title}|${a.media_artist}`; if (active) this._loadNext(); if (this._sheet === "queue") this._qmLoad(); }
    if (!active) this._set("next", rq ? this._nextHtml(rq.q) : "");
    const lyOn = showLy && active;
    this.shadowRoot.getElementById("wrap").classList.toggle("lyon", lyOn);
    if (!(lyOn && this._full)) this._set("lyrbox", "");
    const playing = s?.state === "playing", busy = !!this._busy;
    const rep = a.repeat || "off";
    this._set("ctl", `
      <button class="cb ${a.shuffle ? "on" : ""}" data-act="shuffle" aria-label="Shuffle">${icon("lu:shuffle")}</button>
      <button class="cb" data-act="prev" aria-label="Previous">${icon("lu:skip-back")}</button>
      <button class="cb main ${busy ? "busy" : ""}" data-act="playpause" aria-label="${busy ? "Loading" : playing ? "Pause" : "Play"}">${icon(playing ? "lu:pause" : "lu:play")}</button>
      <button class="cb" data-act="next" aria-label="Next">${icon("lu:skip-forward")}</button>
      <button class="cb ${rep !== "off" ? "on" : ""}" data-act="repeat" aria-label="Repeat">${icon(rep === "one" ? "lu:repeat-1" : "lu:repeat")}</button>`);
    const lyb = this.shadowRoot.getElementById("lybtn"); lyb.classList.toggle("on", showLy); lyb.hidden = !lyOK;
    this._renderSpeed();
    this.shadowRoot.getElementById("np").classList.toggle("idle", !active && !mi);
    this._vizSync();
    this._onTick();
  }
  _onTick() {
    if (!this._built || !this._hass) return;
    const s = this._st(); const a = s?.attributes || {};
    const act = wpmuActive(s), rq = !act && this._rq?.ent === this._sel ? this._rq : null;
    const dur = act ? num(a.media_duration) : rq ? num(rq.item.duration) : null, pos = act ? wpmuPos(s, this._spdFor(s)) : rq ? num(rq.q.elapsed_time) : null;
    if (act && s.state === "playing" && Date.now() - (this._nextAt || 0) > 20000) this._loadNext();
    const f = this.shadowRoot.getElementById("fill");
    if (f) f.style.width = dur && pos != null ? `${(pos / dur) * 100}%` : "0%";
    this._set("tpos", wpmuTime(pos)); this._set("tdur", wpmuTime(dur));
    if (this._showLyrics && !wpmuNoLyrics(s) && this._ly?.data?.synced) this._hiLyric(pos);
  }
  async _getQueue(ent) {
    const r = await this._hass.callService("music_assistant", "get_queue", {}, { entity_id: ent }, false, true);
    return r?.response?.[ent];
  }
  _nextHtml(q) {
    const n = q?.next_item;
    if (!n && q?.items) return `<span class="lbl">Up next</span><span class="nx"><b>End of the queue</b><small>Tap to manage the queue</small></span><span class="cnt">${q.current_index != null ? `${q.current_index + 1} of ` : ""}${q.items}</span>${icon("mdi:chevron-right", "nxc")}`;
    const img = this._maImg(n);
    return n ? `<span class="lbl">Up next</span>${img ? `<img src="${$esc(img)}" alt="" onerror="this.remove()">` : ""}<span class="nx"><b>${$esc(n.media_item?.name || wpmuSplit(n.name)[1])}</b><small>${$esc(wpmuArtists(n.media_item) || wpmuSplit(n.name)[0])}</small></span>${q.items ? `<span class="cnt">${q.current_index != null ? `${q.current_index + 1} of ` : ""}${q.items}</span>` : ""}${icon("mdi:chevron-right", "nxc")}` : "";
  }
  _showNext(q, ent) { if (ent === this._sel && wpmuActive(this._st())) this._set("next", this._nextHtml(q)); }
  // Up next and the quality badge. Read Music Assistant's own queue when its API is set up (Home Assistant's copy keeps
  // an old next song after a reorder); otherwise Home Assistant's. Right after a track change the queue can still point
  // at the previous position, so check its current item against the speaker and ask again until they agree.
  // Each call is numbered so an older answer arriving late never overwrites a newer one.
  async _loadNext(tries = 0) {
    const ent = this._sel, s = this._st(), seq = (this._nextSeq = (this._nextSeq || 0) + 1);
    this._nextAt = Date.now(); clearTimeout(this._nextT);
    if (!wpmuActive(s)) { this._set("next", ""); return; }
    let q = null;
    try {
      const qid = s.attributes.active_queue;
      if (qid && this._apiReady()) {
        try {
          q = await this._api("player_queues/get", { queue_id: qid });
          if (q && q.current_index != null) {
            const [it] = (await this._api("player_queues/items", { queue_id: qid, limit: 1, offset: q.current_index + 1 })) || [];
            if (it || q.repeat_mode !== "all") q.next_item = it || null;   // with repeat all the queue wraps: keep MA's answer
          }
        } catch (_) { q = null; }
      }
      if (!q) q = await this._getQueue(ent);
      if (seq !== this._nextSeq || ent !== this._sel) return;
      const a = this._st()?.attributes || {}, cur = q?.current_item?.media_item, nxt = q?.next_item?.media_item;
      const same = (m) => !!m && ((a.media_content_id && wpmuItemId(m.uri) === wpmuItemId(a.media_content_id)) || (!a.media_content_id && m.name === a.media_title));
      const stale = (cur && !same(cur)) || same(nxt);
      if (stale && tries < 6) { this._nextT = setTimeout(() => this._loadNext(tries + 1), 1500); if (same(nxt)) this._set("next", ""); return; }
      this._set("next", stale ? "" : this._nextHtml(q));
      if (!stale) { this._setQual(q?.current_item); this._noteSpeed(q); }
    } catch (_) { if (seq === this._nextSeq) this._set("next", ""); }
  }
  /* Source quality from the stream details: Music Assistant's own fidelity rating when present, else the codec. */
  _setQual(ci) {
    const sd = ci?.streamdetails || ci?.stream_details, uri = ci?.media_item?.uri;
    let info = null;
    if (sd && uri) {
      const af = sd.audio_format || sd, ct = String(af.content_type || "").toLowerCase(), fid = sd.audio_processing?.input_fidelity?.quality;
      const lossless = fid ? fid === "lossless" || fid === "hi_res" : /^(flac|alac|wav|aiff?|pcm|wavpack|ape|dsf|dff)/.test(ct);
      if (lossless) {
        const bits = num(af.bit_depth), rate = num(af.sample_rate);
        info = { id: wpmuItemId(uri), hi: rate > 48000, fmt: ct.toUpperCase(), bits, rate };   // "Hi-Res" only above 48 kHz
      }
    }
    const k = JSON.stringify(info); if (k === this._qualK) return;
    this._qualK = k; this._qual = info; this._npSig = null; this._updateNp();
  }
  _qualHtml(a) {
    const q = this._qual; if (!q || q.id !== wpmuItemId(a.media_content_id || "")) return "";
    const det = [q.bits ? `${q.bits}-bit` : "", q.rate ? `${+(q.rate / 1000).toFixed(1)} kHz` : ""].filter(Boolean).join(" / ");
    // Apple Lossless mark (public domain on Wikimedia Commons), loaded at runtime and drawn as a mask in the theme colour
    const logo = this._config.lossless_logo ?? "https://upload.wikimedia.org/wikipedia/commons/0/0d/Apple_Lossless_logo.svg";
    return `<span class="qual ${q.hi ? "hi" : ""}" title="${$esc([q.fmt, det].filter(Boolean).join(" · "))}">${logo ? `<i class="qlogo" style="--ql:url('${$esc(logo)}')"></i>` : ""}<b>${q.hi ? "Hi-Res Lossless" : "Lossless"}</b>${det ? `<small>${$esc(det)}</small>` : ""}</span>`;
  }
  async _loadQueue() {
    const ent = this._sel;
    try { const q = await this._getQueue(ent); if (ent !== this._sel) return; this._rq = q?.current_item?.media_item ? { ent, q, item: q.current_item } : null; }
    catch (_) { this._rq = null; }
    this._npSig = null; this._updateNp();
  }
  /* ---------- queue manager ----------
   * Home Assistant's Music Assistant integration has no queue editing, so these calls go to Music Assistant's own API
   * through a rest_command (api_service, default rest_command.music_assistant_api) that keeps the MA token in
   * secrets.yaml and only passes the player_queues commands used here. */
  _apiSvc() { return (this._config.api_service || "rest_command.music_assistant_api").split("."); }
  _apiReady() { const [d, sv] = this._apiSvc(); return !!this._hass?.services?.[d]?.[sv]; }
  async _api(command, args) {
    const [d, sv] = this._apiSvc();
    const r = await this._hass.callService(d, sv, { command, args }, undefined, false, true);
    const res = r?.response || {}; let c = res.content;
    if (res.status && res.status >= 300) throw new Error(typeof c === "string" ? c : `Music Assistant answered ${res.status}`);
    if (typeof c === "string") { try { c = JSON.parse(c); } catch (_) { /* plain text */ } }
    return c;
  }
  _maImg(it) {
    const im = it?.image || it?.metadata?.images?.[0] || it?.media_item?.image || it?.media_item?.metadata?.images?.[0];
    if (!im) return "";
    if (typeof im === "string") return im;
    const p = im.path || ""; if (!p) return "";
    if (im.remotely_accessible || /^https?:/.test(p)) return p;
    const base = this._config.ma_url || (() => { try { return new URL(this._st()?.attributes.entity_picture).origin; } catch (_) { return ""; } })();
    return base ? `${base}/imageproxy?path=${encodeURIComponent(p)}&provider=${encodeURIComponent(im.provider || "")}&size=96` : "";
  }
  async _qmOpen() {
    const ent = this._selEntity();
    this._qm = { ent, hist: false, loading: true, items: [] };
    this._sheet = "queue"; this._renderSheet();
    if (!this._apiReady()) { this._qm.loading = false; this._qm.setup = true; this._renderSheet(); return; }
    this._qmLoad();
  }
  async _qmLoad() {
    const m = this._qm; if (!m || this._sheet !== "queue" || !this._apiReady()) return;
    const seq = (m.seq = (m.seq || 0) + 1);
    try {
      let qid = this._hass.states[m.ent]?.attributes.active_queue;
      if (!qid) qid = (await this._getQueue(m.ent))?.queue_id;
      if (!qid) throw new Error("This speaker has no queue yet");
      const q = await this._api("player_queues/get", { queue_id: qid });
      const cur = q?.current_index ?? 0, off = m.hist ? 0 : Math.max(0, cur);
      const items = (await this._api("player_queues/items", { queue_id: qid, limit: 300, offset: off })) || [];
      if (seq !== m.seq || this._qm !== m) return;
      // Music Assistant hands the next track to the speaker ahead of time (index_in_buffer); nothing at or above that
      // point can move, and it ignores such moves silently, so those rows are locked.
      const lock = Math.max(q?.current_index ?? -1, q?.index_in_buffer ?? -1);
      Object.assign(m, { qid, q, cur: q?.current_index, lock, off, items, loading: false, err: null });
      if (!m.hist && q?.current_index != null) this._showNext({ ...q, next_item: items[1] || (q.repeat_mode === "all" ? q.next_item : null) }, m.ent);
    } catch (e) { if (seq === m.seq) Object.assign(m, { loading: false, err: e.message || String(e) }); }
    this._renderSheet();
  }
  async _qmCmd(command, args, ok) {
    const m = this._qm; if (!m?.qid) return;
    try { await this._api(command, { queue_id: m.qid, ...args }); if (ok) this._toast(ok); }
    catch (e) { this._toast(`Couldn't change the queue: ${e.message || e}`, true); }
    this._nextSeq = (this._nextSeq || 0) + 1;              // drop any up-next refresh already on its way
    setTimeout(async () => { await this._qmLoad(); this._loadNext(); }, 350);
  }
  _qmAuto() { const m = this._qm; if (!m?.q) return; const v = !m.q.autoplay_enabled; m.q.autoplay_enabled = v; this._renderSheet(); this._qmCmd("player_queues/autoplay", { autoplay_enabled: v }, v ? "Autoplay on" : "Autoplay off"); }
  _qmRow(what, qid) {
    const m = this._qm; if (!m || !qid) return;
    const i = m.items.findIndex((x) => x.queue_item_id === qid); if (i < 0) return;
    const abs = m.off + i;
    if (what === "play") { if (abs === m.cur) return; this._sheet = null; this._renderSheet(); this._setBusy("skip"); this._qmCmd("player_queues/play_index", { index: qid }); }
    else if (what === "next") { const lk = Math.max(m.cur ?? -1, m.lock ?? -1); if (abs <= lk + 1) return; const [it] = m.items.splice(i, 1); m.items.splice(lk + 1 - m.off, 0, it); this._renderSheet(); this._qmCmd("player_queues/move_item", { queue_item_id: qid, pos_shift: 0 }, "Playing next"); }
    else if (what === "del") { m.items.splice(i, 1); this._renderSheet(); this._qmCmd("player_queues/delete_item", { item_id_or_index: qid }); }
  }
  _qmHtml() {
    const m = this._qm || {}, q = m.q, h = this._hass;
    const name = this._pname(this._players().find((p) => p.entity === m.ent) || { entity: m.ent });
    const head = `<header class="sh"><div class="ttl">${icon("lu:list-music")}<div><h2>Queue</h2><p>${$esc(name)}${q ? ` · ${q.items} song${q.items === 1 ? "" : "s"}` : ""}</p></div></div>
      <div class="qhr">${q ? `<button class="tog ${q.autoplay_enabled ? "on" : ""}" data-act="qauto" aria-pressed="${!!q.autoplay_enabled}"><span class="tl"><b>Autoplay</b><small>Keep playing similar music when the queue ends</small></span><i></i></button>` : ""}
      <button class="x" data-act="close">${icon("lu:x")}</button></div></header>`;
    if (m.setup) return `${head}<div class="qmsg">${icon("lu:list-music")}<b>Queue editing isn't set up yet</b><span>It needs the <code>rest_command.music_assistant_api</code> service in Home Assistant.</span></div>`;
    if (m.loading && !m.items.length) return `${head}<div class="qmsg">${icon("mdi:loading", "spin")}<span>Loading the queue…</span></div>`;
    if (m.err) return `${head}<div class="qmsg">${icon("lu:list-music")}<b>Couldn't load the queue</b><span>${$esc(m.err)}</span></div>`;
    if (!m.items.length) return `${head}<div class="qmsg">${icon("lu:list-music")}<b>The queue is empty</b><span>Play something from the library to fill it.</span></div>`;
    const cur = m.cur ?? -1, lock = Math.max(cur, m.lock ?? -1);
    const rows = m.items.map((it, i) => {
      const abs = m.off + i, st = abs < cur ? "past" : abs === cur ? "now" : abs <= lock ? "up locked" : "up";
      const mi = it.media_item || {}, [ar, ti] = mi.name ? [wpmuArtists(mi), mi.name] : wpmuSplit(it.name), img = this._maImg(it);
      return `<div class="qr ${st}" data-qid="${$esc(it.queue_item_id)}">
        ${st === "up" ? `<span class="qh" data-drag="1" aria-label="Drag to reorder">${icon("mdi:drag-horizontal-variant")}</span>` : `<span class="qh off">${st === "now" ? icon("lu:audio-lines") : st === "up locked" ? icon("mdi:lock-outline") : ""}</span>`}
        <span class="rimg">${img ? `<img src="${$esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : icon("lu:music")}</span>
        <span class="qt"><b>${$esc(ti)}</b><small>${st === "now" ? "Now playing · " : st === "up locked" ? "Already loading · " : ""}${$esc(ar)}</small></span>
        <span class="qd">${wpmuTime(it.duration)}</span>
        ${st === "up" ? `${abs > lock + 1 ? `<button class="qb" data-qdo="next" aria-label="Play next">${icon("lu:list-start")}</button>` : `<span class="qb ph"></span>`}<button class="qb" data-qdo="del" aria-label="Remove">${icon("lu:x")}</button>` : `<span class="qb ph"></span><span class="qb ph"></span>`}
      </div>`;
    }).join("");
    const up = q ? Math.max(0, q.items - cur - 1) : 0;
    return `${head}
      <div class="qbar"><span>${up} up next</span>
        <button class="btn sm" data-act="qhist">${icon(m.hist ? "mdi:eye-off-outline" : "mdi:history")}${m.hist ? "Hide played" : "Show played"}</button>
        <button class="btn sm ${m.clearArm ? "warn" : ""}" data-act="qclear">${icon("mdi:playlist-remove")}${m.clearArm ? "Tap again to clear" : "Clear queue"}</button></div>
      <div class="ql" id="ql">${rows}</div>`;
  }
  // Drag a row by its handle; the others slide out of the way, and the drop moves the item in Music Assistant.
  _qmDragStart(e) {
    const hd = e.target.closest?.("[data-drag]"); if (!hd || !this._qm) return;
    const row = hd.closest(".qr"), list = row.parentElement; e.preventDefault();
    const rows = [...list.querySelectorAll(".qr")], from = rows.indexOf(row);
    const first = rows.findIndex((r) => r.classList.contains("up") && !r.classList.contains("locked")), H = row.getBoundingClientRect().height + 6;
    const d = this._qmDrag = { row, rows, from, to: from, first, H, y0: e.clientY, list, top0: list.scrollTop, pid: e.pointerId };
    row.classList.add("drag"); try { hd.setPointerCapture(e.pointerId); } catch (_) {}
    const move = (ev) => {
      if (ev.pointerId !== d.pid) return;
      const dy = ev.clientY - d.y0 + (list.scrollTop - d.top0);
      row.style.transform = `translateY(${dy}px)`;
      d.to = Math.max(d.first, Math.min(rows.length - 1, d.from + Math.round(dy / H)));
      rows.forEach((r, k) => { if (r === row) return; const sh = d.to > d.from && k > d.from && k <= d.to ? -H : d.to < d.from && k < d.from && k >= d.to ? H : 0; r.style.transform = sh ? `translateY(${sh}px)` : ""; });
      const b = list.getBoundingClientRect();                        // edge auto-scroll
      if (ev.clientY < b.top + 50) list.scrollTop -= 12; else if (ev.clientY > b.bottom - 50) list.scrollTop += 12;
    };
    const up = (ev) => {
      if (ev.pointerId !== d.pid) return;
      hd.removeEventListener("pointermove", move); hd.removeEventListener("pointerup", up); hd.removeEventListener("pointercancel", up);
      rows.forEach((r) => { r.style.transform = ""; r.classList.remove("drag"); });
      this._qmDrag = null; this._qmDragged = true; setTimeout(() => { this._qmDragged = false; }, 50);
      const m = this._qm, shift = d.to - d.from; if (!shift || !m) { this._renderSheet(); return; }
      const [it] = m.items.splice(d.from, 1); m.items.splice(d.to, 0, it);
      const host = this.shadowRoot.getElementById("sheet"); if (host) host._h = null;
      this._renderSheet();
      // A drop in the first open slot is "play next": let Music Assistant place it, as the Play next button does.
      this._qmCmd("player_queues/move_item", { queue_item_id: it.queue_item_id, pos_shift: d.to === d.first ? 0 : shift });
    };
    hd.addEventListener("pointermove", move); hd.addEventListener("pointerup", up); hd.addEventListener("pointercancel", up);
  }

  /* ---------- lyrics ---------- */
  _lyKey(s) { return `${s.attributes.media_artist}|${s.attributes.media_title}`; }
  async _loadLyrics(s) {
    const key = this._lyKey(s), a = s.attributes;
    this._ly = { key, data: undefined };
    this._set(this._lyT(), `<div class="lyrics"><p class="lmsg">${icon("lu:mic-vocal")}Finding lyrics…</p></div>`);
    const artist = (a.media_artist || "").split(/,| & | feat\.? /i)[0].trim();
    const data = await wpmuLyrics(artist, (a.media_title || "").replace(/\s*[-(\[]\s*(remaster|live|feat|with)[^)\]]*[)\]]?/i, "").trim(), a.media_album_name, a.media_duration);
    if (this._ly?.key !== key) return;
    this._ly.data = data; this._ly.cur = -1;
    this._renderLyrics();
  }
  _lyT() { return this._full ? "lyrbox" : "stage"; }
  _renderLyrics() {
    const d = this._ly?.data;
    if (d === undefined) { this._set(this._lyT(), `<div class="lyrics"><p class="lmsg">${icon("lu:mic-vocal")}Finding lyrics…</p></div>`); return; }
    if (!d || (!d.lines.length)) {
      this._set(this._lyT(), `<div class="lyrics"><p class="lmsg">${icon("lu:mic-vocal")}${d?.instrumental ? "Instrumental" : "No lyrics found for this song"}</p></div>`);
      return;
    }
    this._set(this._lyT(), `<div class="lyrics ${d.synced ? "sync" : "plain"}" id="lyr"><div class="lpad"></div>${d.lines.map((l, i) => `<p class="ll" data-i="${i}" ${d.synced ? `data-act="lyseek" data-t="${l.t}"` : ""}>${l.text ? $esc(l.text) : "♪"}</p>`).join("")}<div class="lpad"></div></div>`);
    this._ly.cur = -1; this._onTick();
  }
  _hiLyric(pos) {
    const d = this._ly.data; if (pos == null) return;
    let i = -1; for (let k = 0; k < d.lines.length; k++) { if (d.lines[k].t <= pos + 0.3) i = k; else break; }
    if (i === this._ly.cur) return;
    this._ly.cur = i;
    const box = this.shadowRoot.getElementById("lyr"); if (!box) return;
    box.querySelectorAll(".ll.on").forEach((e) => e.classList.remove("on"));
    const el = box.querySelector(`.ll[data-i="${i}"]`);
    if (el) { el.classList.add("on"); box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" }); }
  }

  /* ---------- library header ---------- */
  _renderHead() {
    const h = this._hass; if (!h || !this._built) return;
    const cur = this._profile();
    this._set("prof", this._profiles().length > 1 ? this._profiles().map((p) => {
      const pic = p.person && h.states[p.person]?.attributes.entity_picture;
      return `<button class="pf ${p === cur ? "on" : ""}" data-prof="${$esc(p.name)}"><span class="pav">${pic ? `<img src="${$esc(pic)}" alt="">` : icon("lu:user-round")}</span>${$esc(p.name)}</button>`;
    }).join("") : `<div class="ttl">${icon("lu:library")}<h2>Library</h2></div>`);
    this._set("ltabs", WPMU_TABS.map((t) => `<button class="lt ${!this._search && this._tab === t.id ? "on" : ""}" data-tab="${t.id}">${icon(t.icon)}${t.name}</button>`).join(""));
  }

  /* ---------- library data ---------- */
  _ck(tab) { return `${this._profile().username}|${tab}`; }
  async _loadLib(more = false) {
    if (this._tab === "liked" && !more) { this._openLiked(); return; }
    const tab = this._tab, ck = this._ck(tab);
    let c = this._cache.get(ck);
    if (c && !more && Date.now() - c.at < 10 * 60000) { this._renderBody(); return; }
    if (!c || !more) { c = { items: [], done: false, at: Date.now(), loading: true }; this._cache.set(ck, c); }
    c.loading = true; this._renderBody();
    try {
      const p = WPMU_LIB[tab];
      const res = await this._ma("get_library", { ...p, limit: WPMU_PAGE, offset: c.items.length, ...this._user() });
      const items = res?.items || [];
      c.items.push(...items); c.done = items.length < WPMU_PAGE; c.err = null;
    } catch (e) { c.err = e.message || String(e); }
    c.loading = false; c.at = Date.now();
    if (this._ck(this._tab) === ck) this._renderBody();
  }
  async _doSearch(q) {
    if (!q) { this._search = null; this._renderHead(); this._renderBody(); return; }
    if (this._search?.q === q && this._search.res) return;
    const tag = { q, loading: true }; this._search = tag; this._stack = [];
    this._renderHead(); this._renderBody();
    try { tag.res = await this._ma("search", { name: q, media_type: ["track", "artist", "album", "playlist"], limit: 8, ...this._user() }); }
    catch (e) { tag.err = e.message || String(e); }
    tag.loading = false;
    if (this._search === tag) this._renderBody();
  }
  /* Liked Songs is the profile's Spotify "Liked Songs" playlist (MA names it "Liked Songs <account name>"), opened as the
   * tab's own page. Its songs then play through the playlist with start_item, like any playlist. (Listing library
   * tracks instead included tracks MA has marked unavailable, which can't be played.) */
  async _openLiked() {
    const prof = this._profile()?.name, ck = `liked|${prof}`;
    this._stack = []; this._renderBody();
    let pl = this._likedPl?.[ck];
    try {
      if (!pl) {
        const r = await this._ma("get_library", { media_type: "playlist", search: "Liked Songs", limit: 10, ...this._user() });
        pl = (r?.items || []).find((x) => /^liked songs/i.test(x.name || "")) || null;
        (this._likedPl ||= {})[ck] = pl;
      }
    } catch (e) { pl = null; this._likedErr = e.message || String(e); }
    if (this._tab !== "liked" || this._profile()?.name !== prof) return;
    if (!pl) { this._stack = [{ type: "playlist", title: "Liked Songs", sub: "", root: true, loading: false, err: this._likedErr || "No Liked Songs playlist found for this profile", children: [] }]; this._renderBody(); return; }
    this._open({ ...pl, name: "Liked Songs", sub: this._profile()?.name || "" }, true);
  }
  async _open(item, root = false) {
    const det = { uri: item.uri, title: item.name, sub: item.sub || "", image: item.image, type: item.media_type, loading: true, root };
    this._stack.push(det); this._renderBody();
    const body = this.shadowRoot.getElementById("body"); if (body) body.scrollTop = 0;
    if (item.media_type === "podcast") { this._openPodcast(det, item); return; }
    try {
      const r = await this._hass.callWS({ type: "media_player/browse_media", entity_id: this._selEntity(), media_content_id: item.uri, media_content_type: item.media_type });
      det.children = r.children || []; det.image = det.image || r.thumbnail;
    } catch (e) { det.err = e.message || String(e); }
    det.loading = false;
    if (this._stack.includes(det)) this._renderBody();
  }

  /* ---------- library rendering ---------- */
  _tile(it, i, src) {
    const img = it.image || it.thumbnail;
    const radio = it.media_type === "radio";
    const sub = it.media_type === "album" ? wpmuArtists(it) : it.media_type === "artist" ? "Artist" : it.media_type === "playlist" ? "Playlist" : it.media_type === "podcast" ? "Podcast" : radio ? "Radio station" : wpmuArtists(it);
    // a radio station has nothing to open: tapping its tile plays it
    return `<button class="tile ${it.media_type === "artist" ? "round" : ""} ${radio ? "radio" : ""}" ${radio ? `data-station="${i}"` : `data-open="${i}"`} data-src="${src}">
      <span class="cov">${img ? `<img src="${$esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ""}${icon(it.media_type === "artist" ? "lu:user-round" : it.media_type === "album" ? "lu:disc-3" : it.media_type === "podcast" ? "lu:podcast" : radio ? "lu:radio" : "lu:list-music")}</span>
      <b>${$esc(it.name || "Untitled")}</b><small>${$esc(sub)}</small></button>`;
  }
  _row(t, i, src, n) {
    const img = t.image || t.thumbnail;
    const [ar, ti] = t.name != null ? [wpmuArtists(t), t.name] : wpmuSplit(t.title);
    return `<div class="row" data-play="${i}" data-src="${src}">
      ${n != null ? `<span class="rn">${n}</span>` : ""}
      <span class="rimg">${img ? `<img src="${$esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ""}${icon("lu:music")}</span>
      <span class="rt"><b>${$esc(ti)}</b><small>${$esc(ar || t.album?.name || "")}</small></span>
      <button class="more" data-more="${i}" data-src="${src}" aria-label="More">${icon("lu:ellipsis")}</button></div>`;
  }
  _renderBody() {
    if (!this._built) return;
    const body = this.shadowRoot.getElementById("body"); if (!body) return;
    const spin = `<div class="msg">${icon("mdi:loading", "spin")}Loading…</div>`;
    let html = "";
    const det = this._stack[this._stack.length - 1];
    if (det && det.type === "podcast") {
      const eps = det.episodes || [];
      this._view = { episodes: eps };
      html = `<div class="det">
        <div class="dh">${det.root ? "" : `<button class="back" data-act="back">${icon("lu:chevron-left")}</button>`}
          <span class="dcov">${det.image ? `<img src="${$esc(det.image)}" alt="">` : icon("lu:podcast")}</span>
          <div class="dt"><small>Podcast</small><h3>${$esc(det.title || "Untitled")}</h3><span>${eps.length ? `${eps.length} episode${eps.length === 1 ? "" : "s"}` : ""}</span>
            <div class="dact"><button class="btn acc" data-act="playlatest">${icon("lu:play")}Play latest</button></div></div></div>
        ${det.loading ? spin : det.err ? `<div class="msg ${det.setup ? "" : "err"}">${$esc(det.err)}</div>` : !eps.length ? `<div class="msg">No episodes</div>` : ""}
        ${eps.length ? `<div class="rows">${eps.map((ep, i) => this._epRow(ep, i)).join("")}</div>` : ""}
      </div>`;
    } else if (det) {
      const kids = det.children || [];
      const tracks = kids.filter((k) => !k.can_expand && k.can_play), folders = kids.filter((k) => k.can_expand);
      this._view = { tracks: tracks.map((k) => ({ ...k, uri: k.media_content_id })), folders: folders.map((k) => ({ uri: k.media_content_id, name: k.title, image: k.thumbnail, media_type: k.media_class === "album" ? "album" : k.media_class === "artist" ? "artist" : k.media_class === "playlist" ? "playlist" : k.media_content_type })) };
      html = `<div class="det">
        <div class="dh">${det.root ? "" : `<button class="back" data-act="back">${icon("lu:chevron-left")}</button>`}
          <span class="dcov ${det.type === "artist" ? "round" : ""}">${det.image ? `<img src="${$esc(det.image)}" alt="">` : icon("lu:list-music")}</span>
          <div class="dt"><small>${$esc(det.type === "playlist" ? "Playlist" : det.type === "album" ? "Album" : det.type === "artist" ? "Artist" : "")}</small><h3>${$esc(det.title || "Untitled")}</h3><span>${$esc(det.sub)}${tracks.length ? `${det.sub ? " · " : ""}${tracks.length} song${tracks.length === 1 ? "" : "s"}` : ""}</span>
            <div class="dact"><button class="btn acc" data-act="playall">${icon("lu:play")}Play</button><button class="btn" data-act="shuffleall">${icon("lu:shuffle")}Shuffle</button>${det.type !== "playlist" ? `<button class="btn" data-act="radioall">${icon("lu:radio")}Radio</button>` : ""}</div></div></div>
        ${det.loading ? spin : det.err ? `<div class="msg err">${$esc(det.err)}</div>` : ""}
        ${folders.length ? `<div class="grid">${this._view.folders.map((f, i) => this._tile(f, i, "folders")).join("")}</div>` : ""}
        ${tracks.length ? `<div class="rows">${this._view.tracks.map((t, i) => this._row(t, i, "tracks", i + 1)).join("")}</div>` : ""}
      </div>`;
    } else if (this._search) {
      const s = this._search, r = s.res || {};
      this._view = { tracks: r.tracks || [], artists: r.artists || [], albums: r.albums || [], playlists: r.playlists || [] };
      const sec = (title, list, fn) => (list.length ? `<h4>${title}</h4>${fn(list)}` : "");
      html = s.loading ? spin : s.err ? `<div class="msg err">${$esc(s.err)}</div>`
        : !this._view.tracks.length && !this._view.artists.length && !this._view.albums.length && !this._view.playlists.length ? `<div class="msg">Nothing found for “${$esc(s.q)}”</div>`
        : `<div class="srch">${sec("Songs", this._view.tracks, (l) => `<div class="rows">${l.map((t, i) => this._row(t, i, "tracks")).join("")}</div>`)}
          ${sec("Artists", this._view.artists, (l) => `<div class="grid">${l.map((t, i) => this._tile(t, i, "artists")).join("")}</div>`)}
          ${sec("Albums", this._view.albums, (l) => `<div class="grid">${l.map((t, i) => this._tile(t, i, "albums")).join("")}</div>`)}
          ${sec("Playlists", this._view.playlists, (l) => `<div class="grid">${l.map((t, i) => this._tile(t, i, "playlists")).join("")}</div>`)}</div>`;
    } else {
      const c = this._cache.get(this._ck(this._tab));
      const items = c?.items || [];
      this._view = { items };
      const isTracks = WPMU_LIB[this._tab].media_type === "track";
      if (!c || (c.loading && !items.length)) html = spin;
      else if (c.err && !items.length) html = `<div class="msg err">${$esc(c.err)}</div>`;
      else if (!items.length) html = `<div class="msg">Nothing here yet</div>`;
      else html = (isTracks ? `<div class="lhead"><button class="btn acc" data-act="playlist-tab">${icon("lu:play")}Play</button><button class="btn" data-act="shuffle-tab">${icon("lu:shuffle")}Shuffle</button><span>${items.length}${c.done ? "" : "+"} songs</span></div><div class="rows">${items.map((t, i) => this._row(t, i, "items")).join("")}</div>`
        : `<div class="grid">${items.map((t, i) => this._tile(t, i, "items")).join("")}</div>`)
        + (c.done ? "" : `<button class="btn moreb" data-act="loadmore">${c.loading ? "Loading…" : "Load more"}</button>`);
    }
    if (html !== this._bodyHtml) { this._bodyHtml = html; body.innerHTML = html; }
  }
  _item(src, i) { return (this._view?.[src] || [])[i]; }
  _epRow(ep, i) {
    const d = ep.metadata?.release_date ? new Date(ep.metadata.release_date) : null;
    const date = d && !isNaN(d) ? d.toLocaleDateString(this._hass?.locale?.language || undefined, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) : "";
    const dur = num(ep.duration), pos = ep.resume_position_ms ? ep.resume_position_ms / 1000 : 0;
    const left = !ep.fully_played && pos > 30 && dur ? `${Math.max(1, Math.round((dur - pos) / 60))} min left` : "";
    const meta = [date, ep.fully_played ? "Played" : left || (dur ? `${Math.round(dur / 60)} min` : "")].filter(Boolean).join(" · ");
    const img = this._maImg(ep) || this._stack[this._stack.length - 1]?.image;
    return `<div class="row ep ${ep.fully_played ? "played" : ""}" data-ep="${i}">
      <span class="rimg">${img ? `<img src="${$esc(img)}" alt="" loading="lazy" onerror="this.remove()">` : ""}${icon("lu:podcast")}</span>
      <span class="rt"><b>${$esc(ep.name || "Episode")}</b><small>${$esc(meta)}</small>${left ? `<i class="epbar"><i style="width:${Math.min(100, (pos / dur) * 100)}%"></i></i>` : ""}</span>
      ${ep.fully_played ? icon("lu:check", "eptick") : ""}</div>`;
  }
  /* Podcast episodes: Home Assistant can't list them, so ask Music Assistant over its own WebSocket API with the
   * same token the level meter uses (visualizer_token_entity / visualizer_token). Episodes stream in pages. */
  async _openPodcast(det, item) {
    const id = String(item.uri || "").split("/").pop();
    try {
      if (!this._vizToken()) throw Object.assign(new Error("Listing episodes needs the Music Assistant token. Play latest still works."), { setup: true });
      const eps = (await this._maCall("music/podcasts/podcast_episodes", { item_id: id, provider_instance_id_or_domain: "library" })) || [];
      const t = (e) => { const x = Date.parse(e.metadata?.release_date || ""); return isNaN(x) ? null : x; };
      eps.sort((a, b) => (t(b) ?? 0) - (t(a) ?? 0) || (b.position || 0) - (a.position || 0));
      det.episodes = eps;
    } catch (e) { det.err = e.message || String(e); det.setup = !!e.setup; }
    det.loading = false;
    if (this._stack.includes(det)) this._renderBody();
  }
  _maConn() {
    if (this._maws?.ready) return this._maws.ready;
    const base = this._vizBase(); if (!base) return Promise.reject(new Error("Music Assistant address unknown"));
    const ma = this._maws = { pend: new Map(), id: 0 };
    ma.ready = new Promise((ok, bad) => {
      const ws = ma.ws = new WebSocket(`${base.replace(/^http/, "ws")}/ws`);
      let authed = false;
      const fail = (err) => { if (this._maws === ma) this._maws = null; ma.pend.forEach((p) => p.bad(err)); ma.pend.clear(); if (!authed) bad(err); };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
        if (m.server_id && !m.message_id) { ws.send(JSON.stringify({ command: "auth", args: { token: this._vizToken() }, message_id: "auth" })); return; }
        if (m.message_id === "auth") { if (m.error_code) { fail(new Error(m.details || "Music Assistant rejected the token")); ws.close(); } else { authed = true; ok(ma); } return; }
        const p = ma.pend.get(String(m.message_id)); if (!p) return;
        if (m.error_code) { ma.pend.delete(String(m.message_id)); p.bad(new Error(m.details || `Music Assistant error ${m.error_code}`)); return; }
        if (m.partial) { p.acc.push(...(m.result || [])); return; }
        ma.pend.delete(String(m.message_id));
        p.ok(Array.isArray(m.result) && p.acc.length ? p.acc.concat(m.result) : p.acc.length ? p.acc : m.result);
      };
      ws.onerror = () => fail(new Error("Couldn't reach Music Assistant"));
      ws.onclose = () => fail(new Error("Connection to Music Assistant closed"));
      setTimeout(() => { if (!authed) { fail(new Error("Music Assistant didn't answer")); try { ws.close(); } catch (_) {} } }, 10000);
    });
    return ma.ready;
  }
  async _maCall(command, args) {
    const ma = await this._maConn(), id = String(++ma.id);
    return new Promise((ok, bad) => {
      ma.pend.set(id, { ok, bad, acc: [] });
      ma.ws.send(JSON.stringify({ command, args, message_id: id }));
      setTimeout(() => { if (ma.pend.delete(id)) bad(new Error("Music Assistant took too long")); }, 30000);
    });
  }

  /* ---------- sheets ---------- */
  _renderSheet() {
    const host = this.shadowRoot.getElementById("sheet"); if (!host) return;
    if (!this._sheet) { host.innerHTML = ""; host._h = null; host._kind = null; return; }
    let inner = "";
    if (this._sheet === "speakers") {
      const h = this._hass, sel = this._selEntity(), selS = h.states[sel], selPlaying = wpmuActive(selS);
      inner = `<header class="sh"><div class="ttl">${icon("lu:speaker")}<h2>Choose a speaker</h2></div><button class="x" data-act="close">${icon("lu:x")}</button></header>
        <div class="spl">${this._players().map((p) => {
          const s = h.states[p.entity], on = p.entity === sel, act = wpmuActive(s);
          const st = !s || s.state === "unavailable" ? "Unavailable" : act ? `${s.state === "playing" ? "Playing" : "Paused"} · ${s.attributes.media_title}` : s.state === "off" ? "Off" : "Idle";
          return `<div class="sp ${on ? "on" : ""} ${act ? "act" : ""}" data-pick="${$esc(p.entity)}">
            <span class="spi">${icon(this._picon(p))}</span>
            <span class="spt"><b>${$esc(this._pname(p))}</b><small>${$esc(st)}</small></span>
            ${!on && selPlaying && s && s.state !== "unavailable" ? `<button class="btn sm" data-move="${$esc(p.entity)}">${icon("lu:arrow-right-left")}Move music here</button>` : ""}
            ${on ? icon("lu:check", "tick") : ""}</div>`;
        }).join("")}</div>`;
    } else if (this._sheet?.more) {
      const it = this._sheet.more, [ar, ti] = it.name != null ? [wpmuArtists(it), it.name] : wpmuSplit(it.title);
      inner = `<header class="sh"><div class="ttl"><span class="rimg big">${(it.image || it.thumbnail) ? `<img src="${$esc(it.image || it.thumbnail)}" alt="">` : icon("lu:music")}</span><div><h2>${$esc(ti)}</h2><p>${$esc(ar)}</p></div></div><button class="x" data-act="close">${icon("lu:x")}</button></header>
        <div class="acts">
          <button class="act" data-do="play">${icon("lu:play")}Play now</button>
          <button class="act" data-do="next">${icon("lu:list-start")}Play next</button>
          <button class="act" data-do="add">${icon("lu:list-end")}Add to queue</button>
          <button class="act" data-do="radio">${icon("lu:radio")}Start radio</button>
        </div>`;
    }
    else if (this._sheet === "queue") inner = this._qmHtml();
    if (this._sheet === "queue" && this._qmDrag) return;              // never rebuild under a finger
    const kind = typeof this._sheet === "string" ? this._sheet : "more", cls = kind === "speakers" ? "wide" : kind === "queue" ? "qsheet" : "";
    // Open the sheet (with its animation) once; later updates only change its content, so it doesn't flash.
    if (host._kind !== kind) { host._kind = kind; host._h = null; host.innerHTML = `<div class="scrim" data-act="close"></div><div class="sheet ${cls}"></div>`; }
    if (host._h === inner) return;
    host._h = inner;
    const sh = host.querySelector(".sheet");
    if (kind !== "queue") { sh.innerHTML = inner; return; }
    // queue: patch in place, keeping each unchanged row (and its loaded artwork) and the scroll position
    const tpl = document.createElement("template"); tpl.innerHTML = inner;
    const oldList = sh.querySelector("#ql"), newList = tpl.content.querySelector("#ql");
    if (!oldList || !newList) { [...tpl.content.children].forEach((n) => { n._src = n.outerHTML; if (n.id === "ql") [...n.children].forEach((r) => { r._src = r.outerHTML; }); }); sh.replaceChildren(tpl.content); return; }
    const top = oldList.scrollTop, byId = new Map([...oldList.children].map((r) => [r.dataset.qid, r]));
    // compare against the markup each node was built from (custom elements such as ha-icon change their own attributes)
    const rows = [...newList.children].map((n) => { const src = n.outerHTML, o = byId.get(n.dataset.qid); if (o && o._src === src) return o; n._src = src; return n; });
    [...tpl.content.children].forEach((n, i) => { if (n.id === "ql") return; const o = sh.children[i], src = n.outerHTML; if (o && o._src !== src) { const c = n.cloneNode(true); c._src = src; o.replaceWith(c); } });
    oldList.replaceChildren(...rows); oldList.scrollTop = top;
  }
  _toast(msg, bad) {
    const t = this.shadowRoot?.getElementById("toast"); if (!t) return;
    t.textContent = msg; t.classList.toggle("bad", !!bad); t.classList.add("show");
    clearTimeout(this._toastT); this._toastT = setTimeout(() => t.classList.remove("show"), bad ? 5000 : 1800);
  }

  /* ---------- interaction ---------- */
  _click(e) {
    const g = (sel) => e.target.closest(sel);
    let el;
    if (this._spdOpen && !g(".spdw")) { this._spdMenu(false); return; }   // a tap outside the speed menu just closes it
    if ((el = g("[data-prof]"))) { const p = this._profiles().find((x) => x.name === el.dataset.prof); if (p && p !== this._profile()) this._setProfile(p); return; }
    if ((el = g("[data-tab]"))) {
      this._tab = el.dataset.tab; this._stack = []; this._search = null;
      const q = this.shadowRoot.getElementById("q"); if (q) q.value = "";
      this._renderHead(); this._loadLib(); this.shadowRoot.getElementById("body").scrollTop = 0; return;
    }
    if ((el = g("[data-qdo]"))) { e.stopPropagation(); this._qmRow(el.dataset.qdo, el.closest("[data-qid]")?.dataset.qid); return; }
    if (g("[data-drag]")) return;
    if ((el = g("[data-qid]"))) { if (!this._qmDragged) this._qmRow("play", el.dataset.qid); return; }
    if ((el = g("[data-move]"))) { e.stopPropagation(); const to = el.dataset.move, from = this._selEntity(); this._sheet = null; this._renderSheet();
      this._sel = to; this._setBusy("play"); this._toast("Moving music…");
      this._hass.callService("music_assistant", "transfer_queue", { source_player: from, auto_play: true }, { entity_id: to }).catch((err) => { this._busy = null; this._npSig = null; this._updateNp(); this._toast(`Couldn't move: ${err.message || err}`, true); });
      return; }
    if ((el = g("[data-pick]"))) { this._sel = el.dataset.pick; this._sheet = null; this._renderSheet(); this._npSig = null; this._updateNp(); return; }
    if ((el = g("[data-do]"))) {
      const it = this._sheet?.more, ctx = this._sheet?.ctx; this._sheet = null; this._renderSheet(); if (!it) return;
      const d = el.dataset.do;
      if (d === "play" && ctx) this._play(ctx.uri, { start_item: wpmuItemId(it.uri), shuffle: false });
      else this._play(it.uri, { media_type: "track", enqueue: d === "next" ? "next" : d === "add" ? "add" : "play", radio: d === "radio" });
      return;
    }
    if ((el = g("[data-more]"))) { e.stopPropagation(); const it = this._item(el.dataset.src, +el.dataset.more); const det = this._stack[this._stack.length - 1]; this._sheet = { more: it, ctx: el.dataset.src === "tracks" && det ? det : null }; this._renderSheet(); return; }
    if ((el = g("[data-station]"))) {
      const it = this._item(el.dataset.src, +el.dataset.station); if (!it) return;
      el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 500);
      this._play(it.uri, {}); this._toast(`Tuning in to ${it.name}…`); return;
    }
    if ((el = g("[data-open]"))) { const it = this._item(el.dataset.src, +el.dataset.open); if (it) { this._scrollMem = this.shadowRoot.getElementById("body").scrollTop; this._open({ ...it, sub: it.media_type === "album" ? wpmuArtists(it) : "" }); } return; }
    if ((el = g("[data-ep]"))) {
      const ep = this._item("episodes", +el.dataset.ep); if (!ep) return;
      el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 500);
      this._play(ep.uri, {}); return;
    }
    if ((el = g("[data-play]"))) {
      const src = el.dataset.src, i = +el.dataset.play, it = this._item(src, i); if (!it) return;
      const det = this._stack[this._stack.length - 1];
      el.classList.add("hit"); setTimeout(() => el.classList.remove("hit"), 500);
      if (src === "tracks" && det) this._play(det.uri, { start_item: wpmuItemId(it.uri), shuffle: false });
      else if (src === "items") this._play(this._view.items.slice(i, i + 100).map((x) => x.uri), { media_type: "track", shuffle: false });
      else this._play(it.uri, { media_type: "track" });
      return;
    }
    if ((el = g("[data-act]"))) {
      const a = el.dataset.act, s = this._st();
      switch (a) {
        case "speakers": this._sheet = "speakers"; this._renderSheet(); break;
        case "close": this._sheet = null; this._renderSheet(); break;
        case "playpause": this._mpBusy(s?.state === "playing" ? "media_pause" : "media_play", s?.state === "playing" ? "toggle" : wpmuActive(s) ? "toggle" : "play"); break;
        case "prev": this._mpBusy("media_previous_track", wpmuActive(s) ? "skip" : "play"); break;
        case "next": this._mpBusy("media_next_track", wpmuActive(s) ? "skip" : "play"); break;
        case "shuffle": this._mp("shuffle_set", { shuffle: !s?.attributes.shuffle }); break;
        case "repeat": { const r = s?.attributes.repeat || "off"; this._mp("repeat_set", { repeat: r === "off" ? "all" : r === "all" ? "one" : "off" }); break; }
        case "seek": { const d = num(s?.attributes.media_duration); if (!d || !wpmuActive(s)) break; const b = el.getBoundingClientRect(); this._mp("media_seek", { seek_position: Math.round(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * d) }); break; }
        case "lyseek": { const t = +el.dataset.t; if (isFinite(t)) this._mp("media_seek", { seek_position: Math.max(0, Math.floor(t)) }); break; }
        case "full": this._setFull(!this._full); break;
        case "speed": this._spdMenu(!this._spdOpen); break;
        case "setspeed": this._spdMenu(false); this._setSpeed(+el.dataset.v); break;
        case "playlatest": { const det = this._stack[this._stack.length - 1]; if (det) this._play(det.uri, { start_item: "latest" }); break; }
        case "queue": this._qmOpen(); break;
        case "qauto": this._qmAuto(); break;
        case "qhist": this._qm.hist = !this._qm.hist; this._qmLoad(); break;
        case "qclear": if (this._qm.clearArm) { this._qm.clearArm = false; this._qmCmd("player_queues/clear", {}, "Queue cleared"); } else { this._qm.clearArm = true; this._renderSheet(); setTimeout(() => { if (this._qm?.clearArm) { this._qm.clearArm = false; this._renderSheet(); } }, 4000); } break;
        case "lyrics": this._showLyrics = !this._showLyrics; this._ly = null; this._npSig = null; this._updateNp(); break;
        case "clear": { const q = this.shadowRoot.getElementById("q"); q.value = ""; this._doSearch(""); break; }
        case "back": this._stack.pop(); this._renderBody(); if (!this._stack.length && this._scrollMem != null) { this.shadowRoot.getElementById("body").scrollTop = this._scrollMem; } break;
        case "loadmore": this._loadLib(true); break;
        case "playall": case "shuffleall": case "radioall": { const d = this._stack[this._stack.length - 1]; if (d) this._play(d.uri, { media_type: d.type, shuffle: a === "shuffleall", radio: a === "radioall" }); break; }
        case "playlist-tab": case "shuffle-tab": { const l = this._view.items || []; if (l.length) this._play(l.slice(0, 100).map((x) => x.uri), { media_type: "track", shuffle: a === "shuffle-tab" }); break; }
      }
    }
  }
}

const WPMU_CSS = `
  :host { display:block; height:100%; } * { box-sizing:border-box; } button { font: inherit; color: inherit; cursor: pointer; }
  .wrap { height:100%; display:grid; grid-template-columns: minmax(360px, 0.82fr) minmax(0, 1.35fr); gap: var(--wp-gap); min-height: 0; }
  .card { background: var(--wp-card); border:1px solid var(--wp-border); border-radius: var(--wp-radius); box-shadow: var(--wp-shadow); min-height: 0; }
  .ttl { display:flex; gap: 10px; align-items:center; } .ttl > svg.lu, .ttl > ha-icon { --mdc-icon-size: 26px; color: var(--wp-accent); } h2 { margin:0; font-size: 22px; }
  /* now playing */
  .np { position: relative; overflow: hidden; padding: 16px 20px 14px; display:flex; flex-direction:column; gap: 10px; }
  .qual { align-self: center; display:inline-flex; align-items:center; gap: 7px; margin-top: 8px; padding: 5px 12px 5px 10px; border-radius: 8px;
    border: 1px solid var(--wp-border); background: var(--wp-card-2); color: var(--wp-text); }
  .qlogo { width: 25px; height: 15px; background: currentColor; -webkit-mask: var(--ql) center / contain no-repeat; mask: var(--ql) center / contain no-repeat; }
  .qual b { font-size: 13px; font-weight: 700; letter-spacing: .01em; } .qual small { font-size: 12px; font-weight: 600; color: var(--wp-muted); }
  .qual { display: none; }                                                 /* full screen only: it crowds the title in the normal view */
  .row.ep .rt { gap: 1px; } .row.ep.played .rt b { color: var(--wp-muted); }
  .epbar { display:block; height: 3px; border-radius: 2px; background: var(--wp-track); margin-top: 5px; max-width: 220px; overflow:hidden; } .epbar i { display:block; height: 100%; background: var(--wp-accent); }
  .eptick { --mdc-icon-size: 20px; color: var(--wp-good, #16a34a); flex: none; margin-right: 6px; }
  .pill[hidden] { display: none; }
  .pill.spd span { font-variant-numeric: tabular-nums; min-width: 3.2ch; text-align: left; }
  .spdw { position: relative; display: flex; } .spdw[hidden] { display: none; }
  .pill.spd.open:not(.on) { border-color: var(--wp-border-hi); color: var(--wp-accent); }
  .spdmenu { position: absolute; z-index: 15; bottom: calc(100% + 10px); right: 0; min-width: 190px; padding: 6px; border-radius: 20px;
    background: var(--wp-card); border: 1px solid var(--wp-border); box-shadow: 0 18px 44px rgba(0,0,0,.4); animation: wpmuspd .16s cubic-bezier(.2,.9,.3,1.2); transform-origin: 100% 100%; }
  :host(:not([dark])) .spdmenu { background: #fff; }
  .spdmenu[hidden] { display: none; }
  @keyframes wpmuspd { from { opacity: 0; transform: translateY(6px) scale(.96); } to { opacity: 1; transform: none; } }
  .smh { padding: 8px 12px 6px; font-size: 12px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: var(--wp-muted); }
  .smi { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; border-radius: 14px; border: 0; background: none; color: var(--wp-text); font: inherit; font-weight: 700; font-size: 17px; text-align: left; font-variant-numeric: tabular-nums; }
  .smi:active { background: var(--wp-card-2); } .smi.on { color: var(--wp-accent); background: color-mix(in srgb, var(--wp-accent) 12%, transparent); }
  .smi .tick { --mdc-icon-size: 20px; }
  .wrap.full .qual { display: inline-flex; align-self: flex-start; }
  .paused { font-size: 13px; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; color: var(--wp-accent); margin-top: 4px; }
  .nph { display:flex; justify-content:space-between; align-items:center; gap: 10px; }
  .spk { display:flex; align-items:center; gap: 8px; min-width: 0; max-width: 62%; padding: 9px 14px; border-radius: 999px; border:1px solid var(--wp-border); background: color-mix(in srgb, var(--wp-card-2) 88%, transparent); font-weight: 700; font-size: 16px; }
  .nphr { display:flex; align-items:center; gap: 8px; min-width: 0; justify-content: flex-end; flex: 1; }
  .nphr .spk { max-width: none; min-width: 0; }
  #spkico { display:contents; }
  .fs { flex: none; display:flex; align-items:center; gap: 7px; height: 44px; min-width: 44px; justify-content:center; padding: 0 12px; border-radius: 999px; border:1px solid var(--wp-border); background: color-mix(in srgb, var(--wp-card-2) 88%, transparent); font-weight: 700; font-size: 15px; }
  .fs svg.lu { --mdc-icon-size: 20px; } .fs:active { transform: scale(.95); }
  /* full-screen player */
  .wrap.full { grid-template-columns: minmax(0, 1fr); } .wrap.full .lib { display: none; }
  .wrap.full .np { display:grid; padding: 22px 34px 26px; column-gap: 48px; row-gap: 14px;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); grid-template-rows: auto 1fr auto auto auto auto auto auto 1fr;
    grid-template-areas: "head head" "stage ." "stage meta" "stage viz" "stage prog" "stage ctl" "stage foot" "stage next" "stage ."; }
  .wrap.full .nph { grid-area: head; } .wrap.full .stage { grid-area: stage; justify-content: flex-end; } .wrap.full .meta { grid-area: meta; text-align: left; gap: 6px; }
  .wrap.full .prog { grid-area: prog; } .wrap.full .ctl { grid-area: ctl; gap: 20px; } .wrap.full .foot { grid-area: foot; } .wrap.full .next { grid-area: next; }
  .lyrbox { display: none; min-height: 0; }
  .viz { display: none; } .wrap.full.vizon:not(.lyon) .viz { display: block; grid-area: viz; width: 100%; height: 96px; }
  .wrap.full.lyon .np { grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); grid-template-rows: auto auto minmax(0, 1fr) auto auto auto auto;
    grid-template-areas: "head head" "stage meta" "stage lyr" "stage prog" "stage ctl" "stage foot" "stage next"; row-gap: 12px; }
  .wrap.full.lyon .lyrbox { display:block; grid-area: lyr; }
  .wrap.full.lyon .stage { align-self: stretch; justify-content: center; align-items: center; min-height: 0; }
  .wrap.full.lyon .tt { font-size: 32px; -webkit-line-clamp: 1; } .wrap.full.lyon .ta { font-size: 18px; }
  .wrap.full.lyon .cb { width: 60px; height: 60px; } .wrap.full.lyon .cb.main { width: 82px; height: 82px; }
  .wrap.full.lyon .ll { text-align: left; font-size: 25px; } .wrap.full.lyon .ll.on { transform: none; }
  .wrap.full .tt { font-size: 40px; white-space: normal; display:-webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.1; }
  .wrap.full .ta { font-size: 21px; white-space: normal; }
  .wrap.full .cb { width: 68px; height: 68px; } .wrap.full .cb svg.lu { --mdc-icon-size: 30px; }
  .wrap.full .cb.main { width: 96px; height: 96px; } .wrap.full .cb.main svg.lu { --mdc-icon-size: 42px; }
  .wrap.full .times { font-size: 15px; } .wrap.full .art { border-radius: 24px; }
  .wrap.full .ll { font-size: 27px; } .wrap.full .plain .ll { font-size: 21px; }
  .spk span { overflow:hidden; text-overflow: ellipsis; white-space: nowrap; } .spk svg.lu { --mdc-icon-size: 20px; color: var(--wp-accent); } .spk .dd { --mdc-icon-size: 20px; color: var(--wp-muted); }
  .stage { flex: 1 1 auto; min-height: 0; display:flex; align-items:center; justify-content:center; container-type: size; }
  /* the frame takes the artwork's own shape (--ar, set when it loads) and the largest size that fits the stage,
     so podcast art of any aspect shows whole */
  .art { --ar: 1; aspect-ratio: var(--ar); width: min(100cqw, calc(100cqh * var(--ar))); border-radius: 18px; overflow:hidden; background: var(--wp-card-2); border: 1px solid var(--wp-border); box-shadow: 0 18px 40px rgba(0,0,0,.35); display:grid; place-items:center; }
  .art img { width:100%; height:100%; object-fit: contain; display:block; } .art svg.lu { --mdc-icon-size: 72px; color: var(--wp-faint); } .art.empty { box-shadow: none; }
  .meta { display:flex; flex-direction:column; gap: 2px; min-height: 54px; text-align: center; }
  .tt { font-size: 24px; font-weight: 800; white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .ta { color: var(--wp-muted); font-size: 16px; font-weight: 600; white-space: nowrap; overflow:hidden; text-overflow: ellipsis; }
  .idle .ta { white-space: normal; }
  .prog .bar { height: 26px; display:flex; align-items:center; cursor:pointer; } .prog .bar::before { content:""; position:absolute; left:0; right:0; height: 6px; border-radius: 3px; background: var(--wp-track); }
  .prog .bar { position: relative; } .prog i { position: relative; display:block; height: 6px; border-radius: 3px; background: var(--wp-accent); width: 0; transition: width .5s linear; }
  .prog i::after { content:""; position:absolute; right:-7px; top: 50%; width: 14px; height: 14px; border-radius: 50%; background: #fff; transform: translateY(-50%); box-shadow: 0 2px 6px rgba(0,0,0,.35); }
  .idle .prog i::after { display:none; }
  .times { display:flex; justify-content:space-between; color: var(--wp-muted); font-size: 13px; font-weight: 600; margin-top: -2px; }
  .ctl { display:flex; justify-content:center; align-items:center; gap: 14px; }
  .cb { position: relative; width: 58px; height: 58px; border-radius: 50%; border: 1px solid var(--wp-border); background: color-mix(in srgb, var(--wp-card-2) 85%, transparent); display:grid; place-items:center; }
  /* loading: a ring spins round the play button, as in Music Assistant */
  .cb.main.busy::after { content:""; position:absolute; inset: -7px; border-radius: 50%; border: 4px solid color-mix(in srgb, var(--wp-accent) 22%, transparent); border-top-color: var(--wp-accent); animation: wpmuspin .8s linear infinite; }
  .cb.main.busy svg.lu { opacity: .55; }
  .cb svg.lu { --mdc-icon-size: 26px; } .cb.on { color: var(--wp-accent); border-color: var(--wp-border-hi); }
  .cb.main { width: 78px; height: 78px; background: var(--wp-accent); color: #fff; border-color: transparent; box-shadow: 0 10px 24px color-mix(in srgb, var(--wp-accent) 45%, transparent); } .cb.main svg.lu { --mdc-icon-size: 34px; fill: currentColor; }
  .cb:active, .btn:active, .pill:active, .tile:active, .row:active, .pf:active { transform: scale(.96); }
  .foot { display:flex; align-items:center; gap: 12px; }
  .vol { flex: 1; display:flex; align-items:center; gap: 10px; color: var(--wp-muted); } .vol svg.lu { --mdc-icon-size: 22px; flex: none; } .vol b { width: 44px; text-align: right; font-size: 14px; }
  input[type=range] { flex:1; -webkit-appearance: none; appearance: none; height: 6px; border-radius: 3px; background: var(--wp-track); outline: none; }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 26px; height: 26px; border-radius: 50%; background: #fff; border: 2px solid var(--wp-accent); box-shadow: 0 2px 6px rgba(0,0,0,.3); }
  .pill { display:flex; align-items:center; gap: 7px; padding: 10px 16px; border-radius: 999px; border:1px solid var(--wp-border); background: color-mix(in srgb, var(--wp-card-2) 85%, transparent); font-weight: 700; font-size: 15px; }
  .pill svg.lu { --mdc-icon-size: 19px; } .pill.on { background: var(--wp-accent); color: #fff; border-color: transparent; }
  .next { display:flex; align-items:center; gap: 10px; min-height: 0; padding: 10px 12px; border-radius: 16px; background: color-mix(in srgb, var(--wp-card-2) 80%, transparent); border: 1px solid var(--wp-border); }
  .next:empty { display:none; } .next .lbl { font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--wp-muted); white-space: nowrap; }
  .next img { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; flex: none; } .nx { flex: 1; min-width: 0; display:flex; flex-direction:column; } .nx b, .nx small { white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .nx b { font-size: 15px; } .nx small { color: var(--wp-muted); font-size: 13px; } .cnt { color: var(--wp-faint); font-size: 12px; font-weight: 700; white-space: nowrap; }
  /* lyrics */
  .lyrics { position: relative; width: 100%; height: 100%; overflow-y: auto; scrollbar-width: none; -webkit-mask-image: linear-gradient(transparent, #000 14%, #000 86%, transparent); mask-image: linear-gradient(transparent, #000 14%, #000 86%, transparent); }
  .lyrics::-webkit-scrollbar { display: none; } .lpad { height: 40%; }
  .lyrics { overflow-x: hidden; padding: 0 14px; }
  .ll { margin: 0; padding: 6px 4px; font-size: 21px; font-weight: 800; line-height: 1.28; text-align: center; color: var(--wp-faint); overflow-wrap: anywhere; hyphens: auto; transition: color .3s, transform .3s; }
  .sync .ll { cursor: pointer; } .ll.on { color: var(--wp-text); transform: scale(1.02); }
  .plain .ll { color: var(--wp-text); font-size: 18px; font-weight: 700; padding: 4px 6px; }
  .lmsg { height: 100%; margin: 0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap: 12px; color: var(--wp-muted); font-size: 18px; font-weight: 600; } .lmsg svg.lu { --mdc-icon-size: 44px; color: var(--wp-faint); }
  /* library */
  .lib { display:flex; flex-direction:column; overflow: hidden; }
  .libh { display:flex; gap: 12px; align-items:center; padding: 14px 16px 10px; }
  .prof { display:flex; gap: 6px; padding: 4px; border-radius: 999px; background: var(--wp-card-2); border: 1px solid var(--wp-border); flex: none; }
  .pf { all: unset; cursor:pointer; display:flex; align-items:center; gap: 8px; padding: 5px 16px 5px 5px; border-radius: 999px; font-weight: 700; font-size: 16px; color: var(--wp-muted); }
  .pf.on { background: var(--wp-accent); color: #fff; box-shadow: 0 6px 16px color-mix(in srgb, var(--wp-accent) 40%, transparent); }
  .pav { width: 38px; height: 38px; border-radius: 50%; overflow:hidden; display:grid; place-items:center; background: var(--wp-card-hi); flex: none; } .pav img { width:100%; height:100%; object-fit: cover; } .pav svg.lu { --mdc-icon-size: 20px; }
  .search { flex: 1; min-width: 0; display:flex; align-items:center; gap: 10px; padding: 0 8px 0 16px; height: 50px; border-radius: 999px; background: var(--wp-card-2); border: 1px solid var(--wp-border); color: var(--wp-muted); }
  .search:focus-within { border-color: var(--wp-border-hi); } .search svg.lu { --mdc-icon-size: 21px; flex: none; }
  .search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; font-size: 17px; color: var(--wp-text); } .search input::-webkit-search-cancel-button { display:none; }
  .clr { all: unset; cursor:pointer; width: 36px; height: 36px; border-radius: 50%; display:grid; place-items:center; } .search:not(:focus-within) input:placeholder-shown ~ .clr { visibility: hidden; }
  .ltabs { display:flex; gap: 6px; padding: 0 16px 12px; overflow-x: auto; scrollbar-width: none; flex: none; } .ltabs::-webkit-scrollbar { display:none; }
  .lt { display:flex; align-items:center; gap: 6px; padding: 10px 13px; border-radius: 999px; border: 1px solid var(--wp-border); background: var(--wp-card-2); font-weight: 700; font-size: 15px; white-space: nowrap; color: var(--wp-muted); }
  .lt svg.lu { --mdc-icon-size: 18px; } .lt.on { color: var(--wp-accent); border-color: var(--wp-border-hi); background: color-mix(in srgb, var(--wp-accent) 12%, var(--wp-card-2)); }
  .body { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 16px 18px; overscroll-behavior: contain; }
  .grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 16px 14px; }
  .tile.radio .cov { background: #fff; } .tile.radio .cov img { object-fit: contain; padding: 12%; box-sizing: border-box; }   /* station logos */
  .tile.hit .cov { outline: 3px solid var(--wp-accent); outline-offset: 2px; }
  .tile { all: unset; cursor:pointer; display:flex; flex-direction:column; gap: 4px; min-width: 0; }
  .cov { position: relative; aspect-ratio: 1; border-radius: 14px; overflow:hidden; background: var(--wp-card-2); border: 1px solid var(--wp-border); display:grid; place-items:center; }
  .cov img { position:absolute; inset:0; width:100%; height:100%; object-fit: cover; z-index: 1; } .cov svg.lu { --mdc-icon-size: 40px; color: var(--wp-faint); }
  .round .cov { border-radius: 50%; } .tile b { font-size: 15px; font-weight: 700; line-height: 1.2; margin-top: 4px; display:-webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow:hidden; } .tile small { color: var(--wp-muted); font-size: 13px; white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .round b, .round small { text-align: center; }
  .rows { display:flex; flex-direction:column; }
  .row { display:flex; align-items:center; gap: 12px; padding: 7px 6px; border-radius: 12px; cursor:pointer; } .row + .row { border-top: 1px solid var(--wp-border); } .row.hit { background: color-mix(in srgb, var(--wp-accent) 16%, transparent); }
  .rn { width: 26px; text-align: right; color: var(--wp-faint); font-weight: 700; font-size: 14px; flex: none; }
  .rimg { position: relative; width: 48px; height: 48px; border-radius: 10px; overflow:hidden; background: var(--wp-card-2); display:grid; place-items:center; flex: none; } .rimg img { position:absolute; inset:0; width:100%; height:100%; object-fit: cover; z-index: 1; } .rimg svg.lu { --mdc-icon-size: 22px; color: var(--wp-faint); }
  .rimg.big { width: 56px; height: 56px; }
  .rt { flex: 1; min-width: 0; display:flex; flex-direction:column; } .rt b, .rt small { white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .rt b { font-size: 16px; } .rt small { color: var(--wp-muted); font-size: 14px; }
  .more { all: unset; cursor:pointer; width: 46px; height: 46px; border-radius: 50%; display:grid; place-items:center; color: var(--wp-muted); flex: none; } .more svg.lu { --mdc-icon-size: 22px; }
  .btn { display:inline-flex; align-items:center; gap: 8px; padding: 11px 18px; border-radius: 999px; border: 1px solid var(--wp-border); background: var(--wp-card-2); font-weight: 700; font-size: 15px; }
  .btn svg.lu { --mdc-icon-size: 19px; } .btn.acc { background: var(--wp-accent); color: #fff; border-color: transparent; } .btn.acc svg.lu { fill: currentColor; } .btn.sm { padding: 8px 12px; font-size: 13px; }
  .moreb { display:flex; margin: 16px auto 0; }
  .lhead { display:flex; align-items:center; gap: 10px; padding: 2px 0 10px; } .lhead span { margin-left: auto; color: var(--wp-muted); font-weight: 600; font-size: 14px; }
  .msg { display:flex; flex-direction:column; align-items:center; gap: 10px; padding: 60px 20px; color: var(--wp-muted); font-size: 17px; font-weight: 600; text-align: center; } .msg.err { color: var(--wp-bad); }
  .spin { --mdc-icon-size: 34px; animation: wpmuspin 1s linear infinite; } @keyframes wpmuspin { to { transform: rotate(360deg); } }
  .srch h4 { margin: 14px 0 8px; font-size: 18px; } .srch h4:first-child { margin-top: 2px; }
  .det .dh { display:flex; align-items:flex-end; gap: 16px; padding: 4px 0 14px; }
  .back { all: unset; cursor:pointer; align-self:flex-start; width: 46px; height: 46px; border-radius: 50%; display:grid; place-items:center; background: var(--wp-card-2); border: 1px solid var(--wp-border); flex: none; } .back svg.lu { --mdc-icon-size: 24px; }
  .dcov { width: 150px; height: 150px; border-radius: 16px; overflow:hidden; background: var(--wp-card-2); display:grid; place-items:center; flex: none; box-shadow: 0 12px 28px rgba(0,0,0,.3); } .dcov img { width:100%; height:100%; object-fit: cover; } .dcov.round { border-radius: 50%; } .dcov svg.lu { --mdc-icon-size: 48px; color: var(--wp-faint); }
  .dt { min-width: 0; display:flex; flex-direction:column; gap: 3px; } .dt small { font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--wp-muted); }
  .dt h3 { margin: 0; font-size: 26px; line-height: 1.15; display:-webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow:hidden; } .dt > span { color: var(--wp-muted); font-weight: 600; font-size: 14px; }
  .dact { display:flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
  .det .grid { margin-bottom: 18px; }
  /* sheets */
  .scrim { position: fixed; inset: 0; background: rgba(3,8,20,.55); backdrop-filter: blur(6px); z-index: 20; animation: wpmuf .2s; }
  .sheet { position: fixed; z-index: 21; left: 50%; top: 50%; transform: translate(-50%,-50%); width: min(560px, 92vw); max-height: 86vh; overflow:auto; background: var(--wp-card); border:1px solid var(--wp-border); border-radius: 28px; box-shadow: 0 30px 80px rgba(0,0,0,.45); padding-bottom: 18px; animation: wpmup .22s cubic-bezier(.2,.9,.3,1.2); }
  .sheet.wide { width: min(720px, 92vw); }
  /* queue manager */
  .sheet.qsheet { width: min(820px, 94vw); height: 86vh; display:flex; flex-direction:column; overflow: hidden; padding-bottom: 0; }
  .qhr { display:flex; align-items:center; gap: 12px; }
  .tog { display:flex; align-items:center; gap: 12px; padding: 8px 10px 8px 14px; border-radius: 16px; border: 1px solid var(--wp-border); background: var(--wp-card-2); text-align: left; }
  .tog .tl { display:flex; flex-direction:column; } .tog b { font-size: 15px; } .tog small { color: var(--wp-muted); font-size: 12px; font-weight: 600; max-width: 220px; }
  .tog i { flex: none; width: 50px; height: 30px; border-radius: 15px; background: var(--wp-track); position: relative; transition: background .2s; }
  .tog i::after { content:""; position:absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.3); transition: transform .2s; }
  .tog.on i { background: var(--wp-accent); } .tog.on i::after { transform: translateX(20px); }
  .qbar { display:flex; align-items:center; gap: 10px; padding: 12px 22px; border-bottom: 1px solid var(--wp-border); color: var(--wp-muted); font-weight: 700; font-size: 14px; }
  .qbar > span { flex: 1; } .btn.warn { background: var(--wp-bad); color: #fff; border-color: transparent; }
  .ql { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 14px 18px; display:flex; flex-direction:column; gap: 6px; overscroll-behavior: contain; }
  .qr { display:flex; align-items:center; gap: 12px; padding: 8px 10px 8px 4px; border-radius: 16px; border: 1px solid transparent; background: var(--wp-card-2); cursor: pointer; transition: transform .18s; touch-action: pan-y; }
  .qr.now { border-color: var(--wp-accent); background: color-mix(in srgb, var(--wp-accent) 12%, var(--wp-card-2)); }
  .qr.past { opacity: .5; } .qr.locked { cursor: default; } .qr.locked .qh { color: var(--wp-faint); cursor: default; }
  .qr.drag { transition: none; z-index: 2; position: relative; box-shadow: 0 14px 30px rgba(0,0,0,.35); border-color: var(--wp-border-hi); }
  .qh { flex: none; width: 40px; align-self: stretch; display:grid; place-items:center; color: var(--wp-faint); touch-action: none; cursor: grab; }
  .qh.off { cursor: default; color: var(--wp-accent); } .qh ha-icon, .qh svg.lu { --mdc-icon-size: 24px; }
  .qr .rimg { width: 48px; height: 48px; border-radius: 10px; }
  .qt { flex: 1; min-width: 0; display:flex; flex-direction:column; } .qt b, .qt small { white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .qt b { font-size: 16px; } .qt small { color: var(--wp-muted); font-size: 13px; font-weight: 600; }
  .qd { color: var(--wp-faint); font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .qb { flex: none; width: 42px; height: 42px; border-radius: 12px; border: 1px solid var(--wp-border); background: var(--wp-card); display:grid; place-items:center; color: var(--wp-muted); } .qb svg.lu { --mdc-icon-size: 19px; }
  .qb.ph { visibility: hidden; }
  .qmsg { flex: 1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap: 8px; padding: 40px; color: var(--wp-muted); text-align:center; font-weight: 600; }
  .qmsg svg.lu, .qmsg ha-icon { --mdc-icon-size: 44px; color: var(--wp-faint); } .qmsg b { color: var(--wp-text); font-size: 18px; } .qmsg code { font-size: 13px; }
  .next { cursor: pointer; } .next:active { transform: scale(.99); } .next .nxc { --mdc-icon-size: 22px; color: var(--wp-faint); flex: none; margin-left: -4px; } :host(:not([dark])) .sheet { background: #fff; }
  @keyframes wpmuf { from { opacity: 0; } } @keyframes wpmup { from { opacity: 0; transform: translate(-50%,-50%) scale(.96); } }
  .sh { display:flex; justify-content:space-between; align-items:center; gap: 12px; padding: 18px 22px; border-bottom: 1px solid var(--wp-border); } .sh .ttl { min-width: 0; } .sh h2 { font-size: 21px; white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .sh p { margin: 2px 0 0; color: var(--wp-muted); font-weight: 600; }
  .x { width: 54px; height: 54px; border-radius: 50%; border:1px solid var(--wp-border); background: var(--wp-card-2); display:grid; place-items:center; flex: none; } .x svg.lu { --mdc-icon-size: 24px; }
  .spl { display:flex; flex-direction:column; gap: 8px; padding: 16px 18px 0; }
  .sp { display:flex; align-items:center; gap: 14px; padding: 14px 16px; border-radius: 18px; border: 1px solid var(--wp-border); background: var(--wp-card-2); cursor:pointer; }
  .sp.on { border-color: var(--wp-accent); box-shadow: var(--wp-glow); }
  .spi { width: 46px; height: 46px; border-radius: 14px; display:grid; place-items:center; background: var(--wp-card-hi); color: var(--wp-muted); flex: none; } .spi svg.lu, .spi ha-icon { --mdc-icon-size: 24px; } .sp.act .spi { color: var(--wp-ok); }
  .spt { flex: 1; min-width: 0; display:flex; flex-direction:column; } .spt b { font-size: 18px; } .spt small { color: var(--wp-muted); font-size: 14px; font-weight: 600; white-space: nowrap; overflow:hidden; text-overflow: ellipsis; } .sp.act .spt small { color: var(--wp-ok); }
  .tick { --mdc-icon-size: 26px; color: var(--wp-accent); }
  .acts { display:grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 18px 20px 4px; }
  .act { display:flex; align-items:center; gap: 10px; padding: 18px; border-radius: 16px; border: 1px solid var(--wp-border); background: var(--wp-card-2); font-weight: 700; font-size: 17px; } .act svg.lu { --mdc-icon-size: 22px; color: var(--wp-accent); }
  .toast { position: fixed; left: 50%; bottom: 28px; transform: translate(-50%, 20px); opacity: 0; pointer-events:none; z-index: 30; padding: 12px 20px; border-radius: 999px; background: var(--wp-text); color: var(--wp-card); font-weight: 700; font-size: 16px; transition: opacity .2s, transform .2s; }
  :host([dark]) .toast { background: #eaf0fc; color: #0f1a2e; } .toast.show { opacity: 1; transform: translate(-50%, 0); } .toast.bad { background: var(--wp-bad); color: #fff; }
`;
customElements.define("wp-media", WpMedia);
