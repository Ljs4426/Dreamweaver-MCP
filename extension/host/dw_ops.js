// dw_ops.js - runs INSIDE Dreamweaver's own JavaScript engine (old, ES3-style, NO built-in JSON).
// main.js sends this file to Dreamweaver once. After that every request is just
//   DWB.run("opName", {args})
// which returns a JSON string:  {"ok":true,"result":...}  or  {"ok":false,"error":"..."}
// Rules for this file: simple old-style JS only (var, function, no arrow functions, no let/const).

var DWB = {};

// ---------- tiny JSON writer (Dreamweaver has no JSON.stringify) ----------
DWB.json = function (v) {
  var t = typeof v;
  if (v === null || v === undefined) return 'null';
  if (t === 'number') return isFinite(v) ? String(v) : 'null';
  if (t === 'boolean') return v ? 'true' : 'false';
  if (t === 'string') {
    var s = '"';
    for (var i = 0; i < v.length; i++) {
      var c = v.charAt(i), n = v.charCodeAt(i);
      if (c === '"') s += '\\"';
      else if (c === '\\') s += '\\\\';
      else if (c === '\n') s += '\\n';
      else if (c === '\r') s += '\\r';
      else if (c === '\t') s += '\\t';
      else if (n < 32 || n > 126) { var h = n.toString(16); while (h.length < 4) h = '0' + h; s += '\\u' + h; }
      else s += c;
    }
    return s + '"';
  }
  if (v instanceof Array) {
    var a = [];
    for (var j = 0; j < v.length; j++) a.push(DWB.json(v[j]));
    return '[' + a.join(',') + ']';
  }
  var o = [];
  for (var k in v) { if (v.hasOwnProperty(k)) o.push(DWB.json(String(k)) + ':' + DWB.json(v[k])); }
  return '{' + o.join(',') + '}';
};

