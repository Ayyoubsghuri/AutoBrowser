// AutoBrowser — Electron main process.
//
// Window layout: one WebContentsView renders the Next.js UI (glass chrome,
// panels) across the whole window; the active tab's WebContentsView floats on
// top inside the rectangle the UI reports via `ui:page-bounds`.
const { app, BaseWindow, WebContentsView, ipcMain, session, protocol, net, shell, Menu, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { startBackend } = require('./backend');
const { identity } = require('./stealth');
const { Runner } = require('./runner');
const { FirefoxEngine } = require('./firefox');
const template = require('./template');

const DEV = !!process.env.AB_DEV;
// Never freeze the app with an error dialog: log and keep going (a tab closing mid-step is normal).
process.on('uncaughtException', (e) => console.error('[main] uncaught', e && e.stack ? e.stack : e));
process.on('unhandledRejection', (e) => console.error('[main] unhandled', e && e.stack ? e.stack : e));
if (process.env.AB_USER_DATA) app.setPath('userData', process.env.AB_USER_DATA);
const UI_DEV_URL = process.env.AB_UI_URL || 'http://localhost:3000';
const UI_ORIGIN = 'app://autobrowser';

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// Look like a normal Chrome install to every site, from the first request.
const ID = identity(app.getLocale && app.getLocale() ? app.getLocale() : 'en-US');
app.userAgentFallback = ID.userAgent;
// Do not advertise automation; keep the GPU/WebGL stack as in stock Chrome.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch('lang', ID.languages[0]);

let win = null;
let uiView = null;
let backend = null;
let settings = { human_speed: 1, stealth: true };
let profiles = new Map(); // id -> profile (from backend)
const tabs = new Map(); // tabId -> {id, view, profileId, partition, title, url, favicon, loading}
let activeTabId = null;
let nextTabId = 1;
let pageBounds = null;
let recording = null; // {tabId, mode}
const configuredSessions = new Set();
let firefox = null; // optional Firefox engine (separate window)

// ------------------------------------------------------------------ backend api
async function api(method, p, body) {
  const res = await net.fetch(`http://127.0.0.1:${backend.port}${p}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-autobrowser-token': backend.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error((data && data.detail) || `${res.status} ${res.statusText}`);
  return data;
}

async function refreshProfiles() {
  try {
    const list = await api('GET', '/profiles');
    profiles = new Map(list.map((p) => [p.id, p]));
    for (const p of list) configureSession(partitionFor(p.id), p);
  } catch (e) { console.error('profiles', e.message); }
}

async function refreshSettings() {
  try { settings = await api('GET', '/settings'); } catch {}
}

// ------------------------------------------------------------------ sessions
function partitionFor(profileId) {
  return profileId ? `persist:ab_${profileId}` : 'persist:ab_default';
}

function parseProxy(proxy) {
  if (!proxy) return null;
  try {
    const u = new URL(proxy.includes('://') ? proxy : `http://${proxy}`);
    const scheme = u.protocol.replace(':', '');
    return {
      rules: `${scheme === 'https' ? 'https' : scheme}://${u.hostname}:${u.port}`,
      username: decodeURIComponent(u.username || ''),
      password: decodeURIComponent(u.password || ''),
      host: u.hostname,
    };
  } catch { return null; }
}

function configureSession(partition, profile) {
  const ses = session.fromPartition(partition);
  const proxy = parseProxy(profile && profile.proxy);
  ses.setProxy(proxy ? { proxyRules: proxy.rules, proxyBypassRules: '<local>' } : { mode: 'system' }).catch(() => {});
  ses.__abProxy = proxy;
  if (configuredSessions.has(partition)) return ses;
  configuredSessions.add(partition);

  ses.setUserAgent(ID.userAgent, ID.acceptLanguage);
  ses.setSpellCheckerLanguages ? ses.setSpellCheckerLanguages([ID.languages[0]]) : null;

  // Keep client-hint headers consistent with the UA (Electron would otherwise
  // omit the "Google Chrome" brand).
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    const h = details.requestHeaders;
    for (const k of Object.keys(h)) {
      const lk = k.toLowerCase();
      if (lk === 'sec-ch-ua') h[k] = ID.secChUa;
      else if (lk === 'sec-ch-ua-full-version-list') h[k] = ID.secChUaFull;
      else if (lk === 'sec-ch-ua-platform') h[k] = `"${ID.platform}"`;
      else if (lk === 'sec-ch-ua-platform-version') h[k] = ID.platformVersion;
    }
    cb({ requestHeaders: h });
  });

  ses.setPermissionRequestHandler((wc, permission, cb) => {
    cb(['clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'notifications', 'media', 'geolocation'].includes(permission));
  });

  ses.on('will-download', (_e, item, wc) => {
    const expected = wc && pendingDownloads.get(wc);
    if (expected) {
      // a running flow's download step: save under the name the flow chose
      pendingDownloads.delete(wc);
      item.setSavePath(expected.pathFor(item.getFilename()));
      item.once('done', (_ev, state) => (state === 'completed' ? expected.resolve(item.getSavePath()) : expected.reject(new Error(`download ${state}`))));
      return;
    }
    item.setSavePath(uniqueDownloadPath(app.getPath('downloads'), item.getFilename()));
    item.once('done', (_ev, state) => sendUI('download:done', { file: item.getSavePath(), state }));
    noteRecordedDownload(wc, item.getFilename());
  });
  return ses;
}

app.on('login', (event, _wc, details, authInfo, cb) => {
  if (!authInfo.isProxy) return;
  for (const p of configuredSessions) {
    const pr = session.fromPartition(p).__abProxy;
    if (pr && pr.host === authInfo.host && pr.username) {
      event.preventDefault();
      cb(pr.username, pr.password);
      return;
    }
  }
});

// ------------------------------------------------------------------ downloads
const pendingDownloads = new Map(); // webContents -> {pathFor, resolve, reject}

function uniqueDownloadPath(dir, name) {
  let p = path.join(dir, name);
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; fs.existsSync(p); i++) p = path.join(dir, `${stem} (${i})${ext}`);
  return p;
}

