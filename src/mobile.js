/* =====================================================================
 * iPhone dashboard: wpm-page (shell: greeting or title, chips, bottom tab bar, segments)
 * and wpm-home (section tiles, people, rooms + room sheet). Same palette as the wall panel;
 * light/dark follows the phone (HA "auto" theme) unless theme / theme_entity says otherwise.
 * ===================================================================== */
const WPM_TABS = [
  { name: "Home", icon: "lu:house", path: "home" },
  { name: "Climate", icon: "lu:thermometer", path: "climate" },
  { name: "Energy", icon: "lu:zap", path: "energy" },
  { name: "Security", icon: "lu:shield", path: "security" },
  { name: "Cars", icon: "lu:car-front", path: "cars" },
];
const wpmGreeting = (d = new Date()) => { const h = d.getHours(); return h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const wpmBad = (s) => !s || s.state === "unavailable" || s.state === "unknown";
const wpmArea = (h, id) => { const e = h.entities?.[id]; return e ? e.area_id || (e.device_id && h.devices?.[e.device_id]?.area_id) || null : null; };
const wpmKw = (w) => (w == null ? "–" : Math.abs(w) < 1000 ? `${Math.round(w)}<i>W</i>` : `${(w / 1000).toFixed(1)}<i>kW</i>`);
const wpmKwTxt = (w) => (w == null ? "–" : Math.abs(w) < 1000 ? `${Math.round(w)} W` : `${(w / 1000).toFixed(1)} kW`);
// swipe a bottom sheet down (from its grab handle / header) to close it
function wpmSwipe(sheet, onClose) {
  const zone = sheet.querySelector(".grab-zone"); if (!zone) return;
  let y0 = null, dy = 0;
  zone.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; dy = 0; sheet.style.transition = "none"; }, { passive: true });
  zone.addEventListener("touchmove", (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = `translateY(${dy}px)`; }, { passive: true });
  zone.addEventListener("touchend", () => {
    if (y0 == null) return; y0 = null; sheet.style.transition = "transform .2s";
    if (dy > 90) { sheet.style.transform = "translateY(100%)"; setTimeout(onClose, 180); } else sheet.style.transform = "";
  });
}

/* ---------------- wpm-page ---------------- */
class WpmPage extends WpPage {
  setConfig(config) {
    this._config = { tabs: WPM_TABS, ...config };
    this._children = null; this._built = false;
    this._seg = (config.segments || [])[0]?.name ?? null;
    if (this.shadowRoot) this._build();
  }
  getGridOptions() { return { columns: "full", rows: "auto" }; }
  set hass(hass) {
    super.hass = hass;
    this._updateClock();
    this._themeIcon();
  }
  get hass() { return this._hass; }
  async _build() {
    const c = this._config, root = this.shadowRoot, home = !!c.home;
    root.innerHTML = `<style>${WP_PALETTE}${WP_PAGE_CSS}${WPM_PAGE_CSS}</style>
      <div class="mp ${home ? "home" : ""}">
        <header class="top">
          <div class="tt">${home ? `<p id="date"></p><h1 id="greet">${wpmGreeting()}</h1>` : `<p id="date"></p><h1>${$esc(c.title || "")}</h1>`}</div>
          <button class="tbtn" id="clock" aria-label="Switch light or dark"><span id="time" hidden></span><span id="tico"></span></button>
        </header>
        ${c.weather || c.chips?.length ? `<div class="chiprow">
          ${c.weather ? `<button class="chip wxc" id="wx" aria-label="Weather">${icon("mdi:weather-partly-cloudy", "wxi")}<b id="wxt">–</b><small id="wxc"></small></button>` : ""}
          ${c.chips?.length ? `<div class="chips" id="chips"></div>` : ""}</div>` : ""}
        ${c.segments?.length ? `<div class="segs" id="segs">${c.segments.map((s) => `<button data-seg="${$esc(s.name)}">${s.icon ? icon(s.icon) : ""}<span>${$esc(s.name)}</span></button>`).join("")}</div>` : ""}
        <div id="layer"></div><div id="wxlayer"></div>
        <main class="stack"></main>
        <nav class="tabbar">${c.tabs.map((t) => `<button class="tab" data-path="${$esc(t.path)}">${icon(t.icon)}<span>${$esc(t.name)}</span></button>`).join("")}</nav>
      </div>`;
    root.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => {
      const base = c.base || location.pathname.split("/").slice(0, 2).join("/");
      if (b.classList.contains("on")) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
      navigate(`${base}/${b.dataset.path}`);
    }));
    root.getElementById("segs")?.addEventListener("click", (e) => { const b = e.target.closest("[data-seg]"); if (!b) return; this._seg = b.dataset.seg; this._applySeg(); });
    root.getElementById("chips")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-chip]"); if (!b) return;
      this._chipOpen = +b.dataset.chip; this._chipAnim = Date.now() + 450; this._renderLayer();
    });
    root.getElementById("layer").addEventListener("click", (e) => this._layerClick(e));
    root.getElementById("clock").addEventListener("click", () => { wpToggleTheme(this._hass, this._config); this.hass = this._hass; });
    root.getElementById("wx")?.addEventListener("click", () => { this._wxOpen = true; this._wxAnim = Date.now() + 450; this._wxSubscribe(); this._renderWx(); });
    root.getElementById("wxlayer").addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) { this._wxOpen = false; this._wxView = null; this._radarCard = null; this._wxUnsub(); this._renderWx(); }
      else if (e.target.closest("[data-radar]")) { this._wxView = "radar"; this._wxAnim = 0; this._renderWx(); }
      else if (e.target.closest("[data-forecast]")) { this._wxView = null; this._radarCard = null; this._renderWx(); }
      else if (e.target.closest("[data-wxm]")) { this._wxMode = e.target.closest("[data-wxm]").dataset.wxm; try { localStorage.setItem("wall-panel-wx-mode", this._wxMode); } catch (err) {} this._wxAnim = 0; this._renderWx(); }
    });
    this._markActive();
    this._updateClock();
    const helpers = await window.loadCardHelpers();
    const main = root.querySelector(".stack");
    this._children = (c.cards || []).map((cc) => {
      const { area, style, popup, segment, ...conf } = cc;
      if (conf.type?.startsWith("custom:wp")) {
        if (c.theme_entity && !conf.theme_entity) conf.theme_entity = c.theme_entity;
        if (c.sun_elevation != null && conf.sun_elevation == null) conf.sun_elevation = c.sun_elevation;
        if (c.theme && !conf.theme) conf.theme = c.theme;
      }
      const el = helpers.createCardElement(conf);
      const isPopup = !!(popup || conf.type === "custom:bubble-card");
      const wrap = document.createElement(isPopup ? "wp-popup-view" : "div");
      wrap.className = "cell" + (isPopup ? " popup" : "");
      if (segment) wrap.dataset.seg = segment;
      if (style) wrap.setAttribute("style", style);
      wrap.appendChild(el); main.appendChild(wrap);
      if (this._hass) el.hass = this._hass;
      return el;
    });
    this._applySeg();
    this._built = true;
    if (this._hass) this.hass = this._hass;
  }
  _applySeg() {
    const r = this.shadowRoot; if (!r || !this._seg) return;
    r.querySelectorAll("#segs [data-seg]").forEach((b) => b.classList.toggle("on", b.dataset.seg === this._seg));
    r.querySelectorAll(".stack > .cell[data-seg]").forEach((w) => { w.hidden = w.dataset.seg !== this._seg; });
    // charts measure their box when shown, so nudge them once the segment is visible
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
  }
  _markActive() {
    const seg = location.pathname.split("/").filter(Boolean).pop();
    this.shadowRoot?.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.path === (this._config.active || seg)));
  }
  _updateClock() {
    const r = this.shadowRoot; if (!r) return;
    const d = new Date();
    const de = r.getElementById("date"); if (de) de.textContent = d.toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long" });
    const g = r.getElementById("greet");
    if (g) { const n = (this._config.name || this._hass?.user?.name || "").trim().split(/\s+/)[0]; g.textContent = `${wpmGreeting(d)}${n ? `, ${n}` : ""}`; }
  }
  _themeIcon() {
    const el = this.shadowRoot?.getElementById("tico"); if (!el) return;
    const html = icon(this.hasAttribute("dark") ? "lu:moon" : "lu:sun");
    if (el._h !== html) { el._h = html; el.innerHTML = html; }
  }
}
const WPM_PAGE_CSS = `
  :host { display:block; -webkit-tap-highlight-color: transparent; }
  .mp { min-height: 100vh; min-height: 100dvh; box-sizing: border-box; background: var(--wp-bg);
    padding: calc(env(safe-area-inset-top, 0px) + 12px) 14px calc(env(safe-area-inset-bottom, 0px) + 96px); display:flex; flex-direction:column; gap: 14px; }
  .top { display:flex; align-items:flex-end; justify-content:space-between; gap: 12px; padding: 4px 4px 0; }
  .tt { min-width: 0; } .tt h1 { margin: 0; font-size: 30px; font-weight: 800; letter-spacing: -.02em; line-height: 1.12; }
  .tt p { margin: 0 0 2px; color: var(--wp-muted); font-size: 13px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
  .home .tt h1 { font-size: 27px; }
  .tbtn { all: unset; cursor: pointer; flex: none; width: 44px; height: 44px; border-radius: 50%; display:grid; place-items:center; background: var(--wp-card); border: 1px solid var(--wp-border); box-shadow: var(--wp-shadow); color: var(--wp-text); --mdc-icon-size: 21px; --lu-stroke: 2; }
  .tbtn:active { transform: scale(.94); }
  .chiprow { display:flex; gap: 8px; overflow-x: auto; scrollbar-width: none; margin: 0 -14px; padding: 2px 14px; flex: none; }
  .chiprow::-webkit-scrollbar { display: none; }
  .chiprow .chips { display:flex; gap: 8px; margin: 0; }
  .chip { flex: none; height: 42px; padding: 0 12px 0 10px; gap: 6px; border-radius: 14px; font-size: 16px; }
  .chip ha-icon { --mdc-icon-size: 21px; }
  .chip.wxc { background: var(--wp-card); border: 1px solid var(--wp-border); box-shadow: var(--wp-shadow); padding: 0 13px 0 10px; }
  @media (max-width: 420px) { .chip.wxc small { display: none; } .chip { padding: 0 11px 0 9px; } }
  .chip.wxc ha-icon { color: #fbbf24; } .chip.wxc b { font-size: 16px; } .chip.wxc small { color: var(--wp-muted); font-size: 13px; font-weight: 600; }
  .segs { display:flex; gap: 4px; padding: 4px; border-radius: 16px; background: var(--wp-card); border: 1px solid var(--wp-border); box-shadow: var(--wp-shadow); flex: none; }
  .segs button { all: unset; cursor: pointer; flex: 1; display:flex; align-items:center; justify-content:center; gap: 7px; padding: 10px 8px; border-radius: 12px; font-size: 15px; font-weight: 700; color: var(--wp-muted); --mdc-icon-size: 18px; --lu-stroke: 2.1; }
  .segs button.on { color: #fff; background: linear-gradient(180deg, #3d8bff 0%, #1f5fe6 100%); box-shadow: 0 0 0 1px rgba(96,165,250,.55), 0 4px 14px rgba(37,99,235,.4); }
  .stack { display:flex; flex-direction:column; gap: 14px; min-width: 0; }
  .stack > .cell { min-width: 0; } .stack > .cell[hidden] { display: none; }
  .cell.popup { position: absolute; width: 0; height: 0; overflow: visible; }
  /* bottom tab bar */
  .tabbar { position: fixed; z-index: 15; left: 10px; right: 10px; bottom: calc(env(safe-area-inset-bottom, 0px) + 8px); display:flex; gap: 2px; padding: 6px;
    border-radius: 26px; background: color-mix(in srgb, var(--wp-card) 80%, transparent); border: 1px solid var(--wp-border);
    backdrop-filter: blur(22px) saturate(1.6); -webkit-backdrop-filter: blur(22px) saturate(1.6); box-shadow: 0 12px 34px rgba(0,0,0,.28); }
  :host(:not([dark])) .tabbar { background: rgba(255,255,255,.82); box-shadow: 0 10px 30px rgba(30,50,90,.16); }
  .tabbar .tab { flex: 1; min-width: 0; flex-direction: column; justify-content:center; gap: 3px; padding: 7px 0 6px; border-radius: 20px; font-size: 11px; font-weight: 700; color: var(--wp-muted); letter-spacing: 0; }
  .tabbar .tab svg.lu { --mdc-icon-size: 23px; --lu-stroke: 2; }
  .tabbar .tab.on { color: #fff; }
  .tabbar .tab:active { transform: scale(.94); }
  /* chip list + weather dialogs become bottom sheets */
  .ov { touch-action: none; }
  .dlg, .wxd, .wxd.radar { left: 0; right: 0; top: auto; bottom: 0; transform: none; width: auto; max-height: 90vh; max-height: 90dvh; border-radius: 28px 28px 0 0; border-bottom: 0; padding-bottom: env(safe-area-inset-bottom, 0px); }
  .dlg.anim { animation: wpmup .3s cubic-bezier(.2,.9,.3,1); } @keyframes wpmup { from { transform: translateY(45%); opacity: 0; } }
  .dlg header { padding: 16px 14px 12px 16px; gap: 12px; }
  .dlg h3 { font-size: 20px; } .dlg header p { font-size: 14px; }
  .lic { width: 40px; height: 40px; border-radius: 12px; } .lic ha-icon { --mdc-icon-size: 22px; } .lic.big { width: 44px; height: 44px; }
  .x { width: 40px; height: 40px; } .x ha-icon { --mdc-icon-size: 22px; }
  .off, .alloff { height: 40px; padding: 0 12px; font-size: 14px; border-radius: 12px; gap: 6px; } .off ha-icon, .alloff ha-icon { --mdc-icon-size: 18px; }
  .list { padding: 4px 10px 16px; overscroll-behavior: contain; }
  .li { gap: 12px; padding: 10px 6px; } .lit b { font-size: 16px; } .lit small { font-size: 13px; }
  .sec h5 { font-size: 12px; margin: 12px 6px 2px; }
  .empty { font-size: 16px; padding: 28px 10px; }
  .wxh { flex-wrap: wrap; gap: 10px 12px; padding: 18px 14px 14px 18px; }
  .wxbig { --mdc-icon-size: 46px; } .wxnow b { font-size: 40px; } .wxnow b i { font-size: 18px; } .wxnow span { font-size: 15px; } .wxnow .fl { font-size: 13px; } .lvl .pill { padding: 1px 8px 1px 7px; }
  .wxh > .wxmeta { margin-left: 0; } .wxh .wxmeta { order: 5; flex-basis: 100%; flex-direction: row; font-size: 14px; gap: 6px 14px; }
  .wxr { display: contents; } .wxbtns { margin-left: auto; gap: 8px; } .wxlv { order: 6; flex-basis: 100%; flex-direction: row; flex-wrap: wrap; font-size: 14px; gap: 6px 14px; } .lvl ha-icon { --mdc-icon-size: 17px; } .wxmeta ha-icon { --mdc-icon-size: 17px; }
  .rbtn { height: 40px; padding: 0 12px; font-size: 14px; border-radius: 12px; } .rbtn ha-icon { --mdc-icon-size: 20px; }
  .wxsub { padding: 12px 14px 0 18px; font-size: 13px; gap: 6px 14px; } .wxsub .sum { font-size: 14px; align-items: flex-start; } .wxsub ha-icon { --mdc-icon-size: 16px; }
  .hrs { padding: 12px 14px; } .hc { width: 52px; border-radius: 12px; } .hc small { font-size: 12px; } .hc ha-icon { --mdc-icon-size: 22px; } .hc b { font-size: 16px; }
  .days { padding: 4px 16px 8px; overflow-y: auto; }
  .pill2 { min-width: 112px; height: 34px; font-size: 16px; padding: 0 12px; } .pill2.rain { min-width: 70px; }
  .wxseg { margin: 2px 16px 4px; } .wxseg button { height: 36px; line-height: 36px; font-size: 15px; }
  .dr { grid-template-columns: 50px 26px 1fr; gap: 8px; padding: 8px 0; font-size: 16px; } .di { --mdc-icon-size: 24px; } .rp { font-size: 12.5px; }
  .wxh.rh { flex-wrap: nowrap; } .back { height: 40px; font-size: 15px; } .rt b { font-size: 18px; } .rt small { font-size: 12px; }
`;
customElements.define("wpm-page", WpmPage);

