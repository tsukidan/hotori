"use strict";
const $ = (id) => document.getElementById(id);
const invoke = window.__TAURI__?.core?.invoke;
let busy = false;
let updatingTheme = false;
let checkingApp = false;
let installingApp = false;
let status = { ready: false, installed: false };
let themeUpdate = null;
let checkingTheme = false;
let themeCheckedFor;
let themeCheckedAt = 0;
let fields = [];
let navigationTimer;
let savedValues = new Map();
let categoryGroups = new Map();
let selectedCategory = "Wallpapers";
let appBackgroundSelection, appBackgroundRequest = 0, appBackgroundLoaded = false, appBackgroundAttempt = 0;
let appBackgroundObjectURL;
let refreshInFlight, refreshQueued = false;
const setValue = (node, property, value) => { if (node[property] !== value) node[property] = value; };
const setText = (node, value) => setValue(node, 'textContent', value);
const setData = (node, name, value) => { value = String(value); if (node.dataset[name] !== value) node.dataset[name] = value; };
const setAttribute = (node, name, value) => { value = String(value); if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
const categoryDescriptions = {
  "Glass Appearance": "Choose your glass style, then fine-tune its blur, intensity, and tint.",
  "Wallpapers": "Set the scene with your own backgrounds and adjust their dimming.",
  "Colors": "Set your accent and the shared color for messages and input text.",
  "Avatars": "Find the right size and shape for your conversations.",
  "Messages": "Give your conversations room and make mentions stand out.",
  "Server List": "Arrange your servers in the layout that suits you.",
  "Presets": "Save your current theme, select a look, then choose Apply.",
  "Background Music": "Choose one song for this launcher. Music and volume changes save automatically.",
};

function message(id, text, error = false, symbol = "info", detailSymbol = "") {
  if (id === "home-status") {
    const [heading, ...details] = text.split(/(?<=[.!?])\s+(?=[A-Z])/);
    const copy = element("span", "status-copy");
    copy.append(element("strong", "status-heading", heading));
    if (details.length) {
      const detail = element("span", "status-detail");
      if (detailSymbol) detail.append(icon(detailSymbol));
      detail.append(element("span", "status-detail-text", details.join(" ")));
      copy.append(document.createTextNode("\n"), detail);
    }
    $(id).replaceChildren(icon(error ? "alert" : symbol), copy);
  } else $(id).textContent = text;
  $(id).dataset.error = String(error);
  window.HotoriMotion?.enter($(id));
}

function updateButtons() {
  setAttribute($("app"), "aria-busy", busy);
  setValue($("install"), 'disabled', busy || !status.ready || status.installed);
  setText($("install").querySelector(".button-label"), busy ? "Working…" : status.installed ? "Installed" : "Install");
  setValue($("theme-update-notice"), 'disabled', busy || !status.installed);
  if (themeUpdate?.available) setText($("theme-update-label"), updatingTheme ? "Updating…" : `v${themeUpdate.version} available`);
  setValue($("uninstall"), 'disabled', busy || !status.installed);
  setValue($("customize"), 'disabled', busy || !invoke);
  setValue($("folder"), 'disabled', busy || !invoke);
  setValue($("update-app"), 'disabled', busy || checkingApp || !invoke);
  setText($("update-app").querySelector(".button-label"), checkingApp ? "Checking…" : "Update Hotori");
  setValue($("app-update-cancel"), 'disabled', installingApp);
  setValue($("app-update-install"), 'disabled', installingApp);
  setValue($("back"), 'disabled', busy);
  setValue($("reset-defaults"), 'disabled', busy || !invoke);
  updateCategoryButtons();
}

async function refresh() {
  if (!invoke || busy) return;
  if (refreshInFlight) { refreshQueued = true; return refreshInFlight; }
  refreshInFlight = (async () => {
    do {
      refreshQueued = false;
      try {
        const nextStatus = await invoke("get_status");
        if (busy) continue;
        status = nextStatus;
        await syncAppBackground(status.installed ? status.main_background : "");
        if (busy) continue;
        renderThemeVersion();
        setValue(document.querySelector(".vencord-notice"), 'hidden', status.ready);
        updateButtons();
        if (status.installed && !checkingTheme && (themeCheckedFor !== status.theme_version || Date.now() - themeCheckedAt >= 300000)) {
          checkForThemeUpdate();
        }
      } catch (error) { message("home-status", String(error), true); }
    } while (refreshQueued && !busy);
  })().finally(() => { refreshInFlight = undefined; });
  return refreshInFlight;
}

async function syncAppBackground(value) {
  const uri = value || "";
  if (uri === appBackgroundSelection && (appBackgroundLoaded || Date.now() - appBackgroundAttempt < 300000)) return;
  appBackgroundSelection = uri; appBackgroundAttempt = Date.now(); appBackgroundLoaded = false;
  const request = ++appBackgroundRequest;
  const wallpaper = document.querySelector('.wallpaper');
  const clear = async () => {
    const image = new Image(); image.src = 'assets/background.jpeg';
    try { await image.decode(); } catch { /* A readable UI still opens. */ }
    if (request !== appBackgroundRequest) return;
    wallpaper.style.setProperty('--app-default-wallpaper', 'url("assets/background.jpeg")');
    wallpaper.style.removeProperty('--app-wallpaper');
    if (appBackgroundObjectURL) URL.revokeObjectURL(appBackgroundObjectURL);
    appBackgroundObjectURL = undefined;
    window.HotoriAccent?.useDefault();
  };
  if (!uri) { await clear(); if (request === appBackgroundRequest) appBackgroundLoaded = true; return; }
  let candidate;
  try {
    const source = await invoke("app_wallpaper", { uri });
    if (request !== appBackgroundRequest) return;
    if (!/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(source)) throw new Error("Invalid wallpaper image.");
    // Large data URLs exceed Chromium's CSS custom-property value limit.
    // Keep the pixels in a Blob and put only its short object URL in CSS.
    const separator = source.indexOf(',');
    const decoded = atob(source.slice(separator + 1));
    const bytes = new Uint8Array(decoded.length);
    for (let index = 0; index < decoded.length; index++) bytes[index] = decoded.charCodeAt(index);
    candidate = URL.createObjectURL(new Blob([bytes], { type: source.slice(5, source.indexOf(';')) }));
    const image = new Image(); image.src = candidate; await image.decode();
    if (request !== appBackgroundRequest) return;
    wallpaper.style.setProperty('--app-wallpaper', `url("${candidate}")`);
    wallpaper.style.removeProperty('--app-default-wallpaper');
    window.HotoriAccent?.fromImage(image);
    const previous = appBackgroundObjectURL;
    appBackgroundObjectURL = candidate; candidate = undefined;
    if (previous) URL.revokeObjectURL(previous);
    appBackgroundLoaded = true;
  } catch {
    if (request === appBackgroundRequest) await clear();
  } finally {
    if (candidate) URL.revokeObjectURL(candidate);
  }
}

function renderThemeVersion() {
  setValue($("theme-version"), 'hidden', !status.installed);
  const version = status.theme_version ? `v${status.theme_version}` : "Version unavailable";
  if ($("theme-version-value").textContent !== version) $("theme-version-value").textContent = version;
  renderThemeChangelog(status.theme_version);
  const available = status.installed && themeUpdate?.available && themeUpdate.installedVersion === status.theme_version;
  setValue($("theme-update-notice"), 'hidden', !available);
  if (available) {
    const label = `v${themeUpdate.version} available`;
    if ($("theme-update-label").textContent !== label) $("theme-update-label").textContent = label;
    setValue($("theme-update-notice"), 'title', `Update your theme to v${themeUpdate.version}. Your customization settings will be preserved.`);
  }
}

// Theme notes are a separately published catalog, not app release notes.
let themeChangelog = null, changelogLoading = false, changelogAttempt = 0, changelogRequestedVersion;
async function loadThemeChangelog() {
  changelogLoading = true; changelogAttempt = Date.now();
  const finishLoading = !themeChangelog ? window.HotoriMotion?.loading($('theme-changelog'), { label: 'Loading theme changes…', rows: 1, overlay: true }) || (() => {}) : () => {};
  for (const refresh of [false, true]) {
    try {
      const catalog = await invoke('get_theme_changelog', { refresh });
      if (catalog?.schemaVersion === 1 && catalog.versions && typeof catalog.versions === 'object') {
        themeChangelog = catalog.versions;
        renderThemeChangelog(status.theme_version);
        finishLoading();
      }
    } catch { /* Keep bundled/cached notes when offline. */ }
  }
  changelogLoading = false;
  finishLoading();
  if (!themeChangelog) themeChangelog = {};
  renderThemeChangelog(status.theme_version);
}
function renderThemeChangelog(version) {
  const key = (version || '').trim().replace(/^v/, '').split('+')[0] || 'unknown';
  if (status.installed && invoke && !changelogLoading && (key !== changelogRequestedVersion || Date.now() - changelogAttempt >= 300000)) {
    changelogRequestedVersion = key; loadThemeChangelog();
  }
  const notes = themeChangelog && Object.hasOwn(themeChangelog, key) ? themeChangelog[key] : null;
  const section = $('theme-changelog');
  const signature = JSON.stringify([key, notes, !!themeChangelog]);
  if (section.dataset.notesSignature === signature) return;
  section.dataset.notesSignature = signature;
  $('theme-changelog-version').textContent = version ? `Theme v${version.replace(/^v/, '')}` : 'Theme version unavailable';
  const items = Array.isArray(notes) && notes.length ? notes.map(note => {
    const item = element('li','theme-note-group');
    const symbol = /wallpaper|background|image/i.test(note.title) ? 'image'
      : /glow|speak|call|voice/i.test(note.title) ? 'mic'
      : /member|server|layout/i.test(note.title) ? 'server'
      : /message|mention|chat|bubble/i.test(note.title) ? 'message'
      : /color|accent|tint/i.test(note.title) ? 'palette' : 'glass';
    const heading=element('h4','theme-note-heading');heading.append(icon(symbol),element('strong','',note.title));
    const body=element('p','theme-note-body');body.append(element('span','theme-note-copy',note.description));item.append(heading,body);return item;
  }) : (()=>{const item=element('li','theme-note-group theme-note-empty');item.append(icon('info'),element('span','',themeChangelog ? 'Release notes are not available for this theme version.' : 'Loading theme changes…'));return [item];})();
  $('theme-changelog-items').replaceChildren(...items);
  window.HotoriMotion?.enter($('theme-changelog-items'));
}

async function checkForThemeUpdate() {
  if (!invoke || checkingTheme || !status.installed) return;
  checkingTheme = true;
  themeCheckedFor = status.theme_version;
  themeCheckedAt = Date.now();
  try { themeUpdate = await invoke("check_theme_update"); }
  catch { themeUpdate = null; }
  finally { checkingTheme = false; renderThemeVersion(); }
}

function navigate(page) {
  const settings = page === "settings";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  clearTimeout(navigationTimer);
  $("app").classList.add("navigating");
  $("app").dataset.page = page;
  $("installer-page").inert = settings;
  $("settings-page").inert = !settings;
  navigationTimer = setTimeout(() => {
    $("app").classList.remove("navigating");
    (settings ? $("settings-title") : $("customize")).focus({ preventScroll: true });
  }, reduceMotion ? 0 : 340);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const iconPaths = {
  replace: '<path d="M20 7H5m4-4L5 7l4 4M4 17h15m-4-4 4 4-4 4"/>',
  tag: '<path d="M3 3h8l10 10-8 8L3 11V3Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  alert: '<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3h.01"/>',
  minimize: '<path d="M5 12h14"/>',
  maximize: '<rect x="5" y="5" width="14" height="14" rx="1.5"/>',
  restore: '<path d="M9 5V3h12v12h-2"/><rect x="3" y="9" width="12" height="12" rx="1.5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  book: '<path d="M12 5C9 3 5 3 3 4v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-2-1-6-1-9 1Zm0 0v15"/>',
  presets: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18"/>',
  "app-update": '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 17V7m-4 4 4-4 4 4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4"/>',
  sliders: '<path d="M4 7h5m4 0h7M4 17h9m4 0h3M9 4v6m4-6v6m0 4v6m4-6v6"/>',
  folder: '<path d="M3 7V4h6l3 3h9v13H3z"/>',
  back: '<path d="m10 5-7 7 7 7M3 12h18"/>',
  reset: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6"/>',
  save: '<path d="M4 3h13l4 4v14H3V3h1Zm3 0v6h10V3M7 21v-8h10v8"/>',
  glass: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 13 5-5m-2 8 5-5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 6-6 4 4 3-3 5 5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>',
  speaker: '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
  headphones: '<path d="M3 14v-3a9 9 0 0 1 18 0v3"/><rect x="3" y="12" width="4" height="8" rx="2"/><rect x="17" y="12" width="4" height="8" rx="2"/>',
  gear: '<path d="m10 3 .5-1h3L14 3l1 2 2 .5 2-1 2 2-1 2 .5 2 2 1v3l-2 1-.5 2 1 2-2 2-2-1-2 .5-1 2h-3l-1-2-2-.5-2 1-2-2 1-2-.5-2-2-1v-3l2-1 .5-2-1-2 2-2 2 1 2-.5 1-2Z"/><circle cx="12" cy="12" r="3"/>',
  bell: '<path d="M5 16h14l-2-3V9a5 5 0 0 0-10 0v4l-2 3Zm5 4h4"/>',
  pin: '<path d="m16 3 5 5-5 1-3 5-3-3 5-3 1-5ZM10 14l-7 7"/>',
  blur: '<circle cx="12" cy="12" r="9"/><path d="M8 6v12m4-14v16m4-14v12"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-4c-1-1 0-3 2-3h2c4 0 3-11-6-11Z"/><circle cx="7" cy="10" r=".7"/><circle cx="10" cy="6.5" r=".7"/><circle cx="15" cy="7" r=".7"/>',
  text: '<path d="M4 5h16M12 5v15M8 20h8"/>',
  pointer: '<path d="m5 3 15 9-7 2-3 7z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  circle: '<rect x="3" y="3" width="18" height="18" rx="7"/>',
  message: '<path d="M4 3h16v14H9l-5 4zM8 7h8M8 11h5"/>',
  server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01M12 6.5h5M12 17.5h5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7"); svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round"); svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  // Markup is exclusively from the local icon catalog, never theme input.
  svg.innerHTML = iconPaths[name] || iconPaths.sliders;
  return svg;
}

function initializeDock() {
  const dock = $("command-dock");
  const items = [...dock.querySelectorAll(".dock-item")];
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let pointerY = null;
  let frame = 0;
  const write = (item, name, value) => { if (item.style.getPropertyValue(name) !== value) item.style.setProperty(name, value); };
  const reset = () => {
    items.forEach(item => {
      item.style.removeProperty("--dock-scale");
      item.style.removeProperty("--dock-shift");
      item.style.removeProperty("--dock-spread");
    });
  };
  const paint = () => {
    frame = 0;
    if (reduceMotion.matches || pointerY === null) { reset(); return; }
    // Measure stationary rows so magnification never feeds back into pointer distance.
    const centers = items.map(item => {
      const rect = item.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    items.forEach((item, index) => {
      const distance = centers[index] - pointerY;
      const influence = Math.max(0, 1 - Math.abs(distance) / 115);
      const weight = influence * influence;
      write(item, "--dock-scale", (1 + weight * .42).toFixed(3));
      write(item, "--dock-shift", `${(-weight * 10).toFixed(2)}px`);
      write(item, "--dock-spread", `${(Math.sign(distance) * influence * 8).toFixed(2)}px`);
    });
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
  dock.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    pointerY = event.clientY;
    schedule();
  });
  dock.addEventListener("pointerleave", () => { pointerY = null; schedule(); });
  dock.addEventListener("focusin", event => {
    const item = event.target.closest(".dock-item");
    if (!item) return;
    const rect = item.getBoundingClientRect();
    pointerY = rect.top + rect.height / 2;
    schedule();
  });
  dock.addEventListener("focusout", event => {
    if (!dock.contains(event.relatedTarget)) { pointerY = null; schedule(); }
  });
  reduceMotion.addEventListener("change", schedule);
}
function fieldIcon(field) {
  if (field.name.includes("avatar")) return field.name.includes("radius") ? "circle" : "user";
  if (field.name.includes("blur") || field.name.includes("saturation")) return "blur";
  if (field.name.includes("overlay")) return "sun";
  if (field.kind === "image") return "image";
  if (field.name.includes("server-list")) return "server";
  if (field.name.includes("interactive") || field.name.includes("icon")) return "pointer";
  if (field.section === "Text & icon colors") return "text";
  if (field.name.includes("mention") || field.name.includes("chat-input")) return "message";
  return field.kind === "color" ? "palette" : "glass";
}
function disclosure(title, symbol, open, submenu = false) {
  const details = element("details", submenu ? "submenu" : "settings-section");
  details.open = open;
  const summary = element("summary");
  const heading = element(submenu ? "h4" : "h3", submenu ? "submenu-heading" : "section-heading");
  heading.append(icon(symbol), document.createTextNode(title));
  summary.append(heading, icon("chevron"));
  const content = element("div", submenu ? "submenu-content" : "section-content");
  details.append(summary, content);
  return { details, content };
}
function categoryFor(field) {
  return ({ "Glass appearance": "Glass Appearance", "Blur & saturation": "Glass Appearance", "Glass tints": "Glass Appearance",
    "Wallpapers": "Wallpapers", "Background dimming": "Wallpapers", "Accent color": "Colors", "Text & icon colors": "Colors",
    "Avatars": "Avatars", "Message spacing": "Messages", "Mention highlights": "Messages", "Message bubbles": "Messages", "Home logo": "Server List", "Server list": "Server List", "Member list": "Server List", "Friends sidebar": "Server List" })[field.section] || "Colors";
}
function updateCategoryButtons() {
  for (const [category, group] of categoryGroups) {
    const dirty = fields.some(field => categoryFor(field) === category && field.value !== savedValues.get(field.name)) || (category === "Glass Appearance" && window.HotoriTrueGlass.dirty());
    group.dirty = dirty;
    setText(group.note, dirty ? "Unsaved changes" : group.saved ? "Changes saved" : "No changes");
    setData(group.tab, 'dirty', dirty);
  }
  const group = categoryGroups.get(selectedCategory);
  const save = $("save-category");
  setValue(save, 'disabled', busy || !invoke || !group?.dirty);
  setData(save, 'category', selectedCategory);
  setData(save, 'dirty', !!group?.dirty);
  setData(save, 'state', group?.saving ? "saving" : group?.dirty ? "dirty" : group?.saved ? "saved" : "unchanged");
  setAttribute(save, "aria-label", `Save ${selectedCategory}`);
  setText(save.querySelector(".button-label"), group?.saving ? "Saving…" : group?.saved && !group?.dirty ? "Saved" : "Save changes");
}
function selectCategory(category) {
  const previous = categoryGroups.get(selectedCategory);
  const changed = previous && previous !== categoryGroups.get(category);
  if (previous) previous.scroll = $("settings-form").scrollTop;
  selectedCategory = category;
  const launcher = category === "Background Music";
  document.body.classList.toggle('music-settings-open', launcher);
  document.body.classList.toggle('presets-settings-open', category === "Presets");
  $("save-category").hidden = launcher || category === "Presets";
  $("reset-defaults").hidden = launcher || category === "Presets";
  $("settings-status").textContent = launcher ? "Launcher settings save automatically." : category === "Presets" ? "Presets save locally. Apply changes your installed theme." : "Save changes in each category. Back discards only unsaved changes.";
  for (const [name, group] of categoryGroups) {
    const active = name === category;
    group.panel.hidden = !active;
    if (active) {
      if (changed) window.HotoriMotion?.present(group.panel);
      else window.HotoriMotion?.enter(group.panel);
    }
    group.tab.setAttribute("aria-selected", String(active));
    group.tab.tabIndex = active ? 0 : -1;
  }
  $("settings-title").textContent = category;
  $("settings-description").textContent = categoryDescriptions[category];
  if (changed) {
    window.HotoriMotion?.enter($("settings-title"));
    window.HotoriMotion?.enter($("settings-description"));
  }
  window.HotoriWallpaperTools?.visit(category);
  $("settings-form").scrollTop = categoryGroups.get(category)?.scroll || 0;
  updateCategoryButtons();
  window.HotoriTrueGlass.refresh();
  window.HotoriMusic?.visit();
  window.HotoriPresets?.visit(category);
}
async function saveCategory(category) {
  const group = categoryGroups.get(category);
  if (busy || !invoke || !group?.dirty) return;
  const submitted = new Map(fields.filter(field => categoryFor(field) === category).map(field => [field.name, field.value]));
  const edits = fields.map(field => ({ name: field.name, value: submitted.has(field.name) ? submitted.get(field.name) : savedValues.get(field.name) }));
  busy = true; group.saving = true; updateButtons();
  const finishLoading = window.HotoriMotion?.loading($('settings-status'), { label: 'Saving settings…', rows: 1, overlay: true }) || (() => {});
  try {
    const updated = await invoke("save_settings", { edits });
    for (const field of fields) if (submitted.has(field.name)) {
      const canonical = updated.find(saved => saved.name === field.name).value;
      savedValues.set(field.name, canonical);
      // Keep any new edits made while the save was in flight.
      if (field.value === submitted.get(field.name)) field.value = canonical;
    }
    if (category === "Glass Appearance") await window.HotoriTrueGlass.save();
    group.saved = true;
    message("settings-status", category === "Glass Appearance"
      ? "Glass Appearance saved. The True Liquid Glass status below shows whether the plugin has acknowledged its request."
      : `${category} saved. Other unsaved changes stay in the editor.`);
  } catch (error) { message("settings-status", String(error), true); }
  finally { finishLoading(); busy = false; group.saving = false; await refresh(); updateButtons(); }
}

function wallpaperBridge() {
  return { invoke, icon, fields: () => fields, busy: () => busy,
    changed: updateCategoryButtons, select: selectCategory, current: () => selectedCategory, saveColor: saveRecommendedColor,
    setBusy(value) { busy = value; updateButtons(); } };
}
function wallpaperControl(field, control) {
  return window.HotoriWallpaperTools.control(field, control, wallpaperBridge());
}
async function saveRecommendedColor(name, hex) {
  const field = fields.find(item => item.name === name);
  if (busy || !invoke || !field || !/^#[0-9a-f]{6}$/i.test(hex)) return;
  const rgb = hex.slice(1).match(/../g).map(value => parseInt(value, 16));
  const value = field.alphaEnabled ? `rgba(${rgb.join(', ')}, ${field.opacity})` : hex;
  const previous = field.value;
  const edits = fields.map(item => ({ name: item.name, value: item.name === name ? value : savedValues.get(item.name) }));
  const scroll = $('settings-form').scrollTop;
  busy = true; updateButtons();
  try {
    const updated = await invoke('save_settings', { edits });
    const canonical = updated.find(item => item.name === name);
    savedValues.set(name, canonical.value);
    if (field.value === previous) Object.assign(field, canonical);
    renderFields(); $('settings-form').scrollTop = scroll;
    message('settings-status', `${field.label} saved. Other unsaved changes stay in the editor.`);
  } catch (error) { message('settings-status', String(error), true); }
  finally { busy = false; await refresh(); updateButtons(); }
}

function renderFields() {
  const fragment = document.createDocumentFragment();
  const layouts = [
    ["Presets", "presets", true],
    ["Wallpapers", "image", true], ["Colors", "palette", true],
    ["Avatars", "user", true], ["Messages", "message", true],
    ["Glass Appearance", "glass", true], ["Server List", "server", true],
    ["Background Music", "headphones", true],
  ];
  const sections = new Map();
  for (const [title] of layouts) {
    const panel = element("section", "settings-section");
    const content = element("div", "section-content");
    panel.append(content);
    const group = { details: panel, content };
    sections.set(title, group); fragment.append(group.details);
  }
  const submenus = new Map();
  function target(section, title, symbol, grid = false) {
    const parent = sections.get(section).content;
    if (!title) return parent;
    const key = `${section}/${title}`;
    if (!submenus.has(key)) {
      const group = disclosure(title, symbol, true, true);
      if (grid) group.content.classList.add("color-grid");
      if (section === "Wallpapers") { group.details.classList.add("wallpaper-group"); group.details.dataset.wallpaper = title === 'Main Background' ? 'main' : 'settings'; }
      parent.append(group.details); submenus.set(key, group.content);
    }
    return submenus.get(key);
  }
  function destination(field) {
    switch (field.section) {
      case "Glass appearance": return target("Glass Appearance");
      case "Blur & saturation": return target("Glass Appearance", "Blur & Intensity", "blur");
      case "Glass tints": return target("Glass Appearance", "Tint Presets", "palette", true);
      case "Wallpapers": return target("Wallpapers", field.name === "--settings-bg" ? "Settings Background" : "Main Background", "image");
      case "Background dimming": return target("Wallpapers", field.name.startsWith("--settings") ? "Settings Background" : "Main Background", "image");
      case "Accent color": return target("Colors");
      case "Text & icon colors": return target("Colors");
      case "Avatars": return target("Avatars");
      case "Message spacing": return target("Messages");
      case "Message bubbles": return target("Messages", "Message bubbles", "message");
      case "Mention highlights": return target("Messages", "Mention Highlights", "message", true);
      case "Server list": return target("Server List");
      case "Member list": return target("Server List", "Member List", "user");
      case "Home logo": return target("Server List", "Home Logo", "image");
      default: return target("Colors", "Other Colors", "palette", true);
    }
  }
  fields.forEach((field, index) => {
    // Keep the stored value in the save payload for compatibility, but no
    // longer expose the retired Friends Sidebar customization.
    if (field.name === "--show-friends-sidebar") return;
    const sharedText = fields.some(item => item.name === "--secondary-ui-color") ? "--secondary-ui-color" : "--text-normal";
    if (field.section === "Text & icon colors" && field.name !== sharedText) return;
    const row = element("div", `setting-row${field.kind === "color" ? " color-field" : ""}`);
    row.dataset.name = field.name;
    if (field.kind === "image") row.classList.add("wallpaper-row");
    const info = element("div", "setting-info");
    const label = element("label", "setting-label");
    label.append(icon(fieldIcon(field)), document.createTextNode(field.name === sharedText ? "Message & Input Text" : field.name === "--main-color" ? "Main Color" : field.label));
    label.htmlFor = `field-${index}`;
    const hint = element("p", "setting-hint", field.name === sharedText ? "Shared color for messages, input text, and neutral interface text." : field.hint);
    hint.id = `hint-${index}`;
    if (field.name === "--message-bubbles") {
      hint.classList.add("bubble-dependency-warning");
      const end = () => {
        const marker = element("span", "bubble-warning-marker", "!!");
        marker.setAttribute("aria-hidden", "true");
        marker.prepend(icon("alert"));
        return marker;
      };
      hint.replaceChildren(end(), element("strong", "", field.hint), end());
    }
    label.title = field.hint;
    info.append(label, hint);
    const control = element("div", "setting-control");
    let input;
    if (field.kind === "choice") {
      input = element("select");
      const choices = field.choices.includes(field.value) ? field.choices : [field.value, ...field.choices];
      choices.forEach((choice) => {
        const option = element("option", "", choice); option.value = choice; input.append(option);
      });
      input.value = field.value;
      input.addEventListener("change", () => {
        field.value = input.value;
        if (field.name !== "--message-bubbles") hint.textContent = field.choiceHints[field.choices.indexOf(input.value)] || field.hint;
      });
      control.append(input);
      if (field.name === "--blur-profile") {
        control.append(window.HotoriTrueGlass.control(input, updateCategoryButtons));
        const warning = element("div", "profile-warning");
        const message = element("p", "profile-warning-text");
        const clip = element("div", "profile-warning-clip");
        const copy = element("strong");
        const marker = () => {
          const end = element("span", "bubble-warning-marker", "!!");
          end.setAttribute("aria-hidden", "true"); end.prepend(icon("alert")); return end;
        };
        message.append(marker(), copy, marker()); clip.append(message);
        warning.id = `profile-warning-${index}`;
        warning.setAttribute("role", "status");
        warning.append(clip); control.append(warning);
        let revision = 0;
        const updateWarning = async (initial = false) => {
          const current = ++revision;
          const text = input.value === "Liquid Glass"
            ? "Liquid Glass is very experimental and can greatly reduce performance."
            : ["No Glass", "No Blur"].includes(input.value)
              ? "This mode is a work in progress and is not prioritized. Please use another option if it is difficult to read."
              : "";
          const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
          if (!initial && copy.textContent && text && copy.textContent !== text && !reduced) {
            await message.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 }).finished.catch(() => {});
            if (current !== revision) return;
          }
          message.getAnimations().forEach(animation => animation.cancel());
          if (text) copy.textContent = text;
          warning.classList.toggle("is-visible", !!text);
          warning.setAttribute("aria-hidden", String(!text));
          if (text && !initial && !reduced) message.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240 });
        };
        input.addEventListener("change", () => updateWarning());
        updateWarning(true);
      }
    } else if (field.slider) {
      const spec = field.slider;
      const isRelative = spec.avatarPercent || ["--blur-val", "--liquid-blur-val", "--liquid-saturation"].includes(field.name);
      const isRoundness = ["--avatar-radius", "--server-icon-radius"].includes(field.name);
      const baseline = (spec.min + spec.max) / 2;
      const toDisplay = value => isRoundness ? Math.min(100, Number(value) * 2) : isRelative ? Number(value) / baseline * 100 : Number(value);
      const toTheme = value => isRoundness ? value / 2 : isRelative ? value * baseline / 100 : value;
      const unit = isRelative || isRoundness || field.unit === "%" ? "%" : field.unit === "pixels" ? "px" : "";
      input = element("input"); input.type = "range";
      input.min = Math.ceil(Number(toDisplay(spec.min).toFixed(8)));
      input.max = Math.floor(Number(toDisplay(spec.max).toFixed(8)));
      input.step = "1";
      input.value = Math.round(toDisplay(field.value));
      const output = element("output", "range-output"); output.htmlFor = `field-${index}`;
      const update = () => {
        output.textContent = `${Math.round(toDisplay(field.value))}${unit}`;
        input.setAttribute("aria-valuetext", output.textContent);
      };
      update();
      input.addEventListener("input", () => {
        field.value = String(Number(toTheme(Number(input.value)).toFixed(8)));
        update();
      });
      const endpoints = element("div", "range-endpoints");
      endpoints.append(element("span", "", `${input.min}${unit}`), element("span", "", `${input.max}${unit}`));
      control.append(output, input, endpoints);
      if (!isRoundness && (Number(field.value) < spec.min || Number(field.value) > spec.max)) {
        hint.textContent += " Your existing value is outside this range and is preserved until you move the slider.";
      }
    } else if (field.kind === "image") {
      input = field.name === "--home-logo"
        ? window.HotoriWallpaperTools.logoControl(field, control, wallpaperBridge())
        : wallpaperControl(field, control);
    } else if (field.kind === "color") {
      control.classList.add("color-control");
      const adjustments = element("div", "color-adjustments"); control.append(adjustments);
      const colorLine = element("div", "color-input");
      const hexAlpha = field.alphaEnabled && field.value.startsWith("#");
      input = element("input"); input.type = "color"; input.value = field.color;
      const value = element("span", "color-value", input.value.toUpperCase());
      colorLine.append(input, value); adjustments.append(colorLine);
      const colorChanged = () => {
        value.textContent = input.value.toUpperCase();
        field.color = input.value;
        const rgb = input.value.slice(1).match(/../g).map((c) => parseInt(c, 16));
        field.value = hexAlpha ? input.value + Math.round(field.opacity * 255).toString(16).padStart(2, "0")
          : field.alphaEnabled ? `rgba(${rgb.join(", ")}, ${field.opacity})` : input.value;
        if (field.name === "--secondary-ui-color") {
          const messageText = fields.find(item => item.name === "--text-normal");
          if (messageText) messageText.value = input.value;
        }
      };
      input.addEventListener("input", colorChanged);
      if (field.alphaEnabled) {
        const opacityLine = element("label", "opacity-input");
        const slider = element("input"); slider.type = "range"; slider.min = "0"; slider.max = "100"; slider.step = "1"; slider.value = field.opacity * 100;
        slider.setAttribute("aria-label", `${field.label} opacity`);
        const output = element("output", "", `${Math.round(field.opacity * 100)}%`);
        slider.addEventListener("input", () => { field.opacity = Number(slider.value) / 100; output.textContent = `${slider.value}%`; colorChanged(); });
        opacityLine.append(element("span", "opacity-label", "Opacity"), slider, output); adjustments.append(opacityLine);
      }
    } else {
      input = element("input", "input");
      input.type = field.kind === "number" && /^\d*\.?\d+$/.test(field.value) ? "number" : "text";
      if (input.type === "number") { input.step = "any"; input.min = "0"; }
      input.value = field.value; input.spellcheck = false;
      input.addEventListener("input", () => { field.value = input.value; });
      const unitInput = element("div", "unit-input"); unitInput.append(input);
      if (field.unit) unitInput.append(element("span", "", field.unit));
      control.append(unitInput);
    }
    input.id = `field-${index}`;
    input.title = field.hint;
    input.setAttribute("aria-describedby", hint.id + (field.name === "--blur-profile" ? ` profile-warning-${index}` : ""));
    row.append(info, control); destination(field).append(row);
  });
  categoryGroups = new Map();
  const tabs = document.createDocumentFragment();
  window.HotoriMusic.mount(sections.get("Background Music").content);
  if (fields.length) window.HotoriPresets.mount(sections.get("Presets").content, { invoke, icon, fields: () => fields, busy: () => busy,
    setBusy(value) { busy = value; updateButtons(); },
    applied(updated) { fields = updated; savedValues = new Map(fields.map(f => [f.name, f.value])); },
    refresh, render: renderFields });
  for (const [category, group] of sections) {
    if (!group.content.children.length) { group.details.remove(); continue; }
    const note = element("span", "category-status visually-hidden", "No changes"); note.setAttribute("role", "status");
    group.content.append(note);
    const key = category.toLowerCase().replaceAll(" ", "-");
    const tab = element("button", "category-tab"); tab.type = "button";
    tab.id = `category-${key}`; tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `panel-${key}`);
    note.id = `category-status-${key}`; tab.setAttribute("aria-describedby", note.id);
    tab.append(icon(layouts.find(layout => layout[0] === category)[1]), element("span", "", category));
    const dirty = element("span", "category-dirty"); dirty.setAttribute("aria-hidden", "true"); tab.append(dirty);
    tab.addEventListener("click", () => selectCategory(category));
    group.details.id = `panel-${key}`; group.details.setAttribute("role", "tabpanel");
    group.details.setAttribute("aria-labelledby", tab.id);
    if (category === "Background Music") {
      const divider = element("hr", "launcher-divider"); divider.setAttribute('role', 'presentation');
      const heading = element("p", "sidebar-label launcher-heading", "Launcher Settings"); heading.setAttribute('role', 'presentation');
      if (categoryGroups.size) tabs.append(divider);
      tabs.append(heading);
    }
    tabs.append(tab);
    categoryGroups.set(category, { note, tab, panel: group.details, scroll: 0, dirty: false, saved: false, saving: false });
  }
  $("settings-list").replaceChildren(fragment);
  $("settings-categories").replaceChildren(tabs);
  document.querySelector('.settings-sidebar > .sidebar-label').hidden = !fields.length;
  $("settings-list").querySelectorAll('input[type="range"]').forEach(input => {
    if (input.closest('.range-surface')) return;
    const surface = element("div", "range-surface");
    const track = element("div", "range-track");
    const fill = element("div", "range-fill");
    track.setAttribute("aria-hidden", "true");
    track.append(fill); input.before(surface); surface.append(track, input);
    const tint = () => surface.style.setProperty("--range-progress", `${(Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min)) * 100}%`);
    input.addEventListener("input", tint); tint();
  });
  if (categoryGroups.size) selectCategory(categoryGroups.has(selectedCategory) ? selectedCategory : categoryGroups.keys().next().value);
  window.HotoriWallpaperTools.mount(wallpaperBridge());
  updateCategoryButtons();
}

