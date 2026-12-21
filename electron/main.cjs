// Desktop wrapper. Runs the same Express server inside the app on this computer
// and shows it in a window. Each person signs in with their own Google account:
// the sign-in page opens in their browser (Google refuses to show it inside an
// app window) and the app carries on once they are back.
const { app, BrowserWindow, dialog, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const seedDir = app.isPackaged
  ? path.join(process.resourcesPath, 'seed')
  : path.join(__dirname, '..', 'desktop-bundle');

// Google only sends people back to an address registered for the project, and
// http://localhost:3000 is the registered one. Another port means no Google sign-in.
const GOOGLE_PORT = 3000;

let base = null;
let local = null; // the same server by number, for the app's own checks

function listenOn(port) {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(port, '127.0.0.1', () => {
      const got = s.address().port;
      s.close(() => resolve(got));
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

async function startServer() {
  const config = readSeedConfig();
  const port = await listenOn(config.port || GOOGLE_PORT).catch(() => null);
  const usePort = port || (await listenOn(0));
  base = `http://localhost:${usePort}`;
  local = `http://127.0.0.1:${usePort}`;
  // Everything the app writes lives in the person's own app-data folder, never in a hosted database.
  const dataDir = app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true });
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  Object.assign(process.env, {
    PORT: String(usePort),
    HOST: '127.0.0.1', // never reachable from other computers on the network
    APP_BASE_URL: base,
    DATABASE_PATH: path.join(dataDir, 'eutaktos.db'),
    MESSAGING_PROVIDER: 'inapp',
    DESKTOP_APP: '1',
    // If something else holds the registered port, the app still opens, with the demo chapter only.
    GOOGLE_CLIENT_ID: port ? config.googleClientId || '' : '',
    GOOGLE_CLIENT_SECRET: port ? config.googleClientSecret || '' : '',
  });
  await import(pathToFileURL(path.join(__dirname, '..', 'src', 'server.js')).href);
  await waitFor(local + '/api/state');
}

function getState() {
  return new Promise((resolve) => {
    http.get(local + '/api/state', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve({}); } });
    }).on('error', () => resolve({}));
  });
}

// After sending the person to Google in their browser, wait for them to come back signed in.
let watching = null;
function watchForSignIn() {
  clearInterval(watching);
  const until = Date.now() + 10 * 60 * 1000;
  watching = setInterval(async () => {
    const state = await getState();
    if (state.signedIn && state.chapter?.storage === 'google') {
      clearInterval(watching);
      const [win] = BrowserWindow.getAllWindows();
      if (win) { win.loadURL(base + '/?start=1'); win.show(); win.focus(); app.focus({ steal: true }); }
    } else if (Date.now() > until) clearInterval(watching);
  }, 1000);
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
    if (url.startsWith(base + '/auth/google')) {
      e.preventDefault();
      shell.openExternal(url);
      return watchForSignIn();
    }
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