// Runner: the next download from this tab is saved at pathFor(suggestedName).
function expectDownload(wc, pathFor, timeout = 90000) {
  if (wc.expectDownload) return wc.expectDownload(pathFor, timeout); // Firefox
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pendingDownloads.delete(wc); reject(new Error('no download started')); }, timeout);
    pendingDownloads.set(wc, {
      pathFor,
      resolve: (p) => { clearTimeout(timer); resolve(p); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
  });
}

// Recorder: a click that downloads a file becomes a "download" step.
function noteRecordedDownload(wc, filename) {
  if (!recording) return;
  const t = tabs.get(recording.tabId);
  if (t && t.view.webContents === wc) recSend('rec:download', { filename, ts: Date.now() });
}

// ------------------------------------------------------------------ UI <-> main
function sendUI(channel, payload) {
  if (uiView && !uiView.webContents.isDestroyed()) uiView.webContents.send(channel, payload);
}

function tabInfo(t) {
  return { id: t.id, engine: t.engine || 'chromium', profileId: t.profileId, title: t.title, url: t.url, favicon: t.favicon, loading: t.loading, canGoBack: t.view.webContents.navigationHistory.canGoBack(), canGoForward: t.view.webContents.navigationHistory.canGoForward() };
}

function pushTabs() {
  sendUI('tabs:update', { tabs: [...tabs.values()].map(tabInfo), activeTabId });
}

function layout() {
  if (!win) return;
  const b = win.getContentBounds();
  uiView.setBounds({ x: 0, y: 0, width: b.width, height: b.height });
  for (const t of tabs.values()) {
    const show = t.id === activeTabId && pageBounds && t.url && !t.view.external;
    t.view.setVisible(!!show);
    if (show) t.view.setBounds(pageBounds);
  }
}

// ------------------------------------------------------------------ tabs
function engineFor(profileId) {
  const p = profiles.get(profileId);
  return (p && p.engine) || settings.default_engine || 'chromium';
}

function createTab(opts = {}) {
  return engineFor(opts.profileId ?? null) === 'firefox' ? createFirefoxTab(opts) : createChromiumTab(opts);
}

