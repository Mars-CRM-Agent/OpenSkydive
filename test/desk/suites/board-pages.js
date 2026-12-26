// Serves the screen-board practice pages (bench/board/pages on the screen-board branch) to this test's own Edge:
// file:// pages ask to confirm each load. node board-pages.js <pages folder> [port]
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const dir = process.argv[2], port = Number(process.argv[3] || 8776);
http.createServer((req, res) => {
  const f = path.join(dir, path.normalize(decodeURIComponent(req.url.split("?")[0])).replace(/^(\.\.[/\\])+/, ""));
  fs.readFile(f, (e, b) => {
    if (e) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": f.endsWith(".css") ? "text/css" : "text/html; charset=utf-8" }); res.end(b);
  });
}).listen(port, "127.0.0.1");
