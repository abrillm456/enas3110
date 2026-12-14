// Desktop wrapper. Runs the same Express server inside the app on a private
// local port and shows it in a window. If the build carries a seed (see
// scripts/prepare-desktop.mjs), the app opens already connected to that
// chapter's Google Drive, with no sign-in.
const { app, BrowserWindow, dialog, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const seedDir = app.isPackaged
  ? path.join(process.resourcesPath, 'seed')
  : path.join(__dirname, '..', 'desktop-bundle');

let base = null;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function waitFor(url, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      http.get(url, (res) => { res.resume(); resolve(); }).on('error', () => {
        if (Date.now() - started > timeoutMs) return reject(new Error('The local server did not start.'));
        setTimeout(check, 150);
      });
    };
    check();
  });
}

function readSeedConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(seedDir, 'config.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** Everything the app writes lives in the user's own app-data folder. */
function prepareData(config) {
  const dataDir = app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'eutaktos.db');
  const seedDb = path.join(seedDir, 'eutaktos.db');
  const marker = path.join(dataDir, 'seed-version');
  const have = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : '';
  // A newer build replaces the saved copy, so a refreshed Drive connection takes effect.
  if (fs.existsSync(seedDb) && config.builtAt && have !== config.builtAt) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
    fs.copyFileSync(seedDb, dbPath);
    fs.writeFileSync(marker, config.builtAt);
  }
  return dbPath;
}

async function startServer() {
  const config = readSeedConfig();
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  // The desktop app always keeps its data in its own local file, never in a hosted database.
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  Object.assign(process.env, {
    PORT: String(port),
    HOST: '127.0.0.1', // never reachable from other computers on the network
    APP_BASE_URL: base,
    DATABASE_PATH: prepareData(config),
    MESSAGING_PROVIDER: 'inapp',
    GOOGLE_CLIENT_ID: config.googleClientId || '',
    GOOGLE_CLIENT_SECRET: config.googleClientSecret || '',
    BUNDLED_CHAPTER_EMAIL: config.chapterEmail || '',
  });
  await import(pathToFileURL(path.join(__dirname, '..', 'src', 'server.js')).href);
  await waitFor(base + '/api/state');
}

const isOurs = (url) => base && url.startsWith(base + '/');

// Pages of the app open in app windows; Google Docs and other outside links
// open in the person's own browser, where they are signed in.
app.on('web-contents-created', (event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) {
      const texting = url.startsWith(base + '/text');
      return {
        action: 'allow',
        overrideBrowserWindowOptions: texting ? { width: 400, height: 700, title: 'Texts' } : { width: 900, height: 800 },
      };
    }
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    if (isOurs(url)) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
});

function openMainWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 800,
    minHeight: 600,
    title: 'Eutaktos',
    backgroundColor: '#F4B8C5',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL(base + '/?start=1');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(async () => {
    try {
      await startServer();
      openMainWindow();
    } catch (err) {
      dialog.showErrorBox('Eutaktos could not start', String(err?.stack || err));
      app.quit();
    }
  });

  app.on('activate', () => {
    if (base && BrowserWindow.getAllWindows().length === 0) openMainWindow();
  });

  // The in-app text threads live in memory, so closing the last window ends the session.
  app.on('window-all-closed', () => app.quit());
}