// A tab whose page lives in the Firefox window. `view.webContents` is a look-alike
// (see firefox.js), so recording, running and private mode work the same way.
async function createFirefoxTab({ url, profileId = null, activate = true } = {}) {
  const wc = await firefox.openPage(profileId, profiles.get(profileId), ID.languages[0], url || null);
  for (const t of tabs.values()) if (t.view.webContents === wc) return t;
  const id = nextTabId++;
  const view = { external: true, webContents: wc, setVisible() {}, setBounds() {} };
  const tab = { id, view, engine: 'firefox', profileId, title: url ? 'Loading…' : 'New tab', url: url || '', favicon: null, loading: !!url };
  tabs.set(id, tab);
  const upd = () => { tab.url = wc.getURL() === 'about:blank' ? '' : wc.getURL(); tab.title = wc.getTitle() || tab.url || 'New tab'; pushTabs(); layout(); };
  wc.on('page-title-updated', upd);
  wc.on('did-start-navigation', () => { tab.loading = true; pushTabs(); });
  wc.on('did-stop-loading', () => { tab.loading = false; upd(); });
  wc.on('did-navigate', (_e, u) => {
    upd();
    if (recording && recording.tabId === id && u !== 'about:blank') recSend('rec:navigated', { tabId: id, url: u, ts: Date.now() });
  });
  wc.on('destroyed', () => { if (tabs.has(id)) closeTab(id, { fromPage: true }); });
  if (activate) activateTab(id); else layout();
  pushTabs();
  return tab;
}

function createChromiumTab({ url, profileId = null, activate = true, popupOptions = null, openerId = null } = {}) {
  const partition = partitionFor(profileId);
  configureSession(partition, profiles.get(profileId));
  const view = new WebContentsView({
    // a page-opened window keeps its link to the opener (window.opener / postMessage)
    ...(popupOptions && popupOptions.webContents ? { webContents: popupOptions.webContents } : {}),
    webPreferences: {
      partition,
      preload: path.join(__dirname, 'preload-page.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true, // runs the preload (recorder) in iframes too
      plugins: true, // built-in PDF viewer, like Chrome
      spellcheck: true,
      backgroundThrottling: false, // keep automations running in background tabs
    },
  });
  if (view.setBorderRadius) view.setBorderRadius(14);
  view.setBackgroundColor('#ffffff');
  const id = nextTabId++;
  const tab = { id, view, wc: view.webContents, profileId, partition, title: 'New tab', url: '', favicon: null, loading: false, openerId };
  tabs.set(id, tab);
  win.contentView.addChildView(view);
  const wc = view.webContents;

  wc.setWindowOpenHandler(({ url: u, disposition }) => {
    if (disposition === 'background-tab') { createTab({ url: u, profileId, activate: false }); return { action: 'deny' }; }
    return {
      action: 'allow',
      createWindow: (options) => {
        const nt = createChromiumTab({ profileId, activate: true, popupOptions: options, openerId: id });
        nt.url = u;
        onPopupOpened(tab, nt);
        return nt.view.webContents;
      },
    };
  });
  // window.close() from the page
  wc.on('destroyed', () => { if (tabs.has(id)) closeTab(id, { fromPage: true }); });
  const upd = () => { tab.url = wc.getURL(); tab.title = wc.getTitle() || tab.url; pushTabs(); layout(); };
  wc.on('page-title-updated', upd);
  wc.on('did-start-loading', () => { tab.loading = true; pushTabs(); });
  wc.on('did-stop-loading', () => { tab.loading = false; upd(); });
  wc.on('did-navigate-in-page', upd);
  wc.on('page-favicon-updated', (_e, favs) => { tab.favicon = favs[0] || null; pushTabs(); });
  wc.on('did-navigate', (_e, u) => {
    upd();
    if (recording && recording.tabId === id) recSend('rec:navigated', { tabId: id, url: u, ts: Date.now() });
  });
  wc.on('did-fail-load', (_e, code, desc, u, isMain) => {
    if (isMain && code !== -3) sendUI('tabs:error', { tabId: id, code, desc, url: u });
  });
  wc.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') wc.toggleDevTools();
    if ((input.control || input.meta) && input.key.toLowerCase() === 'l') sendUI('ui:focus-address', {});
    if ((input.control || input.meta) && input.key.toLowerCase() === 't') sendUI('ui:new-tab', {});
  });
  wc.on('context-menu', (_e, params) => {
    Menu.buildFromTemplate([
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      ...(params.linkURL ? [{ label: 'Open link in new tab', click: () => createTab({ url: params.linkURL, profileId }) }] : []),
      { role: 'copy', enabled: !!params.selectionText },
      { role: 'paste', enabled: params.isEditable },
      { type: 'separator' },
      { label: 'Inspect', click: () => wc.inspectElement(params.x, params.y) },
    ]).popup();
  });

  if (url && !popupOptions) wc.loadURL(url).catch(() => {});
  tab.url = url || '';
  if (activate) activateTab(id); else layout();
  pushTabs();
  return tab;
}

