// Electron-omhulsel voor World of Macedonia (#105).
//
// De web-build blijft de bron: dist/ wordt via het eigen app://-protocol geserveerd
// (geen file://, zodat ES-modules, workers en localStorage werken zoals in de
// browser). De app is daarmee een runner, geen tweede implementatie — dezelfde
// afspraak als bij de dedicated server.
//
// Alleen Node/Electron: dit bestand hoort niet in de web-build.

const { app, BrowserWindow, protocol } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

/** Waar dist/ staat: in dev naast de repo, in de packaged app in resources/. */
const webRoot = app.isPackaged
  ? path.join(process.resourcesPath, 'dist')
  : path.join(__dirname, '..', 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function contentType(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/** Lees een bestand binnen webRoot; null bij een onveilig of onbekend pad. */
async function readWebFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const rel = clean === '/' || clean === '' ? '/index.html' : clean;
  const file = path.resolve(webRoot, '.' + rel);
  if (file !== webRoot && !file.startsWith(webRoot + path.sep)) return null;
  try {
    return { file, data: await fs.promises.readFile(file) };
  } catch {
    return null;
  }
}

// Een eigen, veilig protocol: standaard en secure, zodat het als origin telt en
// localStorage per app bewaard blijft.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

/**
 * Proefmodus voor de controle: serveer dist/ op een HTTP-poort zonder venster,
 * print de URL en blijf draaien. Zo kan een check bewijzen dat de packaged app
 * dezelfde bestanden kan leveren, ook op een machine zonder scherm.
 */
function startProbe() {
  const port = Number(process.env.WOM_PROBE_PORT || 0);
  const server = http.createServer(async (request, response) => {
    const found = await readWebFile(request.url || '/');
    if (!found) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('niet gevonden\n');
      return;
    }
    response.writeHead(200, {
      'content-type': contentType(found.file),
      'cache-control': 'no-store',
    });
    response.end(found.data);
  });
  server.listen(port, '127.0.0.1', () => {
    const address = server.address();
    console.log(`PROBE http://127.0.0.1:${address.port}/`);
  });
  return server;
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#101820',
    title: 'World of Macedonia',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.loadURL('app://wom/index.html');
  // Een fout in de pagina moet zichtbaar zijn in de console van de app, niet
  // stil een zwart venster geven.
  window.webContents.on('console-message', (_event, _level, message) => {
    if (/error/i.test(message)) console.error('pagina:', message);
  });
  return window;
}

const probeMode = process.argv.includes('--probe');

app.whenReady().then(() => {
  if (probeMode) {
    startProbe();
    return;
  }
  protocol.handle('app', async (request) => {
    const found = await readWebFile(new URL(request.url).pathname);
    if (!found) return new Response('niet gevonden', { status: 404 });
    return new Response(found.data, {
      headers: { 'content-type': contentType(found.file), 'cache-control': 'no-store' },
    });
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

// Bewust geen fetch naar buiten hier: de app laadt alles lokaal.
void pathToFileURL;
