'use strict';
// Sube la versión de la app: el nombre del caché del service worker y el ?v= de los archivos
// en index.html, para que ningún celular mezcle archivos nuevos con viejos del caché.
// Uso: node herramientas/version.js   (suma 1)   o   node herramientas/version.js 12
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..');
const rutaSw = path.join(raiz, 'sw.js');
const rutaHtml = path.join(raiz, 'index.html');

let sw = fs.readFileSync(rutaSw, 'utf8');
const actual = Number((sw.match(/basquet-live-v(\d+)/) || [])[1] || 0);
const nueva = process.argv[2] ? Number(process.argv[2]) : actual + 1;
if (!Number.isInteger(nueva) || nueva < 1) { console.error('Versión inválida'); process.exit(1); }

sw = sw.replace(/basquet-live-v\d+/, 'basquet-live-v' + nueva);
fs.writeFileSync(rutaSw, sw);

let html = fs.readFileSync(rutaHtml, 'utf8');
html = html.replace(/((?:href|src)="(?:css|js)\/[^"?]+\.(?:css|js))(\?v=\d+)?"/g, '$1?v=' + nueva + '"');
fs.writeFileSync(rutaHtml, html);

console.log('Versión ' + actual + ' → ' + nueva);