$("settings-categories").addEventListener("keydown", event => {
  const tabs = [...$("settings-categories").querySelectorAll('[role="tab"]')];
  const index = tabs.indexOf(document.activeElement);
  if (index < 0) return;
  let next;
  if (event.key === "ArrowDown") next = (index + 1) % tabs.length;
  else if (event.key === "ArrowUp") next = (index - 1 + tabs.length) % tabs.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = tabs.length - 1;
  else return;
  event.preventDefault(); tabs[next].click(); tabs[next].focus();
});
$("save-category").addEventListener("click", () => saveCategory(selectedCategory));

async function operation(command, success) {
  if (busy || !invoke) return;
  busy = true; updateButtons();
  const finishLoading = window.HotoriMotion?.loading($("home-status"), { label: 'Working…', rows: 1, overlay: true }) || (() => {});
  try {
    await invoke(command);
    finishLoading();
    message("home-status", success, false, command === "install_theme" ? "check" : "trash");
  } catch (error) { finishLoading(); message("home-status", String(error), true); }
  finally { finishLoading(); busy = false; await refresh(); updateButtons(); }
}

async function checkForAppUpdate() {
  checkingApp = true; updateButtons();
  try {
    const result = await invoke("check_app_update");
    $("app-update-bubble").hidden = !result.available;
    return result;
  } catch (error) {
    $("app-update-bubble").hidden = true;
    throw error;
  } finally { checkingApp = false; updateButtons(); }
}

