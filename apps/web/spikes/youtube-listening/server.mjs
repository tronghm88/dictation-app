// Spike T034: serves page.html (only that file) on the local network, so that a phone can open
// it. Usage: node server.mjs [port]. Stop it with Ctrl+C when the check is done.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';

const port = Number(process.argv[2] ?? 8788);
const page = new URL('page.html', import.meta.url);

createServer(async (req, res) => {
  if (req.url !== '/' && req.url !== '/page.html') return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(await readFile(page));
}).listen(port, '0.0.0.0', () => {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal);
  console.log(`http://localhost:${port}`);
  for (const a of addresses) console.log(`http://${a.address}:${port}`);
});
