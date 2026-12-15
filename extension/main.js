// main.js - runs inside the Claude Bridge panel (a small Chromium page with Node.js).
// Phase 1 spike: start an HTTP server on 127.0.0.1:47821. POST /eval runs one fixed,
// harmless Dreamweaver script and returns Dreamweaver's version and the current site.

var PORT = 47821;
var HOST = '127.0.0.1'; // localhost only, so nothing outside this PC can connect

// With --mixed-context, Node's require() is available directly in the page.
var http = (typeof require === 'function') ? require('http') : cep_node.require('http');

// Show a line in the panel (and in DevTools).
function log(msg) {
  console.log(msg);
  var el = document.getElementById('log');
  el.textContent = (new Date().toLocaleTimeString() + '  ' + msg + '\n' + el.textContent).slice(0, 4000);
}

// Run a script in Dreamweaver's own JavaScript engine (where dw, site, DWfile live).
// window.__adobe_cep__.evalScript is what Adobe's CSInterface.js uses under the hood.
function evalInDreamweaver(script, callback) {
  window.__adobe_cep__.evalScript(script, callback);
}

// The spike's test script. It builds a string by hand instead of using JSON,
// because we don't know yet whether Dreamweaver's engine has JSON.
var SPIKE_SCRIPT =
  '(function(){ try {' +
  '  var v = dw.appVersion;' +
  '  var s = site.getCurrentSite();' +
  '  var hasJSON = (typeof JSON !== "undefined");' +
  '  return "version=" + v + "|site=" + s + "|hasJSON=" + hasJSON;' +
  '} catch (e) { return "ERROR: " + e; } })()';

var server = http.createServer(function (req, res) {
  if (req.method === 'POST' && req.url === '/eval') {
    evalInDreamweaver(SPIKE_SCRIPT, function (result) {
      log('eval -> ' + result);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: result }));
    });
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'not found' }));
  }
});

server.on('error', function (err) {
  document.getElementById('status').textContent = 'server error: ' + err.message;
  log('server error: ' + err.message);
});

server.listen(PORT, HOST, function () {
  document.getElementById('status').textContent = 'listening on ' + HOST + ':' + PORT;
  log('listening');
});