function showAppUpdatePrompt(result) {
  if (!result?.available || $('app-update-dialog').open) return;
  const description = $('app-update-description');
  description.replaceChildren(
    document.createTextNode('Hotori '), element('strong', '', result.version),
    document.createTextNode(' is available. You’re using '), element('strong', '', result.currentVersion),
    document.createTextNode('. Hotori will close and reopen to finish the update.')
  );
  message('app-update-status', 'Your theme settings and wallpapers will be preserved.');
  $('app-update-progress').hidden = true;
  $('app-update-progress').value = 0;
  $('app-update-dialog').showModal();
}

$("update-app").addEventListener("click", async () => {
  if (busy || !invoke) return;
  busy = true; updateButtons();
  message("home-status", "Checking for a Hotori app update…", false, "app-update");
  try {
    const result = await checkForAppUpdate();
    if (result.available) {
      showAppUpdatePrompt(result);
      message("home-status", `Hotori ${result.version} is available.`, false, "app-update");
    } else message("home-status", `You’re up to date. Hotori ${result.currentVersion} is installed.`);
  } catch (error) { message("home-status", String(error), true); }
  finally { busy = false; updateButtons(); }
});
$("app-update-cancel").addEventListener("click", () => { if (!installingApp) $("app-update-dialog").close(); });
$("app-update-dialog").addEventListener("cancel", event => { if (installingApp) event.preventDefault(); });
$("app-update-install").addEventListener("click", async () => {
  if (busy || !invoke) return;
  busy = true; installingApp = true; updateButtons();
  $("app-update-progress").hidden = false;
  message("app-update-status", "Downloading the update…");
  let unlisten;
  try {
    if (window.__TAURI__?.event) unlisten = await window.__TAURI__.event.listen("app-update-progress", ({ payload }) => {
      $("app-update-progress").value = payload.percent;
      message("app-update-status", payload.phase === "verifying" ? "Verifying the update and preparing to restart…" : `Downloading Hotori… ${payload.percent}%`);
    });
    await invoke("install_app_update");
    message("app-update-status", "Restarting Hotori…");
  } catch (error) {
    message("app-update-status", String(error), true);
    $("app-update-progress").hidden = true;
  } finally {
    if (unlisten) unlisten();
    busy = false; installingApp = false; updateButtons();
  }
});

