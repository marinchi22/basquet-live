// Servidor estático mínimo para probar basquet-live en localhost.
const http = require('http'), fs = require('fs'), path = require('path');
const raiz = path.resolve(process.argv[2] || '.'), puerto = Number(process.argv[3] || 8090);
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(raiz, path.normalize(p));
  if (!f.startsWith(raiz)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('no encontrado'); }
    res.writeHead(200, { 'Content-Type': tipos[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(puerto, '127.0.0.1', () => console.log('Sirviendo ' + raiz + ' en http://127.0.0.1:' + puerto));
