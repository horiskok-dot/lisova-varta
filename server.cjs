'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { openJournalStore, createJournalApi } = require('./server/journal.cjs');

function mobilePreview(url) {
  const width = Math.max(320, Math.min(1440, Number(url.searchParams.get('width')) || 390));
  const height = Math.max(600, Math.min(1000, Number(url.searchParams.get('height')) || 800));
  return new Response(`<!doctype html>
    <html lang="ru"><title>Проверка · ${width} px</title>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <body style="margin:0;background:#dfe6e1;display:grid;place-items:center;min-height:100vh">
    <iframe title="Мобильная версия ${width} пикселей" src="/"
      style="border:1px solid #aabdb0;width:${width}px;height:${height}px;max-height:calc(100vh - 16px);background:white"></iframe>
    </body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

(async () => {
  const code = fs.readFileSync(path.join(__dirname, 'dist/server/index.js'), 'utf8');
  const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  const { default: worker } = await import(moduleUrl);
  const store = openJournalStore();
  const journalApi = createJournalApi(store);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let response;
      if (url.pathname === '/__qa/mobile') {
        response = mobilePreview(url);
      } else if (url.pathname === '/api/journal') {
        const options = { method: req.method, headers: req.headers };
        if (req.method === 'PUT') {
          options.body = Readable.toWeb(req);
          options.duplex = 'half';
        }
        response = await journalApi(new Request(url, options));
      } else {
        response = await worker.fetch(new Request(url, { method: req.method }));
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end('Server error');
    }
  });
  server.on('close', () => store.close());
  server.listen(Number(process.env.FOREST_PORT || 4173), process.env.FOREST_HOST || '127.0.0.1', () => {
    console.log('Forest Watch · port ' + server.address().port);
  });
})();