// ---------- Windows path <-> Dreamweaver file URL ----------
// Dreamweaver uses URLs like file:///C|/my%20site/index.html. We convert by hand because
// MMNotes.filePathToLocalURL does not encode spaces and localURLToFilePath does not decode them.
DWB.toUrl = function (p) {
  p = String(p);
  if (/^file:/i.test(p)) return p;
  var s = p.replace(/\\/g, '/');
  var m = /^([A-Za-z]):(.*)$/.exec(s);
  var rest = m ? m[2] : s;
  rest = encodeURI(rest).replace(/#/g, '%23').replace(/\?/g, '%3F');
  if (m) return 'file:///' + m[1].toUpperCase() + '|' + rest;
  return 'file:' + rest;
};
DWB.toPath = function (u) {
  if (!u) return null;
  u = String(u);
  if (!/^file:/i.test(u)) return u;
  var s = decodeURI(u.replace(/^file:\/\/\//i, ''));
  var m = /^([A-Za-z])[|:](.*)$/.exec(s);
  if (m) return m[1].toUpperCase() + ':' + m[2].replace(/\//g, '\\');
  return s.replace(/\//g, '\\');
};
// Compare two URLs ignoring case and "|" vs ":".
DWB.sameUrl = function (a, b) {
  function norm(x) { return String(x).replace(/^file:\/\/\//i, '').replace(/^([A-Za-z])\|/, '$1:').toLowerCase(); }
  return norm(a) === norm(b);
};

// ---------- helpers ----------
DWB.docs = function () {
  var list = dw.getDocumentList(), out = [];
  for (var i = 0; i < list.length; i++) out.push(list[i]);
  return out;
};
DWB.docUrl = function (doc) { return doc.URL || ''; };
DWB.isModified = function (doc) { try { return !!doc.isModified(); } catch (e) { return false; } };
DWB.findDoc = function (path) {
  var url = DWB.toUrl(path), docs = DWB.docs();
  for (var i = 0; i < docs.length; i++) { if (DWB.sameUrl(DWB.docUrl(docs[i]), url)) return docs[i]; }
  return null;
};
DWB.fail = function (msg) { throw new Error(msg); };
DWB.need = function (args, name) {
  if (args[name] === undefined || args[name] === null || args[name] === '') DWB.fail('missing argument: ' + name);
  return args[name];
};
DWB.siteName = function () { var n = site.getCurrentSite(); return n ? String(n) : null; };
DWB.localRoot = function () { var r = DWB.siteName() ? site.getLocalPathToFiles() : ''; return r ? String(r) : null; };
DWB.docInfo = function (doc) {
  var u = DWB.docUrl(doc);
  return { path: DWB.toPath(u), modified: DWB.isModified(doc) };
};

// ---------- the ops ----------
DWB.ops = {};

DWB.ops.status = function () {
  var docs = DWB.docs(), out = [], active = dw.getActiveWindow();
  for (var i = 0; i < docs.length; i++) {
    var info = DWB.docInfo(docs[i]);
    info.active = (docs[i] === active);
    out.push(info);
  }
  return { version: String(dw.appVersion), site: DWB.siteName(), local_root: DWB.localRoot(), documents: out };
};

DWB.ops.list_sites = function () {
  var names = site.getSites(), out = [];
  for (var i = 0; i < names.length; i++) out.push(String(names[i]));
  return { sites: out, current: DWB.siteName() };
};

DWB.ops.set_site = function (args) {
  var name = String(DWB.need(args, 'name')), names = site.getSites(), found = false;
  for (var i = 0; i < names.length; i++) { if (String(names[i]) === name) found = true; }
  if (!found) DWB.fail('No site named "' + name + '". Use list_sites to see the names.');
  site.setCurrentSite(name);
  return { site: DWB.siteName(), local_root: DWB.localRoot() };
};

DWB.ops.open = function (args) {
  var path = String(DWB.need(args, 'path')), url = DWB.toUrl(path);
  if (!DWfile.exists(url)) DWB.fail('File not found: ' + path);
  var doc = dw.openDocument(url);
  return DWB.docInfo(doc || DWB.findDoc(path));
};

DWB.ops.get_source = function (args) {
  var doc;
  if (args.path) {
    doc = DWB.findDoc(args.path);
    if (!doc) DWB.fail('That file is not open in Dreamweaver. Open it with dw_open first, or read it from disk.');
  } else {
    doc = dw.getActiveWindow();
    if (!doc) DWB.fail('No document is open in Dreamweaver.');
  }
  var info = DWB.docInfo(doc);
  info.source = doc.documentElement.outerHTML;
  return info;
};

DWB.ops.save = function (args) {
  var saved = [], i;
  if (args.all) {
    var docs = DWB.docs();
    for (i = 0; i < docs.length; i++) {
      if (DWB.isModified(docs[i])) { dw.saveDocument(docs[i]); saved.push(DWB.toPath(DWB.docUrl(docs[i]))); }
    }
  } else {
    var path = DWB.need(args, 'path'), doc = DWB.findDoc(path);
    if (!doc) DWB.fail('That file is not open in Dreamweaver.');
    dw.saveDocument(doc);
    saved.push(DWB.toPath(DWB.docUrl(doc)));
  }
  return { saved: saved };
};

DWB.ops.close = function (args) {
  var path = DWB.need(args, 'path'), doc = DWB.findDoc(path);
  if (!doc) DWB.fail('That file is not open in Dreamweaver.');
  // A changed document would make Dreamweaver ask "Save changes?" and block, so refuse instead.
  if (DWB.isModified(doc)) {
    DWB.fail('The file has unsaved changes. Save it first with dw_save, or close it yourself in Dreamweaver.');
  }
  dw.closeDocument(doc);
  return { closed: DWB.toPath(DWB.toUrl(path)) };
};

// Make Dreamweaver notice files that changed on disk: refresh the Files panel, then reload
// every open document that has no unsaved edits (close it and open it again, which never
// shows a dialog). Documents WITH unsaved edits are left alone and reported.
DWB.ops.refresh = function () {
  site.refresh('local');
  var docs = DWB.docs(), reloaded = [], skipped = [], keep = dw.getActiveWindow(), keepUrl = keep ? DWB.docUrl(keep) : null;
  var i, urls = [];
  for (i = 0; i < docs.length; i++) {
    var u = DWB.docUrl(docs[i]), p = DWB.toPath(u);
    if (!u) continue;
    if (DWB.isModified(docs[i])) { skipped.push(p); continue; }
    urls.push(u);
    dw.closeDocument(docs[i]);
    reloaded.push(p);
  }
  for (i = 0; i < urls.length; i++) dw.openDocument(urls[i]);
  // Put focus back on the document that was active before.
  if (keepUrl) { var back = DWB.findDoc(keepUrl); if (back) dw.setActiveWindow(back); }
  return { reloaded: reloaded, skipped_unsaved: skipped };
};

// List every file under a folder URL (recursive, capped so a huge folder can't hang us).
DWB.listFiles = function (folderUrl, out, depth) {
  if (depth > 6 || out.length > 2000) return out;
  var names = DWfile.listFolder(folderUrl);
  for (var i = 0; i < names.length; i++) {
    var u = folderUrl.replace(/\/$/, '') + '/' + encodeURI(names[i]);
    var attr = DWfile.getAttributes(u) || '';
    if (attr.indexOf('D') >= 0) DWB.listFiles(u, out, depth + 1);
    else out.push(u);
  }
  return out;
};

// Re-apply template(s) to the pages that use them, WITHOUT the Update Pages dialog:
// for each page, open it, run updateCurrentPage('template'), save it, close it again.
// args.template_path (optional): only pages built from that .dwt file.
DWB.ops.update_template_pages = function (args) {
  var root = DWB.localRoot();
  if (!root) DWB.fail('No site is selected. Use set_site first.');
  var rootUrl = DWB.toUrl(root).replace(/\/$/, '');
  var wanted = null;
  if (args.template_path) {
    var tUrl = DWB.toUrl(args.template_path);
    if (tUrl.toLowerCase().indexOf(rootUrl.toLowerCase()) !== 0) DWB.fail('The template is not inside the current site.');
    wanted = tUrl.substring(rootUrl.length).toLowerCase();       // e.g. /templates/main.dwt
    if (!DWfile.exists(tUrl)) DWB.fail('Template not found: ' + args.template_path);
    var open = DWB.findDoc(args.template_path);
    if (open && DWB.isModified(open)) DWB.fail('The template has unsaved changes. Save it first with dw_save.');
  }
  var files = DWB.listFiles(rootUrl, [], 0), updated = [], skipped = [], i;
  for (i = 0; i < files.length; i++) {
    var f = files[i];
    if (!/\.(html?|php|asp|aspx|cfm|jsp)$/i.test(f)) continue;
    var text = DWfile.read(f);
    if (!text) continue;
    var m = /InstanceBegin\s+template="([^"]+)"/i.exec(text);
    if (!m) continue;
    if (wanted && decodeURI(m[1]).toLowerCase() !== decodeURI(wanted)) continue;
    var wasOpen = DWB.findDoc(f), doc = wasOpen;
    if (wasOpen && DWB.isModified(wasOpen)) { skipped.push(DWB.toPath(f)); continue; }
    if (!doc) doc = dw.openDocument(f);
    doc.updateCurrentPage('template');
    if (DWB.isModified(doc)) dw.saveDocument(doc);
    if (!wasOpen) { var again = DWB.findDoc(f); if (again) dw.closeDocument(again); }
    updated.push(DWB.toPath(f));
  }
  return { updated: updated, skipped_unsaved: skipped };
};

// Upload files with the current site's SAVED remote settings. Nothing about the server
// (host, user, password) is ever read here; Dreamweaver uses its own stored settings.
// We pass "false" for "include dependent files" so Dreamweaver does not show its prompt.
DWB.ops.put = function (args) {
  var paths = args.paths;
  if (!paths || !paths.length) DWB.fail('missing argument: paths');
  if (!DWB.siteName()) DWB.fail('No site is selected. Use set_site first.');
  var urls = [], i;
  for (i = 0; i < paths.length; i++) {
    var u = DWB.toUrl(paths[i]);
    if (!DWfile.exists(u)) DWB.fail('File not found: ' + paths[i]);
    urls.push(u);
  }
  if (!site.canPut(urls)) {
    DWB.fail('Dreamweaver cannot upload these files. The site probably has no remote server set up, or the files are outside the site folder.');
  }
  site.put(urls, false);
  return { uploaded: paths.length, files: paths };
};

DWB.ops.eval = function (args) {
  return eval(String(DWB.need(args, 'code')));
};

// ---------- dispatcher ----------
DWB.run = function (op, args) {
  try {
    if (!DWB.ops.hasOwnProperty(op)) return DWB.json({ ok: false, error: 'op not implemented: ' + op });
    return DWB.json({ ok: true, result: DWB.ops[op](args || {}) });
  } catch (e) {
    return DWB.json({ ok: false, error: String(e.message || e) });
  }
};