$("install").addEventListener("click", () => operation("install_theme", "Installed and enabled. Open Discord to use Hotori."));
$("theme-update-notice").addEventListener("click", async () => {
  if (busy || !invoke) return;
  busy = true; updatingTheme = true; updateButtons();
  message("home-status", "Downloading the latest Hotori theme… Your saved settings will be preserved.", false, "download");
  try {
    const result = await invoke("update_theme");
    themeUpdate = { available: false, version: result.version, installedVersion: result.version };
    themeCheckedFor = result.version; themeCheckedAt = Date.now();
    message("home-status", result.changed ? `Theme updated to v${result.version}. Your customization settings were preserved.` : `Theme v${result.version} is already up to date. Your settings are unchanged.`, false, "check");
  } catch (error) { message("home-status", `Could not update theme: ${error}`, true); }
  finally { busy = false; updatingTheme = false; await refresh(); updateButtons(); }
});
$("uninstall").addEventListener("click", () => {
  if (busy || !invoke || !status.installed) return;
  $("uninstall-dialog").showModal();
});
$("uninstall-cancel").addEventListener("click", () => $("uninstall-dialog").close());
const guideTitles = {overview:"Configuration Guide", installation:"Installation Guide", customization:"Customization Guide", warnings:"Warnings"};
let guideTransition = 0;
async function showGuidePage(name, animate = true) {
 const token = ++guideTransition, scroll = $("guide-dialog").querySelector('.guide-scroll');
 const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
 if (animate && !reduced) await Promise.all([...scroll.querySelectorAll('h3,.configuration-copy,.configuration-choice')].map(el=>el.animate([{opacity:1},{opacity:0}],{duration:130}).finished.catch(()=>{})));
 if(token !== guideTransition) return;
 for(const page of scroll.querySelectorAll('.configuration-page')) page.hidden = page.id !== `guide-${name}`;
 $("guide-page-title").textContent = guideTitles[name];
 $("guide-back").hidden = name === 'overview';
 $("guide-download-vencord").hidden = name !== 'installation';
 scroll.scrollTop = 0;
 if(animate) $("guide-title").focus({preventScroll:true});
 if(animate && !reduced) for(const el of scroll.querySelectorAll('.configuration-page:not([hidden]) h3,.configuration-page:not([hidden]) .configuration-copy,.configuration-page:not([hidden]) .configuration-choice')) el.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:300,easing:'cubic-bezier(.16,1,.3,1)'});
}
$("installation-guide").addEventListener("click",()=>{showGuidePage('overview',false);$("guide-dialog").showModal();$("guide-overview").querySelector('button').focus();});
for(const button of document.querySelectorAll('[data-guide-target]')) button.addEventListener('click',()=>showGuidePage(button.dataset.guideTarget));
$("guide-back").addEventListener('click',async()=>{await showGuidePage('overview');$("guide-overview").querySelector('button').focus();});
$("guide-dialog").addEventListener('close',()=>{++guideTransition;});
$("guide-close").addEventListener("click",()=>$("guide-dialog").close());
async function downloadVencord() {
  if (!invoke) return;
  try { await invoke("open_vencord_download"); }
  catch (error) {
    const target = $("guide-dialog").open ? "guide-intro" : "home-status";
    message(target, `Could not open the Vencord download page: ${error}`, true);
  }
}
$("download-vencord").addEventListener("click", downloadVencord);
$("guide-download-vencord").addEventListener("click", downloadVencord);
$("uninstall-confirm").addEventListener("click", () => {
  if (busy || !$("uninstall-dialog").open) return;
  $("uninstall-dialog").close();
  operation("uninstall_theme", "Theme uninstalled.");
});
$("folder").addEventListener("click", async () => {
  if (busy || !invoke) return;
  busy = true; updateButtons();
  try {
    const openedFolder = await invoke("open_theme_folder");
    if (openedFolder) message("home-status", "Opened your Vencord themes folder.", false, "folder");
    else {
      $("vencord-dialog").showModal();
      message("home-status", "Opened the Vencord download page.");
    }
  } catch (error) { message("home-status", String(error), true); }
  finally { busy = false; await refresh(); updateButtons(); }
});
$("customize").addEventListener("click", async () => {
  if (busy || !invoke) return;
  busy = true; updateButtons();
  categoryGroups = new Map();
  $("settings-list").replaceChildren(); $("settings-categories").replaceChildren();
  $("settings-title").textContent = 'Loading settings…';
  $("settings-description").textContent = 'Preparing your customization controls.';
  $("settings-form").setAttribute('aria-busy', 'true');
  const finishLoading = window.HotoriMotion?.loading($("settings-list"), { label: 'Loading settings…', rows: 4 }) || (() => {});
  navigate("settings");
  try {
    fields = status.installed ? await invoke("load_settings") : [];
    await window.HotoriTrueGlass.load();
    savedValues = new Map(fields.map(field => [field.name, field.value]));
    renderFields();
    message("settings-status", "Save changes in each category. Back discards only unsaved changes.");
  } catch (error) { navigate("installer"); message("home-status", `Could not load settings: ${error}`, true); }
  finally { finishLoading(); $("settings-form").setAttribute('aria-busy', 'false'); busy = false; updateButtons(); }
});
$("reset-defaults").addEventListener("click", () => {
  if (busy || !invoke) return;
  $("reset-dialog").showModal();
});
$("reset-cancel").addEventListener("click", () => $("reset-dialog").close());
$("reset-confirm").addEventListener("click", async () => {
  if (busy || !invoke || !$("reset-dialog").open) return;
  $("reset-dialog").close();
  busy = true; updateButtons();
  const scroll = $("settings-form").scrollTop;
  const finishLoading = window.HotoriMotion?.loading($("settings-list"), { label: 'Restoring defaults…', rows: 3, overlay: true }) || (() => {});
  try {
    fields = await invoke("reset_settings");
    await window.HotoriTrueGlass.reset();
    savedValues = new Map(fields.map(field => [field.name, field.value]));
    renderFields();
    $("settings-form").scrollTop = scroll;
    message("settings-status", "All customization options reset and saved to defaults.");
  } catch (error) { message("settings-status", String(error), true); }
  finally { finishLoading(); busy = false; await refresh(); updateButtons(); }
});
$("back").addEventListener("click", () => { if (!busy) navigate("installer"); });
document.addEventListener("keydown", (event) => {
  if (document.querySelector('dialog[open]')) return;
  // Let a customizable select's own popup consume Escape before page navigation.
  if (event.key === "Escape" && event.target.closest?.("select")) return;
  if (event.key === "Escape" && $("app").dataset.page === "settings" && !busy) navigate("installer");
});
$("settings-form").addEventListener("submit", event => event.preventDefault());
$("settings-form").addEventListener("input", () => { updateCategoryButtons(); window.HotoriWallpaperTools.updatePreviewColors(); });
$("settings-form").addEventListener("change", () => { updateCategoryButtons(); window.HotoriWallpaperTools.updatePreviewColors(); });
// Clear/link buttons change the value programmatically before this bubble listener runs.
$("settings-form").addEventListener("click", updateCategoryButtons);

