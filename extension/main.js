// main.js - runs inside the Claude Bridge panel (a small Chromium page with Node.js).
//
// What it does:
//   1. Reads the shared config (%APPDATA%\dreamweaver-mcp\config.json): token, port, allow_eval.
//   2. Loads host\dw_ops.js into Dreamweaver's own JS engine (where dw, site, DWfile live).
//   3. Runs a small HTTP server on 127.0.0.1 that accepts  POST /call {token, op, args}.
//   4. Runs ONE call at a time, with a timeout, and only ops from the whitelist below.

var http = require('http');
var fs = require('fs');
var path = require('path');
var nodeCrypto = require('crypto');   // not named 'crypto': the browser already has a global called that

var HOST = '127.0.0.1';              // localhost only: nothing outside this PC can connect
var MAX_BODY = 64 * 1024;            // refuse requests bigger than 64 KB
var TIMEOUT_MS = 20000;              // give up on a Dreamweaver call after 20 seconds

// Only these ops can ever run. Anything else is rejected before Dreamweaver sees it.
var OPS = ['status', 'list_sites', 'set_site', 'open', 'get_source', 'save', 'close',
           'refresh', 'update_template_pages', 'put', 'eval'];
// (check_links was dropped: Dreamweaver's API can start a link check but cannot return the results.)

// ---------- small helpers ----------

function log(msg) {
  console.log(msg);
  var el = document.getElementById('log');
  if (el) el.textContent = (new Date().toLocaleTimeString() + '  ' + msg + '\n' + el.textContent).slice(0, 3000);
}
function setStatus(msg) {
  var el = document.getElementById('status');
  if (el) el.textContent = msg;
}

// Read config.json fresh each time, so editing allow_eval takes effect without a restart.
// NEVER log the token.
function readConfig() {
  var file = path.join(process.env.APPDATA, 'dreamweaver-mcp', 'config.json');
  var cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { token: String(cfg.token || ''), port: cfg.port || 47821, allow_eval: cfg.allow_eval === true };
}

// Compare two strings in constant time (so timing can't leak the token).
function tokensMatch(a, b) {
  var ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && ba.length > 0 && nodeCrypto.timingSafeEqual(ba, bb);
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

// ---------- talking to Dreamweaver ----------

// Run a script string in Dreamweaver's engine. Adobe's CSInterface uses this same call.
function evalInDreamweaver(script, callback) {
  window.__adobe_cep__.evalScript(script, callback);
}

var loadedStamp = null;
// Load dw_ops.js (defines the global DWB object) into Dreamweaver. It is loaded again
// whenever the file changes, so edits to it are picked up without restarting anything.
function ensureOpsLoaded(callback) {
  var file = path.join(__dirname, 'host', 'dw_ops.js');
  var stamp = String(fs.statSync(file).mtimeMs);
  if (loadedStamp === stamp) return callback(null);
  var code = fs.readFileSync(file, 'utf8');
  evalInDreamweaver(code + '\n"loaded"', function (r) {
    if (r === 'loaded') { loadedStamp = stamp; callback(null); }
    else callback('Could not load dw_ops.js into Dreamweaver: ' + r);
  });
}

// Run one op. callback(responseObject) is called exactly once.
function runOp(op, args, callback) {
  var done = false;
  function finish(obj) { if (!done) { done = true; clearTimeout(timer); callback(obj); } }
  var timer = setTimeout(function () {
    finish({ ok: false, error: 'Timed out after 20 seconds. Dreamweaver may be showing a dialog that needs you.' });
  }, TIMEOUT_MS);

  ensureOpsLoaded(function (err) {
    if (err) return finish({ ok: false, error: err });
    // JSON.stringify output is also a valid JS literal, so Dreamweaver (which has no JSON)
    // can read the args directly. U+2028/2029 are escaped because old JS engines choke on them.
    var lit = JSON.stringify(args || {})
      .split(String.fromCharCode(0x2028)).join('\\u2028')
      .split(String.fromCharCode(0x2029)).join('\\u2029');
    evalInDreamweaver('DWB.run(' + JSON.stringify(op) + ',' + lit + ')', function (raw) {
      try { finish(JSON.parse(raw)); }
      catch (e) { finish({ ok: false, error: 'Unexpected reply from Dreamweaver: ' + String(raw).slice(0, 200) }); }
    });
  });
}

// ---------- one call at a time ----------

var queue = Promise.resolve();
function enqueue(op, args) {
  var p = queue.then(function () {
    return new Promise(function (resolve) { runOp(op, args, resolve); });
  });
  queue = p.catch(function () {});
  return p;
}

// ---------- the HTTP server ----------

function handle(req, res) {
  if (req.method !== 'POST' || req.url !== '/call') return send(res, 404, { ok: false, error: 'not found' });

  var size = 0, chunks = [], tooBig = false;
  req.on('data', function (c) {
    size += c.length;
    if (size > MAX_BODY) { tooBig = true; req.destroy(); } else chunks.push(c);
  });
  req.on('end', function () {
    if (tooBig) return;
    try { handleBody(req, res, chunks); }
    catch (e) { log('handler error: ' + e.message); send(res, 500, { ok: false, error: 'bridge error: ' + e.message }); }
  });
}

// Checks the request and, if it is allowed, queues the op.
function handleBody(req, res, chunks) {
  var msg, cfg;
  try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch (e) { return send(res, 400, { ok: false, error: 'bad JSON' }); }
  try { cfg = readConfig(); }
  catch (e) { return send(res, 500, { ok: false, error: 'bridge config.json missing or unreadable' }); }

  if (!tokensMatch(msg.token, cfg.token)) return send(res, 401, { ok: false, error: 'bad token' });
  if (OPS.indexOf(msg.op) < 0) return send(res, 400, { ok: false, error: 'unknown op: ' + msg.op });
  if (msg.op === 'eval' && !cfg.allow_eval) {
    return send(res, 403, { ok: false, error: 'eval is off. Set allow_eval to true in config.json to enable it.' });
  }
  log('op: ' + msg.op);
  enqueue(msg.op, msg.args).then(function (out) { send(res, 200, out); });
}

try {
  var cfg0 = readConfig();
  // If this page was reloaded, Node keeps the old server alive. Close it so the port frees up.
  // (Stored on the http module itself, because that is shared between page reloads.)
  if (http.__dwbServer) { try { http.__dwbServer.close(); } catch (e) {} }
  var server = http.createServer(handle);
  http.__dwbServer = server;
  server.on('error', function (err) {
    setStatus('server error: ' + err.message + (err.code === 'EADDRINUSE' ? ' (port in use)' : ''));
    log('server error: ' + err.message);
  });
  server.listen(cfg0.port, HOST, function () {
    setStatus('listening on ' + HOST + ':' + cfg0.port);
    log('listening');
  });
} catch (e) {
  setStatus('cannot start: config.json missing (run install.ps1)');
  log('cannot start: ' + e.message);
}