function activateTab(id) {
  if (!tabs.has(id)) return;
  activeTabId = id;
  // bring to front
  const t = tabs.get(id);
  if (t.view.external) t.view.webContents.focus();
  else {
    win.contentView.removeChildView(t.view);
    win.contentView.addChildView(t.view);
  }
  layout();
  pushTabs();
}

function closeTab(id, { fromPage = false } = {}) {
  const t = tabs.get(id);
  if (!t) return;
  if (recording && recording.tabId === id) {
    if (t.openerId && tabs.has(t.openerId)) {
      // recording follows back to the page that opened this one
      if (!fromPage) sendUI('rec:step', { type: 'tab', value: 'close', ts: Date.now() });
      recording.tabId = t.openerId;
      broadcastMode(t.openerId, recording.mode);
      sendUI('rec:state', { recording: true, tabId: t.openerId, mode: recording.mode });
    } else stopRecording();
  }
  const wc = t.wc || t.view.webContents;
  if (runner) runner.onTabClosed(wc);
  tabs.delete(id);
  if (!t.view.external) { try { win.contentView.removeChildView(t.view); } catch {} }
  if (!fromPage) { try { wc.close(); } catch {} }
  if (t.openerId && tabs.has(t.openerId) && activeTabId === id) activeTabId = t.openerId;
  if (activeTabId === id) {
    const rest = [...tabs.keys()];
    activeTabId = rest.length ? rest[rest.length - 1] : null;
  }
  if (!tabs.size) createTab({});
  layout();
  pushTabs();
}

// A page opened a new tab/window: recordings and runs follow it.
function onPopupOpened(openerTab, newTab) {
  if (recording && recording.tabId === openerTab.id) {
    recording.tabId = newTab.id;
    sendUI('rec:state', { recording: true, tabId: newTab.id, mode: recording.mode });
  }
  if (runner) runner.onNewTab(openerTab.view.webContents, newTab);
}

function adoptFirefoxPopup(openerWc, wc) {
  const opener = [...tabs.values()].find((t) => t.view.webContents === openerWc);
  if (!opener) return;
  const id = nextTabId++;
  const view = { external: true, webContents: wc, setVisible() {}, setBounds() {} };
  const tab = { id, view, engine: 'firefox', profileId: opener.profileId, title: 'Loading…', url: '', favicon: null, loading: true, openerId: opener.id };
  tabs.set(id, tab);
  const upd = () => { tab.url = wc.getURL() === 'about:blank' ? '' : wc.getURL(); tab.title = wc.getTitle() || tab.url || 'New tab'; pushTabs(); layout(); };
  wc.on('page-title-updated', upd);
  wc.on('did-stop-loading', () => { tab.loading = false; upd(); });
  wc.on('did-navigate', (_e, u) => {
    upd();
    if (recording && recording.tabId === id && u !== 'about:blank') recSend('rec:navigated', { tabId: id, url: u, ts: Date.now() });
  });
  wc.on('destroyed', () => { if (tabs.has(id)) closeTab(id, { fromPage: true }); });
  activateTab(id);
  onPopupOpened(opener, tab);
}

