#!/usr/bin/env node
// Lokaler Vorschau-Server für den statischen Mirror.
// Aufruf:  node serve.mjs [wurzelverzeichnis] [port]     (Default: aktuelles Verzeichnis, Port 8123)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize, resolve } from 'node:path';

const ROOT = resolve(process.argv[2] || '.');
const PORT = parseInt(process.argv[3] || '8123', 10);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject', '.ico': 'image/x-icon', '.webp': 'image/webp',
  '.avif': 'image/avif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf',
};

createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let f = normalize(join(ROOT, p));
  if (!f.startsWith(normalize(ROOT))) { res.writeHead(403); res.end(); return; }
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); res.end('404: ' + p); console.log('404', p); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(f).toLowerCase()] || 'application/octet-stream' });
  res.end(readFileSync(f));
}).listen(PORT, () => console.log(`Vorschau: http://localhost:${PORT}  (Wurzel: ${ROOT})`));
