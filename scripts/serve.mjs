// Minimal static server for the built web version (dist/). No dependencies.
// Usage: node scripts/serve.mjs   (PORT env optional, default 8123)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist');
const port = Number(process.env.PORT || 8123);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
};

createServer(async (req, res) => {
  const url = (req.url || '/').split('?')[0];
  const rel = url === '/' ? '/index.html' : url;
  try {
    const path = join(root, decodeURIComponent(rel));
    const data = await readFile(path);
    // Never cache: a browser check that reuses a profile must not get yesterday's
    // bundle out of the HTTP cache, or it tests code that no longer exists.
    res.writeHead(200, {
      'content-type': types[extname(path)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
}).listen(port, () => console.log(`dist op http://localhost:${port}`));