function normalizeUrl(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^(https?|file|about|data):/i.test(s)) return s;
  if (/^localhost(:\d+)?(\/|$)/i.test(s) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s)) return `https://${s}`;
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
}

// ------------------------------------------------------------------ recorder
function broadcastMode(tabId, mode) {
  const t = tabs.get(tabId);
  if (!t) return;
  for (const f of t.view.webContents.mainFrame.framesInSubtree) {
    try { f.send('rec:mode', mode); } catch {}
  }
}

function startRecording(tabId) {
  if (recording) broadcastMode(recording.tabId, 'off');
  recording = { tabId, mode: 'record' };
  broadcastMode(tabId, 'record');
  const t = tabs.get(tabId);
  sendUI('rec:state', { recording: true, tabId, mode: 'record', url: t ? t.view.webContents.getURL() : '', profileId: t && t.profileId });
}

function stopRecording() {
  if (!recording) return;
  broadcastMode(recording.tabId, 'off');
  sendUI('rec:state', { recording: false });
  recording = null;
}

// Recorder events are delivered in order, even when one of them needs a moment
// (a typed password is stored encrypted before its step is shown).
let recQueue = Promise.resolve();
function recSend(channel, payload) {
  recQueue = recQueue.then(() => sendUI(channel, payload)).catch(() => {});
}

ipcMain.on('rec:step', (e, step) => {
  if (!recording) return;
  const t = tabs.get(recording.tabId);
  if (!t || e.sender !== t.view.webContents) return;
  const frame = e.senderFrame;
  if (frame && frame !== t.view.webContents.mainFrame && step.target) step.target.frame = frame.url;
  // a picked element goes to the UI before the mode switches back, so the waiting pick gets it
  if (step.type === 'picked') sendUI('rec:step', step);
  if (recording.mode.startsWith('pick-') && step.type !== 'notice') {
    // one pick per click, then go back to normal recording
    recording.mode = 'record';
    broadcastMode(recording.tabId, 'record');
    sendUI('rec:state', { recording: true, tabId: recording.tabId, mode: 'record' });
  }
  if (step.type === 'picked') return;
  const raw = step.raw_value;
  delete step.raw_value; // never let the typed password reach the UI, the draft or a flow
  recQueue = recQueue.then(async () => {
    if (raw) {
      try { step.secret_ref = (await api('POST', '/secrets', { value: raw })).id; } catch (err) { console.error('secret', err.message); }
    }
    sendUI('rec:step', step);
  }).catch(() => {});
});

function recModeFor(sender) {
  if (!recording) return 'off';
  const t = tabs.get(recording.tabId);
  return t && sender === t.view.webContents ? recording.mode : 'off';
}
ipcMain.handle('rec:get-mode', (e) => recModeFor(e.sender));

ipcMain.on('page:stealth-config', (e) => {
  e.returnValue = settings.stealth === false ? null : {
    brands: ID.brands, fullVersionList: ID.fullVersionList, platform: ID.platform,
    platformVersion: ID.platformVersion, languages: ID.languages, hardwareConcurrency: ID.hardwareConcurrency,
  };
});

// ------------------------------------------------------------------ runner
let runner = null;

async function tabForProfile(profileId) {
  // Reuse an open tab of this profile, otherwise open a new one (in the background).
  for (const t of tabs.values()) {
    if (t.profileId === profileId && !(recording && recording.tabId === t.id)) {
      activateTab(t.id);
      return t;
    }
  }
  if (profileId && !profiles.has(profileId)) await refreshProfiles();
  return await createTab({ url: 'about:blank', profileId, activate: true });
}

// ------------------------------------------------------------------ IPC from UI
function fromUI(e) { return uiView && e.sender === uiView.webContents; }
function handle(channel, fn) {
  ipcMain.handle(channel, async (e, ...args) => {
    if (!fromUI(e)) throw new Error('forbidden');
    return fn(...args);
  });
}