/* ---------------- wpm-home ---------------- */
class WpmHome extends WpBase {
  getCardSize() { return 20; }
  _ids() {
    const c = this._config, h = this._hass, t = c.tiles || {};
    const ids = [c.theme_entity, ...(c.people || []).map((p) => p.entity)];
    const e = t.energy || {}, cl = t.climate || {}, s = t.security || {}, car = t.cars || {};
    ids.push(e.solar, e.home, e.grid_import, e.grid_export, cl.temperature, ...(cl.rooms || []), s.doors, s.windows, ...(s.cameras || []), ...(s.motion || []),
      car.battery, car.range, car.charging, car.plugged, car.charger_power, car.lock, c.garage?.entity);
    this._model().forEach((r) => ids.push(r.temperature, r.humidity, r.climate, r.target_entity, ...r.ids,
      ...(r.blankets || []).flatMap((b) => [b.power, b.body, b.feet, b.timer, ...(b.remaining || [])]),
      ...(r.media || []).map((m) => m.entity), ...(r.timers || []).flatMap((t) => [t.entity, t.timer])));
    return ids;
  }
  _extraSig() { return `|${Math.floor(Date.now() / 60000)}|${this._open ?? ""}|${this._pmI ?? ""}|${this._remote ?? ""}|${this._arm?.id || ""}`; }
  /* rooms: lights/fans/openings found from the area(s), plus include / minus exclude */
  _model() {
    const h = this._hass, c = this._config;
    const key = Object.keys(h.entities || {}).length;
    if (this._mcache && this._mcache.key === key && this._mcache.cfg === c) return this._mcache.rooms;
    const byArea = {};
    for (const id of Object.keys(h.entities || {})) {
      const e = h.entities[id]; if (e.hidden || e.entity_category) continue;
      const a = wpmArea(h, id); if (a) (byArea[a] ||= []).push(id);
    }
    const hide = new Set(c.hide || []);
    const rooms = (c.rooms || []).map((r, i) => {
      const areas = r.areas || (r.area ? [r.area] : []);
      const ex = new Set([...(r.exclude || []), ...hide, ...(r.blankets || []).map((b) => b.power), ...(r.timers || []).map((t) => t.entity)]);
      const ids = [...new Set([...areas.flatMap((a) => byArea[a] || []), ...(r.include || [])])].filter((id) => !ex.has(id))
        .filter((id) => /^(light|fan|switch|cover|binary_sensor)\./.test(id))
        .filter((id) => !id.startsWith("switch.") || (r.include || []).includes(id));
      return { ...r, i, ids };
    });
    this._mcache = { key, cfg: c, rooms };
    return rooms;
  }
  _roomState(r) {
    const h = this._hass, c = this._config, noCount = new Set(c.ignore_count || []);
    const st = (id) => h.states[id];
    const lights = r.ids.filter((id) => id.startsWith("light.") && st(id) && !Array.isArray(st(id).attributes?.entity_id));
    const lit = lights.filter((id) => st(id).state === "on" && !noCount.has(id));
    const bs = (cls) => r.ids.filter((id) => id.startsWith("binary_sensor.") && cls.includes(st(id)?.attributes?.device_class) && !wpmBad(st(id)));
    const ac = r.climate ? st(r.climate) : null;
    const acOn = ac && !["off", "unavailable", "unknown"].includes(ac.state);
    const target = r.target_entity ? num(st(r.target_entity)?.state) : num(ac?.attributes?.temperature);
    return {
      lights, lit, fans: r.ids.filter((id) => id.startsWith("fan.") && st(id)), switches: r.ids.filter((id) => id.startsWith("switch.") && st(id)),
      covers: r.ids.filter((id) => id.startsWith("cover.") && st(id)),
      openings: bs(["window", "door", "garage_door", "opening"]), leaks: bs(["moisture"]), motion: r.show_motion === false ? [] : bs(["motion", "occupancy"]),
      temp: r.temperature ? num(st(r.temperature)?.state) : null, hum: r.humidity ? num(st(r.humidity)?.state) : null,
      ac, acOn, mode: ac?.state, target,
    };
  }
  _name(id, r) {
    const h = this._hass, s = h.states[id];
    const full = (this._config.names || {})[id] || r?.names?.[id] || s?.attributes.friendly_name || id;
    if ((this._config.names || {})[id] || r?.names?.[id]) return full;
    const pre = [...(r?.strip || []), r?.name, ...((r?.areas || (r?.area ? [r.area] : [])).map((a) => h.areas?.[a]?.name))].filter(Boolean)
      .sort((a, b) => b.length - a.length);
    let n = full;
    for (const p of pre) if (n.toLowerCase().startsWith(p.toLowerCase() + " ")) { n = n.slice(p.length + 1); break; }
    return n ? n.charAt(0).toUpperCase() + n.slice(1) : full;
  }
  _render() {
    const r = this.shadowRoot;
    if (!this._main) {
      r.innerHTML = `<style>${WP_PALETTE}${WPM_HOME_CSS}</style><div id="main"></div><div id="sheet"></div><div id="pm"></div>`;
      this._main = r.getElementById("main"); this._lastHtml = null;
      r.addEventListener("click", (e) => this._click(e));
      r.addEventListener("input", (e) => this._input(e));
      r.addEventListener("change", (e) => this._change(e));
      r.addEventListener("pointerdown", (e) => { if (e.target.closest("input[type=range]")) this._dragging = true; });
      window.addEventListener("pointerup", () => { if (this._dragging) { this._dragging = false; setTimeout(() => this._renderSheet(), 400); } });
    }
    const html = `<div class="home">${this._tilesHtml()}${this._garageHtml()}${this._peopleHtml()}${this._roomsHtml()}</div>`;
    if (html !== this._lastHtml) { this._lastHtml = html; this._main.innerHTML = html; }
    this._renderSheet();
    if (this._pmI != null) this._pmUpdate();
  }
  /* ---------- section tiles ---------- */
  _tilesHtml() {
    const h = this._hass, t = this._config.tiles || {}, out = [];
    const tile = (kind, path, ic, color, title, big, sub, extra = "") => `<button class="tile t-${kind}" data-go="${$esc(path || kind)}" style="--tc:${color}">
      <div class="tth"><span class="tic">${icon(ic)}</span>${icon("mdi:chevron-right", "chev")}</div>
      <div class="ttx"><h3>${title}</h3><b class="big">${big}</b><small>${sub}</small></div>${extra}</button>`;
    if (t.energy) {
      const e = t.energy, solar = Math.max(0, stateNum(h, e.solar) ?? 0), home = stateNum(h, e.home), imp = Math.max(0, stateNum(h, e.grid_import) ?? 0), exp = Math.max(0, stateNum(h, e.grid_export) ?? 0);
      const sunny = solar >= 30;
      const flow = exp >= 30 ? `<span class="g">Exporting ${wpmKwTxt(exp)}</span>` : imp >= 30 ? `<span class="p">Importing ${wpmKwTxt(imp)}</span>` : "Balanced";
      out.push(tile("energy", e.path, "lu:zap", "#fbbf24", "Energy", sunny ? `${icon("mdi:white-balance-sunny", "bi")}${wpmKw(solar)}` : `${icon("lu:house", "bi")}${wpmKw(home)}`,
        sunny ? `Home ${wpmKwTxt(home)} · ${flow}` : `Home use · ${flow}`));
    }
    if (t.climate) {
      const cl = t.climate, rooms = (cl.rooms || []).map((id) => h.states[id]).filter(Boolean);
      const on = rooms.filter((s) => !["off", "unavailable", "unknown"].includes(s.state)), modes = [...new Set(on.map((s) => s.state))];
      const m = modes.length === 1 ? MODES[modes[0]]?.c || "auto" : on.length ? "auto" : "off";
      const col = { heat: "var(--wp-heat)", cool: "var(--wp-cool)", dry: "var(--wp-dry)", fan: "var(--wp-fan)", auto: "var(--wp-auto)", off: "var(--wp-heat)" }[m];
      const verb = { heat: "heating", cool: "cooling", dry: "drying", fan_only: "on fan" }[modes[0]] || "on";
      const temp = stateNum(h, cl.temperature);
      const dots = rooms.map((s) => { const k = ["off", "unavailable", "unknown"].includes(s.state) ? "off" : MODES[s.state]?.c || "auto"; return `<i class="m-${k}"></i>`; }).join("");
      out.push(tile("climate", cl.path, "lu:thermometer", col, "Climate", `${fmt1(temp)}<i>°C</i>`,
        on.length ? `<span class="mc">${on.length} room${on.length > 1 ? "s" : ""} ${modes.length === 1 ? verb : "on"}</span>` : "All rooms off", rooms.length ? `<div class="dots">${dots}</div>` : ""));
    }
    if (t.security) {
      const s = t.security, cams = (s.cameras || []).map((id) => h.states[id]);
      const online = cams.filter((x) => !wpmBad(x)).length;
      const doors = num(h.states[s.doors]?.state) || 0, wins = num(h.states[s.windows]?.state) || 0;
      const mot = (s.motion || []).map((id) => h.states[id]).filter((x) => !wpmBad(x));
      const now = mot.some((x) => x.state === "on");
      const last = mot.length ? Math.max(...mot.map((x) => new Date(x.last_changed).getTime())) : null;
      const open = [doors ? `${doors} door${doors > 1 ? "s" : ""}` : "", wins ? `${wins} window${wins > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ");
      const big = open ? `<span class="warn">${open} open</span>` : "All closed";
      const sub = `${online}/${cams.length} cameras${now ? ` · <span class="hot">motion now</span>` : last ? ` · motion ${ago(new Date(last).toISOString())} ago` : ""}`;
      out.push(tile("security", s.path, open ? "lu:shield" : "lu:shield-check", open ? "#f59e0b" : "#22c55e", "Security", big, sub));
    }
    if (t.cars) {
      const v = t.cars, soc = stateNum(h, v.battery), rng = stateNum(h, v.range);
      const chg = h.states[v.charging]?.state === "on", plug = h.states[v.plugged]?.state === "on", kw = stateNum(h, v.charger_power);
      const sub = `${rng == null ? "–" : Math.round(rng)} km · ${chg ? `<span class="c">Charging${kw ? ` ${kw.toFixed(1)} kW` : ""}</span>` : plug ? "Plugged in" : "Unplugged"}`;
      const col = soc == null ? "var(--wp-faint)" : soc < 20 ? "#ef4444" : soc < 40 ? "#f59e0b" : "#22c55e";
      out.push(tile("cars", v.path, "lu:car-front", "#22d3ee", $esc(v.name || "Cars"), `${soc == null ? "–" : Math.round(soc)}<i>%</i>`, sub,
        `<div class="soc ${chg ? "chg" : ""}"><i style="width:${Math.max(0, Math.min(100, soc || 0))}%;background:${col}"></i></div>`));
    }
    return out.length ? `<div class="tiles">${out.join("")}</div>` : "";
  }
  /* ---------- garage door (two taps to open or close) ---------- */
  _coverInfo(id) {
    const e = this._hass.states[id]; if (!e) return null;
    const st = e.state, moving = st === "opening" || st === "closing", open = st !== "closed";
    const arm = this._arm && this._arm.id === id && this._arm.until > Date.now();
    const label = { open: "Open", closed: "Closed", opening: "Opening…", closing: "Closing…" }[st] || (wpmBad(e) ? "Unavailable" : st);
    const act = open && !moving ? "close" : st === "closed" ? "open" : null;
    return { e, st, moving, open, arm, label, act, obst: e.attributes["obstruction-detected"] === true };
  }
  _coverBtn(id, f) {
    if (!f.act) return `<button class="gbtn busy" disabled>${icon("mdi:loading", "spin")}${f.label}</button>`;
    return `<button class="gbtn ${f.act} ${f.arm ? "arm" : ""}" data-cover="${$esc(id)}|${f.act}">${icon(f.act === "open" ? "mdi:arrow-up-bold" : "mdi:arrow-down-bold")}${f.arm ? `Tap again to ${f.act}` : f.act === "open" ? "Open" : "Close"}</button>`;
  }
  _garageHtml() {
    const g = this._config.garage; if (!g?.entity) return "";
    const f = this._coverInfo(g.entity); if (!f) return "";
    const cls = f.moving ? "mv" : f.open ? "open" : "shut";
    return `<div class="garage ${cls}"><button class="gi" data-more="${$esc(g.entity)}">${icon(f.open ? "mdi:garage-open-variant" : "mdi:garage-variant")}</button>
      <button class="gt" data-more="${$esc(g.entity)}"><b>${$esc(g.name || "Garage door")}</b><small>${f.label}${f.moving ? "" : ` · ${ago(f.e.last_changed)}`}${f.obst ? ` · <span class="bad">Obstruction</span>` : ""}</small></button>
      ${this._coverBtn(g.entity, f)}</div>`;
  }
  _coverRow(id, name) {
    const f = this._coverInfo(id); if (!f) return "";
    return `<div class="row cv ${f.open ? "on" : ""}"><div class="rr"><button class="rico" data-more="${$esc(id)}">${icon(f.open ? "mdi:garage-open-variant" : "mdi:garage-variant")}</button>
      <button class="rtx" data-more="${$esc(id)}"><b>${$esc(name)}</b><small>${f.label}${f.moving ? "" : ` · ${ago(f.e.last_changed)}`}</small></button>${this._coverBtn(id, f)}</div></div>`;
  }
  /* ---------- people ---------- */
  _where(s) { return s.state === "home" ? "Home" : s.state === "not_home" ? "Away" : s.state; }
  _peopleHtml() {
    const h = this._hass, c = this._config; if (!c.people?.length) return "";
    return `<div class="people">${c.people.map((p, i) => {
      const s = h.states[p.entity]; if (!s) return "";
      const home = s.state === "home", pic = s.attributes.entity_picture;
      return `<button class="person ${home ? "home" : "away"}" data-person="${i}">
        <span class="av">${pic ? `<img src="${$esc(pic)}" alt="">` : icon("mdi:account")}<i></i></span>
        <span class="pi"><b>${$esc(p.name || s.attributes.friendly_name)}</b><span>${$esc(this._where(s))}</span><small>for ${ago(s.last_changed)}</small></span>
        ${icon("mdi:map-marker-outline", "pin")}</button>`;
    }).join("")}</div>`;
  }
  /* ---------- rooms list ---------- */
  _roomsHtml() {
    const rooms = this._model(); if (!rooms.length) return "";
    let litTotal = 0;
    const rows = rooms.map((r) => {
      const s = this._roomState(r); litTotal += s.lit.length;
      const m = s.acOn ? MODES[s.mode]?.c || "auto" : null;
      const sub = s.lit.length ? `<span class="on">${s.lit.length} light${s.lit.length > 1 ? "s" : ""} on</span>` : s.lights.length ? "Lights off" : "No lights";
      const ac = m ? `<span class="acp m-${m}">${icon(MODES[s.mode]?.icon || "mdi:air-conditioner")}${MODES[s.mode]?.label || s.mode}${s.target != null && canSetTemp({ on: true, mode: s.mode, target: s.target }) ? ` ${fmtT(s.target)}°` : ""}</span>` : "";
      const tc = s.temp == null ? "" : s.temp < 17 ? "cold" : s.temp > 25 ? "hot" : "ok";
      return `<button class="room ${s.lit.length ? "lit" : ""}" data-room="${r.i}">
        <span class="ri">${icon(r.icon || "mdi:floor-plan")}${s.lit.length ? `<em>${s.lit.length}</em>` : ""}</span>
        <span class="rt"><b>${$esc(r.name)}</b><small>${icon(s.lit.length ? "mdi:lightbulb-on" : "mdi:lightbulb-outline", "lb")}${sub}${ac}</small></span>
        ${s.temp != null ? `<span class="rtemp ${tc}">${icon("mdi:thermometer", "ti")}${fmt1(s.temp)}°</span>` : `<span class="rtemp none"></span>`}
        ${icon("mdi:chevron-right", "chev")}</button>`;
    }).join("");
    return `<section class="rooms"><div class="rh"><h2>Rooms</h2><span>${litTotal ? `${litTotal} light${litTotal > 1 ? "s" : ""} on` : "All lights off"}</span></div><div class="rlist">${rows}</div></section>`;
  }
  /* ---------- room sheet ---------- */
  _renderSheet() {
    const host = this.shadowRoot?.getElementById("sheet"); if (!host) return;
    if (this._dragging) return;
    const r = this._open != null ? this._model()[this._open] : null;
    if (!r) { if (host._h) { host._h = ""; host.innerHTML = ""; } return; }
    const html = this._sheetHtml(r);
    if (!host.firstElementChild) {
      host.innerHTML = `<div class="scrim" data-close="1"></div><section class="sheet${this._anim ? " anim" : ""}" role="dialog"><div class="grab-zone"><div class="grab"></div><header class="sh" id="sh"></header></div><div class="sb" id="sb"></div></section>`;
      this._anim = false;
      wpmSwipe(host.querySelector(".sheet"), () => this._closeSheet());
    }
    const [head, body] = html;
    const sh = host.querySelector("#sh"), sb = host.querySelector("#sb");
    if (sh._h !== head) { sh._h = head; sh.innerHTML = head; }
    if (sb._h !== body) { sb._h = body; sb.innerHTML = body; }
    host._h = "open";
    if (!this._cdT && sb.querySelector("[data-cd]")) this._cdT = setInterval(() => this._tick(), 1000);
  }
  _closeSheet() { this._open = null; this._remote = null; clearInterval(this._cdT); this._cdT = null; this._sig = null; this._renderSheet(); }
  _sheetHtml(r) {
    const h = this._hass, s = this._roomState(r), st = (id) => h.states[id];
    const head = `<span class="ri big ${s.lit.length ? "lit" : ""}">${icon(r.icon || "mdi:floor-plan")}</span>
      <div class="sht"><h3>${$esc(r.name)}</h3><p>${[s.temp != null ? `${icon("mdi:thermometer")}${fmt1(s.temp)}°C` : "", s.hum != null ? `${icon("mdi:water-percent")}${Math.round(s.hum)}%` : "",
        s.lights.length ? `${icon("mdi:lightbulb-outline")}${s.lit.length ? `${s.lit.length} on` : "Off"}` : ""].filter(Boolean).map((x) => `<span>${x}</span>`).join("")}</p></div>
      <button class="x" data-close="1" aria-label="Close">${icon("mdi:close")}</button>`;
    const sec = (title, rows, act = "") => (rows ? `<div class="grp"><div class="gh"><h4>${title}</h4>${act}</div><div class="card">${rows}</div></div>` : "");
    // lights
    const lightRow = (id) => {
      const e = st(id), on = e.state === "on", a = e.attributes, unav = wpmBad(e);
      const dim = (a.supported_color_modes || []).some((m) => m !== "onoff");
      const pct = a.brightness != null ? Math.round((a.brightness / 255) * 100) : null;
      return `<div class="row lt ${on ? "on" : ""} ${unav ? "unav" : ""}">
        <div class="rr"><button class="rico" data-more="${$esc(id)}">${icon(a.icon || (on ? "mdi:lightbulb-on" : "mdi:lightbulb-outline"))}</button>
          <button class="rtx" data-more="${$esc(id)}"><b>${$esc(this._name(id, r))}</b><small>${unav ? "Unavailable" : on ? (pct != null ? `${pct}%` : "On") : "Off"}</small></button>
          <button class="sw ${on ? "on" : ""}" data-toggle="${$esc(id)}" ${unav ? "disabled" : ""} aria-label="Toggle"><i></i></button></div>
        ${dim && on ? `<input type="range" class="bri" min="1" max="100" value="${pct ?? 100}" data-bri="${$esc(id)}" style="--v:${pct ?? 100}%" aria-label="Brightness">` : ""}</div>`;
    };
    const lightsOn = s.lights.filter((id) => st(id).state === "on");
    const lights = sec("Lights", s.lights.map(lightRow).join(""), s.lights.length > 1 ? `<button class="mini" data-all="${lightsOn.length ? "off" : "on"}">${icon("mdi:power")}${lightsOn.length ? "All off" : "All on"}</button>` : "");
    // climate
    let clim = "";
    if (s.ac) {
      const on = s.acOn, m = on ? MODES[s.mode]?.c || "auto" : "off", lbl = on ? `${({ heat: "Heating", cool: "Cooling", dry: "Drying", fan_only: "Fan", heat_cool: "Auto", auto: "Auto" })[s.mode] || s.mode}` : "Off";
      const pend = this._pendT?.[r.target_entity || r.climate];
      const tgt = pend?.until > Date.now() ? pend.v : s.target;
      const settable = canSetTemp({ on, mode: s.mode, target: tgt });
      clim = sec("Air conditioning", `<div class="ac m-${m}">
        <div class="rr"><span class="rico mc">${icon(MODES[s.mode]?.icon || "mdi:air-conditioner")}</span>
          <button class="rtx" data-go="${$esc(r.climate_path || this._config.climate_path || "climate")}"><b>${lbl}${on && settable && tgt != null ? ` to ${fmtT(tgt)}°` : ""}</b><small>${wpmBad(s.ac) ? "Unavailable" : on ? `${s.temp != null ? `${fmt1(s.temp)}° now` : "On"}${s.ac.attributes.hvac_action === "idle" ? " · idle" : ""} · more controls` : "Tap for modes, fan &amp; schedules"}</small></button>
          <button class="sw ${on ? "on" : ""}" data-ac="${r.i}" aria-label="Turn on or off"><i></i></button></div>
        ${tgt != null ? `<div class="tset ${settable || !on ? "" : "dis"}"><button data-tg="-1" data-room-i="${r.i}" aria-label="Lower">${icon("mdi:minus")}</button><b>${fmtT(tgt)}<i>°C</i></b><button data-tg="1" data-room-i="${r.i}" aria-label="Raise">${icon("mdi:plus")}</button></div>` : ""}
      </div>`);
    }
    const tglRow = (id, ic) => {
      const e = st(id), on = e.state === "on", unav = wpmBad(e);
      return `<div class="row ${on ? "on" : ""} ${unav ? "unav" : ""}"><div class="rr"><button class="rico" data-more="${$esc(id)}">${icon(e.attributes.icon || ic)}</button>
        <button class="rtx" data-more="${$esc(id)}"><b>${$esc(this._name(id, r))}</b><small>${unav ? "Unavailable" : on ? `On · ${agoLong(e.last_changed)}` : "Off"}</small></button>
        <button class="sw ${on ? "on" : ""}" data-toggle="${$esc(id)}" ${unav ? "disabled" : ""} aria-label="Toggle"><i></i></button></div></div>`;
    };
    const devices = sec("Devices", [...s.fans.map((id) => tglRow(id, "mdi:fan")), ...s.switches.map((id) => tglRow(id, "mdi:power-socket-au"))].join(""));
    const stRow = (id, ic, txt, cls) => `<button class="row st ${cls}" data-more="${$esc(id)}"><div class="rr"><span class="rico">${icon(ic)}</span>
      <span class="rtx"><b>${$esc(this._name(id, r))}</b></span><span class="sv">${txt}</span></div></button>`;
    const covers = s.covers.map((id) => this._coverRow(id, this._name(id, r)));
    const opens = s.openings.map((id) => { const e = st(id), open = e.state === "on", win = e.attributes.device_class === "window";
      return stRow(id, win ? (open ? "mdi:window-open-variant" : "mdi:window-closed-variant") : open ? "mdi:door-open" : "mdi:door-closed", open ? `Open · ${ago(e.last_changed)}` : "Closed", open ? "warn" : "ok"); });
    const leaks = s.leaks.map((id) => { const wet = st(id).state === "on"; return stRow(id, wet ? "mdi:water-alert" : "mdi:water-check-outline", wet ? "Leak!" : "Dry", wet ? "bad" : "ok"); });
    const mot = s.motion.map((id) => { const e = st(id), on = e.state === "on"; return stRow(id, on ? "mdi:motion-sensor" : "mdi:motion-sensor-off", on ? "Detected" : `Clear · ${ago(e.last_changed)}`, on ? "hot" : ""); });
    const sensors = sec("Doors, windows & sensors", [...opens, ...leaks, ...mot].join(""));
    const doors = sec("Garage", covers.join(""));
    const body = `${clim}${this._mediaHtml(r)}${doors}${lights}${this._blanketsHtml(r)}${this._timersHtml(r)}${devices}${sensors}` || `<p class="none">Nothing to control in this room.</p>`;
    return [head, body];
  }
  /* ---------- room extras: TV, electric blankets, timer-driven switches ---------- */
  _mediaHtml(r) {
    const h = this._hass, ACTIVE = ["playing", "paused", "on", "idle", "buffering"];
    return (r.media || []).map((m, k) => {
      const s = h.states[m.entity]; if (!s || !ACTIVE.includes(s.state)) return "";
      const a = s.attributes, playing = s.state === "playing", key = `${r.i}:${k}`, open = this._remote === key;
      const apps = (m.apps || []).filter((x) => (a.source_list || []).includes(x));
      const b = (svc, ic, cls = "") => `<button class="mb ${cls}" data-mp="${$esc(m.entity)}|${svc}">${icon(ic)}</button>`;
      const pad = (cmd, ic, cls) => `<button class="pad ${cls}" data-rc="${$esc(m.remote || "")}|${cmd}">${ic.startsWith("mdi:") ? icon(ic) : ic}</button>`;
      return `<div class="grp"><div class="gh"><h4>${$esc(m.name || "TV")}</h4><button class="mini" data-mp="${$esc(m.entity)}|turn_off">${icon("mdi:power")}Turn off</button></div><div class="card tv">
        <div class="tvh">${a.entity_picture ? `<img src="${$esc(a.entity_picture)}" alt="" onerror="this.remove()">` : `<span class="rico">${icon("mdi:television-play")}</span>`}
          <div class="tvt"><small>${$esc(a.app_name || a.source || (playing ? "Playing" : s.state === "paused" ? "Paused" : "On"))}</small><b>${$esc(a.media_title || (s.state === "idle" ? "Home screen" : "On"))}</b>${a.media_artist || a.media_series_title ? `<span>${$esc(a.media_artist || a.media_series_title)}</span>` : ""}</div></div>
        <div class="tvb">${b("media_previous_track", "mdi:skip-previous")}${b("media_play_pause", playing ? "mdi:pause" : "mdi:play", "pri")}${b("media_next_track", "mdi:skip-next")}${b("volume_down", "mdi:volume-minus")}${b("volume_mute", a.is_volume_muted ? "mdi:volume-off" : "mdi:volume-mute")}${b("volume_up", "mdi:volume-plus")}</div>
        ${m.remote ? `<button class="rtog ${open ? "on" : ""}" data-remote="${key}">${icon("mdi:remote-tv")}${open ? "Hide remote" : "Remote"}${icon(open ? "mdi:chevron-up" : "mdi:chevron-down")}</button>` : ""}
        ${m.remote && open ? `<div class="rm"><div class="dpad">${pad("up", "mdi:chevron-up", "u")}${pad("left", "mdi:chevron-left", "l")}${pad("select", "OK", "ok")}${pad("right", "mdi:chevron-right", "r")}${pad("down", "mdi:chevron-down", "d")}</div>
          <div class="rrow">${pad("menu", "mdi:arrow-left", "")}${pad("home", "mdi:home-outline", "")}${pad("top_menu", "mdi:menu", "")}</div></div>` : ""}
        ${apps.length ? `<div class="apps">${apps.map((x) => `<button class="app ${a.app_name === x || a.source === x ? "on" : ""}" data-src="${$esc(m.entity)}|${$esc(x)}">${$esc(x)}</button>`).join("")}</div>` : ""}
      </div></div>`;
    }).join("");
  }
  _pend(id, v) { const p = this._pendV?.[id]; return p && p.until > Date.now() ? p.v : v; }
  _blanketsHtml(r) {
    const h = this._hass; if (!r.blankets?.length) return "";
    const fmtLeft = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`; };
    const levels = (id, label) => {
      const s = h.states[id]; if (!s) return "";
      const a = s.attributes, min = +(a.min ?? 0), max = +(a.max ?? 6), cur = Math.round(this._pend(id, num(s.state) ?? 0));
      const btns = []; for (let v = min; v <= max; v++) btns.push(`<button class="${v === cur ? "on" : ""}" style="--lv:${(v - min) / (max - min || 1)}" data-lv="${$esc(id)}|${v}">${v === 0 ? "Off" : v}</button>`);
      return `<div class="bl"><span>${label}</span><div class="lv">${btns.join("")}</div></div>`;
    };
    const side = (b) => {
      const p = h.states[b.power], on = p?.state === "on", unav = wpmBad(p);
      const rem = Math.max(0, ...(b.remaining || []).map((id) => num(h.states[id]?.state) || 0));
      const t = b.timer && h.states[b.timer], tcur = t ? this._pend(b.timer, t.state) : null;
      return `<div class="bk ${on ? "on" : ""} ${unav ? "unav" : ""}">
        <div class="rr"><span class="rico bki">${icon(b.icon || "mdi:heating-coil")}</span>
          <div class="rtx"><b>${$esc(b.name || this._name(b.power, r))}</b><small>${unav ? "Unavailable" : on ? (rem > 30 ? `On · ${fmtLeft(rem)} left` : "On") : "Off"}</small></div>
          <button class="sw ${on ? "on" : ""}" data-toggle="${$esc(b.power)}" ${unav ? "disabled" : ""} aria-label="Power"><i></i></button></div>
        ${levels(b.body, "Body")}${levels(b.feet, "Feet")}
        ${t ? `<div class="bl"><span>Timer</span><div class="tm">${(t.attributes.options || []).map((o) => `<button class="${o === tcur ? "on" : ""}" data-sel="${$esc(b.timer)}|${$esc(o)}">${$esc(o)}</button>`).join("")}</div></div>` : ""}
      </div>`;
    };
    return `<div class="grp"><div class="gh"><h4>${$esc(r.blanket_title || "Electric blanket")}</h4></div><div class="card">${r.blankets.map(side).join("")}</div></div>`;
  }
  _timersHtml(r) {
    const h = this._hass; if (!r.timers?.length) return "";
    const rows = r.timers.map((t) => {
      const sw = h.states[t.entity], tm = h.states[t.timer]; if (!sw && !tm) return "";
      const active = tm?.state === "active", on = active || sw?.state === "on", col = t.color || "#ef4444";
      const left = active && tm.attributes.finishes_at ? Math.max(0, Date.parse(tm.attributes.finishes_at) - Date.now()) : null;
      const dur = (tm?.attributes.duration || "0:0:0").split(":").map(Number), durMs = ((dur[0] * 60 + dur[1]) * 60 + (dur[2] || 0)) * 1000;
      return `<div class="row tmr ${on ? "on" : ""}" style="--tc:${$esc(col)}"><div class="rr"><button class="rico" data-more="${$esc(t.timer || t.entity)}">${icon(t.icon || "mdi:heat-wave")}</button>
          <button class="rtx" data-more="${$esc(t.timer || t.entity)}"><b>${$esc(t.name || this._name(t.entity, r))}</b><small>${active ? `<span data-cd="${$esc(t.timer)}">${this._cd(left)}</span> left` : on ? "On · no timer running" : `Off · ${$esc(t.off_text || `starts a ${this._durTxt(durMs)} timer`)}`}</small></button>
          <button class="sw ${on ? "on" : ""}" data-tmr="${$esc(t.timer)}|${active ? "cancel" : on ? "off" : "start"}|${$esc(t.entity)}" aria-label="Toggle"><i></i></button></div>
        ${active && durMs ? `<div class="tbar"><i data-cdbar="${$esc(t.timer)}" data-dur="${durMs}" style="width:${Math.min(100, (left / durMs) * 100)}%"></i></div>` : ""}</div>`;
    }).join("");
    return rows ? `<div class="grp"><div class="gh"><h4>${$esc(r.timers_title || "Timers")}</h4></div><div class="card">${rows}</div></div>` : "";
  }
  _cd(ms) { if (ms == null) return "–"; const t = Math.round(ms / 1000), hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60; return `${hh ? `${hh}:${String(mm).padStart(2, "0")}` : mm}:${String(ss).padStart(2, "0")}`; }
  _durTxt(ms) { const m = Math.round(ms / 60000); return m >= 60 ? `${+(m / 60).toFixed(1)}-hour` : `${m}-minute`; }
  // live countdown while a sheet with a running timer is open (text only, no re-render)
  _tick() {
    const sb = this.shadowRoot?.getElementById("sb");
    const els = sb ? sb.querySelectorAll("[data-cd],[data-cdbar]") : [];
    if (!els.length) { clearInterval(this._cdT); this._cdT = null; return; }
    els.forEach((el) => {
      const id = el.dataset.cd || el.dataset.cdbar, fin = Date.parse(this._hass.states[id]?.attributes.finishes_at || ""); if (!fin) return;
      const left = Math.max(0, fin - Date.now());
      if (el.dataset.cd) el.textContent = this._cd(left); else el.style.width = `${Math.min(100, (left / +el.dataset.dur) * 100)}%`;
    });
  }
  /* ---------- person location sheet (map + details) ---------- */
  _pmOpen(i) {
    const p = (this._config.people || [])[i]; if (!p) return;
    this._pmI = i; this._pmCard = null;
    const host = this.shadowRoot.getElementById("pm");
    host.innerHTML = `<div class="scrim" data-pmclose="1"></div><section class="sheet anim pmap" role="dialog"><div class="grab-zone"><div class="grab"></div><header class="sh" id="pmh"></header></div>
      <div class="sb"><div class="mapbox" id="pmm"></div><div class="pminfo" id="pmi"></div></div></section>`;
    wpmSwipe(host.querySelector(".sheet"), () => this._pmClose());
    this._pmUpdate(); this._pmMap();
  }
  _pmClose() { this._pmI = null; this._pmCard = null; const host = this.shadowRoot.getElementById("pm"); if (host) host.innerHTML = ""; }
  async _pmMap() {
    const i = this._pmI, box = this.shadowRoot.getElementById("pmm"); if (i == null || !box) return;
    const c = this._config, p = c.people[i]; this._pmDark = this.hasAttribute("dark");
    try {
      const helpers = await window.loadCardHelpers(); if (this._pmI !== i) return;
      const card = helpers.createCardElement({ type: "map", entities: [{ entity: p.entity }, { entity: c.home_zone || "zone.home" }], default_zoom: p.zoom || c.map_zoom || 14, hours_to_show: p.hours_to_show ?? c.map_hours ?? 0, theme_mode: this._pmDark ? "dark" : "light", aspect_ratio: "78%" });
      card.hass = this._hass; this._pmCard = card; box.innerHTML = ""; box.appendChild(card);
    } catch (e) { box.innerHTML = `<p class="none">Map unavailable</p>`; }
  }
  _pmUpdate() {
    const i = this._pmI, h = this._hass, c = this._config; if (i == null) return;
    const r = this.shadowRoot, p = c.people[i], s = h.states[p.entity]; if (!s) return;
    if (this._pmCard) { this._pmCard.hass = h; if (this._pmDark !== this.hasAttribute("dark")) this._pmMap(); }
    const a = s.attributes, home = s.state === "home", where = this._where(s), pic = a.entity_picture;
    const z = h.states[c.home_zone || "zone.home"]?.attributes || {};
    let dist = null;
    if (a.latitude != null && z.latitude != null) {
      const R = 6371, rad = (d) => (d * Math.PI) / 180, dLa = rad(a.latitude - z.latitude), dLo = rad(a.longitude - z.longitude);
      const q = Math.sin(dLa / 2) ** 2 + Math.cos(rad(z.latitude)) * Math.cos(rad(a.latitude)) * Math.sin(dLo / 2) ** 2;
      dist = 2 * R * Math.asin(Math.sqrt(q));
    }
    const since = new Date(s.last_changed);
    const sinceTxt = `${since.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}${since.toDateString() === new Date().toDateString() ? "" : ` · ${since.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}`}`;
    const src = a.source ? h.states[a.source] : null;
    const row = (ic, label, val, cls = "") => `<div class="pmr ${cls}">${icon(ic)}<div><small>${label}</small><b>${val}</b></div></div>`;
    const head = `<span class="av lg ${home ? "home" : "away"}">${pic ? `<img src="${$esc(pic)}" alt="">` : icon("mdi:account")}<i></i></span>
      <div class="sht"><h3>${$esc(p.name || a.friendly_name)}</h3><p class="${home ? "okc" : "warnc"}">${$esc(where)} <span>· for ${ago(s.last_changed)}</span></p></div>
      <button class="x" data-pmclose="1" aria-label="Close">${icon("mdi:close")}</button>`;
    const info = row(home ? "mdi:home-outline" : "mdi:map-marker-outline", "Location", $esc(where), home ? "ok" : "warn")
      + row("mdi:clock-outline", home ? "Home since" : s.state === "not_home" ? "Away since" : "Arrived", sinceTxt)
      + (dist != null ? row("mdi:map-marker-distance", "From home", home ? "At home" : dist < 1 ? `${Math.round(dist * 1000)} m` : `${dist.toFixed(dist < 10 ? 1 : 0)} km`) : "")
      + (a.gps_accuracy != null ? row("mdi:crosshairs-gps", "GPS accuracy", `± ${Math.round(a.gps_accuracy)} m`) : "")
      + (src ? row("mdi:cellphone", "Tracked by", `${$esc(src.attributes.friendly_name || a.source)}<em>updated ${ago(src.last_updated)} ago</em>`) : "");
    const hh = r.getElementById("pmh"), ii = r.getElementById("pmi");
    if (hh && hh._h !== head) { hh._h = head; hh.innerHTML = head; }
    if (ii && ii._h !== info) { ii._h = info; ii.innerHTML = info; }
  }
  /* ---------- actions ---------- */
  _click(e) {
    const t = (sel) => e.target.closest(sel);
    let el;
    if ((el = t("[data-pmclose]"))) { this._pmClose(); return; }
    if ((el = t("[data-close]"))) { this._closeSheet(); return; }
    if ((el = t("[data-person]"))) { this._pmOpen(+el.dataset.person); return; }
    if ((el = t("[data-room]"))) { this._open = +el.dataset.room; this._anim = true; this._sig = null; this._renderSheet(); return; }
    if ((el = t("[data-toggle]"))) {
      const id = el.dataset.toggle, on = this._hass.states[id]?.state === "on";
      el.classList.toggle("on", !on);   // instant feedback; the next state update re-renders
      this._call("homeassistant", on ? "turn_off" : "turn_on", { entity_id: id }); return;
    }
    if ((el = t("[data-all]"))) {
      const r = this._model()[this._open], s = r && this._roomState(r); if (!s) return;
      const ids = el.dataset.all === "off" ? s.lights.filter((id) => this._hass.states[id].state === "on") : s.lights.filter((id) => !wpmBad(this._hass.states[id]));
      if (ids.length) this._call("light", el.dataset.all === "off" ? "turn_off" : "turn_on", { entity_id: ids }); return;
    }
    if ((el = t("[data-ac]"))) {
      const r = this._model()[+el.dataset.ac], s = this._roomState(r);
      el.classList.toggle("on", !s.acOn);
      this._call("climate", s.acOn ? "turn_off" : "turn_on", { entity_id: r.climate }); return;
    }
    if ((el = t("[data-cover]"))) {
      const [id, act] = el.dataset.cover.split("|");
      if (this._arm && this._arm.id === id && this._arm.until > Date.now()) {
        this._arm = null; this._call("cover", act === "open" ? "open_cover" : "close_cover", { entity_id: id });
      } else { this._arm = { id, until: Date.now() + 4000 }; clearTimeout(this._armT); this._armT = setTimeout(() => { this._arm = null; this._sig = null; this._render(); }, 4100); }
      this._sig = null; this._render(); return;
    }
    if ((el = t("[data-mp]"))) {
      const [id, svc] = el.dataset.mp.split("|"), a = this._hass.states[id]?.attributes || {};
      this._call("media_player", svc, svc === "volume_mute" ? { entity_id: id, is_volume_muted: !a.is_volume_muted } : { entity_id: id }); return;
    }
    if ((el = t("[data-rc]"))) { const [id, cmd] = el.dataset.rc.split("|"); if (id) this._call("remote", "send_command", { entity_id: id, command: cmd }); return; }
    if ((el = t("[data-src]"))) { const [id, src] = el.dataset.src.split("|"); this._call("media_player", "select_source", { entity_id: id, source: src }); return; }
    if ((el = t("[data-remote]"))) { this._remote = this._remote === el.dataset.remote ? null : el.dataset.remote; this._renderSheet(); return; }
    if ((el = t("[data-lv]"))) {
      const [id, v] = el.dataset.lv.split("|");
      (this._pendV ||= {})[id] = { v: +v, until: Date.now() + 5000 }; this._renderSheet();
      this._call(id.split(".")[0], id.startsWith("select.") ? "select_option" : "set_value", id.startsWith("select.") ? { entity_id: id, option: v } : { entity_id: id, value: +v }); return;
    }
    if ((el = t("[data-sel]"))) {
      const [id, o] = el.dataset.sel.split("|");
      (this._pendV ||= {})[id] = { v: o, until: Date.now() + 5000 }; this._renderSheet();
      this._call("select", "select_option", { entity_id: id, option: o }); return;
    }
    if ((el = t("[data-tmr]"))) {
      const [id, act, sw] = el.dataset.tmr.split("|");
      el.classList.toggle("on", act === "start");
      if (act === "off") this._call("homeassistant", "turn_off", { entity_id: sw }); else this._call("timer", act, { entity_id: id }); return;
    }
    if ((el = t("[data-tg]"))) { this._stepTarget(this._model()[+el.dataset.roomI], +el.dataset.tg); return; }
    if ((el = t("[data-more]"))) { this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: el.dataset.more }, bubbles: true, composed: true })); return; }
    if ((el = t("[data-go]"))) {
      const p = el.dataset.go, base = this._config.base || location.pathname.split("/").slice(0, 2).join("/");
      this._open = null; this._renderSheet();
      navigate(p.startsWith("/") ? p : `${base}/${p}`); return;
    }
  }
  _stepTarget(r, dir) {
    const h = this._hass, ent = r.target_entity || r.climate, s = h.states[ent]; if (!s) return;
    const a = s.attributes, isNum = ent.startsWith("input_number.");
    const step = isNum ? a.step || 0.5 : a.target_temp_step || 0.5, min = isNum ? a.min ?? 16 : a.min_temp ?? 16, max = isNum ? a.max ?? 30 : a.max_temp ?? 30;
    this._pendT ||= {};
    const p = this._pendT[ent], cur = p?.until > Date.now() ? p.v : isNum ? num(s.state) : num(a.temperature);
    if (cur == null) return;
    const v = Math.min(max, Math.max(min, Math.round((cur + dir * step) / step) * step));
    this._pendT[ent] = { v, until: Date.now() + 6000 };
    this._sig = null; this._renderSheet();
    clearTimeout(this._tgTimer);
    this._tgTimer = setTimeout(() => {   // one service call after the taps stop (one beep from the unit)
      if (isNum) this._call("input_number", "set_value", { entity_id: ent, value: v });
      else this._call("climate", "set_temperature", { entity_id: ent, temperature: v });
    }, 900);
  }
  _input(e) {
    const el = e.target.closest("[data-bri]"); if (!el) return;
    el.style.setProperty("--v", `${el.value}%`);
    const sm = el.closest(".row")?.querySelector(".rtx small"); if (sm) sm.textContent = `${el.value}%`;
  }
  _change(e) {
    const el = e.target.closest("[data-bri]"); if (!el) return;
    this._call("light", "turn_on", { entity_id: el.dataset.bri, brightness_pct: +el.value });
  }
}
const WPM_HOME_CSS = `
  :host { display:block; -webkit-tap-highlight-color: transparent; } * { box-sizing: border-box; }
  button { font: inherit; color: inherit; }
  .home { display:flex; flex-direction:column; gap: 14px; }
  .m-heat { --mc: var(--wp-heat); } .m-cool { --mc: var(--wp-cool); } .m-dry { --mc: var(--wp-dry); } .m-fan { --mc: var(--wp-fan); } .m-auto { --mc: var(--wp-auto); } .m-off { --mc: var(--wp-faint); }
  /* tiles */
  .tiles { display:grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .tile { all: unset; box-sizing: border-box; cursor: pointer; position: relative; overflow: hidden; display:flex; flex-direction:column; gap: 10px; min-width: 0; min-height: 150px; padding: 14px 14px 13px;
    background: var(--wp-card); border: 1px solid var(--wp-border); border-radius: var(--wp-radius); box-shadow: var(--wp-shadow); transition: transform .12s; }
  .tile::before { content:""; position:absolute; right: -40%; top: -45%; width: 95%; aspect-ratio: 1; background: radial-gradient(closest-side, color-mix(in srgb, var(--tc) 22%, transparent), transparent); pointer-events: none; }
  .tile:active { transform: scale(.97); }
  .tth { display:flex; justify-content:space-between; align-items:flex-start; }
  .tic { width: 42px; height: 42px; border-radius: 13px; display:grid; place-items:center; color: var(--tc); background: color-mix(in srgb, var(--tc) 16%, transparent); --mdc-icon-size: 23px; --lu-stroke: 2; }
  .chev { color: var(--wp-faint); --mdc-icon-size: 22px; }
  .ttx { display:flex; flex-direction:column; min-width: 0; margin-top: auto; }
  .ttx h3 { margin: 0; font-size: 14px; font-weight: 700; color: var(--wp-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .big { display:flex; align-items:center; gap: 4px; font-size: 27px; font-weight: 800; line-height: 1.15; letter-spacing: -.02em; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .big i { font-style: normal; font-size: 16px; font-weight: 700; color: var(--wp-muted); margin-left: 1px; align-self: flex-end; margin-bottom: 4px; }
  .big .bi { --mdc-icon-size: 22px; color: var(--tc); margin-right: 2px; }
  .t-security .big { font-size: 21px; white-space: normal; line-height: 1.15; min-height: 31px; } .big .warn { color: #f59e0b; }
  .ttx small { font-size: 12.5px; color: var(--wp-muted); line-height: 1.3; margin-top: 2px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  .ttx small span { white-space: nowrap; } .ttx small .g { color: #22c55e; font-weight: 700; } .ttx small .p { color: #a78bfa; font-weight: 700; } .ttx small .c { color: #22d3ee; font-weight: 700; } .ttx small .hot { color: #ef4444; font-weight: 700; } .ttx small .mc { color: var(--tc); font-weight: 700; }
  .dots { position:absolute; top: 18px; right: 40px; display:flex; gap: 4px; } .dots i { width: 8px; height: 8px; border-radius: 50%; background: var(--mc); } .dots i.m-off { background: var(--wp-track); }
  .soc { height: 6px; border-radius: 99px; background: var(--wp-track); overflow: hidden; margin-top: -2px; } .soc i { display:block; height: 100%; border-radius: 99px; }
  .soc.chg i { background-image: linear-gradient(90deg, transparent 0 40%, rgba(255,255,255,.5) 50%, transparent 60% 100%) !important; background-size: 200% 100%; background-color: #22d3ee !important; animation: wpmsoc 1.6s linear infinite; }
  @keyframes wpmsoc { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  /* people */
  .people { display:grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .person { all: unset; box-sizing: border-box; cursor: pointer; position: relative; min-width: 0; display:flex; align-items:center; gap: 11px; padding: 12px; background: var(--wp-card); border: 1px solid var(--wp-border); border-radius: var(--wp-radius); box-shadow: var(--wp-shadow); }
  .person:active { transform: scale(.97); }
  .av { position: relative; width: 46px; height: 46px; flex: none; border-radius: 50%; background: var(--wp-card-2); display:grid; place-items:center; --mdc-icon-size: 26px; color: var(--wp-muted); }
  .av img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; } .av i { position:absolute; right: -1px; bottom: -1px; width: 15px; height: 15px; border-radius: 50%; border: 3px solid var(--wp-card); background: var(--wp-faint); }
  .home .av i, .av.home i { background: var(--wp-ok); } .away .av i, .av.away i { background: var(--wp-warn); }
  .av.lg { width: 50px; height: 50px; }
  .pi { flex: 1; min-width: 0; display:flex; flex-direction:column; } .pi b { font-size: 16.5px; } .pi > span { font-size: 13.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 14px; }
  .home .pi > span { color: var(--wp-ok); } .away .pi > span { color: var(--wp-warn); } .pi small { font-size: 12px; color: var(--wp-muted); }
  .pin { position:absolute; top: 10px; right: 10px; color: var(--wp-faint); --mdc-icon-size: 17px; }
  /* rooms */
  .rooms { display:flex; flex-direction:column; gap: 8px; }
  .rh { display:flex; align-items:baseline; justify-content:space-between; padding: 4px 4px 0; } .rh h2 { margin: 0; font-size: 21px; font-weight: 800; letter-spacing: -.01em; } .rh span { font-size: 13.5px; font-weight: 600; color: var(--wp-muted); }
  .rlist { background: var(--wp-card); border: 1px solid var(--wp-border); border-radius: var(--wp-radius); box-shadow: var(--wp-shadow); overflow: hidden; }
  .room { all: unset; box-sizing: border-box; cursor: pointer; width: 100%; display:flex; align-items:center; gap: 12px; padding: 10px 10px 10px 12px; position: relative; }
  .room + .room::before { content:""; position:absolute; left: 66px; right: 0; top: 0; border-top: 1px solid var(--wp-border); }
  .room:active { background: var(--wp-card-hi); }
  .ri { position: relative; flex: none; width: 42px; height: 42px; border-radius: 13px; display:grid; place-items:center; background: var(--wp-card-2); color: var(--wp-muted); --mdc-icon-size: 23px; transition: background .3s, color .3s, box-shadow .3s; }
  .room.lit .ri, .ri.lit { color: #f59e0b; background: color-mix(in srgb, #fbbf24 20%, transparent); box-shadow: 0 0 16px rgba(251,191,36,.28); }
  :host([dark]) .room.lit .ri, :host([dark]) .ri.lit { color: #fbbf24; }
  .ri em { position:absolute; top: -5px; right: -5px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #fbbf24; color: #1f1300; font-style: normal; font-size: 11px; font-weight: 800; display:grid; place-items:center; border: 2px solid var(--wp-card); }
  .ri.big { width: 46px; height: 46px; --mdc-icon-size: 25px; }
  .rt { flex: 1; min-width: 0; display:flex; flex-direction:column; gap: 1px; } .rt b { font-size: 16.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rt small { display:flex; align-items:center; gap: 4px; font-size: 13px; color: var(--wp-muted); white-space: nowrap; overflow: hidden; }
  .rt small .on { color: #d97706; font-weight: 700; } :host([dark]) .rt small .on { color: #fbbf24; }
  .lb { --mdc-icon-size: 14px; flex: none; } .room.lit .lb { color: #f59e0b; }
  .acp { display:inline-flex; align-items:center; gap: 3px; margin-left: 6px; padding: 1px 7px 1px 5px; border-radius: 999px; font-size: 11.5px; font-weight: 700; color: var(--mc); background: color-mix(in srgb, var(--mc) 14%, transparent); --mdc-icon-size: 12px; }
  .rtemp { flex: none; display:flex; align-items:center; gap: 1px; font-size: 17px; font-weight: 750; font-variant-numeric: tabular-nums; min-width: 58px; justify-content: flex-end; }
  .rtemp .ti { --mdc-icon-size: 16px; color: var(--wp-faint); } .rtemp.cold .ti { color: var(--wp-cool); } .rtemp.hot .ti { color: var(--wp-heat); } .rtemp.ok .ti { color: var(--wp-ok); }
  .room .chev { --mdc-icon-size: 20px; margin-left: -4px; }
  /* sheets */
  .scrim { position: fixed; inset: 0; z-index: 40; background: rgba(3,8,20,.5); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); animation: wpmf .2s; touch-action: none; }
  @keyframes wpmf { from { opacity: 0; } } @keyframes wpmup { from { transform: translateY(45%); opacity: .2; } }
  .sheet { position: fixed; z-index: 41; left: 0; right: 0; bottom: 0; max-height: 88vh; max-height: 88dvh; display:flex; flex-direction:column; background: var(--wp-card); border: 1px solid var(--wp-border); border-bottom: 0;
    border-radius: 28px 28px 0 0; box-shadow: 0 -20px 60px rgba(0,0,0,.4); padding-bottom: env(safe-area-inset-bottom, 0px); color: var(--wp-text); }
  :host([dark]) .sheet { background: #0f1a33; } .sheet.anim { animation: wpmup .3s cubic-bezier(.2,.9,.3,1); }
  .grab-zone { flex: none; touch-action: none; } .grab { width: 40px; height: 5px; border-radius: 3px; background: var(--wp-faint); opacity: .55; margin: 8px auto 2px; }
  .sh { display:flex; align-items:center; gap: 12px; padding: 6px 14px 12px 16px; border-bottom: 1px solid var(--wp-border); }
  .sht { flex: 1; min-width: 0; } .sht h3 { margin: 0; font-size: 21px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sht p { margin: 3px 0 0; display:flex; flex-wrap: wrap; gap: 4px 12px; font-size: 13.5px; font-weight: 600; color: var(--wp-muted); } .sht p span { display:inline-flex; align-items:center; gap: 3px; --mdc-icon-size: 15px; }
  .sht p.okc { color: var(--wp-ok); } .sht p.warnc { color: var(--wp-warn); } .sht p > span { color: var(--wp-muted); font-weight: 500; }
  .x { all: unset; cursor: pointer; flex: none; width: 38px; height: 38px; border-radius: 50%; display:grid; place-items:center; background: var(--wp-card-2); border: 1px solid var(--wp-border); --mdc-icon-size: 21px; }
  .sb { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 4px 14px 18px; }
  .grp { margin-top: 12px; } .gh { display:flex; justify-content:space-between; align-items:center; margin: 0 4px 6px; min-height: 30px; }
  .gh h4 { margin: 0; font-size: 12.5px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; color: var(--wp-muted); }
  .mini { all: unset; cursor: pointer; display:inline-flex; align-items:center; gap: 5px; padding: 6px 11px; border-radius: 10px; font-size: 13px; font-weight: 700; background: var(--wp-card-2); border: 1px solid var(--wp-border); --mdc-icon-size: 15px; }
  .card { background: var(--wp-card-2); border: 1px solid var(--wp-border); border-radius: 18px; overflow: hidden; }
  :host(:not([dark])) .card { background: #f6f8fc; }
  .row { all: unset; box-sizing: border-box; display:block; width: 100%; padding: 9px 10px 9px 10px; position: relative; }
  .row + .row::before, .ac + .row::before { content:""; position:absolute; left: 58px; right: 0; top: 0; border-top: 1px solid var(--wp-border); }
  button.row { cursor: pointer; } button.row:active { background: var(--wp-card-hi); }
  .rr { display:flex; align-items:center; gap: 10px; min-height: 40px; }
  .rico { all: unset; cursor: pointer; flex: none; width: 38px; height: 38px; border-radius: 12px; display:grid; place-items:center; background: var(--wp-card); color: var(--wp-muted); --mdc-icon-size: 21px; }
  :host(:not([dark])) .rico { background: #fff; border: 1px solid var(--wp-border); }
  .row.on .rico { color: #f59e0b; background: color-mix(in srgb, #fbbf24 20%, transparent); border-color: transparent; } :host([dark]) .row.on .rico { color: #fbbf24; }
  .row.unav { opacity: .5; }
  .rtx { all: unset; cursor: pointer; flex: 1; min-width: 0; display:flex; flex-direction:column; } .rtx b { font-size: 15.5px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .rtx small { font-size: 12.5px; color: var(--wp-muted); }
  .sw { all: unset; cursor: pointer; flex: none; position: relative; width: 51px; height: 31px; border-radius: 999px; background: var(--sw-off, var(--wp-track)); transition: background .2s; }
  :host(:not([dark])) { --sw-off: #dfe5ef; }
  .sw i { position:absolute; top: 2px; left: 2px; width: 27px; height: 27px; border-radius: 50%; background: #fff; box-shadow: 0 2px 5px rgba(0,0,0,.3); transition: transform .2s; }
  .sw.on { background: #34c759; } .sw.on i { transform: translateX(20px); } .row.lt .sw.on { background: #f5a524; } .ac .sw.on { background: var(--mc); }
  .sw[disabled] { opacity: .4; }
  .bri { -webkit-appearance: none; appearance: none; display:block; width: calc(100% - 48px); margin: 6px 0 4px 48px; height: 30px; border-radius: 10px; outline: none; background: linear-gradient(90deg, #fbbf24 0 var(--v), var(--wp-track) var(--v) 100%); }
  :host(:not([dark])) .bri { background: linear-gradient(90deg, #fbbf24 0 var(--v), #e3e8f1 var(--v) 100%); }
  .bri::-webkit-slider-thumb { -webkit-appearance: none; width: 30px; height: 30px; border-radius: 10px; background: #fff; box-shadow: 0 1px 5px rgba(0,0,0,.35); }
  .bri::-moz-range-thumb { width: 30px; height: 30px; border: 0; border-radius: 10px; background: #fff; box-shadow: 0 1px 5px rgba(0,0,0,.35); }
  .ac { padding: 9px 10px 12px; }
  .rico.mc { color: var(--mc); background: color-mix(in srgb, var(--mc) 16%, transparent); cursor: default; } .m-off .rico.mc { color: var(--wp-muted); }
  .ac .rtx b { color: var(--mc); } .ac.m-off .rtx b { color: var(--wp-text); }
  .tset { display:flex; align-items:center; justify-content:space-between; gap: 10px; margin: 10px 0 0 48px; padding: 4px; border-radius: 14px; background: var(--wp-card); border: 1px solid var(--wp-border); }
  .tset.dis { opacity: .5; }
  .tset button { all: unset; cursor: pointer; width: 46px; height: 40px; border-radius: 11px; display:grid; place-items:center; background: var(--wp-card-2); --mdc-icon-size: 22px; } .tset button:active { background: var(--wp-card-hi); }
  .tset b { font-size: 24px; font-weight: 800; font-variant-numeric: tabular-nums; } .tset b i { font-style: normal; font-size: 13px; color: var(--wp-muted); margin-left: 2px; }
  .row.st .rtx b { font-weight: 600; } .sv { flex: none; font-size: 13.5px; font-weight: 700; color: var(--wp-muted); }
  .row.st.ok .sv { color: var(--wp-ok); } .row.st.warn .sv { color: var(--wp-warn); } .row.st.bad .sv { color: var(--wp-bad); } .row.st.hot .sv { color: var(--wp-accent); }
  .row.st.warn .rico { color: var(--wp-warn); } .row.st.bad .rico { color: var(--wp-bad); } .row.st.hot .rico { color: var(--wp-accent); }
  .none { margin: 18px 6px; color: var(--wp-muted); font-size: 15px; }
  /* person sheet */
  .pmap .sb { display:flex; flex-direction:column; gap: 12px; padding-top: 14px; }
  .mapbox { position: relative; border-radius: 20px; overflow: hidden; border: 1px solid var(--wp-border); background: var(--wp-card-2); min-height: 220px; }
  .mapbox > * { display:block; --ha-card-border-radius: 0; --ha-card-border-width: 0; --ha-card-box-shadow: none; }
  .pminfo { display:grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .pmr { display:flex; align-items:flex-start; gap: 10px; padding: 11px 12px; border-radius: 16px; background: var(--wp-card-2); border: 1px solid var(--wp-border); min-width: 0; }
  .pmr:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .pmr > ha-icon { --mdc-icon-size: 20px; color: var(--wp-accent); flex: none; margin-top: 1px; } .pmr.ok > ha-icon { color: var(--wp-ok); } .pmr.warn > ha-icon { color: var(--wp-warn); }
  .pmr div { min-width: 0; display:flex; flex-direction:column; } .pmr small { color: var(--wp-muted); font-size: 12px; font-weight: 600; }
  .pmr b { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; } .pmr em { display:block; font-style: normal; font-size: 12px; font-weight: 500; color: var(--wp-muted); margin-top: 1px; }
  /* TV */
  .tv { padding: 10px 10px 12px; }
  .tvh { display:flex; align-items:center; gap: 10px; } .tvh img { width: 64px; height: 40px; object-fit: cover; border-radius: 8px; flex: none; }
  .tvt { min-width: 0; display:flex; flex-direction:column; } .tvt small { font-size: 12px; color: var(--wp-muted); font-weight: 700; } .tvt b { font-size: 15.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .tvt span { font-size: 12.5px; color: var(--wp-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tvb { display:grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-top: 10px; }
  .mb, .pad, .app, .rtog { all: unset; box-sizing: border-box; cursor: pointer; }
  .mb { height: 42px; border-radius: 12px; display:grid; place-items:center; background: var(--wp-card); border: 1px solid var(--wp-border); --mdc-icon-size: 22px; } .mb.pri { background: var(--wp-accent); color: #fff; border-color: transparent; }
  .mb:active, .pad:active { transform: scale(.94); }
  .rtog { width: 100%; display:flex; align-items:center; justify-content:center; gap: 6px; margin-top: 8px; padding: 9px; border-radius: 12px; font-size: 14px; font-weight: 700; color: var(--wp-muted); --mdc-icon-size: 18px; } .rtog.on { color: var(--wp-text); }
  .rm { display:flex; flex-direction:column; align-items:center; gap: 10px; margin-top: 4px; }
  .dpad { display:grid; grid-template-columns: repeat(3, 62px); grid-template-rows: repeat(3, 62px); gap: 6px; }
  .pad { display:grid; place-items:center; border-radius: 16px; background: var(--wp-card); border: 1px solid var(--wp-border); --mdc-icon-size: 28px; font-weight: 800; font-size: 17px; }
  .dpad .u { grid-column: 2; grid-row: 1; } .dpad .l { grid-column: 1; grid-row: 2; } .dpad .ok { grid-column: 2; grid-row: 2; border-radius: 50%; background: var(--wp-accent); color: #fff; border-color: transparent; } .dpad .r { grid-column: 3; grid-row: 2; } .dpad .d { grid-column: 2; grid-row: 3; }
  .rrow { display:grid; grid-template-columns: repeat(3, 62px); gap: 6px; } .rrow .pad { height: 46px; --mdc-icon-size: 24px; }
  .apps { display:flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 10px -10px 0; padding: 0 10px; } .apps::-webkit-scrollbar { display: none; }
  .app { flex: none; padding: 8px 12px; border-radius: 999px; font-size: 13px; font-weight: 700; background: var(--wp-card); border: 1px solid var(--wp-border); } .app.on { border-color: var(--wp-accent); color: var(--wp-accent); }
  /* electric blankets */
  .bk { padding: 10px 10px 12px; position: relative; } .bk + .bk { border-top: 1px solid var(--wp-border); }
  .bk.on .bki { color: #f97316; background: color-mix(in srgb, #f97316 18%, transparent); border-color: transparent; } .bk .sw.on { background: #f97316; } .bk.unav { opacity: .5; }
  .bl { display:flex; align-items:center; gap: 8px; margin: 9px 0 0 48px; } .bl > span { flex: none; width: 40px; font-size: 12.5px; font-weight: 700; color: var(--wp-muted); }
  .lv { flex: 1; display:grid; grid-template-columns: 1.4fr repeat(6, 1fr); gap: 4px; }
  .lv button, .tm button { all: unset; box-sizing: border-box; cursor: pointer; text-align: center; padding: 8px 0; border-radius: 10px; font-size: 13.5px; font-weight: 800; background: var(--wp-card); border: 1px solid var(--wp-border); color: var(--wp-muted); font-variant-numeric: tabular-nums; }
  .lv button.on { color: #fff; border-color: transparent; background: color-mix(in srgb, #ef4444 calc(var(--lv) * 100%), #f59e0b); box-shadow: 0 2px 10px rgba(249,115,22,.35); }
  .lv button:first-child.on { background: var(--wp-faint); box-shadow: none; }
  .tm { flex: 1; min-width: 0; display:flex; gap: 4px; overflow-x: auto; scrollbar-width: none; } .tm::-webkit-scrollbar { display: none; }
  .tm button { flex: none; padding: 8px 10px; } .tm button.on { color: #fff; background: var(--wp-accent); border-color: transparent; }
  /* timer-driven switch (heated towel rack) */
  :host .row.tmr .rico { color: var(--tc); } :host .row.tmr.on .rico { color: var(--tc); background: color-mix(in srgb, var(--tc) 18%, transparent); border-color: transparent; }
  .row.tmr .sw.on { background: var(--tc); } .row.tmr.on .rtx small { color: var(--tc); font-weight: 700; font-variant-numeric: tabular-nums; }
  .tbar { height: 5px; margin: 8px 0 2px 48px; border-radius: 99px; background: var(--wp-track); overflow: hidden; } .tbar i { display:block; height: 100%; border-radius: 99px; background: var(--tc); transition: width 1s linear; }
  /* garage door */
  .garage { display:flex; align-items:center; gap: 12px; padding: 10px 10px 10px 12px; background: var(--wp-card); border: 1px solid var(--wp-border); border-radius: var(--wp-radius); box-shadow: var(--wp-shadow); }
  .gi, .gt { all: unset; cursor: pointer; } .gi { flex: none; width: 42px; height: 42px; border-radius: 13px; display:grid; place-items:center; --mdc-icon-size: 24px; color: #22c55e; background: color-mix(in srgb, #22c55e 15%, transparent); }
  .garage.open .gi { color: #f59e0b; background: color-mix(in srgb, #f59e0b 18%, transparent); } .garage.mv .gi { color: var(--wp-accent); background: color-mix(in srgb, var(--wp-accent) 16%, transparent); }
  .gt { flex: 1; min-width: 0; display:flex; flex-direction:column; } .gt b { font-size: 16.5px; } .gt small { font-size: 13px; color: var(--wp-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .garage.open .gt small { color: #f59e0b; font-weight: 700; } .gt .bad, .rtx .bad { color: var(--wp-bad); font-weight: 700; }
  .gbtn { all: unset; box-sizing: border-box; cursor: pointer; flex: none; display:inline-flex; align-items:center; justify-content:center; gap: 6px; min-width: 96px; height: 42px; padding: 0 14px; border-radius: 13px; font-size: 14.5px; font-weight: 800; --mdc-icon-size: 18px;
    background: var(--wp-card-2); border: 1px solid var(--wp-border); color: var(--wp-text); transition: background .2s, color .2s; }
  .gbtn.arm { color: #fff; border-color: transparent; background: #f59e0b; box-shadow: 0 0 16px rgba(245,158,11,.45); }
  .gbtn.close.arm { background: var(--wp-accent); box-shadow: 0 0 16px rgba(59,130,246,.45); }
  .gbtn.busy { color: var(--wp-muted); cursor: default; } .gbtn .spin { animation: wpmspin 1s linear infinite; } @keyframes wpmspin { to { transform: rotate(360deg); } }
  .row.cv.on .rico { color: #f59e0b; } .row.cv .gbtn { min-width: 86px; height: 38px; }
`;
customElements.define("wpm-home", WpmHome);