async function initializeTitlebar() {
  const appWindow = window.__TAURI__?.window?.getCurrentWindow();
  if (!appWindow) {
    document.querySelectorAll(".window-button").forEach(button => button.disabled = true);
    return;
  }
  const reportError = error => message($("app").dataset.page === "settings" ? "settings-status" : "home-status", String(error), true);
  const syncMaximized = async () => {
    const maximized = await appWindow.isMaximized();
    document.documentElement.toggleAttribute("data-windowed", !maximized);
    const button = $("window-maximize");
    const label = maximized ? "Restore" : "Maximize";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.replaceChildren(icon(maximized ? "restore" : "maximize"));
  };
  $("window-minimize").addEventListener("click", () => appWindow.minimize().catch(reportError));
  $("window-maximize").addEventListener("click", () => appWindow.toggleMaximize().then(syncMaximized).catch(reportError));
  $("window-close").addEventListener("click", () => appWindow.close().catch(reportError));
  try {
    await syncMaximized();
    document.querySelector(".titlebar").dataset.focused = String(await appWindow.isFocused());
    await appWindow.onResized(() => syncMaximized().catch(reportError));
    await appWindow.onFocusChanged(({ payload }) => { document.querySelector(".titlebar").dataset.focused = String(payload); });
  } catch (error) { reportError(error); }
}

