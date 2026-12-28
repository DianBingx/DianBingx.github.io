const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const server = http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  }

  const [raw] = req.url.split('?', 1);
  try {
    let name = decodeURIComponent(raw);
    if (name.endsWith('/')) name += 'index.html';
    if (name !== '/index.html' && name !== '/style.css' && !name.startsWith('/assets/')) {
      return res.writeHead(404).end();
    }
    // Reject traversal, hidden files, Windows path aliases and private dependencies.
    const parts = name.slice(1).split('/');
    if (parts.some(part => !part || /^\.|[. ]$|[\\:\x00-\x1f]/.test(part)) ||
        parts.some(part => /^(node_modules|package(-lock)?\.json)$/i.test(part))) {
      return res.writeHead(404).end();
    }

    const file = path.join(__dirname, name);
    if (await fs.realpath(file) !== file) return res.writeHead(404).end();
    const stat = await fs.stat(file);
    if (stat.isDirectory()) {
      const location = raw + '/' + req.url.slice(raw.length);
      return res.writeHead(301, { Location: location }).end();
    }

    const type = types[path.extname(file).toLowerCase()];
    if (!stat.isFile() || !type) return res.writeHead(404).end();
    const data = req.method === 'HEAD' ? undefined : await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size }).end(data);
  } catch (error) {
    if (error instanceof URIError) return res.writeHead(400).end();
    const missing = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code);
    res.writeHead(missing ? 404 : 500).end();
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '127.0.0.1', () => {
  console.log('Server is running on http://localhost:' + server.address().port);
});