handle('backend:info', () => ({ port: backend.port, token: backend.token, platform: process.platform, chrome: process.versions.chrome, version: app.getVersion() }));
handle('tabs:list', () => ({ tabs: [...tabs.values()].map(tabInfo), activeTabId }));
handle('tabs:create', async ({ url, profileId } = {}) => tabInfo(await createTab({ url: normalizeUrl(url), profileId })));
handle('tabs:close', (id) => closeTab(id));
handle('tabs:activate', (id) => activateTab(id));
handle('tabs:navigate', (id, input) => {
  const t = tabs.get(id ?? activeTabId);
  if (!t) return;
  const u = normalizeUrl(input);
  if (!u) return;
  t.url = u;
  t.view.webContents.loadURL(u).catch(() => {});
  if (t.view.external) t.view.webContents.focus();
  layout();
});
handle('tabs:back', (id) => { const t = tabs.get(id ?? activeTabId); if (t && t.view.webContents.navigationHistory.canGoBack()) t.view.webContents.navigationHistory.goBack(); });
handle('tabs:forward', (id) => { const t = tabs.get(id ?? activeTabId); if (t && t.view.webContents.navigationHistory.canGoForward()) t.view.webContents.navigationHistory.goForward(); });
handle('tabs:reload', (id) => { const t = tabs.get(id ?? activeTabId); if (t) t.view.webContents.reload(); });
handle('tabs:set-profile', async (id, profileId) => {
  // Profiles are isolated cookie jars; switching means reopening the URL in a new tab.
  const t = tabs.get(id ?? activeTabId);
  if (t && (t.profileId || null) === (profileId || null)) return tabInfo(t); // nothing to change
  await refreshProfiles();
  const url = t ? t.view.webContents.getURL() : '';
  const nt = await createTab({ url: url === 'about:blank' ? '' : url, profileId });
  if (t) closeTab(t.id);
  return tabInfo(nt);
});
handle('ui:page-bounds', (rect) => {
  pageBounds = rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) } : null;
  layout();
});
handle('profiles:refresh', () => refreshProfiles());
handle('profiles:clear-data', async (profileId) => {
  const ses = session.fromPartition(partitionFor(profileId));
  await ses.clearStorageData();
  await ses.clearCache();
  return true;
});
handle('settings:refresh', () => refreshSettings());
handle('rec:start', (tabId) => startRecording(tabId ?? activeTabId));
handle('rec:stop', () => stopRecording());
handle('rec:mode', (mode) => {
  if (!recording) return;
  recording.mode = mode;
  broadcastMode(recording.tabId, mode);
  sendUI('rec:state', { recording: true, tabId: recording.tabId, mode });
});
handle('runner:run', (opts) => runner.runMany(opts));
handle('template:preview', (str, vars) => template.preview(str, { today: new Date().toISOString().slice(0, 10), now: new Date().toISOString(), ...(vars || {}) }));
handle('engine:status', () => ({ firefoxInstalled: !!(firefox && firefox.installed()), defaultEngine: settings.default_engine || 'chromium' }));
handle('engine:install-firefox', async () => {
  if (firefox.installed()) return true;
  await firefox.install((line) => sendUI('engine:progress', { line }));
  return true;
});
handle('tabs:show-firefox', (id) => { const t = tabs.get(id ?? activeTabId); if (t && t.view.external) t.view.webContents.focus(); });
handle('runner:stop', (runId) => runner.stop(runId));
handle('runner:resume', (runId, action) => runner.resume(runId, action));
handle('runner:test-step', async ({ step, profileId = null, row = null } = {}) => {
  const t = tabs.get(activeTabId);
  if (!t || !t.url) return { ok: false, error: 'Open the page first (the step runs on the current tab)' };
  return runner.testStep({ tab: t, step, profileId: profileId ?? t.profileId, row });
});
handle('shell:open', (url) => { if (/^https?:/.test(url)) shell.openExternal(url); });
handle('file:pick', async ({ multiple = true } = {}) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', ...(multiple ? ['multiSelections'] : [])] });
  return r.canceled ? [] : r.filePaths;
});
handle('file:save', async ({ name, content, base64, defaultPath }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: defaultPath || path.join(app.getPath('downloads'), name) });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, base64 ? Buffer.from(content, 'base64') : content);
  return r.filePath;
});