async function initialize() {
  if (!invoke) {
    await syncAppBackground("");
    message("home-status", "Interface preview. Open Hotori to install or customize your theme.");
    updateButtons(); return;
  }
  await refresh();
  message("home-status", status.installed ? "Hotori is installed. Make it yours in Customize." : status.ready ? "Ready to install Hotori." : "Install Vencord first. Open Themes Folder will take you to its download page.", false, status.installed ? "check" : status.ready ? "download" : "alert", status.installed ? "sliders" : "");
  setInterval(() => { if (!document.hidden) refresh(); }, 2000);
  window.addEventListener("focus", refresh);
}
// Re-evaluate the item under a stationary pointer when the category list scrolls.
// Delegation also covers tabs replaced after a save or reset.
function initializeCategoryMotion() {
  const list = $("settings-categories");
  let pointer = null, frame = 0, nearPointer = null;
  function update() {
    frame = 0;
    const target = pointer && document.elementFromPoint(pointer.x, pointer.y)?.closest('.category-tab');
    if (target === nearPointer) return;
    nearPointer?.classList.remove('category-near-pointer');
    nearPointer = target;
    nearPointer?.classList.add('category-near-pointer');
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  list.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    pointer = { x: event.clientX, y: event.clientY }; schedule();
  }, { passive: true });
  const clear = () => { pointer = null; schedule(); };
  list.addEventListener('pointerleave', clear);
  list.addEventListener('pointercancel', clear);
  list.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('blur', clear);
}

