/* =====================================================================
 * wp-room-panel: one-room control screen for small square wall panels
 * (Sonoff NSPanel Pro, 480×480). Same look as the wall panel's climate cards.
 *
 * type: custom:wp-room-panel
 * name: Lisa's Study
 * icon: mdi:desk
 * theme_entity: input_select.lisa_s_study_panel_theme   # Sun / Auto / Light / Dark (tap the clock to flip)
 * image: /local/wall-panel/img/room-lisas-study.jpg      # optional, fades into the AC card
 * climate:
 *   entity: climate.lisa_s_study_ac_climate
 *   target_entity: input_number.lisa_s_study_ac_target  # the offset automation turns this into the setpoint
 *   temperature: sensor.lisa_s_study_ac_sensor_temperature
 *   humidity: sensor.lisa_s_study_ac_sensor_humidity
 * light: light.lisa_s_study_ceiling_light                 # dimmer, shown only while the light is on
 *
 * Deliberately left out (by request): timer, schedules, left/right air direction, presets and Auto mode.
 * Plain CSS only (no color-mix / :has / aspect-ratio) so older Android WebViews render it.
 * ===================================================================== */
class WpRoomPanel extends HTMLElement {
  setConfig(config) {
    if (!config.climate?.entity && !config.light) throw new Error("wp-room-panel: set climate.entity and/or light");
    this._config = { name: "Room", icon: "mdi:air-conditioner", ...config };
    this._pending = {};      // { hvac?, temperature?, until } for the AC
    this._lightPend = null;  // { on, pct, until }
    this._sheet = null;      // 'fan' | 'vane'
    this._html = "";
    if (this.shadowRoot) this._render(true);
  }
  getCardSize() { return 8; }
  connectedCallback() { this._tick = setInterval(() => this._render(), 20000); }
  disconnectedCallback() { clearInterval(this._tick); clearTimeout(this._send); }
  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.toggleAttribute("dark", wpIsDark(hass, this._config));
    const sig = this._signature();
    if (first || sig !== this._sig) { this._sig = sig; this._render(first); }
  }
  _signature() {
    const c = this._config, cl = c.climate || {};
    const ids = [cl.entity, cl.target_entity, cl.temperature, cl.humidity, c.light, c.theme_entity, "sun.sun"];
    return ids.filter(Boolean).map((id) => { const s = this._hass.states[id]; return s ? s.last_updated + s.state : "x"; }).join("|")
      + JSON.stringify([this._pending, this._lightPend]);
  }

  /* ---------- model ---------- */
  _ac() {
    const cl = this._config.climate; if (!cl?.entity) return null;
    const h = this._hass, st = h.states[cl.entity], a = st?.attributes || {};
    const p = this._pending, live = p.until > Date.now();
    const unavailable = !st || ["unavailable", "unknown"].includes(st.state);
    const mode = live && p.hvac ? p.hvac : st ? st.state : "unavailable";
    if (st && !["off", "unavailable", "unknown"].includes(st.state)) this._lastMode = st.state;
    const tg = cl.target_entity ? h.states[cl.target_entity] : null, ta = tg?.attributes || {};
    const r = {
      st, a, unavailable, mode, on: !unavailable && mode !== "off",
      cur: (cl.temperature && num(h.states[cl.temperature]?.state)) ?? num(a.current_temperature),
      hum: (cl.humidity && num(h.states[cl.humidity]?.state)) ?? num(a.current_humidity),
      target: live && p.temperature != null ? p.temperature : tg ? num(tg.state) : num(a.temperature),
      step: tg ? ta.step || 0.5 : a.target_temp_step || 0.5,
      min: tg ? ta.min ?? 16 : a.min_temp ?? 16, max: tg ? ta.max ?? 30 : a.max_temp ?? 30,
      action: a.hvac_action, fan: a.fan_mode, swing: a.swing_mode,
    };
    r.canSet = canSetTemp(r);
    return r;
  }
  _light() {
    const id = this._config.light; if (!id) return null;
    const st = this._hass.states[id]; if (!st) return null;
    const p = this._lightPend && this._lightPend.until > Date.now() ? this._lightPend : null;
    const on = p ? p.on : st.state === "on";
    const pct = p && p.pct != null ? p.pct : st.attributes.brightness != null ? Math.max(1, Math.round(st.attributes.brightness / 2.55)) : 100;
    return { id, st, on, pct, dimmable: (st.attributes.supported_color_modes || []).some((m) => m !== "onoff") };
  }
  _status(r) {
    if (r.unavailable) return "Unavailable";
    if (!r.on) return "Off";
    if (r.mode === "fan_only") return "Fan only";
    if (r.mode === "dry") return r.target != null ? `Drying to ${fmtT(r.target, r.step)}°` : "Drying";
    if (r.action === "idle") return `Holding ${fmtT(r.target, r.step)}°`;
    const verb = r.mode === "heat" ? "Heating to" : r.mode === "cool" ? "Cooling to" : `${MODES[r.mode]?.label || r.mode} ·`;
    return `${verb} ${fmtT(r.target, r.step)}°`;
  }

  /* ---------- actions ---------- */
  _call(domain, service, data) { return this._hass.callService(domain, service, data).catch((e) => this._toast(e.message || String(e))); }
  _setPending(patch) {
    this._pending = { ...this._pending, ...patch, until: Date.now() + 6000 };
    this._render();
    clearTimeout(this._pt); this._pt = setTimeout(() => { this._sig = null; this.hass = this._hass; }, 6100);
  }
  _power() {
    const r = this._ac(), eid = this._config.climate.entity; if (!r || r.unavailable) return;
    if (r.on) { this._setPending({ hvac: "off" }); this._call("climate", "turn_off", { entity_id: eid }); return; }
    const modes = r.a.hvac_modes || [];
    const m = this._lastMode && MODE_ORDER.includes(this._lastMode) ? this._lastMode : modes.includes("heat") ? "heat" : MODE_ORDER.find((x) => modes.includes(x));
    this._setPending({ hvac: m || "heat" });
    // set_hvac_mode rather than turn_on, so a unit last left in Auto comes back in an offered mode
    this._call("climate", m ? "set_hvac_mode" : "turn_on", m ? { entity_id: eid, hvac_mode: m } : { entity_id: eid });
  }
  _mode(m) {
    const r = this._ac(); if (!r || r.unavailable || !(r.a.hvac_modes || []).includes(m)) return;
    this._setPending({ hvac: m });
    this._call("climate", "set_hvac_mode", { entity_id: this._config.climate.entity, hvac_mode: m });
  }
  _nudge(dir) {
    // show at once, send one call ~1.1 s after the last tap (one beep from the AC)
    const r = this._ac(); if (!r || !r.canSet) return;
    const cl = this._config.climate;
    const v = Math.min(r.max, Math.max(r.min, Math.round(((r.target ?? 21) + dir * r.step) / r.step) * r.step));
    this._setPending({ temperature: v });
    clearTimeout(this._send);
    this._send = setTimeout(() => (cl.target_entity
      ? this._call("input_number", "set_value", { entity_id: cl.target_entity, value: v })
      : this._call("climate", "set_temperature", { entity_id: cl.entity, temperature: v })), 1100);
  }
  _sem(kind, key) {
    const eid = this._config.climate.entity, a = this._hass.states[eid]?.attributes || {};
    const [svc, list, SEM, field] = kind === "fan" ? ["set_fan_mode", "fan_modes", FAN_SEM, "fan_mode"] : ["set_swing_mode", "swing_modes", VANE_SEM, "swing_mode"];
    const v = semFor(a[list], SEM, key);
    if (v != null) this._call("climate", svc, { entity_id: eid, [field]: v });
  }
  _lightSet(pct) {
    const l = this._light(); if (!l) return;
    this._lightPend = { on: true, pct, until: Date.now() + 5000 };
    this._call("light", "turn_on", { entity_id: l.id, brightness_pct: pct });
  }
  _lightOff() {
    const l = this._light(); if (!l) return;
    this._lightPend = { on: false, until: Date.now() + 5000 };
    this._call("light", "turn_off", { entity_id: l.id });
    this._render();
  }
  _toast(msg) {
    const t = this.shadowRoot.querySelector(".toast"); if (!t) return;
    t.textContent = msg; t.classList.add("show"); clearTimeout(this._tt); this._tt = setTimeout(() => t.classList.remove("show"), 4000);
  }

  /* ---------- render ---------- */
  _render(force) {
    if (!this._hass || !this.shadowRoot || this._dragging) return;
    const c = this._config, r = this._ac(), l = this._light();
    const now = new Date();
    const clock = now.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s?([ap])\.?m\.?$/i, (_, p) => ` ${p.toLowerCase()}m`);
    const mc = r && r.on ? MODES[r.mode]?.c || "auto" : "off";
    const showLight = l && l.on && l.st.state !== "unavailable";
    const html = `
      <div class="page ${showLight ? "with-light" : ""}">
        <header class="top">
          <div class="title">${icon(c.icon)}<h1>${$esc(c.name)}</h1></div>
          <button class="clock" data-act="theme" aria-label="Switch light / dark">${$esc(clock)}</button>
        </header>
        ${r ? this._acHtml(r, mc) : ""}
        ${showLight ? this._lightHtml(l) : ""}
      </div>
      ${this._sheet && r ? this._sheetHtml(r, mc) : ""}
      <div class="toast"></div>`;
    if (!force && html === this._html) return;
    const anim = this._sheet && !this._sheetShown;
    this._sheetShown = !!this._sheet;
    this._html = html;
    this.shadowRoot.innerHTML = `<style>${WP_PALETTE}${WP_ROOM_CSS}</style>${html}`;
    if (anim) this.shadowRoot.querySelector(".sheet")?.classList.add("anim");
    this._bind();
  }
  _acHtml(r, mc) {
    const c = this._config;
    const modes = MODE_ORDER.filter((m) => (r.a.hvac_modes || []).includes(m));
    const fan = semOptions(r.a.fan_modes, FAN_SEM).find((o) => o.key === semKeyOf(r.fan, FAN_SEM));
    const vane = semOptions(r.a.swing_modes, VANE_SEM).find((o) => o.key === semKeyOf(r.swing, VANE_SEM));
    const inside = `${fmt1(r.cur)}° inside${r.hum == null ? "" : ` · ${Math.round(r.hum)}%`}`;
    const big = r.canSet
      ? `<b class="sp">${fmtT(r.target, r.step)}<i>°</i></b>`
      : `<b class="sp word">${r.unavailable ? "Unavailable" : r.on ? MODES[r.mode]?.label || r.mode : "Off"}</b>`;
    return `<section class="ac card m-${mc} ${r.on ? "is-on" : ""} ${r.unavailable ? "unav" : ""} ${c.image ? "photo" : ""}">
      ${c.image ? `<div class="rbg" style="background-image:url('${$esc(c.image)}')"></div>` : ""}
      <div class="row head">
        <span class="status">${icon(r.on ? MODES[r.mode]?.icon || "mdi:air-conditioner" : "mdi:power")}${$esc(this._status(r))}</span>
        <button class="toggle ${r.on ? "on" : ""}" data-act="power" aria-label="Power" ${r.unavailable ? "disabled" : ""}><span></span></button>
      </div>
      <div class="setrow">
        <button class="round" data-act="minus" aria-label="Lower" ${r.canSet ? "" : "disabled"}>${icon("mdi:minus")}</button>
        <div class="spbox">${big}<small>${$esc(inside)}</small></div>
        <button class="round" data-act="plus" aria-label="Raise" ${r.canSet ? "" : "disabled"}>${icon("mdi:plus")}</button>
      </div>
      <div class="modes">${modes.map((m) => `<button class="opt m-${MODES[m].c} ${r.on && r.mode === m ? "on" : ""}" data-act="mode" data-k="${m}" ${r.unavailable ? "disabled" : ""}>${icon(MODES[m].icon)}<span>${MODES[m].label}</span></button>`).join("")}</div>
      <div class="chips">
        ${(r.a.fan_modes || []).length ? `<button class="chip" data-act="sheet" data-k="fan" ${r.unavailable ? "disabled" : ""}>${this._fanSvg(fan?.key)}<span><small>Fan speed</small>${$esc(fan?.label || r.fan || "–")}</span>${icon("mdi:chevron-right", "chev")}</button>` : ""}
        ${(r.a.swing_modes || []).length ? `<button class="chip" data-act="sheet" data-k="vane" ${r.unavailable ? "disabled" : ""}>${vane ? vaneSvg(vane.key, false) : icon("mdi:arrow-up-down")}<span><small>Air direction</small>${$esc(vane?.label || r.swing || "–")}</span>${icon("mdi:chevron-right", "chev")}</button>` : ""}
      </div>
    </section>`;
  }
  _lightHtml(l) {
    const name = (l.st.attributes.friendly_name || "Light").replace(new RegExp(`^${this._config.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`, "i"), "") || "Light";
    return `<section class="light card">
      <button class="bulb" data-act="loff" aria-label="Turn light off">${icon("mdi:ceiling-light")}</button>
      <div class="lbody">
        <div class="lhead"><span>${$esc(name)}</span><b class="lpct">${l.dimmable ? `${l.pct}%` : "On"}</b></div>
        ${l.dimmable ? `<input class="slider" type="range" min="1" max="100" step="1" value="${l.pct}" style="--p:${l.pct}%" aria-label="Brightness">` : ""}
      </div>
    </section>`;
  }
  _sheetHtml(r, mc) {
    const fan = this._sheet === "fan";
    const opts = fan ? semOptions(r.a.fan_modes, FAN_SEM) : semOptions(r.a.swing_modes, VANE_SEM);
    const cur = fan ? semKeyOf(r.fan, FAN_SEM) : semKeyOf(r.swing, VANE_SEM);
    return `<div class="scrim" data-act="close"></div>
      <div class="sheet m-${mc}">
        <header><h2>${fan ? "Fan speed" : "Air direction · up / down"}</h2><button class="x" data-act="close" aria-label="Close">${icon("mdi:close")}</button></header>
        <div class="grid ${opts.length > 6 ? "g4" : ""}">${opts.map((o) => `<button class="opt ${o.key === cur ? "on" : ""}" data-act="${fan ? "fan" : "vane"}" data-k="${o.key}">${fan ? this._fanSvg(o.key) : vaneSvg(o.key, false)}<span>${$esc(o.label)}</span></button>`).join("")}</div>
      </div>`;
  }
  _fanSvg(key) {
    if (key === "auto") return `<svg viewBox="0 0 32 32" class="vsvg"><text x="16" y="21" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">A</text><circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
    const lvl = { quiet: 1, low: 2, medlow: 2, medium: 3, medhigh: 4, high: 4, max: 5 }[key] || 0;
    return `<svg viewBox="0 0 32 32" class="vsvg">${[0, 1, 2, 3, 4].map((b) => `<rect x="${3 + b * 5.6}" y="${24 - (b + 1) * 4}" width="4" height="${(b + 1) * 4 + 3}" rx="1.5" fill="currentColor" opacity="${b < lvl ? 1 : 0.22}"/>`).join("")}</svg>`;
  }
  _bind() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-act]").forEach((el) => el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const k = el.dataset.k;
      switch (el.dataset.act) {
        case "theme": wpToggleTheme(this._hass, this._config); this.toggleAttribute("dark", wpIsDark(this._hass, this._config)); break;
        case "power": this._power(); break;
        case "minus": this._nudge(-1); break;
        case "plus": this._nudge(+1); break;
        case "mode": this._mode(k); break;
        case "sheet": this._sheet = k; this._render(); break;
        case "close": this._sheet = null; this._render(); break;
        case "fan": case "vane": this._sem(el.dataset.act, k); this._sheet = null; this._render(); break;
        case "loff": this._lightOff(); break;
      }
    }));
    const s = root.querySelector(".slider");
    if (s) {
      const pctEl = root.querySelector(".lpct");
      const show = () => { s.style.setProperty("--p", `${s.value}%`); if (pctEl) pctEl.textContent = `${s.value}%`; };
      s.addEventListener("pointerdown", () => { this._dragging = true; });
      s.addEventListener("touchstart", () => { this._dragging = true; }, { passive: true });
      s.addEventListener("input", show);
      s.addEventListener("change", () => { this._dragging = false; show(); this._lightSet(+s.value); this._render(); });
      const end = () => { if (this._dragging) setTimeout(() => { if (this._dragging) { this._dragging = false; this._render(); } }, 400); };
      s.addEventListener("pointerup", end); s.addEventListener("touchend", end); s.addEventListener("pointercancel", end);
    }
  }
}
const WP_ROOM_CSS = `
  :host { display:block; height: 100vh; -webkit-tap-highlight-color: transparent; user-select: none; -webkit-user-select: none; }
  * { box-sizing: border-box; }
  button { font: inherit; color: inherit; -webkit-appearance: none; appearance: none; }
  ha-icon { --mdc-icon-size: 24px; }
  .card { background: var(--wp-card); border: 1px solid var(--wp-border); border-radius: 22px; box-shadow: var(--wp-shadow); }
  .m-heat { --mc: var(--wp-heat); --mcs: rgba(249,115,22,.18); } .m-cool { --mc: var(--wp-cool); --mcs: rgba(56,189,248,.18); }
  .m-dry { --mc: var(--wp-dry); --mcs: rgba(20,184,166,.18); } .m-fan { --mc: var(--wp-fan); --mcs: rgba(148,163,184,.2); }
  .m-auto { --mc: var(--wp-auto); --mcs: rgba(167,139,250,.18); } .m-off { --mc: var(--wp-faint); --mcs: rgba(141,154,178,.14); }

  .page { height: 100vh; overflow: hidden; background: var(--wp-bg); color: var(--wp-text); padding: 10px 12px 12px; display:flex; flex-direction:column; }
  .page > * + * { margin-top: 10px; }
  .top { flex: none; height: 40px; display:flex; align-items:center; justify-content:space-between; padding: 0 4px 0 6px; }
  .title { display:flex; align-items:center; min-width:0; } .title ha-icon { --mdc-icon-size: 26px; color: var(--wp-accent); margin-right: 10px; }
  .title h1 { margin:0; font-size: 22px; font-weight: 700; letter-spacing: -.2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .clock { border:0; background:none; cursor:pointer; padding: 6px 4px 6px 12px; font-size: 22px; font-weight: 600; color: var(--wp-muted); font-variant-numeric: tabular-nums; }

  /* AC card */
  .ac { flex: 1 1 auto; min-height: 0; position: relative; overflow: hidden; padding: 14px 16px 16px; display:flex; flex-direction:column; justify-content: space-between; }
  .ac.is-on { border-color: var(--mc); }
  .ac.is-on::after { content:""; position:absolute; left:0; right:0; top:0; height: 4px; background: var(--mc); z-index: 2; }
  .ac.unav { opacity: .55; }
  .ac > :not(.rbg) { position: relative; z-index: 1; }
  .rbg { position:absolute; top:0; right:0; width: 62%; height: 72%; background-size: cover; background-position: center; z-index: 0; }
  .rbg::after { content:""; position:absolute; top:0; right:0; bottom:0; left:0;
    background: linear-gradient(90deg, var(--wp-card) 0%, rgba(0,0,0,0) 55%), linear-gradient(0deg, var(--wp-card) 0%, rgba(0,0,0,0) 60%); }
  :host(:not([dark])) .rbg::after { background: linear-gradient(90deg, #fff 0%, rgba(255,255,255,0) 55%), linear-gradient(0deg, #fff 0%, rgba(255,255,255,0) 60%); }
  :host([dark]) .rbg::after { background: linear-gradient(90deg, #121d36 0%, rgba(18,29,54,0) 55%), linear-gradient(0deg, #121d36 0%, rgba(18,29,54,0) 60%); }
  .ac:not(.is-on) .rbg { filter: saturate(.35); opacity: .8; }
  .row.head { display:flex; align-items:center; justify-content:space-between; }
  .status { display:inline-flex; align-items:center; padding: 6px 14px 6px 10px; border-radius: 999px; font-size: 17px; font-weight: 700; color: var(--mc);
    background: var(--wp-card); border: 1px solid var(--wp-border); }
  .is-on .status { background: var(--mcs); border-color: var(--mc); }
  :host(:not([dark])) .is-on .status { background: #fff; }
  .status ha-icon { --mdc-icon-size: 20px; margin-right: 6px; }
  .toggle { flex: none; position:relative; width: 68px; height: 40px; border-radius: 999px; border: 0; cursor:pointer; background: var(--wp-track); transition: background .25s; padding: 0; }
  .toggle span { position:absolute; top: 4px; left: 4px; width: 32px; height: 32px; border-radius: 50%; background: #fff; box-shadow: 0 2px 6px rgba(0,0,0,.3); transition: transform .25s; }
  .toggle.on { background: var(--mc); } .toggle.on span { transform: translateX(28px); }
  .setrow { display:flex; align-items:center; justify-content:space-between; }
  .round { width: 64px; height: 64px; flex:none; border-radius: 50%; border: 1px solid var(--wp-border); background: var(--wp-card-2); cursor:pointer; display:flex; align-items:center; justify-content:center; box-shadow: var(--wp-shadow); padding: 0; }
  .round ha-icon { --mdc-icon-size: 32px; } .round:active { transform: scale(.92); background: var(--wp-card-hi); } .round[disabled] { opacity: .35; }
  .spbox { flex: 1; display:flex; flex-direction:column; align-items:center; text-align:center; }
  .sp { font-size: 76px; font-weight: 600; line-height: 1; letter-spacing: -2px; text-shadow: 0 0 14px var(--wp-card); }
  .sp i { font-style:normal; font-size: 38px; vertical-align: top; color: var(--wp-muted); }
  .sp.word { font-size: 46px; letter-spacing: 0; padding: 14px 0 8px; color: var(--wp-muted); }
  .spbox small { margin-top: 6px; font-size: 16px; font-weight: 600; color: var(--wp-muted); }
  .modes { display:flex; } .modes .opt + .opt { margin-left: 8px; }
  .opt { flex: 1; cursor:pointer; border: 1px solid var(--wp-border); background: var(--wp-card-2); border-radius: 16px; min-height: 64px; padding: 6px 4px; display:flex; flex-direction:column; align-items:center; justify-content:center; font-size: 15px; font-weight: 600; color: var(--wp-muted); }
  .opt > * + * { margin-top: 4px; }
  .opt ha-icon { --mdc-icon-size: 26px; } .opt .vsvg { width: 30px; height: 30px; }
  .opt.on { color: var(--wp-text); border-color: var(--oc, var(--wp-accent)); background: var(--os, rgba(59,130,246,.16)); box-shadow: 0 0 0 1px var(--oc, var(--wp-accent)) inset; }
  .opt.on ha-icon, .opt.on .vsvg { color: var(--oc, var(--wp-accent)); }
  .opt.m-heat { --oc: var(--wp-heat); --os: rgba(249,115,22,.16); } .opt.m-cool { --oc: var(--wp-cool); --os: rgba(56,189,248,.16); }
  .opt.m-dry { --oc: var(--wp-dry); --os: rgba(20,184,166,.16); } .opt.m-fan { --oc: var(--wp-fan); --os: rgba(148,163,184,.18); }
  .opt:active { transform: scale(.96); } .opt[disabled] { opacity: .45; }
  .chips { display:flex; } .chips .chip + .chip { margin-left: 8px; }
  .chip { flex: 1; min-width: 0; height: 56px; cursor:pointer; border: 1px solid var(--wp-border); background: var(--wp-card-2); border-radius: 16px; display:flex; align-items:center; padding: 0 6px 0 12px; text-align:left; }
  .chip .vsvg { width: 28px; height: 28px; flex: none; color: var(--wp-accent); }
  .is-on .chip .vsvg { color: var(--mc); }
  .chip > span { flex: 1; min-width: 0; display:flex; flex-direction:column; margin-left: 10px; font-size: 17px; font-weight: 700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .chip small { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; color: var(--wp-muted); }
  .chip .chev { --mdc-icon-size: 22px; color: var(--wp-faint); flex: none; }
  .chip:active { background: var(--wp-card-hi); } .chip[disabled] { opacity: .45; }
  .page.with-light .sp { font-size: 66px; } .page.with-light .sp.word { font-size: 40px; padding: 8px 0 4px; }
  .page.with-light .round { width: 58px; height: 58px; }
  .page.with-light .opt { min-height: 58px; } .page.with-light .chip { height: 50px; }

  /* light */
  .light { flex: none; height: 84px; display:flex; align-items:center; padding: 0 16px 0 12px; border-color: rgba(245,158,11,.55); }
  .bulb { flex:none; width: 58px; height: 58px; border-radius: 50%; border: 0; cursor:pointer; background: rgba(245,158,11,.18); color: #f59e0b; display:flex; align-items:center; justify-content:center; padding: 0; }
  .bulb ha-icon { --mdc-icon-size: 30px; } .bulb:active { transform: scale(.92); }
  .lbody { flex: 1; min-width: 0; margin-left: 14px; }
  .lhead { display:flex; align-items:baseline; justify-content:space-between; font-size: 16px; font-weight: 700; color: var(--wp-muted); margin-bottom: 6px; }
  .lhead b { font-size: 20px; color: var(--wp-text); font-variant-numeric: tabular-nums; }
  .slider { -webkit-appearance: none; appearance: none; width: 100%; height: 34px; margin: 0; background: transparent; cursor: pointer; }
  .slider::-webkit-slider-runnable-track { height: 14px; border-radius: 999px; background: linear-gradient(90deg, #f59e0b 0%, #f59e0b var(--p), var(--wp-track) var(--p), var(--wp-track) 100%); }
  .slider::-webkit-slider-thumb { -webkit-appearance: none; width: 34px; height: 34px; margin-top: -10px; border-radius: 50%; background: #fff; border: 0; box-shadow: 0 2px 8px rgba(0,0,0,.35); }
  .slider::-moz-range-track { height: 14px; border-radius: 999px; background: linear-gradient(90deg, #f59e0b 0%, #f59e0b var(--p), var(--wp-track) var(--p), var(--wp-track) 100%); }
  .slider::-moz-range-thumb { width: 34px; height: 34px; border-radius: 50%; background: #fff; border: 0; box-shadow: 0 2px 8px rgba(0,0,0,.35); }

  /* option sheet */
  .scrim { position: fixed; top:0; right:0; bottom:0; left:0; background: rgba(3, 8, 20, .55); z-index: 20; }
  .sheet { position: fixed; z-index: 21; left: 10px; right: 10px; bottom: 10px; background: var(--wp-card); border: 1px solid var(--wp-border); border-radius: 24px; box-shadow: 0 20px 60px rgba(0,0,0,.45); padding: 12px 14px 14px; }
  :host(:not([dark])) .sheet { background: #fff; }
  :host([dark]) .sheet { background: #121d36; }
  .sheet.anim { animation: rise .2s ease-out; }
  @keyframes rise { from { transform: translateY(30px); opacity: 0; } to { transform: none; opacity: 1; } }
  .sheet header { display:flex; align-items:center; justify-content:space-between; margin-bottom: 10px; }
  .sheet h2 { margin: 0 0 0 4px; font-size: 19px; font-weight: 700; }
  .x { width: 46px; height: 46px; border-radius: 50%; border: 1px solid var(--wp-border); background: var(--wp-card-2); cursor:pointer; display:flex; align-items:center; justify-content:center; padding: 0; }
  .grid { display:flex; flex-wrap: wrap; margin: -4px; }
  .grid .opt { flex: 0 0 calc(33.333% - 8px); margin: 4px; min-height: 84px; font-size: 16px; }
  .grid.g4 .opt { flex-basis: calc(25% - 8px); min-height: 80px; font-size: 15px; }
  .sheet .opt.on { --oc: var(--mc); --os: var(--mcs); }

  .toast { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%) translateY(20px); opacity: 0; z-index: 40; background: #0f1a2e; color: #fff; padding: 10px 16px; border-radius: 12px; font-size: 15px; max-width: 90vw; transition: all .25s; pointer-events: none; }
  .toast.show { opacity: 1; transform: translateX(-50%); }
`;
customElements.define("wp-room-panel", WpRoomPanel);