// ------------------------------------------------------------------ app lifecycle
function serveUI() {
  const root = app.isPackaged ? path.join(process.resourcesPath, 'app-ui') : path.resolve(__dirname, '..', '..', 'frontend', 'out');
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    let rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    let file = path.join(root, rel);
    if (!file.startsWith(root)) return new Response('forbidden', { status: 403 });
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
    if (!fs.existsSync(file)) file = path.join(root, 'index.html');
    return net.fetch(pathToFileURL(file).toString());
  });
}

async function createWindow() {
  win = new BaseWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: 'AutoBrowser',
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? true : { color: '#00000000', symbolColor: '#3a3f4b', height: 44 },
    backgroundColor: '#dfe9ee',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
  });
  uiView = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  uiView.setBackgroundColor('#00000000');
  win.contentView.addChildView(uiView);
  uiView.webContents.loadURL(DEV ? UI_DEV_URL : `${UI_ORIGIN}/`);
  uiView.webContents.setWindowOpenHandler(({ url }) => { createTab({ url }); return { action: 'deny' }; });
  uiView.webContents.on('will-navigate', (e) => e.preventDefault());
  if (DEV) uiView.webContents.openDevTools({ mode: 'detach' });
  win.on('resize', layout);
  win.on('closed', () => { win = null; });
  layout();
  createTab({});
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  serveUI();
  try {
    backend = await startBackend(app);
  } catch (e) {
    dialog.showErrorBox('AutoBrowser backend failed to start', String(e.message || e));
    app.quit();
    return;
  }
  await Promise.all([refreshProfiles(), refreshSettings()]);
  configureSession(partitionFor(null), null);
  firefox = new FirefoxEngine({
    browsersPath: process.env.AB_BROWSERS || path.join(app.getPath('userData'), 'browsers'),
    profilesPath: path.join(app.getPath('userData'), 'firefox-profiles'),
    hooks: {
      // page script -> main (same channels as the Chromium preload uses)
      onSend: (wc, frame, channel, args) => ipcMain.emit(channel, { sender: wc, senderFrame: frame, returnValue: null }, ...args),
      onInvoke: (wc, channel) => (channel === 'rec:get-mode' ? recModeFor(wc) : null),
      onPopup: (openerWc, wc) => adoptFirefoxPopup(openerWc, wc),
      onDownload: (wc, download) => {
        // not expected by a run: save to Downloads like the built-in browser
        const target = uniqueDownloadPath(app.getPath('downloads'), download.suggestedFilename());
        download.saveAs(target).then(() => sendUI('download:done', { file: target, state: 'completed' })).catch(() => {});
        noteRecordedDownload(wc, download.suggestedFilename());
      },
    },
  });
  if (process.env.AB_TEST) global.__abTest = { tabs, get firefox() { return firefox; } }; // end-to-end tests only
  runner = new Runner({
    tabForProfile,
    api,
    emit: sendUI,
    speed: () => Number(settings.human_speed) || 1,
    expectDownload,
    downloadsDir: () => app.getPath('downloads'),
    documentsDir: () => app.getPath('documents'),
    closeTab: (wc) => { const t = [...tabs.values()].find((x) => x.view.webContents === wc); if (t) closeTab(t.id); },
    showTab: (wc) => { const t = [...tabs.values()].find((x) => x.view.webContents === wc); if (t) activateTab(t.id); },
    // a run needs a person: show its tab, flash the taskbar, notify
    onPause: (ctx, info) => {
      const t = [...tabs.values()].find((x) => x.view.webContents === ctx.wc);
      if (t) activateTab(t.id);
      if (win) { win.flashFrame(true); setTimeout(() => win && win.flashFrame(false), 15000); }
      try {
        if (Notification.isSupported()) {
          const n = new Notification({ title: 'AutoBrowser needs you', body: info.message, silent: false });
          n.on('click', () => { if (win) win.focus(); });
          n.show();
        }
      } catch {}
    },
  });
  await createWindow();
});

app.on('window-all-closed', () => {
  if (backend) backend.stop();
  app.quit();
});
app.on('before-quit', () => { if (backend) backend.stop(); if (firefox) firefox.closeAll(); });