function initializeAppOverlay() {
  const input = $("app-overlay-range"), toggle = $("app-overlay-toggle");
  const control = toggle.closest('.app-overlay-control');
  const group = control.closest('.launcher-quick-controls');
  const key = 'hotori.appBrightness';
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && /^\d{1,3}$/.test(saved)) input.value = String(Math.min(100, Number(saved)));
    else {
      const oldOpacity = localStorage.getItem('hotori.appOverlayOpacity');
      if (oldOpacity !== null && /^\d{1,3}$/.test(oldOpacity)) input.value = String(Math.round(100 - Math.min(80, Number(oldOpacity)) / .8));
    }
  } catch { /* Storage may be disabled; the control still works. */ }
  function apply(persist) {
    const value = Math.min(100, Math.max(0, Number(input.value)));
    document.documentElement.style.setProperty('--app-overlay-opacity', String((100 - value) * .008));
    control.style.setProperty('--range-progress', `${value}%`);
    if (persist) { try { localStorage.setItem(key, String(value)); } catch {} }
    document.dispatchEvent(new Event('hotori:backdrop-change'));
  }
  input.addEventListener('input', () => apply(true));
  const expanded = () => toggle.setAttribute('aria-expanded', String(group.matches(':hover, :focus-within')));
  for (const event of ['pointerenter', 'pointerleave', 'focusin']) group.addEventListener(event, expanded);
  group.addEventListener('focusout', () => requestAnimationFrame(expanded));
  toggle.addEventListener('click', () => input.focus({ preventScroll: true }));
  control.addEventListener('keydown', event => { if (event.key === 'Escape') { document.activeElement.blur(); } });
  apply(false);
}

document.querySelectorAll("[data-icon]").forEach(node => node.replaceWith(icon(node.dataset.icon)));
initializeAppOverlay();
initializeCategoryMotion();
initializeDock();
initializeTitlebar();
initialize().finally(async () => {
  // Startup CSS contains no bundled wallpaper. Only the selected/decoded image
  // is eligible for the first native frame, including the GPU backdrop.
  if (invoke) {
    try { await invoke('show_main_window'); } catch (error) { console.warn('Could not show main window:', error); }
    await window.HotoriAppChangelog?.initialize(invoke, () => !busy);
    // One automatic offer per launch, after the saved wallpaper and native window are ready.
    // Wait for any user operation/modal instead of stacking prompts or interrupting a save.
    checkForAppUpdate().then(result => {
      if (!result.available) return;
      const offer = () => {
        if ($('app-update-dialog').open) return;
        if (busy || document.querySelector('dialog[open]')) { setTimeout(offer, 500); return; }
        showAppUpdatePrompt(result);
      };
      offer();
    }).catch(() => {});
  }
});
