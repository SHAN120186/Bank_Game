// Serves the build on a local address: players open the game by a link, and a page opened as a file is not the same thing.
// (Headless Chromium on a busy machine now and then loses what a file:// page has saved, or shows it to another tab much later.)
const http = require('http');
const path = require('path');
const fs = require('fs');

/** FILE=path/to/build.html in the environment picks another build. */
async function servePage() {
  const page = fs.readFileSync(path.resolve(process.env.FILE || path.join(__dirname, '..', '..', 'dist', 'index.html')));
  const srv = http.createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.statusCode = q.url === '/' ? 200 : 404;
    r.end(q.url === '/' ? page : '');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  srv.unref(); // does not keep a finished test alive
  return `http://127.0.0.1:${srv.address().port}/`;
}
module.exports = { servePage };
