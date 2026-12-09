
/* ============ 00-core.js ============ */

/* ===== 00-core.js · 基础工具 + 虚拟文件系统 ===== */
var Lab = {};
(function (L) {
  'use strict';

  /* ---------- 基础工具 ---------- */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function lpad(s, w) { s = String(s); while (s.length < w) s = ' ' + s; return s; }
  function rpad(s, w) { s = String(s); while (s.length < w) s += ' '; return s; }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function fmtLsTime(ms) { var d = new Date(ms); return MON[d.getMonth()] + ' ' + lpad(d.getDate(), 2) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function fmtFull(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  function human(n) {
    var u = ['', 'K', 'M', 'G', 'T', 'P'], i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? String(n) : (v < 10 ? v.toFixed(1) : String(Math.round(v)))) + u[i];
  }
  function blen(s) { return new TextEncoder().encode(String(s)).length; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function reEsc(s) { return String(s).replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&'); }

  /* ---------- ANSI 颜色 ---------- */
  var COL = { on: false };
  function c(code, s) { return COL.on ? '\x1b[' + code + 'm' + s + '\x1b[0m' : s; }
  var C = {
    red: function (s) { return c('31', s); }, green: function (s) { return c('32', s); },
    yellow: function (s) { return c('33', s); }, blue: function (s) { return c('34', s); },
    magenta: function (s) { return c('35', s); }, cyan: function (s) { return c('36', s); },
    grey: function (s) { return c('90', s); }, bold: function (s) { return c('1', s); },
    dim: function (s) { return c('2', s); }, inv: function (s) { return c('7', s); }
  };

  /* ---------- 错误 ---------- */
  var ERR = {
    ENOENT: 'No such file or directory', EACCES: 'Permission denied', ENOTDIR: 'Not a directory',
    EISDIR: 'Is a directory', ENOTEMPTY: 'Directory not empty', EEXIST: 'File exists',
    EINVAL: 'Invalid argument', EBUSY: 'Device or resource busy', EPERM: 'Operation not permitted',
    ELOOP: 'Too many levels of symbolic links', ENOSPC: 'No space left on device',
    EXDEV: 'Invalid cross-device link', ENOEXEC: 'Exec format error', EROFS: 'Read-only file system',
    ENAMETOOLONG: 'File name too long', EPIPE: 'Broken pipe', ENOTTY: 'Inappropriate ioctl for device'
  };
  function fail(code, p) { var e = new Error(ERR[code] || code); e.code = code; e.path = p || ''; throw e; }

  /* ---------- 节点 ---------- */
  function mk(t, n, o) {
    o = o || {};
    var now = o.now || 0;
    return {
      t: t, n: n,
      m: o.m !== undefined ? o.m : (t === 'd' ? 0o755 : (t === 'l' ? 0o777 : 0o644)),
      u: o.u || 0, g: o.g || 0,
      mt: o.mt || now, ct: o.ct || now, at: o.at || now,
      ino: o.ino || 0, nl: o.nl || 1,
      c: t === 'd' ? {} : (o.c !== undefined ? o.c : '')
    };
  }

  /* ---------- 路径 ---------- */
  function normalize(p) {
    var abs = p.charAt(0) === '/', out = [], parts = String(p).split('/');
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i];
      if (!s || s === '.') continue;
      if (s === '..') { if (out.length) out.pop(); continue; }
      out.push(s);
    }
    return ((abs ? '/' : '') + out.join('/')) || (abs ? '/' : '.');
  }
  function joinPath(a, b) { return normalize(a + '/' + b); }
  function dirName(p) {
    var s = normalize(p), i = s.lastIndexOf('/');
    return i <= 0 ? (s.charAt(0) === '/' ? '/' : '.') : s.slice(0, i);
  }
  function baseName(p) { var s = normalize(p); if (s === '/') return '/'; return s.slice(s.lastIndexOf('/') + 1); }

  /* ---------- 权限 ---------- */
  function perm(sys, n, bit) {
    if (!n) return false;
    if (sys.uid === 0) {
      if (bit === 1 && n.t === 'f') return (n.m & 0o111) !== 0;
      return true;
    }
    var bits;
    if (n.u === sys.uid) bits = (n.m >> 6) & 7;
    else if (sys.gids.indexOf(n.g) >= 0) bits = (n.m >> 3) & 7;
    else bits = n.m & 7;
    return (bits & bit) !== 0;
  }
  function canR(sys, n) { return perm(sys, n, 4); }
  function canW(sys, n) { return perm(sys, n, 2); }
  function canX(sys, n) { return perm(sys, n, 1); }

  /* ---------- 目录读取 ---------- */
  function eff(sys, n) { return (n && n.t === 'd' && n.mount) ? n.mount.root : n; }
  /* 挂载：把设备根节点挂到目录上，保存原内容以便卸载时恢复 */
  /* 沿路径找到挂载点节点本身（不经过 eff()，否则会落到设备根上） */
  function mountPointOf(sys, targetPath) {
    var abs = normalize(targetPath), comps = abs.split('/'), out = [];
    for (var i = 0; i < comps.length; i++) { if (comps[i] && comps[i] !== '.') out.push(comps[i]); }
    var cur = sys.root, curPath = '';
    for (var k = 0; k < out.length; k++) {
      var nx = child(sys, cur, out[k]);
      if (!nx) fail('ENOENT', curPath + '/' + out[k]);
      cur = nx; curPath += '/' + out[k];
      if (cur.t === 'd' && cur.mount) return { node: cur, path: curPath };
    }
    return { node: cur, path: curPath || '/' };
  }
  function doMount(sys, targetPath, devRoot, devName) {
    var r = resolve(sys, targetPath, { follow: true });
    var n = r.node;
    if (n.t !== 'd') fail('ENOTDIR', r.path);
    if (n.mount) fail('EBUSY', r.path);
    n.mount = { root: devRoot, dev: devName, shadow: n.c };
    return n;
  }
  function doUmount(sys, targetPath) {
    var r = mountPointOf(sys, targetPath);
    var n = r.node;
    if (!n.mount) fail('EINVAL', r.path);
    if (n.mount.shadow) n.c = n.mount.shadow;
    delete n.mount;
    return n;
  }
  function child(sys, d, name) {
    d = eff(sys, d);
    if (!d || d.t !== 'd') return null;
    if (d.dyn) { var h = L.dyn[d.dyn]; return (h && h.get) ? h.get(sys, name, d) : null; }
    return Object.prototype.hasOwnProperty.call(d.c, name) ? d.c[name] : null;
  }
  function listDir(sys, d) {
    d = eff(sys, d);
    if (!d || d.t !== 'd') return [];
    if (d.dyn) { var h = L.dyn[d.dyn]; return (h && h.list) ? h.list(sys, d) : []; }
    return Object.keys(d.c);
  }
  function dynGuard(sys, dir, p) { if (dir.dyn) fail('EPERM', p); }

  /* ---------- 解析 ---------- */
  function resolve(sys, pathStr, o) {
    o = o || {};
    var comps = (pathStr.charAt(0) === '/' ? pathStr : sys.cwd + '/' + pathStr).split('/');
    var out = [];
    for (var i = 0; i < comps.length; i++) {
      var s = comps[i];
      if (!s || s === '.') continue;
      if (s === '..') { if (out.length) out.pop(); continue; }
      out.push(s);
    }
    var loops = 0, cur = sys.root, curPath = '', idx = 0;
    while (idx < out.length) {
      var name = out[idx];
      if (!o.noPerm && !canX(sys, eff(sys, cur))) fail('EACCES', curPath || '/');
      var next = child(sys, cur, name);
      if (!next) fail('ENOENT', curPath + '/' + name);
      var isLast = idx === out.length - 1;
      if (next.t === 'l' && (!isLast || o.follow !== false)) {
        if (++loops > 40) fail('ELOOP', curPath + '/' + name);
        var merged = (next.c.charAt(0) === '/' ? '' : curPath) + '/' + next.c + '/' + out.slice(idx + 1).join('/');
        var nc = [], parts = merged.split('/');
        for (var j = 0; j < parts.length; j++) {
          var p = parts[j];
          if (!p || p === '.') continue;
          if (p === '..') { if (nc.length) nc.pop(); continue; }
          nc.push(p);
        }
        out = nc; idx = 0; cur = sys.root; curPath = '';
        continue;
      }
      if (!isLast && next.t !== 'd') fail('ENOTDIR', curPath + '/' + name);
      cur = eff(sys, next); curPath = curPath + '/' + name; idx++;
    }
    return { node: cur, path: curPath || '/' };
  }
  function exists(sys, p) { try { resolve(sys, p); return true; } catch (e) { return false; } }
  function lstat(sys, p) { return resolve(sys, p, { follow: false }); }
  function stat(sys, p) { return resolve(sys, p, { follow: true }); }
  function resolveParent(sys, p) {
    var s = normalize(p);
    if (s === '/') fail('EISDIR', '/');
    var name = baseName(s), dp = dirName(s);
    var r = resolve(sys, dp, { follow: true });
    if (r.node.t !== 'd') fail('ENOTDIR', r.path);
    return { dir: r.node, dirPath: r.path, name: name, path: s };
  }

  /* ---------- 只读挂载 ---------- */
  function isRO(sys, p) {
    var s = normalize(p), best = null;
    for (var i = 0; i < sys.mounts.length; i++) {
      var m = sys.mounts[i], t = m.target;
      if (s === t || (t === '/' ? s.charAt(0) === '/' : s.indexOf(t + '/') === 0)) {
        if (!best || t.length > best.target.length) best = m;
      }
    }
    return !!(best && /(^|,)ro(,|$)/.test(best.opts));
  }

  /* ---------- 读写 ---------- */
  function readFile(sys, p, o) {
    o = o || {};
    var r = resolve(sys, p, o), n = r.node;
    if (n.t === 'd') fail('EISDIR', r.path);
    if (!o.noPerm && !canR(sys, n)) fail('EACCES', r.path);
    if (n.rd) return n.rd(sys);
    if (n.t !== 'f') return '';
    return n.c;
  }
  function readRaw(sys, p) { return readFile(sys, p, { noPerm: true }); }
  function newMode(sys, base) { return base & ~sys.umask; }
  function newGid(sys, d) { return (d.m & 0o2000) ? d.g : sys.gids[0]; }
  function writeFile(sys, p, content, o) {
    o = o || {};
    var rp = resolveParent(sys, p);
    dynGuard(sys, rp.dir, rp.path);
    if (!canW(sys, rp.dir) || !canX(sys, rp.dir)) fail('EACCES', rp.dirPath);
    if (isRO(sys, rp.path)) fail('EROFS', rp.path);
    var ex = child(sys, rp.dir, rp.name);
    if (ex) {
      if (ex.t === 'd') fail('EISDIR', rp.path);
      var en = ex;
      if (ex.t === 'l') en = resolve(sys, rp.path, { follow: true }).node;
      if (en.t === 'd') fail('EISDIR', rp.path);
      if (en.wr === false) fail('EACCES', rp.path);
      if (!canW(sys, en)) fail('EACCES', rp.path);
      en.c = content; en.mt = sys.now(); en.ct = en.mt; en.at = en.mt;
      if (o.mode !== undefined) en.m = o.mode;
      return en;
    }
    var n = mk('f', rp.name, {
      m: o.mode !== undefined ? o.mode : newMode(sys, 0o666),
      u: sys.uid, g: newGid(sys, rp.dir), c: content, now: sys.now()
    });
    n.ino = sys.seq.ino++;
    rp.dir.c[rp.name] = n;
    rp.dir.mt = sys.now();
    return n;
  }
  function mkdir(sys, p, mode) {
    var rp = resolveParent(sys, p);
    dynGuard(sys, rp.dir, rp.path);
    if (!canW(sys, rp.dir) || !canX(sys, rp.dir)) fail('EACCES', rp.dirPath);
    if (isRO(sys, rp.path)) fail('EROFS', rp.path);
    if (child(sys, rp.dir, rp.name)) fail('EEXIST', rp.path);
    var n = mk('d', rp.name, { m: mode !== undefined ? mode : newMode(sys, 0o777), u: sys.uid, g: newGid(sys, rp.dir), now: sys.now() });
    n.ino = sys.seq.ino++;
    rp.dir.c[rp.name] = n;
    rp.dir.mt = sys.now();
    return n;
  }
  function mkdirp(sys, p, mode) {
    var s = normalize(p), parts = s.split('/'), cur = '', last = null;
    for (var i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      cur += '/' + parts[i];
      var r;
      try { r = resolve(sys, cur); } catch (e) { r = null; }
      if (!r) last = mkdir(sys, cur, mode);
      else if (r.node.t !== 'd') fail('ENOTDIR', cur);
      else last = r.node;
    }
    return last;
  }
  function unlink(sys, p) {
    var rp = resolveParent(sys, p);
    dynGuard(sys, rp.dir, rp.path);
    var n = rp.dir.c[rp.name];
    if (!n) fail('ENOENT', rp.path);
    if (!canW(sys, rp.dir) || !canX(sys, rp.dir)) fail('EACCES', rp.dirPath);
    if (isRO(sys, rp.path)) fail('EROFS', rp.path);
    if (n.t === 'd') fail('EISDIR', rp.path);
    if (n.mount) fail('EBUSY', rp.path);
    if (n.t === 'f' && n.nl > 1) n.nl--;
    delete rp.dir.c[rp.name];
    rp.dir.mt = sys.now();
    return n;
  }
  function rmdir(sys, p) {
    var rp = resolveParent(sys, p);
    dynGuard(sys, rp.dir, rp.path);
    var n = rp.dir.c[rp.name];
    if (!n) fail('ENOENT', rp.path);
    if (n.t !== 'd') fail('ENOTDIR', rp.path);
    if (n.mount) fail('EBUSY', rp.path);
    if (!canW(sys, rp.dir) || !canX(sys, rp.dir)) fail('EACCES', rp.dirPath);
    if (isRO(sys, rp.path)) fail('EROFS', rp.path);
    if (listDir(sys, n).length) fail('ENOTEMPTY', rp.path);
    delete rp.dir.c[rp.name];
    rp.dir.mt = sys.now();
  }
  function rename(sys, from, to) {
    var a = resolveParent(sys, from), b = resolveParent(sys, to);
    dynGuard(sys, a.dir, a.path); dynGuard(sys, b.dir, b.path);
    var n = a.dir.c[a.name];
    if (!n) fail('ENOENT', a.path);
    if (n.mount) fail('EBUSY', a.path);
    if (!canW(sys, a.dir) || !canX(sys, a.dir)) fail('EACCES', a.path);
    if (!canW(sys, b.dir) || !canX(sys, b.dir)) fail('EACCES', b.path);
    if (isRO(sys, a.path) || isRO(sys, b.path)) fail('EROFS', a.path);
    var ex = b.dir.c[b.name];
    if (ex) {
      if (ex.mount) fail('EBUSY', b.path);
      if (ex.t === 'd') {
        if (n.t !== 'd') fail('EISDIR', b.path);
        if (listDir(sys, ex).length) fail('ENOTEMPTY', b.path);
      } else if (n.t === 'd') fail('ENOTDIR', b.path);
      if (ex.t === 'f' && ex.nl > 1) ex.nl--;
    }
    delete a.dir.c[a.name];
    b.dir.c[b.name] = n;
    n.n = b.name;
    n.ct = sys.now();
    a.dir.mt = sys.now(); b.dir.mt = sys.now();
    return n;
  }
  function link(sys, from, to) {
    var r = resolve(sys, from, { follow: false }), rp = resolveParent(sys, to);
    dynGuard(sys, rp.dir, rp.path);
    if (r.node.t !== 'f') fail('EPERM', r.path);
    if (!canW(sys, rp.dir) || !canX(sys, rp.dir)) fail('EACCES', rp.dirPath);
    if (child(sys, rp.dir, rp.name)) fail('EEXIST', rp.path);
    if (isRO(sys, rp.path)) fail('EROFS', rp.path);
    r.node.nl = (r.node.nl || 1) + 1;
    r.node.ct = sys.now();
    rp.dir.c[rp.name] = r.node;
    return r.node;
  }
  function symlink(sys, target, p) {
    var rp = resolveParent(sys, p);
    dynGuard(sys, rp.dir, rp.path);
    if (!canW(sys, rp.dir) || !canX(sys, rp.dir)) fail('EACCES', rp.dirPath);
    if (child(sys, rp.dir, rp.name)) fail('EEXIST', rp.path);
    if (isRO(sys, rp.path)) fail('EROFS', rp.path);
    var n = mk('l', rp.name, { m: 0o777, u: sys.uid, g: newGid(sys, rp.dir), c: target, now: sys.now() });
    n.ino = sys.seq.ino++;
    rp.dir.c[rp.name] = n;
    return n;
  }
  function copyNode(sys, n, name) {
    if (n.t === 'd') {
      var d = mk('d', name || n.n, { m: n.m, u: n.u, g: n.g, mt: n.mt, now: sys.now() });
      d.ino = sys.seq.ino++;
      for (var k in n.c) { if (Object.prototype.hasOwnProperty.call(n.c, k)) d.c[k] = copyNode(sys, n.c[k], k); }
      return d;
    }
    if (n.t === 'l') { var l = mk('l', name || n.n, { m: 0o777, u: n.u, g: n.g, c: n.c, mt: n.mt, now: sys.now() }); l.ino = sys.seq.ino++; return l; }
    var f = mk('f', name || n.n, { m: n.m, u: n.u, g: n.g, c: n.c, mt: n.mt, now: sys.now() });
    f.ino = sys.seq.ino++;
    return f;
  }
  function chmod(sys, p, mode) {
    var r = resolve(sys, p, { follow: true });
    if (sys.uid !== 0 && r.node.u !== sys.uid) fail('EPERM', r.path);
    r.node.m = mode; r.node.ct = sys.now();
  }
  function chown(sys, p, uid, gid) {
    var r = resolve(sys, p, { follow: true });
    if (sys.uid !== 0) fail('EPERM', r.path);
    if (uid !== null && uid !== undefined) r.node.u = uid;
    if (gid !== null && gid !== undefined) r.node.g = gid;
    r.node.ct = sys.now();
  }
  function touchNode(sys, p, t) {
    var rp = resolveParent(sys, p);
    var ex = child(sys, rp.dir, rp.name);
    var now = t || sys.now();
    if (ex) {
      var n = ex.t === 'l' ? resolve(sys, rp.path, { follow: true }).node : ex;
      n.at = now; n.mt = now;
      return n;
    }
    return writeFile(sys, p, '', {});
  }

  /* ---------- stat ---------- */
  function dirLinks(sys, n) {
    var c = 0, names = listDir(sys, n);
    for (var i = 0; i < names.length; i++) { var x = child(sys, n, names[i]); if (x && x.t === 'd') c++; }
    return 2 + c;
  }
  function sizeOf(sys, n) {
    if (n.rd) return blen(n.rd(sys));
    if (n.t === 'f' || n.t === 'l') return blen(n.c);
    if (n.t === 'd') {
      var total = 4096, names = listDir(sys, n);
      for (var i = 0; i < names.length; i++) { var x = child(sys, n, names[i]); if (x) total += sizeOf(sys, x); }
      return total;
    }
    return 0;
  }
  function statOf(sys, n) {
    return {
      type: n.t, mode: n.m, uid: n.u, gid: n.g, mtime: n.mt, ctime: n.ct, atime: n.at, ino: n.ino,
      nlink: n.t === 'd' ? dirLinks(sys, n) : (n.t === 'f' ? (n.nl || 1) : 1),
      size: n.t === 'd' ? 4096 : sizeOf(sys, n),
      dev: n.dev || null
    };
  }
  function modeStr(n) {
    var m = n.m, s = { d: 'd', f: '-', l: 'l', b: 'b', c: 'c', p: 'p', s: 's' }[n.t] || '-';
    var rwx = 'rwx', bits = [(m >> 6) & 7, (m >> 3) & 7, m & 7];
    for (var i = 0; i < 3; i++) for (var b = 0; b < 3; b++) s += (bits[i] & (4 >> b)) ? rwx[b] : '-';
    if (m & 0o4000) s = s.slice(0, 3) + ((bits[0] & 1) ? 's' : 'S');
    if (m & 0o2000) s = s.slice(0, 6) + ((bits[1] & 1) ? 's' : 'S');
    if (m & 0o1000) s = s.slice(0, 9) + ((bits[2] & 1) ? 't' : 'T');
    return s;
  }
  function parseMode(spec, cur, isDir) {
    if (/^[0-7]{1,4}$/.test(spec)) return parseInt(spec, 8) & 0o7777;
    var m = cur;
    // 支持逗号分隔的多段：u+x,g-w,o=r
    var segs = String(spec).split(',');
    for (var si = 0; si < segs.length; si++) {
      var re = /([ugoa]*)([+\-=])([rwxXst]*)/g, mm;
      while ((mm = re.exec(segs[si]))) {
      var who = mm[1] || 'a', op = mm[2], perm = mm[3];
      var rwx = 0, sp = false, st = false;
      for (var j = 0; j < perm.length; j++) {
        var ch = perm.charAt(j);
        if (ch === 'r') rwx |= 4; else if (ch === 'w') rwx |= 2; else if (ch === 'x') rwx |= 1;
        else if (ch === 'X') { if (isDir || (cur & 0o111)) rwx |= 1; }
        else if (ch === 's') sp = true; else if (ch === 't') st = true;
      }
      var groups = [];
      if (who.indexOf('u') >= 0) groups.push(6);
      if (who.indexOf('g') >= 0) groups.push(3);
      if (who.indexOf('o') >= 0) groups.push(0);
      if (who.indexOf('a') >= 0) groups = [6, 3, 0];
      for (var k = 0; k < groups.length; k++) {
        var sh = groups[k], mb = rwx << sh;
        if (op === '+') m |= mb; else if (op === '-') m &= ~mb; else m = (m & ~(7 << sh)) | mb;
      }
      if (sp) {
        var sb = 0;
        if (who.indexOf('u') >= 0 || who.indexOf('a') >= 0) sb |= 0o4000;
        if (who.indexOf('g') >= 0 || who.indexOf('a') >= 0) sb |= 0o2000;
        if (op === '+') m |= sb; else if (op === '-') m &= ~sb; else m = (m & ~0o6000) | sb;
      }
      if (st) { if (op === '-') m &= ~0o1000; else m |= 0o1000; }
      }
    }
    return m & 0o7777;
  }

  /* ---------- 参数解析 ---------- */
  function parseArgs(args, spec) {
    spec = spec || {};
    var short = spec.short || '', val = spec.val || '', long = spec.long || {};
    var o = {}, rest = [], bad = [], i = 0, noMore = false;
    while (i < args.length) {
      var a = args[i];
      if (noMore || a === '-' || a === '' || a.charAt(0) !== '-') { rest.push(a); i++; continue; }
      if (a === '--') { noMore = true; i++; continue; }
      if (a.slice(0, 2) === '--') {
        var eq = a.indexOf('='), nm = eq > 0 ? a.slice(2, eq) : a.slice(2), v = eq > 0 ? a.slice(eq + 1) : null;
        if (!(nm in long)) { bad.push(a); i++; continue; }
        if (long[nm] === 1) { if (v === null) { v = args[i + 1]; i++; } o[nm] = v; }
        else o[nm] = true;
        i++; continue;
      }
      // 数字短选项（如 head -2、tail -5）
      if (/^-[0-9]+$/.test(a)) { o.n = a.slice(1); i++; continue; }
      var j = 1;
      while (j < a.length) {
        var ch = a.charAt(j);
        if (val.indexOf(ch) >= 0) {
          // 带值选项：-sVALUE 或 -s VALUE
          var vv = a.slice(j + 1);
          if (!vv) { vv = args[i + 1]; i++; }
          o[ch] = vv;
          break;
        }
        if (short.indexOf(ch) >= 0) { o[ch] = true; j++; continue; }
        bad.push('-' + ch); j++;
      }
      i++;
    }
    return { o: o, rest: rest, bad: bad };
  }
  /* ---------- 通配符 ---------- */
  function globToRe(pat) {
    var s = '', i = 0;
    while (i < pat.length) {
      var ch = pat[i];
      if (ch === '*') { s += '[^/]*'; i++; while (pat[i] === '*') i++; }
      else if (ch === '?') { s += '[^/]'; i++; }
      else if (ch === '[') {
        var j = i + 1, neg = false;
        if (pat[j] === '!' || pat[j] === '^') { neg = true; j++; }
        var cls = '';
        if (pat[j] === ']') { cls += '\\]'; j++; }
        while (j < pat.length && pat[j] !== ']') { cls += (pat[j] === '\\' ? '\\\\' : pat[j]); j++; }
        if (j >= pat.length) { s += '\\['; i++; continue; }
        s += '[' + (neg ? '^' : '') + cls + ']';
        i = j + 1;
      }
      else if (ch === '\\') { s += reEsc(pat.charAt(i + 1) || '\\'); i += 2; }
      else { s += reEsc(ch); i++; }
    }
    return s;
  }
  function globMatch(pat, str) { return new RegExp('^' + globToRe(pat) + '\x24').test(str); }

  L.util = { pad2: pad2, lpad: lpad, rpad: rpad, MON: MON, DOW: DOW, fmtLsTime: fmtLsTime, fmtFull: fmtFull, human: human, blen: blen, esc: esc, clone: clone, reEsc: reEsc };
  L.C = C; L.COL = COL; L.ERR = ERR; L.fail = fail; L.mk = mk;
  L.fs = {
    normalize: normalize, joinPath: joinPath, dirName: dirName, baseName: baseName,
    doMount: doMount, doUmount: doUmount,
    perm: perm, canR: canR, canW: canW, canX: canX, eff: eff, child: child, listDir: listDir,
    resolve: resolve, exists: exists, lstat: lstat, stat: stat, resolveParent: resolveParent, isRO: isRO,
    readFile: readFile, readRaw: readRaw, writeFile: writeFile, mkdir: mkdir, mkdirp: mkdirp,
    unlink: unlink, rmdir: rmdir, rename: rename, link: link, symlink: symlink, copyNode: copyNode,
    chmod: chmod, chown: chown, touch: touchNode, sizeOf: sizeOf, statOf: statOf, modeStr: modeStr,
    parseMode: parseMode, newMode: newMode
  };
  L.parseArgs = parseArgs;
  L.globToRe = globToRe; L.globMatch = globMatch;
  L.dyn = {};
})(Lab);


/* ============ 01-sys.js ============ */

/* ===== 01-sys.js · 系统状态：用户/组/进程/挂载/设备 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, mk = L.mk, fail = L.fail;

  /* ---------- 用户 / 组数据库 ---------- */
  function initAccounts(sys) {
    sys.users = [
      { name: 'root', uid: 0, gid: 0, home: '/root', shell: '/bin/bash', gecos: 'root', pw: '$6$root', locked: false, comment: '' },
      { name: 'daemon', uid: 1, gid: 1, home: '/usr/sbin', shell: '/usr/sbin/nologin', gecos: 'daemon', pw: '*', locked: true, comment: '' },
      { name: 'bin', uid: 2, gid: 2, home: '/bin', shell: '/usr/sbin/nologin', gecos: 'bin', pw: '*', locked: true, comment: '' },
      { name: 'sys', uid: 3, gid: 3, home: '/dev', shell: '/usr/sbin/nologin', gecos: 'sys', pw: '*', locked: true, comment: '' },
      { name: 'sync', uid: 4, gid: 65534, home: '/bin', shell: '/bin/sync', gecos: 'sync', pw: '*', locked: true, comment: '' },
      { name: 'games', uid: 5, gid: 60, home: '/usr/games', shell: '/usr/sbin/nologin', gecos: 'games', pw: '*', locked: true, comment: '' },
      { name: 'man', uid: 6, gid: 12, home: '/var/cache/man', shell: '/usr/sbin/nologin', gecos: 'man', pw: '*', locked: true, comment: '' },
      { name: 'lp', uid: 7, gid: 7, home: '/var/spool/lpd', shell: '/usr/sbin/nologin', gecos: 'lp', pw: '*', locked: true, comment: '' },
      { name: 'mail', uid: 8, gid: 8, home: '/var/mail', shell: '/usr/sbin/nologin', gecos: 'mail', pw: '*', locked: true, comment: '' },
      { name: 'www-data', uid: 33, gid: 33, home: '/var/www', shell: '/usr/sbin/nologin', gecos: 'www-data', pw: '*', locked: true, comment: '' },
      { name: 'nobody', uid: 65534, gid: 65534, home: '/nonexistent', shell: '/usr/sbin/nologin', gecos: 'nobody', pw: '*', locked: true, comment: '' },
      { name: 'systemd-network', uid: 100, gid: 102, home: '/run/systemd', shell: '/usr/sbin/nologin', gecos: 'systemd Network Management', pw: '*', locked: true, comment: '' },
      { name: 'systemd-resolve', uid: 101, gid: 103, home: '/run/systemd', shell: '/usr/sbin/nologin', gecos: 'systemd Resolver', pw: '*', locked: true, comment: '' },
      { name: 'messagebus', uid: 103, gid: 105, home: '/nonexistent', shell: '/usr/sbin/nologin', gecos: '', pw: '*', locked: true, comment: '' },
      { name: 'syslog', uid: 104, gid: 110, home: '/home/syslog', shell: '/usr/sbin/nologin', gecos: '', pw: '*', locked: true, comment: '' },
      { name: 'uuidd', uid: 105, gid: 113, home: '/run/uuidd', shell: '/usr/sbin/nologin', gecos: '', pw: '*', locked: true, comment: '' },
      { name: 'avahi', uid: 115, gid: 120, home: '/var/run/avahi-daemon', shell: '/usr/sbin/nologin', gecs: 'Avahi mDNS daemon', pw: '*', locked: true, comment: '' },
      { name: 'gdm', uid: 126, gid: 134, home: '/var/lib/gdm3', shell: '/bin/false', gecos: 'Gnome Display Manager', pw: '*', locked: true, comment: '' },
      { name: 'ubuntu', uid: 1000, gid: 1000, home: '/home/ubuntu', shell: '/bin/bash', gecos: 'Ubuntu', pw: '$6$ubuntu', locked: false, comment: '' }
    ];
    sys.groups = [
      { name: 'root', gid: 0, members: [] },
      { name: 'daemon', gid: 1, members: [] },
      { name: 'bin', gid: 2, members: [] },
      { name: 'sys', gid: 3, members: [] },
      { name: 'adm', gid: 4, members: ['syslog'] },
      { name: 'tty', gid: 5, members: [] },
      { name: 'disk', gid: 6, members: [] },
      { name: 'lp', gid: 7, members: [] },
      { name: 'mail', gid: 8, members: [] },
      { name: 'news', gid: 9, members: [] },
      { name: 'uucp', gid: 10, members: [] },
      { name: 'man', gid: 12, members: [] },
      { name: 'proxy', gid: 13, members: [] },
      { name: 'kmem', gid: 15, members: [] },
      { name: 'dialout', gid: 20, members: [] },
      { name: 'fax', gid: 21, members: [] },
      { name: 'voice', gid: 22, members: [] },
      { name: 'cdrom', gid: 24, members: [] },
      { name: 'floppy', gid: 25, members: [] },
      { name: 'tape', gid: 26, members: [] },
      { name: 'sudo', gid: 27, members: ['ubuntu'] },
      { name: 'audio', gid: 29, members: [] },
      { name: 'dip', gid: 30, members: [] },
      { name: 'www-data', gid: 33, members: [] },
      { name: 'backup', gid: 34, members: [] },
      { name: 'operator', gid: 37, members: [] },
      { name: 'list', gid: 38, members: [] },
      { name: 'irc', gid: 39, members: [] },
      { name: 'src', gid: 40, members: [] },
      { name: 'gnats', gid: 41, members: [] },
      { name: 'shadow', gid: 42, members: [] },
      { name: 'utmp', gid: 43, members: [] },
      { name: 'video', gid: 44, members: [] },
      { name: 'sasl', gid: 45, members: [] },
      { name: 'plugdev', gid: 46, members: [] },
      { name: 'staff', gid: 50, members: [] },
      { name: 'games', gid: 60, members: [] },
      { name: 'users', gid: 100, members: [] },
      { name: 'nogroup', gid: 65534, members: [] },
      { name: 'systemd-journal', gid: 101, members: [] },
      { name: 'systemd-network', gid: 102, members: ['systemd-network'] },
      { name: 'systemd-resolve', gid: 103, members: ['systemd-resolve'] },
      { name: 'crontab', gid: 104, members: [] },
      { name: 'messagebus', gid: 105, members: ['messagebus'] },
      { name: 'netdev', gid: 106, members: [] },
      { name: 'kvm', gid: 108, members: [] },
      { name: 'render', gid: 109, members: [] },
      { name: 'syslog', gid: 110, members: ['syslog'] },
      { name: 'input', gid: 111, members: [] },
      { name: 'sgx', gid: 112, members: [] },
      { name: 'uuidd', gid: 113, members: ['uuidd'] },
      { name: 'avahi', gid: 120, members: ['avahi'] },
      { name: 'gdm', gid: 134, members: ['gdm'] },
      { name: 'ubuntu', gid: 1000, members: [] }
    ];
    sys.nextUid = 1001;
    sys.nextGid = 1001;
  }
  function findUser(sys, k) {
    if (k === undefined || k === null) return null;
    for (var i = 0; i < sys.users.length; i++) if (sys.users[i].name === k || String(sys.users[i].uid) === String(k)) return sys.users[i];
    return null;
  }
  function findGroup(sys, k) {
    if (k === undefined || k === null) return null;
    for (var i = 0; i < sys.groups.length; i++) if (sys.groups[i].name === k || String(sys.groups[i].gid) === String(k)) return sys.groups[i];
    return null;
  }
  function groupsOf(sys, u) {
    var out = [u.gid];
    for (var i = 0; i < sys.groups.length; i++) if (sys.groups[i].members.indexOf(u.name) >= 0 && out.indexOf(sys.groups[i].gid) < 0) out.push(sys.groups[i].gid);
    return out;
  }
  function groupNames(sys, u) {
    var g = groupsOf(sys, u), out = [];
    for (var i = 0; i < g.length; i++) { var x = findGroup(sys, g[i]); out.push(x ? x.name : String(g[i])); }
    return out;
  }
  function uname(sys, k) { var u = findUser(sys, k); return u ? u.name : String(k); }
  function gname(sys, k) { var g = findGroup(sys, k); return g ? g.name : String(k); }

  /* ---------- 把数据库写进 /etc/passwd 等文件 ---------- */
  function syncPasswd(sys) {
    var s = '';
    for (var i = 0; i < sys.users.length; i++) {
      var u = sys.users[i];
      s += u.name + ':' + 'x' + ':' + u.uid + ':' + u.gid + ':' + u.gecos + ':' + u.home + ':' + u.shell + '\n';
    }
    fsx.writeFile(sys, '/etc/passwd', s, { mode: 0o644 });
  }
  function syncShadow(sys) {
    var s = '';
    for (var i = 0; i < sys.users.length; i++) {
      var u = sys.users[i];
      var pw = u.locked ? '!' : (u.pw || '*');
      s += u.name + ':' + pw + ':' + 19000 + ':0:99999:7:::' + '\n';
    }
    fsx.writeFile(sys, '/etc/shadow', s, { mode: 0o640 });
  }
  function syncGroup(sys) {
    var s = '';
    for (var i = 0; i < sys.groups.length; i++) {
      var g = sys.groups[i];
      s += g.name + ':x:' + g.gid + ':' + g.members.join(',') + '\n';
    }
    fsx.writeFile(sys, '/etc/group', s, { mode: 0o644 });
  }
  function syncGshadow(sys) {
    var s = '';
    for (var i = 0; i < sys.groups.length; i++) { var g = sys.groups[i]; s += g.name + ':!::' + g.members.join(',') + '\n'; }
    fsx.writeFile(sys, '/etc/gshadow', s, { mode: 0o640 });
  }
  function syncAccounts(sys) { syncPasswd(sys); syncShadow(sys); syncGroup(sys); syncGshadow(sys); }

  /* ---------- 进程表 ---------- */
  function initProcs(sys) {
    var base = [
      [1, 0, 'systemd', '/sbin/init', 'S', 0, 'root', '/sbin/init'],
      [2, 0, 'kthreadd', '', 'S', 0, 'root', '[kthreadd]'],
      [3, 2, 'rcu_gp', '', 'I', 0, 'root', '[rcu_gp]'],
      [4, 2, 'rcu_par_gp', '', 'I', 0, 'root', '[rcu_par_gp]'],
      [5, 2, 'kworker/0:0', '', 'I', 0, 'root', '[kworker/0:0]'],
      [6, 2, 'kworker/0:1', '', 'I', 0, 'root', '[kworker/0:1]'],
      [12, 2, 'ksoftirqd/0', '', 'S', 0, 'root', '[ksoftirqd/0]'],
      [13, 2, 'migration/0', '', 'S', 0, 'root', '[migration/0]'],
      [14, 2, 'cpuhp/0', '', 'S', 0, 'root', '[cpuhp/0]'],
      [16, 2, 'kdevtmpfs', '', 'S', 0, 'root', '[kdevtmpfs]'],
      [27, 2, 'kauditd', '', 'S', 0, 'root', '[kauditd]'],
      [31, 2, 'oom_reaper', '', 'S', 0, 'root', '[oom_reaper]'],
      [42, 1, 'systemd-journald', '/lib/systemd/systemd-journald', 'S', 0, 'root', '/lib/systemd/systemd-journald'],
      [64, 1, 'systemd-udevd', '/lib/systemd/systemd-udevd', 'S', 0, 'root', '/lib/systemd/systemd-udevd'],
      [101, 1, 'systemd-resolved', '/lib/systemd/systemd-resolved', 'S', 0, 'systemd-resolve', '/lib/systemd/systemd-resolved'],
      [104, 1, 'cron', '/usr/sbin/cron', 'S', 0, 'root', '/usr/sbin/cron -f'],
      [107, 1, 'dbus-daemon', '/usr/bin/dbus-daemon', 'S', 0, 'messagebus', '/usr/bin/dbus-daemon --system'],
      [130, 1, 'rsyslogd', '/usr/sbin/rsyslogd', 'S', 0, 'syslog', '/usr/sbin/rsyslogd -n'],
      [156, 1, 'networkd-dispatcher', '/usr/bin/networkd-dispatcher', 'S', 0, 'root', '/usr/bin/networkd-dispatcher'],
      [160, 1, 'systemd-logind', '/lib/systemd/systemd-logind', 'S', 0, 'root', '/lib/systemd/systemd-logind'],
      [186, 1, 'gdm3', '/usr/sbin/gdm3', 'S', 0, 'root', '/usr/sbin/gdm3'],
      [210, 186, 'Xorg', '/usr/lib/xorg/Xorg', 'S', 0, 'root', '/usr/lib/xorg/Xorg :0'],
      [230, 186, 'gnome-session', '/usr/bin/gnome-session', 'S', 0, 'ubuntu', '/usr/bin/gnome-session --session=ubuntu'],
      [251, 230, 'gnome-shell', '/usr/bin/gnome-shell', 'S', 0, 'ubuntu', '/usr/bin/gnome-shell'],
      [285, 230, 'ibus-daemon', '/usr/bin/ibus-daemon', 'S', 0, 'ubuntu', '/usr/bin/ibus-daemon'],
      [301, 1, 'sshd', '/usr/sbin/sshd', 'S', 0, 'root', '/usr/sbin/sshd -D'],
      [318, 301, 'sshd', '/usr/sbin/sshd', 'S', 0, 'ubuntu', 'sshd: ubuntu@pts/0'],
      [319, 318, 'bash', '/bin/bash', 'S', 0, 'ubuntu', '-bash'],
      [320, 319, 'bash', '/bin/bash', 'R', 0, 'ubuntu', '/bin/bash'],
      [340, 1, 'atd', '/usr/sbin/atd', 'S', 0, 'root', '/usr/sbin/atd -f'],
      [350, 1, 'avahi-daemon', '/usr/sbin/avahi-daemon', 'S', 0, 'avahi', '/usr/sbin/avahi-daemon'],
      [360, 1, 'unattended-upgr', '/usr/share/unattended-upgrades/unattended-upgrade', 'S', 0, 'root', '/usr/share/unattended-upgrades/unattended-upgrade']
    ];
    sys.procs = [];
    for (var i = 0; i < base.length; i++) {
      var b = base[i];
      var u = findUser(sys, b[6]);
      sys.procs.push({
        pid: b[0], ppid: b[1], name: b[2], exe: b[3], state: b[4], tty: b[0] >= 319 && b[0] <= 320 ? 'pts/0' : '?',
        uid: u ? u.uid : 0, gid: u ? u.gid : 0, user: b[6],
        cpu: b[5], mem: 0.2 + ((b[0] * 7) % 23) / 10, vsz: 4000 + b[0] * 37, rss: 2000 + b[0] * 29,
        start: sys.bootTime + b[0] * 1000, time: '00:00:00', cmd: b[7], nice: 0
      });
    }
    sys.nextPid = 400;
    sys.ppid = 320;
  }
  function findProc(sys, pid) {
    for (var i = 0; i < sys.procs.length; i++) if (sys.procs[i].pid === pid) return sys.procs[i];
    return null;
  }
  function killProc(sys, pid, sig) {
    var p = findProc(sys, pid);
    if (!p) return false;
    if (p.pid === 1) return 'init';
    var idx = sys.procs.indexOf(p);
    sys.procs.splice(idx, 1);
    var kids = sys.procs.filter(function (x) { return x.ppid === pid; });
    for (var i = 0; i < kids.length; i++) kids[i].ppid = p.ppid;
    return true;
  }
  function spawnProc(sys, name, cmd, o) {
    o = o || {};
    var p = {
      pid: sys.nextPid++, ppid: o.ppid !== undefined ? o.ppid : sys.ppid, name: name, exe: o.exe || ('/usr/bin/' + name),
      state: o.state || 'R', tty: o.tty || 'pts/0', uid: sys.uid, gid: sys.gids[0], user: uname(sys, sys.uid),
      cpu: 0, mem: 0.3, vsz: 5000, rss: 3000, start: sys.now(), time: '00:00:00', cmd: cmd || name, nice: 0
    };
    sys.procs.push(p);
    return p;
  }

  /* ---------- 挂载表 ---------- */
  function initMounts(sys) {
    sys.mounts = [
      { src: '/dev/sda2', target: '/', type: 'ext4', opts: 'rw,relatime', size: 20 * 1024 * 1024 * 1024, used: 6.1 * 1024 * 1024 * 1024, inodes: 1310720, iused: 92140, dev: 'sda2' },
      { src: '/dev/sda1', target: '/boot/efi', type: 'vfat', opts: 'rw,relatime,fmask=0077,dmask=0077', size: 510 * 1024 * 1024, used: 12 * 1024 * 1024, inodes: 0, iused: 0, dev: 'sda1' },
      { src: '/dev/loop0', target: '/snap/core22/1122', type: 'squashfs', opts: 'ro,nodev,relatime', size: 74 * 1024 * 1024, used: 74 * 1024 * 1024, inodes: 0, iused: 0, dev: 'loop0' },
      { src: '/dev/loop1', target: '/snap/gnome-3-38-2004/143', type: 'squashfs', opts: 'ro,nodev,relatime', size: 350 * 1024 * 1024, used: 350 * 1024 * 1024, inodes: 0, iused: 0, dev: 'loop1' },
      { src: '/dev/loop2', target: '/snap/snapd/21759', type: 'squashfs', opts: 'ro,nodev,relatime', size: 41 * 1024 * 1024, used: 41 * 1024 * 1024, inodes: 0, iused: 0, dev: 'loop2' },
      { src: 'tmpfs', target: '/run', type: 'tmpfs', opts: 'rw,nosuid,nodev,mode=755', size: 200 * 1024 * 1024, used: 1.6 * 1024 * 1024, inodes: 51200, iused: 1200, dev: 'tmpfs' },
      { src: 'tmpfs', target: '/dev/shm', type: 'tmpfs', opts: 'rw,nosuid,nodev', size: 4 * 1024 * 1024 * 1024, used: 0, inodes: 1048576, iused: 1, dev: 'tmpfs' },
      { src: 'proc', target: '/proc', type: 'proc', opts: 'rw,nosuid,nodev,noexec,relatime', size: 0, used: 0, inodes: 0, iused: 0, dev: 'proc' },
      { src: 'sysfs', target: '/sys', type: 'sysfs', opts: 'rw,nosuid,nodev,noexec,relatime', size: 0, used: 0, inodes: 0, iused: 0, dev: 'sysfs' },
      { src: 'cgroup2', target: '/sys/fs/cgroup', type: 'cgroup2', opts: 'rw,nosuid,nodev,noexec,relatime', size: 0, used: 0, inodes: 0, iused: 0, dev: 'cgroup2' },
      { src: 'devtmpfs', target: '/dev', type: 'devtmpfs', opts: 'rw,nosuid,mode=755', size: 0, used: 0, inodes: 0, iused: 0, dev: 'devtmpfs' }
    ];
  }
  function findMount(sys, target) {
    for (var i = 0; i < sys.mounts.length; i++) if (sys.mounts[i].target === target) return sys.mounts[i];
    return null;
  }
  function mountAt(sys, target) {
    var s = fsx.normalize(target), best = null;
    for (var i = 0; i < sys.mounts.length; i++) {
      var m = sys.mounts[i], t = m.target;
      if (s === t || (t === '/' ? s.charAt(0) === '/' : s.indexOf(t + '/') === 0)) {
        if (!best || t.length > best.target.length) best = m;
      }
    }
    return best;
  }

  /* ---------- 磁盘与分区 ---------- */
  function initDisks(sys) {
    sys.disks = {
      sda: {
        name: 'sda', size: 20 * 1024 * 1024 * 1024, model: 'QEMU HARDDISK', sector: 512,
        parts: [
          { n: 1, start: 2048, end: 1050623, size: 511 * 1024 * 1024, type: 'EFI System', typeCode: 'EF00', boot: true, fstype: 'vfat', label: '', uuid: 'A1B2-C3D4', mkfs: true },
          { n: 2, start: 1050624, end: 41940991, size: 19.5 * 1024 * 1024 * 1024, type: 'Linux filesystem', typeCode: '8300', boot: false, fstype: 'ext4', label: '', uuid: '6f3a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8', mkfs: true }
        ]
      },
      sdb: {
        name: 'sdb', size: 2 * 1024 * 1024 * 1024, model: 'QEMU HARDDISK', sector: 512, parts: []
      }
    };
    sys.loopDevs = [
      { name: 'loop0', size: 74 * 1024 * 1024 },
      { name: 'loop1', size: 350 * 1024 * 1024 },
      { name: 'loop2', size: 41 * 1024 * 1024 }
    ];
    sys.cdrom = { name: 'sr0', present: true, label: 'Ubuntu 22.04.3 LTS amd64', size: 3.6 * 1024 * 1024 * 1024 };
    sys.swapDevs = [{ name: 'sda2', type: 'partition', size: 0 }];
  }
  function findPart(sys, dev) {
    var m = /^([a-z]+)(\d*)$/.exec(dev);
    if (!m) return null;
    var d = sys.disks[m[1]];
    if (!d) return null;
    if (!m[2]) return { disk: d, part: null };
    for (var i = 0; i < d.parts.length; i++) if (d.parts[i].n === +m[2]) return { disk: d, part: d.parts[i] };
    return null;
  }
  function devSize(sys, dev) {
    var f = findPart(sys, dev);
    if (!f) {
      if (dev === 'sr0' || dev === 'cdrom') return sys.cdrom.size;
      for (var i = 0; i < sys.loopDevs.length; i++) if (sys.loopDevs[i].name === dev) return sys.loopDevs[i].size;
      return 0;
    }
    return f.part ? f.part.size : f.disk.size;
  }

  /* ---------- 动态目录：/proc /sys /dev ---------- */
  function regDyn() {
    L.dyn.proc = {
      list: function (sys, d) {
        var out = [];
        for (var i = 0; i < sys.procs.length; i++) out.push(String(sys.procs[i].pid));
        out.push('cpuinfo', 'meminfo', 'version', 'uptime', 'loadavg', 'mounts', 'filesystems', 'swaps', 'partitions', 'stat', 'cmdline', 'devices', 'hostname', 'self');
        return out;
      },
      get: function (sys, name, d) {
        var p = /^\d+$/.test(name) ? findProc(sys, +name) : null;
        if (p) {
          var n = mk('d', name, { m: 0o555, u: 0, g: 0, now: sys.now() });
          n.dyn = 'procpid'; n.pid = p.pid;
          return n;
        }
        var f = mk('f', name, { m: 0o444, u: 0, g: 0, now: sys.now() });
        f.rd = function (s) { return procFile(s, name, null); };
        f.wr = false;
        return f;
      }
    };
    L.dyn.procpid = {
      list: function (sys, d) {
        var p = findProc(sys, d.pid);
        var base = ['cmdline', 'status', 'stat', 'cwd', 'exe', 'environ', 'fd'];
        return p ? base : [];
      },
      get: function (sys, name, d) {
        var p = findProc(sys, d.pid);
        var f = mk('f', name, { m: 0o444, u: 0, g: 0, now: sys.now() });
        f.rd = function (s) { return procFile(s, name, p); };
        f.wr = false;
        return f;
      }
    };
    L.dyn.sys = {
      list: function (sys, d) { return Object.keys(d.c); },
      get: function (sys, name, d) {
        if (Object.prototype.hasOwnProperty.call(d.c, name)) return d.c[name];
        var n = mk('d', name, { m: 0o555, u: 0, g: 0, now: sys.now() });
        if (name === 'block') n.dyn = 'sysblock';
        else if (name === 'class') n.dyn = 'sysclass';
        else if (name === 'fs') n.dyn = 'sysfs';
        else n.dyn = 'sysplain';
        return n;
      }
    };
    L.dyn.sysblock = {
      list: function (sys, d) {
        var base = Object.keys(sys.disks).concat(sys.loopDevs.map(function (l) { return l.name; }));
        return base.concat(Object.keys(d.c));
      },
      get: function (sys, name, d) {
        if (Object.prototype.hasOwnProperty.call(d.c, name)) return d.c[name];
        var n = mk('d', name, { m: 0o555, u: 0, g: 0, now: sys.now() });
        n.dyn = 'sysblockdev';
        return n;
      }
    };
    L.dyn.sysblockdev = {
      list: function (sys, d) {
        var f = findPart(sys, d.n) || findPart(sys, d.n + '1');
        var out = ['dev', 'size', 'removable', 'ro'];
        if (f && f.disk) for (var i = 0; i < f.disk.parts.length; i++) out.push(f.disk.name + f.disk.parts[i].n);
        return out;
      },
      get: function (sys, name, d) {
        var f = mk('f', name, { m: 0o444, u: 0, g: 0, now: sys.now() });
        f.wr = false;
        f.rd = function (s) {
          var base = d.n;
          if (name === 'dev') return '8:0\n';
          if (name === 'removable') return '0\n';
          if (name === 'ro') return '0\n';
          if (name === 'size') return String(Math.round(devSize(s, base) / 512)) + '\n';
          var pf = findPart(s, name);
          if (pf && pf.part) return String(Math.round(pf.part.size / 512)) + '\n';
          return '0\n';
        };
        return f;
      }
    };
    L.dyn.sysclass = {
      list: function () { return ['net', 'block', 'tty']; },
      get: function (sys, name) { var d = mk('d', name, { m: 0o555, u: 0, g: 0, now: sys.now() }); d.dyn = 'sysclassnet'; return d; }
    };
    L.dyn.sysclassnet = {
      list: function () { return ['lo', 'ens3']; },
      get: function (sys, name) {
        var d = mk('d', name, { m: 0o755, u: 0, g: 0, now: sys.now() });
        d.dyn = 'sysplain';
        return d;
      }
    };
    L.dyn.sysfs = {
      list: function (sys, d) { return ['ext4', 'vfat', 'tmpfs', 'squashfs', 'proc', 'sysfs'].concat(Object.keys(d.c)); },
      get: function (sys, name, d) {
        if (Object.prototype.hasOwnProperty.call(d.c, name)) return d.c[name];
        return mk('d', name, { m: 0o555, u: 0, g: 0, now: sys.now() });
      }
    };
    L.dyn.sysplain = { list: function () { return []; }, get: function () { return null; } };
    L.dyn.dev = {
      list: function (sys) {
        return ['null', 'zero', 'random', 'urandom', 'tty', 'console', 'sda', 'sda1', 'sda2', 'sdb', 'sr0', 'cdrom', 'loop0', 'loop1', 'loop2', 'fd', 'pts', 'shm', 'stdin', 'stdout', 'stderr'];
      },
      get: function (sys, name, d) {
        if (name === 'fd' || name === 'pts' || name === 'shm') {
          var dd = mk('d', name, { m: 0o755, u: 0, g: 0, now: sys.now() });
          dd.dyn = 'dev' + name;
          return dd;
        }
        var t = 'c';
        if (/^(sda|sdb|sr0|cdrom|loop\d+)$/.test(name)) t = 'b';
        else if (name === 'null' || name === 'zero' || name === 'random' || name === 'urandom' || name === 'tty' || name === 'console') t = 'c';
        else if (name === 'stdin' || name === 'stdout' || name === 'stderr') { var s = mk('l', name, { m: 0o777, u: 0, g: 0, c: '/proc/self/fd/' + ({ stdin: 0, stdout: 1, stderr: 2 })[name], now: sys.now() }); return s; }
        var n = mk(t, name, { m: 0o660, u: 0, g: 5, now: sys.now() });
        n.wr = false;
        n.dev = name;
        n.rd = function (s) {
          if (name === 'zero') return new Array(1025).join('\0');
          if (name === 'random' || name === 'urandom') return 'x\x9e\x3f\x12';
          return '';
        };
        return n;
      }
    };
    L.dyn.devfd = { list: function () { return ['0', '1', '2']; }, get: function (sys, name) { var s = mk('l', name, { m: 0o777, u: 0, g: 0, c: '/dev/pts/0', now: sys.now() }); return s; } };
    L.dyn.devpts = { list: function () { return ['0']; }, get: function (sys, name) { return mk('c', name, { m: 0o620, u: sys.uid, g: 5, now: sys.now() }); } };
    L.dyn.devshm = { list: function () { return []; }, get: function () { return null; } };
  }
  function procFile(sys, name, p) {
    var U = L.util;
    if (name === 'cpuinfo') {
      var s = '';
      for (var i = 0; i < 2; i++) {
        s += 'processor\t: ' + i + '\nvendor_id\t: GenuineIntel\ncpu family\t: 6\nmodel\t\t: 158\nmodel name\t: Intel(R) Xeon(R) CPU @ 2.50GHz\nstepping\t: 10\ncpu MHz\t\t: 2499.998\ncache size\t: 16384 KB\nphysical id\t: 0\nsiblings\t: 2\ncore id\t\t: ' + i + '\ncpu cores\t: 2\napicid\t\t: ' + i + '\nflags\t\t: fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush dts mmx fxsr sse sse2 ss ht syscall nx pdpe1gb rdtscp lm constant_tsc arch_perfmon pebs bts rep_good nopl xtopology nonstop_tsc cpuid aperfmperf pni pclmulqdq dtes64 monitor ds_cpl vmx est tm2 ssse3 sdbg fma cx16 xtpr pdcm pcid sse4_1 sse4_2 x2apic movbe popcnt aes xsave avx f16c rdrand lahf_lm abm 3dnowprefetch invpcid single ssbd ibrs ibpb stibp tpr_shadow vnmi flexpriority ept vpid ept_ad fsgsbase tsc_adjust bmi1 avx2 smep bmi2 erms invpcid rdseed adx smap clflushopt clwb intel_pt xsaveopt xsavec xgetbv1 xsaves dca arat plist pts mpx\naddress sizes\t: 46 bits physical, 48 bits virtual\npower management:\n\n';
      }
      return s;
    }
    if (name === 'meminfo') {
      var tot = 4039012, free = 1264512, avail = 2411520, buf = 129024, cached = 1515520;
      return 'MemTotal:       ' + U.lpad(tot, 8) + ' kB\nMemFree:        ' + U.lpad(free, 8) + ' kB\nMemAvailable:   ' + U.lpad(avail, 8) + ' kB\nBuffers:        ' + U.lpad(buf, 8) + ' kB\nCached:         ' + U.lpad(cached, 8) + ' kB\nSwapCached:            0 kB\nActive:         ' + U.lpad(1196032, 8) + ' kB\nInactive:        ' + U.lpad(842752, 8) + ' kB\nSwapTotal:       ' + U.lpad(2097148, 8) + ' kB\nSwapFree:        ' + U.lpad(2097148, 8) + ' kB\nDirty:                60 kB\nAnonPages:       ' + U.lpad(512000, 8) + ' kB\nMapped:          ' + U.lpad(215040, 8) + ' kB\nShmem:             ' + U.lpad(20480, 8) + ' kB\nSlab:            ' + U.lpad(163840, 8) + ' kB\nPageTables:        ' + U.lpad(11264, 8) + ' kB\nCommitLimit:     ' + U.lpad(4116652, 8) + ' kB\nCommitted_AS:    ' + U.lpad(2486272, 8) + ' kB\n';
    }
    if (name === 'version') return 'Linux version 5.15.0-91-generic (buildd@lcy02-amd64-101) (gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0, GNU ld (GNU Binutils for Ubuntu) 2.38) #101-Ubuntu SMP Tue Nov 14 13:30:08 UTC 2023\n';
    if (name === 'uptime') { var up = Math.round((sys.now() - sys.bootTime) / 1000); return up + '.00 ' + (up * 1.5).toFixed(2) + '\n'; }
    if (name === 'loadavg') return '0.08 0.12 0.10 1/362 320\n';
    if (name === 'mounts' || name === 'self') {
      if (name === 'self') return null;
      var s2 = '';
      for (var m = 0; m < sys.mounts.length; m++) {
        var mt = sys.mounts[m];
        s2 += mt.src + ' ' + mt.target + ' ' + mt.type + ' ' + mt.opts + ' 0 0\n';
      }
      return s2;
    }
    if (name === 'filesystems') return 'nodev\tsysfs\nnodev\ttmpfs\nnodev\tproc\nnodev\tcgroup2\n\text4\n\tvfat\n\tsquashfs\n';
    if (name === 'swaps') {
      var sw = '';
      for (var i = 0; i < sys.swapDevs.length; i++) sw += '/dev/' + sys.swapDevs[i].name + '                               partition\t' + sys.swapDevs[i].size + '\t0\t-2\n';
      if (!sw) return 'Filename\t\t\t\tType\t\tSize\t\tUsed\t\tPriority\n';
      return 'Filename\t\t\t\tType\t\tSize\t\tUsed\t\tPriority\n' + sw;
    }
    if (name === 'partitions') {
      var out = 'major minor  #blocks  name\n';
      var names = Object.keys(sys.disks);
      for (var d = 0; d < names.length; d++) {
        var dk = sys.disks[names[d]];
        out += '   8        ' + (d * 16) + ' ' + U.lpad(Math.round(dk.size / 1024), 10) + ' ' + dk.name + '\n';
        for (var q = 0; q < dk.parts.length; q++) out += '   8        ' + (d * 16 + dk.parts[q].n) + ' ' + U.lpad(Math.round(dk.parts[q].size / 1024), 10) + ' ' + dk.name + dk.parts[q].n + '\n';
      }
      return out;
    }
    if (name === 'stat') {
      var cpu = sys.cpuTicks || { user: 1200, nice: 30, sys: 800, idle: 90000, iowait: 120, irq: 0, softirq: 20, steal: 0 };
      return 'cpu  ' + cpu.user + ' ' + cpu.nice + ' ' + cpu.sys + ' ' + cpu.idle + ' ' + cpu.iowait + ' ' + cpu.irq + ' ' + cpu.softirq + ' ' + cpu.steal + '\ncpu0 ' + cpu.user + ' ' + cpu.nice + ' ' + cpu.sys + ' ' + cpu.idle + ' ' + cpu.iowait + ' ' + cpu.irq + ' ' + cpu.softirq + ' ' + cpu.steal + '\nintr 123456\nctxt 987654\nbtime ' + Math.round(sys.bootTime / 1000) + '\nprocesses ' + (sys.procs.length + 5000) + '\n';
    }
    if (name === 'cmdline') return sys.cmdline || 'BOOT_IMAGE=/vmlinuz-5.15.0-91-generic root=/dev/sda2 ro quiet splash\n';
    if (name === 'devices') return 'Character devices:\n  1 mem\n  4 /dev/vc/0\n  5 /dev/tty\n  6 /dev/lp\n  8 /dev/random\n136 /dev/pts\n\nBlock devices:\n  7 loop\n  8 sd\n 11 sr\n';
    if (name === 'hostname') return sys.hostname + '\n';
    if (!p) return '';
    if (name === 'cmdline') return p.cmd.replace(/\0/g, '\n') + '\n';
    if (name === 'status') {
      return 'Name:\t' + p.name + '\nUmask:\t0022\nState:\t' + p.state + ' (' + ({ R: 'running', S: 'sleeping', I: 'idle', Z: 'zombie', T: 'stopped', D: 'disk sleep' })[p.state] + ')\nTgid:\t' + p.pid + '\nNgid:\t0\nPid:\t' + p.pid + '\nPPid:\t' + p.ppid + '\nTracerPid:\t0\nUid:\t' + p.uid + '\t' + p.uid + '\t' + p.uid + '\t' + p.uid + '\nGid:\t' + p.gid + '\t' + p.gid + '\t' + p.gid + '\t' + p.gid + '\nFDSize:\t256\nGroups:\t' + p.gid + '\nVmPeak:\t   ' + p.vsz + ' kB\nVmSize:\t   ' + p.vsz + ' kB\nVmRSS:\t    ' + p.rss + ' kB\nThreads:\t1\n';
    }
    if (name === 'stat') {
      var f = [p.pid, '(' + p.name + ')', p.state, p.ppid, 0, 0, 0, -1, 4194560, 0, 0, 0, 0, 10, 5, 0, 0, 20, 0, 1, 0, Math.round(p.start / 1000), p.vsz, p.rss, 18446744073709551615, 4194304, 5000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      return f.join(' ') + '\n';
    }
    if (name === 'environ') return 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nHOME=' + (findUser(sys, p.uid) ? findUser(sys, p.uid).home : '/root') + '\nUSER=' + p.user + '\n';
    if (name === 'cwd' || name === 'exe') return '';
    if (name === 'fd') return '';
    return '';
  }

  /* ---------- 定时任务 ---------- */
  function initCron(sys) {
    sys.cronTabs = { '/etc/crontab': { system: true, lines: [] } };
    var u = findUser(sys, 'ubuntu');
    if (u) sys.cronTabs['/var/spool/cron/crontabs/' + u.name] = { system: false, owner: u.name, lines: [] };
    sys.atJobs = [];
  }
  function cronTabPath(sys) {
    var u = findUser(sys, sys.uid);
    if (sys.uid === 0) return '/etc/crontab';
    return '/var/spool/cron/crontabs/' + u.name;
  }

  L.accounts = {
    init: initAccounts, findUser: findUser, findGroup: findGroup, groupsOf: groupsOf, groupNames: groupNames,
    uname: uname, gname: gname, sync: syncAccounts, syncPasswd: syncPasswd, syncShadow: syncShadow,
    syncGroup: syncGroup, syncGshadow: syncGshadow
  };
  L.procs = { init: initProcs, find: findProc, kill: killProc, spawn: spawnProc };
  L.mounts = { init: initMounts, find: findMount, at: mountAt };
  L.disks = { init: initDisks, findPart: findPart, devSize: devSize };
  L.cron = { init: initCron, tabPath: cronTabPath };
  L.regDyn = regDyn;
  L.procFile = procFile;
})(Lab);


/* ============ 02-shell.js ============ */

/* ===== 02-shell.js · Shell 解释器（词法/语法/执行） ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, U = L.util;

  /* ================= 词法 ================= */
  var METAS = '|&;<>()\n';
  function isMeta(ch) { return METAS.indexOf(ch) >= 0; }
  function isSpace(ch) { return ch === ' ' || ch === '\t'; }

  function tokenize(src) {
    var out = [], i = 0, n = src.length;
    while (i < n) {
      var ch = src[i];
      if (ch === '\\' && src[i + 1] === '\n') { i += 2; continue; }
      if (ch === '#' && (i === 0 || isSpace(src[i - 1]) || isMeta(src[i - 1]))) {
        while (i < n && src[i] !== '\n') i++;
        continue;
      }
      if (isSpace(ch)) { i++; continue; }
      if (ch === '\n') { out.push({ t: 'op', v: '\n' }); i++; continue; }
      if (ch === '&' && src[i + 1] === '&') { out.push({ t: 'op', v: '&&' }); i += 2; continue; }
      if (ch === '|' && src[i + 1] === '|') { out.push({ t: 'op', v: '||' }); i += 2; continue; }
      if (ch === '>' && src[i + 1] === '>') { out.push({ t: 'op', v: '>>' }); i += 2; continue; }
      if (ch === '<' && src[i + 1] === '<') {
        if (src[i + 2] === '<') { out.push({ t: 'op', v: '<<<' }); i += 3; continue; }
        // heredoc：<<TAG 或 <<'TAG' 或 <<-TAG
        var hm = /^<<(-?)\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/.exec(src.slice(i));
        if (hm) {
          var tag = hm[3], strip = hm[1] === '-', quoted = !!hm[2];
          var after = i + hm[0].length;
          // 跳过本行剩余部分（到换行）
          var nl = src.indexOf('\n', after);
          if (nl < 0) nl = src.length;
          // 收集正文直到 tag 独占一行
          var body = '', p2 = nl + 1, endPos = src.length;
          while (p2 < src.length) {
            var le = src.indexOf('\n', p2);
            if (le < 0) le = src.length;
            var ln2 = src.slice(p2, le);
            if (ln2.trim() === tag) { endPos = le; break; }
            body += (strip ? ln2.replace(/^\t+/, '') : ln2) + '\n';
            p2 = le + 1;
          }
          out.push({ t: 'op', v: '<<' });
          out.push({ t: 'heredoc', v: body, tag: tag, quoted: quoted });
          // 本行 heredoc 标记之后若有剩余内容（如 `cat <<EOF > file`），作为 token 追加
          var restLine = src.slice(after, nl);
          if (restLine.trim()) {
            var sub = tokenize(restLine);
            for (var si = 0; si < sub.length - 1; si++) out.push(sub[si]);
          }
          // 跳到结束标记所在行的行尾；之后的换行由主循环处理
          i = endPos;
          continue;
        }
        out.push({ t: 'op', v: '<<' }); i += 2; continue;
      }
      if (ch === '&' && src[i + 1] === '>') { out.push({ t: 'op', v: '&>' }); i += 2; continue; }
      // >&N 与 N>&M：整体作为一个 operator
      if (ch === '>' && src[i + 1] === '&' && /[0-9-]/.test(src[i + 2] || '')) {
        var m1 = /^>&([0-9-]+)/.exec(src.slice(i));
        if (m1) { out.push({ t: 'op', v: '>&' + m1[1] }); i += m1[0].length; continue; }
      }
      if (/[0-9]/.test(ch) && src[i + 1] === '>' && src[i + 2] === '&' && /[0-9-]/.test(src[i + 3] || '')) {
        var m2 = /^([0-9])>&([0-9-]+)/.exec(src.slice(i));
        if (m2) { out.push({ t: 'op', v: m2[1] + '>&' + m2[2] }); i += m2[0].length; continue; }
      }
      // 2>file 这类：数字 + > 作为 operator
      if (/[0-9]/.test(ch) && (src[i + 1] === '>' || src[i + 1] === '<')) {
        var m3 = /^([0-9])(>>?|<)/.exec(src.slice(i));
        if (m3) { out.push({ t: 'op', v: m3[0] }); i += m3[0].length; continue; }
      }
      if (ch === ';' && src[i + 1] === ';') { out.push({ t: 'op', v: ';;' }); i += 2; continue; }
      if (isMeta(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
      var w = { t: 'word', parts: [] }, buf = '', quoted = false, any = false;
      while (i < n && !isMeta(src[i]) && !isSpace(src[i])) {
        var c = src[i];
        if (c === '\\') {
          var nx = src[i + 1];
          if (nx === undefined) { buf += '\\'; i++; continue; }
          if (nx === '\n') { i += 2; continue; }
          buf += nx; i += 2; any = true; quoted = true;
          continue;
        }
        if (c === "'") {
          i++; var s = '';
          while (i < n && src[i] !== "'") { s += src[i]; i++; }
          if (i >= n) throw new Error('unexpected EOF while looking for matching single quote');
          i++; buf += s; any = true; quoted = true;
          continue;
        }
        if (c === '"') {
          i++;
          while (i < n && src[i] !== '"') {
            var d = src[i];
            if (d === '\\') {
              var e = src[i + 1];
              if (e === '$' || e === '`' || e === '"' || e === '\\') { buf += e; i += 2; }
              else if (e === '\n') { i += 2; }
              else { buf += '\\' + (e === undefined ? '' : e); i += (e === undefined ? 1 : 2); }
              continue;
            }
            if (d === '$' || d === '`') {
              var sub = readSubst(src, i);
              w.parts.push({ k: 'lit', v: buf }); buf = '';
              w.parts.push(sub); i = sub.end; any = true; continue;
            }
            buf += d; i++;
          }
          if (i >= n) throw new Error('unexpected EOF while looking for matching double quote');
          i++; any = true; quoted = true;
          continue;
        }
        if (c === '$' || c === '`') {
          var sub2 = readSubst(src, i);
          w.parts.push({ k: 'lit', v: buf }); buf = '';
          w.parts.push(sub2); i = sub2.end; any = true; continue;
        }
        if (c === '~' && !buf && !any && (i + 1 >= n || src[i + 1] === '/' || isSpace(src[i + 1]) || isMeta(src[i + 1]))) {
          w.parts.push({ k: 'tilde' }); buf = ''; i++; any = true; continue;
        }
        buf += c; i++; any = true;
      }
      if (buf || w.parts.length) w.parts.push({ k: 'lit', v: buf });
      if (!w.parts.length) w.parts.push({ k: 'lit', v: '' });
      w.quoted = quoted;
      out.push(w);
    }
    out.push({ t: 'eof' });
    return out;
  }
  function readSubst(src, i) {
    // i 指向 $ 或 反引号
    if (src[i] === '`') {
      var j = i + 1, s = '';
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { s += src[j + 1] || ''; j += 2; } else { s += src[j]; j++; }
      }
      return { k: 'cmd', src: s, end: j + 1 };
    }
    // $(( 算术展开 ))
    if (src[i + 1] === '(' && src[i + 2] === '(') {
      // 从 i+1 的第一个 ( 开始计数，depth 归 0 时结束；跳过最外层两个 (
      var depth = 0, k = i + 1, s2 = '';
      for (; k < src.length; k++) {
        var ch3 = src[k];
        if (ch3 === '(') { depth++; if (depth <= 2) continue; }
        else if (ch3 === ')') { depth--; if (depth === 0) break; if (depth === 1) continue; }
        s2 += ch3;
      }
      return { k: 'arith', src: s2, end: k + 1 };
    }
    // $( 命令替换 )
    if (src[i + 1] === '(') {
      var d2 = 0, k2 = i + 1, s3 = '';
      for (; k2 < src.length; k2++) {
        var ch2 = src[k2];
        if (ch2 === '(') { d2++; if (d2 === 1) continue; }
        else if (ch2 === ')') { d2--; if (d2 === 0) break; }
        s3 += ch2;
      }
      return { k: 'cmd', src: s3, end: k2 + 1 };
    }
    var m = /^\$\{([^}]*)\}/.exec(src.slice(i));
    if (m) return { k: 'param', v: m[1], end: i + m[0].length };
    m = /^\$([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(src.slice(i));
    if (m) return { k: 'param', v: m[1], end: i + m[0].length };
    return { k: 'lit', v: '$', end: i + 1 };
  }
  /* ================= 语法 ================= */
  function Parser(tokens) { this.tk = tokens; this.p = 0; }
  Parser.prototype.peek = function () { return this.tk[this.p]; };
  Parser.prototype.next = function () { return this.tk[this.p++]; };
  Parser.prototype.isOp = function (v) { var t = this.peek(); return t.t === 'op' && t.v === v; };
  Parser.prototype.skipNewlines = function () { while (this.isOp('\n') || this.isOp(';')) this.next(); };
  Parser.prototype.isRedirOp = function (v) {
    return v === '>' || v === '>>' || v === '<' || v === '<<' || v === '<<<' || v === '&>' ||
      /^[0-9]>>?$/.test(v) || /^[0-9]<$/.test(v) || /^>&[0-9-]+$/.test(v) || /^[0-9]>&[0-9-]+$/.test(v) || /^&>>?$/.test(v);
  };
  Parser.prototype.isWord = function (v) {
    var t = this.peek();
    return t.t === 'word' && t.parts.length === 1 && t.parts[0].k === 'lit' && t.parts[0].v === v;
  };

  Parser.prototype.parseList = function (stop) {
    var items = [];
    this.skipNewlines();
    while (true) {
      var t = this.peek();
      if (t.t === 'eof') break;
      if (t.t === 'op' && (t.v === ')' || t.v === ';;')) break;
      if (stop && t.t === 'word' && t.parts.length === 1 && t.parts[0].k === 'lit' && stop.indexOf(t.parts[0].v) >= 0) break;
      items.push(this.parseAndOr());
      if (this.isOp(';') || this.isOp('\n')) this.next();
      this.skipNewlines();
    }
    return { type: 'list', items: items };
  };
  Parser.prototype.parseAndOr = function () {
    var left = this.parsePipeline();
    while (this.isOp('&&') || this.isOp('||')) {
      var op = this.next().v;
      this.skipNewlines();
      left = { type: 'andor', op: op, left: left, right: this.parsePipeline() };
    }
    return left;
  };
  Parser.prototype.parsePipeline = function () {
    var cmds = [this.parseCommand()];
    while (this.isOp('|')) { this.next(); this.skipNewlines(); cmds.push(this.parseCommand()); }
    return cmds.length === 1 ? cmds[0] : { type: 'pipeline', cmds: cmds };
  };
  Parser.prototype.parseCommand = function () {
    var t = this.peek();
    if (t.t === 'op' && t.v === '(') {
      this.next();
      var body = this.parseList();
      if (!this.isOp(')')) throw new Error('syntax error: expected )');
      this.next();
      return { type: 'subshell', body: body, redirs: this.parseRedirs() };
    }
    if (t.t === 'word' && t.parts.length === 1 && t.parts[0].k === 'lit') {
      var kw = t.parts[0].v;
      if (kw === 'if') return this.parseIf();
      if (kw === 'while' || kw === 'until') return this.parseWhile(kw);
      if (kw === 'for') return this.parseFor();
      if (kw === 'case') return this.parseCase();
      if (kw === 'function') return this.parseFunction();
      if (kw === '{') return this.parseBrace();
      if (kw === '!') { this.next(); return { type: 'negate', body: this.parsePipeline() }; }
      if (kw === '[[') return this.parseDoubleBracket();
    }
    // name() { ... } 形式的函数定义
    if (t.t === 'word' && t.parts.length === 1 && t.parts[0].k === 'lit' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(t.parts[0].v)) {
      var nx0 = this.tk[this.p + 1], nx1 = this.tk[this.p + 2];
      if (nx0 && nx0.t === 'op' && nx0.v === '(' && nx1 && nx1.t === 'op' && nx1.v === ')') {
        var fname = t.parts[0].v;
        this.next(); this.next(); this.next();
        this.skipNewlines();
        var fbody;
        if (this.isWord('{')) { this.next(); fbody = this.parseList(['}']); this.skipNewlines(); if (this.isWord('}')) this.next(); else if (this.isOp('}')) this.next(); }
        else { fbody = this.parseList(); }
        return { type: 'funcdef', name: fname, body: fbody };
      }
    }
    var words = [], assigns = [], redirs = [];
    while (true) {
      t = this.peek();
      if (t.t === 'eof') break;
      if (t.t === 'op') {
        if (this.isRedirOp(t.v)) {
          var r = this.parseRedir();
          if (r) redirs.push(r);
          continue;
        }
        break;
      }
      if (!words.length && t.parts.length >= 1 && t.parts[0].k === 'lit' && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(t.parts[0].v)) {
        var w = this.next();
        var nm = /^[A-Za-z_][A-Za-z0-9_]*\+?=/.exec(w.parts[0].v)[0];
        var name = nm.replace(/\+?=$/, '');
        assigns.push({
          name: name, append: /\+=$/.test(nm),
          parts: [{ k: 'lit', v: w.parts[0].v.slice(nm.length) }].concat(w.parts.slice(1))
        });
        continue;
      }
      words.push(this.next());
    }
    return { type: 'simple', assigns: assigns, words: words, redirs: redirs };
  };
  Parser.prototype.parseRedir = function () {
    var opv = this.next().v;
    var op = opv, fd = null, dup = null;
    var m;
    if ((m = /^([0-9])>&([0-9-]+)$/.exec(opv))) { fd = m[1]; dup = m[2]; op = '>'; }
    else if ((m = /^>&([0-9-]+)$/.exec(opv))) { fd = '1'; dup = m[1]; op = '>'; }
    else if ((m = /^([0-9])(>>?|<)$/.exec(opv))) { fd = m[1]; op = m[2]; }
    if (dup !== null) return { op: op, fd: fd, dup: dup, target: null };
    var t = this.next();
    if (t && t.t === 'heredoc') return { op: '<<', fd: '0', here: t.v, heredoc: true, quoted: t.quoted, target: t };
    if (!t || t.t === 'eof') throw new Error('syntax error near unexpected token');
    if (op === '<<' || op === '<<<') {
      var tag = t.parts.map(function (p) { return p.k === 'lit' ? p.v : ''; }).join('');
      return { op: op, fd: '0', target: t, here: tag };
    }
    return { op: op, fd: fd || ((op === '>' || op === '>>') ? '1' : '0'), target: t };
  };
  Parser.prototype.parseRedirs = function () {
    var rs = [];
    while (true) {
      var t = this.peek();
      if (t.t === 'op' && this.isRedirOp(t.v)) { var r = this.parseRedir(); if (r) rs.push(r); continue; }
      break;
    }
    return rs;
  };
  Parser.prototype.expectWord = function () {
    var t = this.next();
    if (!t || t.t !== 'word') throw new Error('syntax error: expected word');
    return t;
  };
  Parser.prototype.expectOp = function (v) {
    if (!this.isOp(v)) throw new Error('syntax error: expected ' + v);
    this.next();
  };
  Parser.prototype.parseIf = function () {
    this.next();
    var cond = this.parseList(['then']);
    this.skipNewlines();
    if (!this.isWord('then')) throw new Error('syntax error: expected then');
    this.next();
    var node = { type: 'if', cond: cond, then: this.parseList(['elif', 'else', 'fi']), elifs: [], else: null };
    while (true) {
      this.skipNewlines();
      if (this.isWord('elif')) {
        this.next();
        var c2 = this.parseList(['then']);
        this.skipNewlines();
        if (!this.isWord('then')) throw new Error('syntax error: expected then');
        this.next();
        node.elifs.push({ cond: c2, body: this.parseList(['elif', 'else', 'fi']) });
        continue;
      }
      if (this.isWord('else')) { this.next(); node.else = this.parseList(['fi']); }
      break;
    }
    this.skipNewlines();
    if (!this.isWord('fi')) throw new Error('syntax error: expected fi');
    this.next();
    node.redirs = this.parseRedirs();
    return node;
  };
  Parser.prototype.parseWhile = function (kw) {
    this.next();
    var cond = this.parseList(['do']);
    this.skipNewlines();
    if (!this.isWord('do')) throw new Error('syntax error: expected do');
    this.next();
    var body = this.parseList(['done']);
    this.skipNewlines();
    if (!this.isWord('done')) throw new Error('syntax error: expected done');
    this.next();
    return { type: kw, cond: cond, body: body, redirs: this.parseRedirs() };
  };
  Parser.prototype.parseFor = function () {
    this.next();
    var nameTok = this.expectWord();
    var name = nameTok.parts.map(function (p) { return p.k === 'lit' ? p.v : ''; }).join('');
    if (!this.isWord('in')) throw new Error('syntax error: expected in');
    this.next();
    var items = [];
    while (this.peek().t === 'word') items.push(this.next());
    this.skipNewlines();
    if (!this.isWord('do')) throw new Error('syntax error: expected do');
    this.next();
    var body = this.parseList(['done']);
    this.skipNewlines();
    if (!this.isWord('done')) throw new Error('syntax error: expected done');
    this.next();
    return { type: 'for', name: name, items: items, body: body, redirs: this.parseRedirs() };
  };
  Parser.prototype.parseCase = function () {
    this.next();
    var subj = this.expectWord();
    this.skipNewlines();
    if (!this.isWord('in')) throw new Error('syntax error: expected in');
    this.next();
    var arms = [];
    while (true) {
      this.skipNewlines();
      if (this.isWord('esac')) { this.next(); break; }
      if (this.peek().t === 'eof') throw new Error('syntax error: expected esac');
      var pats = [];
      while (true) {
        var t = this.next();
        if (!t || t.t !== 'word') throw new Error('syntax error in case pattern');
        pats.push(t);
        if (this.isOp('|')) { this.next(); continue; }
        break;
      }
      if (!this.isOp(')')) throw new Error('syntax error: expected )');
      this.next();
      var body = [];
      while (true) {
        var p = this.peek();
        if (p.t === 'eof') break;
        if (this.isOp(';;')) { this.next(); break; }
        if (p.t === 'word' && p.parts.length === 1 && p.parts[0].k === 'lit' && p.parts[0].v === 'esac') break;
        if (p.t === 'op' && p.v === '\n') { this.next(); continue; }
        body.push(this.parseAndOr());
        if (this.isOp(';') || this.isOp('\n')) this.next();
      }
      arms.push({ pats: pats, body: { type: 'list', items: body } });
    }
    return { type: 'case', subject: subj, arms: arms, redirs: this.parseRedirs() };
  };
  Parser.prototype.parseFunction = function () {
    this.next();
    var nameTok = this.expectWord();
    var name = nameTok.parts.map(function (p) { return p.k === 'lit' ? p.v : ''; }).join('');
    if (this.isOp('(')) { this.next(); this.expectOp(')'); }
    this.skipNewlines();
    if (this.isWord('{')) this.next();
    var body = this.parseList(['}']);
    this.skipNewlines();
    if (this.isWord('}')) this.next();
    else if (this.isOp('}')) this.next();
    return { type: 'funcdef', name: name, body: body };
  };
  Parser.prototype.parseBrace = function () {
    this.next();
    var body = this.parseList(['}']);
    this.skipNewlines();
    if (this.isWord('}')) this.next();
    return { type: 'brace', body: body, redirs: this.parseRedirs() };
  };
  Parser.prototype.parseDoubleBracket = function () {
    this.next();
    var toks = [];
    while (true) {
      var t = this.peek();
      if (t.t === 'eof') throw new Error('syntax error: expected ]]');
      if (t.t === 'word' && t.parts.length === 1 && t.parts[0].k === 'lit' && t.parts[0].v === ']]') { this.next(); break; }
      toks.push(this.next());
    }
    return { type: 'cond', toks: toks };
  };

  function parse(src) { return new Parser(tokenize(src)).parseList(); }

  /* ================= 环境 ================= */
  function Env(parent) { this.vars = {}; this.parent = parent || null; this.funcs = {}; }
  Env.prototype.get = function (k) {
    var e = this;
    while (e) { if (Object.prototype.hasOwnProperty.call(e.vars, k)) return e.vars[k]; e = e.parent; }
    return undefined;
  };
  Env.prototype.set = function (k, v) {
    var e = this;
    while (e) { if (Object.prototype.hasOwnProperty.call(e.vars, k)) { e.vars[k] = v; return; } e = e.parent; }
    this.vars[k] = v;
  };
  Env.prototype.setLocal = function (k, v) { this.vars[k] = v; };
  Env.prototype.unset = function (k) {
    var e = this;
    while (e) { if (Object.prototype.hasOwnProperty.call(e.vars, k)) { delete e.vars[k]; return; } e = e.parent; }
  };
  Env.prototype.getFunc = function (k) {
    var e = this;
    while (e) { if (Object.prototype.hasOwnProperty.call(e.funcs, k)) return e.funcs[k]; e = e.parent; }
    return null;
  };
  Env.prototype.setFunc = function (k, v) {
    var e = this;
    while (e) { if (Object.prototype.hasOwnProperty.call(e.funcs, k)) { e.funcs[k] = v; return; } e = e.parent; }
    this.funcs[k] = v;
  };
  Env.prototype.all = function () {
    var out = {}, e = this;
    while (e) { for (var k in e.vars) if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = e.vars[k]; e = e.parent; }
    return out;
  };

  /* ================= 执行器 ================= */
  function Shell(sys, io) {
    this.sys = sys;
    this.io = io || { write: function () { }, err: function () { } };
    this.env = new Env(null);
    this.aliases = {};
    this.lastStatus = 0;
    this.positional = [];
    this.funcName = '';
    this.breakLevel = 0;
    this.continueLevel = 0;
    this.returning = false;
    this.returnStatus = 0;
    this.depth = 0;
    this.trace = false;
    this.seed = 12345;
    this.stdinBuf = '';
    this.pipeStatus = 0;
  }
  Shell.prototype.rand = function () {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  };

  /* --- 参数展开 --- */
  Shell.prototype.paramRaw = function (name) {
    if (name === '?') return String(this.lastStatus);
    if (name === '$') return String(this.sys.pid || 320);
    if (name === '!') return String(this.sys.lastBgPid || 0);
    if (name === '#') return String(this.positional.length);
    if (name === '0') return this.sys.argv0 || 'bash';
    if (name === '-') return 'himBH';
    if (/^[0-9]+$/.test(name)) return this.positional[+name - 1];
    if (Object.prototype.hasOwnProperty.call(this.env.vars, name)) return this.env.vars[name];
    return this.env.get(name);
  };
  Shell.prototype.expandParam = function (spec) {
    var name = spec, op = null, arg = null, ind = null, remPre = null, remSuf = null, m;
    if ((m = /^([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])((:?[-=+?])(.*))?$/.exec(spec))) {
      name = m[1];
      if (m[3]) { op = m[3]; arg = m[4]; }
    } else if ((m = /^#([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])$/.exec(spec))) {
      name = m[1]; ind = 'len';
    } else if ((m = /^([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])#([^}]*)$/.exec(spec))) {
      name = m[1]; remPre = m[2];
    } else if ((m = /^([A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])%([^}]*)$/.exec(spec))) {
      name = m[1]; remSuf = m[2];
    }
    if (ind === 'len') {
      var rv = this.paramRaw(name);
      if (name === '@' || name === '*') return String(this.positional.length);
      return String(rv == null ? 0 : String(rv).length);
    }
    if (name === '@') return this.positional.slice();
    if (name === '*') return [this.positional.join(' ')];
    var v = this.paramRaw(name);
    var isSet = v !== undefined && v !== null;
    var isEmpty = isSet && v === '';
    if (op) {
      var argv = this.expandWord({ parts: [{ k: 'lit', v: arg }] }, true)[0] || '';
      if (op[0] === ':') {
        if (!isSet || isEmpty) {
          if (op[1] === '-') return argv;
          if (op[1] === '=') { this.env.set(name, argv); return argv; }
          if (op[1] === '?') { this.io.err('bash: ' + name + ': ' + (argv || 'parameter null or not set') + '\n'); throw { exit: 1 }; }
          if (op[1] === '+') return '';
        } else if (op[1] === '+') return argv;
      } else {
        if (!isSet) {
          if (op[0] === '-') return argv;
          if (op[0] === '=') { this.env.set(name, argv); return argv; }
          if (op[0] === '?') { this.io.err('bash: ' + name + ': ' + (argv || 'parameter null or not set') + '\n'); throw { exit: 1 }; }
          if (op[0] === '+') return '';
        } else if (op[0] === '+') return argv;
      }
    }
    var out = isSet ? String(v) : '';
    if (remPre !== null) out = out.replace(new RegExp('^' + L.globToRe(remPre)), '');
    if (remSuf !== null) out = out.replace(new RegExp(L.globToRe(remSuf) + '$'), '');
    return out;
  };

  /* --- 算术 --- */
  Shell.prototype.arith = function (expr) {
    var self = this, pos = 0, s = String(expr);
    function ws() { while (pos < s.length && /\s/.test(s[pos])) pos++; }
    function eat(tok) { ws(); if (s.slice(pos, pos + tok.length) === tok) { pos += tok.length; return true; } return false; }
    function assign() {
      ws();
      var m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(s.slice(pos));
      if (m) {
        var save = pos; pos += m[1].length; ws();
        var ops = ['+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '|=', '^=', '='];
        for (var i = 0; i < ops.length; i++) {
          if (s.slice(pos, pos + ops[i].length) === ops[i]) {
            pos += ops[i].length;
            var rv = assign(), cur = +self.paramRaw(m[1]) || 0, nv;
            switch (ops[i]) {
              case '+=': nv = cur + rv; break;
              case '-=': nv = cur - rv; break;
              case '*=': nv = cur * rv; break;
              case '/=': nv = rv === 0 ? 0 : Math.trunc(cur / rv); break;
              case '%=': nv = rv === 0 ? 0 : cur % rv; break;
              case '<<=': nv = cur << rv; break;
              case '>>=': nv = cur >> rv; break;
              case '&=': nv = cur & rv; break;
              case '|=': nv = cur | rv; break;
              case '^=': nv = cur ^ rv; break;
              default: nv = rv;
            }
            self.env.set(m[1], String(nv));
            return nv;
          }
        }
        pos = save;
      }
      return ternary();
    }
    function ternary() {
      var c = logOr(); ws();
      if (s[pos] === '?') { pos++; var a = assign(); ws(); if (s[pos] === ':') pos++; return c ? a : assign(); }
      return c;
    }
    function logOr() { var a = logAnd(); while (eat('||')) { var b = logAnd(); a = (a || b) ? 1 : 0; } return a; }
    function logAnd() { var a = bitOr(); while (eat('&&')) { var b = bitOr(); a = (a && b) ? 1 : 0; } return a; }
    function bitOr() { var a = bitXor(); while (true) { ws(); if (s[pos] === '|' && s[pos + 1] !== '|') { pos++; a = a | bitXor(); } else break; } return a; }
    function bitXor() { var a = bitAnd(); while (true) { ws(); if (s[pos] === '^') { pos++; a = a ^ bitAnd(); } else break; } return a; }
    function bitAnd() { var a = equality(); while (true) { ws(); if (s[pos] === '&' && s[pos + 1] !== '&') { pos++; a = a & equality(); } else break; } return a; }
    function equality() {
      var a = relational();
      while (true) {
        ws();
        if (s.slice(pos, pos + 2) === '==') { pos += 2; a = (a === relational()) ? 1 : 0; }
        else if (s.slice(pos, pos + 2) === '!=') { pos += 2; a = (a !== relational()) ? 1 : 0; }
        else break;
      }
      return a;
    }
    function relational() {
      var a = shift();
      while (true) {
        ws();
        if (s.slice(pos, pos + 2) === '<=') { pos += 2; a = (a <= shift()) ? 1 : 0; }
        else if (s.slice(pos, pos + 2) === '>=') { pos += 2; a = (a >= shift()) ? 1 : 0; }
        else if (s[pos] === '<' && s[pos + 1] !== '<') { pos++; a = (a < shift()) ? 1 : 0; }
        else if (s[pos] === '>' && s[pos + 1] !== '>') { pos++; a = (a > shift()) ? 1 : 0; }
        else break;
      }
      return a;
    }
    function shift() {
      var a = additive();
      while (true) {
        ws();
        if (s.slice(pos, pos + 2) === '<<') { pos += 2; a = a << additive(); }
        else if (s.slice(pos, pos + 2) === '>>') { pos += 2; a = a >> additive(); }
        else break;
      }
      return a;
    }
    function additive() {
      var a = mul();
      while (true) {
        ws();
        if (s[pos] === '+' && s[pos + 1] !== '+') { pos++; a = a + mul(); }
        else if (s[pos] === '-' && s[pos + 1] !== '-') { pos++; a = a - mul(); }
        else break;
      }
      return a;
    }
    function mul() {
      var a = unary();
      while (true) {
        ws();
        if (s[pos] === '*' && s[pos + 1] !== '*') { pos++; a = a * unary(); }
        else if (s[pos] === '/') { pos++; var d = unary(); a = d === 0 ? 0 : Math.trunc(a / d); }
        else if (s[pos] === '%') { pos++; var d2 = unary(); a = d2 === 0 ? 0 : a % d2; }
        else break;
      }
      return a;
    }
    function unary() {
      ws();
      if (s[pos] === '!') { pos++; return unary() ? 0 : 1; }
      if (s[pos] === '~') { pos++; return ~unary(); }
      if (s[pos] === '-') { pos++; return -unary(); }
      if (s[pos] === '+') { pos++; return +unary(); }
      var m = /^(\+\+|--)([A-Za-z_][A-Za-z0-9_]*)/.exec(s.slice(pos));
      if (m) {
        pos += m[0].length;
        var nv = (+self.paramRaw(m[2]) || 0) + (m[1] === '++' ? 1 : -1);
        self.env.set(m[2], String(nv));
        return nv;
      }
      var m2 = /^([A-Za-z_][A-Za-z0-9_]*)(\+\+|--)/.exec(s.slice(pos));
      if (m2) {
        pos += m2[0].length;
        var cur2 = +self.paramRaw(m2[1]) || 0;
        self.env.set(m2[1], String(cur2 + (m2[2] === '++' ? 1 : -1)));
        return cur2;
      }
      return power();
    }
    function power() { var a = primary(); ws(); if (s.slice(pos, pos + 2) === '**') { pos += 2; return Math.pow(a, power()); } return a; }
    function primary() {
      ws();
      if (s[pos] === '(') { pos++; var v = assign(); ws(); if (s[pos] === ')') pos++; return v; }
      var m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(s.slice(pos));
      if (m) { pos += m[1].length; return +self.paramRaw(m[1]) || 0; }
      var m2 = /^0[xX][0-9a-fA-F]+|^0[0-7]+|^[0-9]+/.exec(s.slice(pos));
      if (m2) {
        pos += m2[0].length;
        var t = m2[0];
        if (/^0[xX]/.test(t)) return parseInt(t.slice(2), 16);
        if (t.length > 1 && t[0] === '0') return parseInt(t, 8);
        return parseInt(t, 10);
      }
      if (s[pos] === '$') {
        pos++;
        // $N 位置参数、$name 变量：直接取当前 shell 的值
        var mp = /^([0-9]+|[A-Za-z_][A-Za-z0-9_]*)/.exec(s.slice(pos));
        if (mp) { pos += mp[1].length; return +self.paramRaw(mp[1]) || 0; }
        if (s[pos] === '(') {
          var d3 = 0, k3 = pos, inner = '';
          for (; k3 < s.length; k3++) {
            if (s[k3] === '(') { d3++; if (d3 === 1) continue; }
            else if (s[k3] === ')') { d3--; if (d3 === 0) break; }
            inner += s[k3];
          }
          pos = k3 + 1;
          var savedPos = self.positional;
          var cv = self.capture(inner).replace(/\s+/g, '');
          self.positional = savedPos;
          return +cv || 0;
        }
        return primary();
      }
      throw new Error('bash: syntax error in arithmetic expression');
    }
    try { return assign(); } catch (e) { if (e && e.exit) throw e; return 0; }
  };

  /* --- 单词展开 --- */
  Shell.prototype.expandWord = function (w, noGlob) {
    var self = this, parts = w.parts, out = [''], hasGlob = false, i;
    function push(str, splittable) {
      if (splittable && /[*?\[]/.test(str)) hasGlob = true;
      if (!splittable) { out[out.length - 1] += str; return; }
      var pieces = str.split(/(\s+)/);
      for (var k = 0; k < pieces.length; k++) {
        if (!pieces[k]) continue;
        if (/^\s+$/.test(pieces[k])) { if (out[out.length - 1] !== '') out.push(''); }
        else out[out.length - 1] += pieces[k];
      }
    }
    for (i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.k === 'lit') {
        if (/[*?\[]/.test(p.v)) hasGlob = true;
        out[out.length - 1] += p.v;
      } else if (p.k === 'tilde') {
        var u = L.accounts.findUser(self.sys, self.sys.uid);
        out[out.length - 1] += u ? u.home : '/root';
      } else if (p.k === 'param') {
        var r = self.expandParam(p.v);
        if (Array.isArray(r)) {
          if (w.quoted) out[out.length - 1] += r.join(' ');
          else for (var q = 0; q < r.length; q++) { if (q) out.push(''); out[out.length - 1] += r[q]; }
        } else push(String(r), !w.quoted);
      } else if (p.k === 'cmd') {
        push(self.capture(p.src).replace(/\n+$/, ''), !w.quoted);
      } else if (p.k === 'arith') {
        push(String(self.arith(p.src)), !w.quoted);
      }
    }
    var words = [];
    var allEmpty = parts.every(function (x) { return x.k !== 'lit' || x.v === ''; });
    for (i = 0; i < out.length; i++) if (out[i] !== '' || allEmpty) words.push(out[i]);
    if (w.parts.length === 1 && w.parts[0].k === 'lit' && w.parts[0].v === '') words = [''];
    if (!noGlob && hasGlob && !w.quoted) {
      var res = [];
      for (i = 0; i < words.length; i++) {
        if (!/[*?\[]/.test(words[i])) { res.push(words[i]); continue; }
        var g = self.globExpand(words[i]);
        if (g.length) res.push.apply(res, g); else res.push(words[i]);
      }
      words = res;
    }
    return words;
  };
  Shell.prototype.globExpand = function (pat) {
    var dir = '.', base = pat;
    var sl = pat.lastIndexOf('/');
    if (sl >= 0) { dir = pat.slice(0, sl) || '/'; base = pat.slice(sl + 1); }
    if (!/[*?\[]/.test(base)) return [pat];
    var names;
    try { names = fsx.listDir(this.sys, fsx.resolve(this.sys, dir).node); } catch (e) { return []; }
    var out = [];
    for (var i = 0; i < names.length; i++) {
      if (names[i].charAt(0) === '.' && base.charAt(0) !== '.') continue;
      if (L.globMatch(base, names[i])) out.push(dir === '.' ? names[i] : (dir === '/' ? '/' + names[i] : dir + '/' + names[i]));
    }
    return out.sort();
  };
  Shell.prototype.capture = function (src) {
    var buf = '';
    var sub = new Shell(this.sys, { write: function (s) { buf += s; }, err: this.io.err });
    sub.env = this.env; sub.positional = this.positional.slice(); sub.funcName = this.funcName;
    sub.aliases = this.aliases; sub.depth = this.depth + 1; sub.trace = this.trace;
    sub.lastStatus = this.lastStatus;
    if (sub.depth > 30) return '';
    try { sub.run(src); } catch (e) { if (!(e && e.exit !== undefined)) throw e; }
    this.lastStatus = sub.lastStatus;
    return buf;
  };

  /* --- 执行 --- */
  Shell.prototype.run = function (src) {
    var ast;
    try { ast = parse(src); }
    catch (e) { this.io.err('bash: ' + e.message + '\n'); this.lastStatus = 2; return 2; }
    try { this.execList(ast); }
    catch (e) {
      if (e && e.exit !== undefined) { this.lastStatus = e.exit; return e.exit; }
      throw e;
    }
    return this.lastStatus;
  };
  Shell.prototype.execList = function (node) {
    var st = 0;
    for (var i = 0; i < node.items.length; i++) {
      if (this.returning) break;
      st = this.execNode(node.items[i]);
      if (this.breakLevel || this.continueLevel) { this.lastStatus = st; return st; }
    }
    this.lastStatus = st;
    return st;
  };
  Shell.prototype.execNode = function (node, io) {
    if (this.depth > 60) { this.io.err('bash: maximum recursion depth exceeded\n'); return 1; }
    switch (node.type) {
      case 'list': return this.execList(node);
      case 'andor': {
        var l = this.execNode(node.left, io);
        if (node.op === '&&') return l === 0 ? this.execNode(node.right, io) : l;
        return l !== 0 ? this.execNode(node.right, io) : l;
      }
      case 'negate': { var s = this.execNode(node.body, io); return s === 0 ? 1 : 0; }
      case 'pipeline': return this.execPipeline(node, io);
      case 'simple': return this.execSimple(node, io);
      case 'subshell': {
        var saved = { env: this.env, pos: this.positional, fn: this.funcName };
        this.env = new Env(this.env);
        var st = 0;
        try { st = this.execList(node.body); }
        catch (e) { if (e && e.exit !== undefined) st = e.exit; else throw e; }
        this.env = saved.env; this.positional = saved.pos; this.funcName = saved.fn;
        return this.finish(st);
      }
      case 'brace': {
        var rs = node.redirs || [], savedIO = this.io, st2 = 0;
        if (rs.length) { var nr = this.applyRedirs(rs, io); if (nr) this.io = nr.io; }
        try { st2 = this.execList(node.body); } finally { this.io = savedIO; }
        return this.finish(st2);
      }
      case 'if': {
        if (this.execList(node.cond) === 0) return this.finish(this.execList(node.then));
        for (var i = 0; i < node.elifs.length; i++) {
          if (this.execList(node.elifs[i].cond) === 0) return this.finish(this.execList(node.elifs[i].body));
        }
        if (node.else) return this.finish(this.execList(node.else));
        return this.finish(0);
      }
      case 'while': case 'until': {
        var guard = 0, st3 = 0;
        while (true) {
          if (++guard > 100000) { this.io.err('bash: loop iteration limit exceeded\n'); break; }
          var cc = this.execList(node.cond);
          if (!(node.type === 'while' ? cc === 0 : cc !== 0)) break;
          try { st3 = this.execList(node.body); }
          catch (e) { if (e && e.exit !== undefined) st3 = e.exit; else throw e; }
          if (this.breakLevel) { this.breakLevel--; break; }
          if (this.continueLevel) { this.continueLevel--; continue; }
          if (this.returning) break;
        }
        return this.finish(st3);
      }
      case 'for': {
        var vals = [];
        if (node.items.length) for (var k = 0; k < node.items.length; k++) vals.push.apply(vals, this.expandWord(node.items[k]));
        else vals = this.positional.slice();
        var st4 = 0;
        for (var j = 0; j < vals.length; j++) {
          this.env.setLocal(node.name, vals[j]);
          try { st4 = this.execList(node.body); }
          catch (e) { if (e && e.exit !== undefined) st4 = e.exit; else throw e; }
          if (this.breakLevel) { this.breakLevel--; break; }
          if (this.continueLevel) { this.continueLevel--; continue; }
          if (this.returning) break;
        }
        return this.finish(st4);
      }
      case 'case': {
        var subj = this.expandWord(node.subject, true)[0] || '';
        for (var a = 0; a < node.arms.length; a++) {
          var arm = node.arms[a];
          for (var b = 0; b < arm.pats.length; b++) {
            var pat = this.expandWord(arm.pats[b], true)[0] || '';
            if (pat === '*' || L.globMatch(pat, subj)) return this.finish(this.execList(arm.body));
          }
        }
        return this.finish(0);
      }
      case 'funcdef': {
        this.env.setFunc(node.name, { body: node.body, name: node.name });
        return this.finish(0);
      }
      case 'cond': return this.finish(this.evalCond(node.toks) ? 0 : 1);
      default: return 0;
    }
  };
  Shell.prototype.finish = function (st) { this.lastStatus = st; return st; };

  Shell.prototype.execPipeline = function (node, io) {
    var self = this, n = node.cmds.length;
    if (n === 1) return this.execNode(node.cmds[0], io);
    var prev = '';
    for (var k = 0; k < n; k++) {
      var buf = '';
      var stdin = prev;
      self.stdinBuf = stdin;
      var stageIO = { write: function () { }, err: self.io.err, stdin: stdin };
      // 闭包捕获当前 buf
      (function (io2) {
        var b = '';
        io2.write = function (s2) { b += s2; };
        self.execPipeStage(node.cmds[k], io2);
        buf = b;
        self.stdinBuf = '';
      })(stageIO);
      prev = buf;
    }
    if (io && io.write) io.write(prev); else this.io.write(prev);
    this.lastStatus = this.pipeStatus;
    return this.pipeStatus;
  };
  Shell.prototype.execPipeStage = function (node, stageIO) {
    var savedIO = this.io;
    this.io = stageIO;
    var st = 0;
    try { st = this.execNode(node, stageIO); }
    catch (e) { if (e && e.exit !== undefined) st = e.exit; else throw e; }
    finally { this.io = savedIO; }
    this.pipeStatus = st;
    return st;
  };

  /* --- 重定向 --- */
  Shell.prototype.applyRedirs = function (redirs, baseIO) {
    var self = this;
    var io = {
      write: baseIO && baseIO.write ? baseIO.write : this.io.write,
      err: baseIO && baseIO.err ? baseIO.err : this.io.err,
      stdin: baseIO && baseIO.stdin !== undefined ? baseIO.stdin : this.stdinBuf
    };
    for (var i = 0; i < redirs.length; i++) {
      var r = redirs[i];
      if (r.op === '<<' || r.op === '<<<') {
        if (r.op === '<<<') { io.stdin = (this.expandWord(r.target, true)[0] || '') + '\n'; continue; }
        var body = r.here || '';
        if (!r.quoted) {
          // 未加引号：正文做变量展开
          body = body.replace(/\$(\{[^}]*\}|[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!])/g, function (m2, name) {
            var v2 = self.expandParam(name);
            return Array.isArray(v2) ? v2.join(' ') : String(v2 == null ? '' : v2);
          });
        }
        io.stdin = body;
        continue;
      }
      if (r.dup !== undefined) {
        // fd 复制：目标 fd（r.fd）接到源 fd（r.dup）
        if (r.dup === '-') { if (r.fd === '2') io.err = function () {}; else io.write = function () {}; continue; }
        var src = r.dup === '1' ? io.write : (r.dup === '2' ? io.err : null);
        if (!src) continue;
        if (r.fd === '2') io.err = src; else io.write = src;
        continue;
      }
      if (!r.target) continue;
      var tgt = this.expandWord(r.target, true)[0] || '';
      if (r.op === '&>') {
        var w2 = mkWriter(this, tgt, false);
        io.write = w2; io.err = w2;
        continue;
      }
      if (r.op === '<') { io.stdin = this.readAll(tgt); continue; }
      var append = r.op === '>>';
      if (r.fd === '2') io.err = mkWriter(this, tgt, append);
      else io.write = mkWriter(this, tgt, append);
    }
    void self;
    return { io: io };
  };
  function mkWriter(sh, p, append) {
    // 设备节点：写入丢弃（/dev/null），或透传到终端（/dev/tty、/dev/pts/*）
    var isNull = /\/dev\/(null|zero)$/.test(p);
    var isTty = /^\/dev\/(tty|pts\/\d+|console|stdout|stderr|fd\/[012])$/.test(p);
    if (isNull) return function () {};
    if (isTty) return function (s) { sh.io.write(s); };
    return function (s) {
      var cur = '';
      if (append) { try { cur = fsx.readFile(sh.sys, p); } catch (e) { cur = ''; } }
      try { fsx.writeFile(sh.sys, p, cur + s); }
      catch (e) { sh.io.err('bash: ' + p + ': ' + (L.ERR[e.code] || e.message) + '\n'); }
    };
  }
  Shell.prototype.readAll = function (p) {
    if (/\/dev\/(null|zero)$/.test(p)) return '';
    try { return fsx.readFile(this.sys, p); }
    catch (e) { this.io.err('bash: ' + p + ': ' + (L.ERR[e.code] || e.message) + '\n'); return ''; }
  };

  /* --- 简单命令 --- */
  Shell.prototype.execSimple = function (node, outerIO) {
    var assigns = node.assigns, words = node.words, redirs = node.redirs;
    // stdin 统一由 sh.stdinBuf 持有；管道段通过 outerIO.stdin 传入时先写入 stdinBuf
    if (outerIO && outerIO.stdin !== undefined && outerIO.stdin !== this.stdinBuf) {
      this.stdinBuf = outerIO.stdin;
    }
    var io = { write: this.io.write, err: this.io.err, stdin: this.stdinBuf };
    if (redirs && redirs.length) { var nr = this.applyRedirs(redirs, outerIO); if (nr) io = nr.io; }
    var savedIO = this.io;
    this.io = io;
    try {
      var argv = [];
      for (var i = 0; i < words.length; i++) {
        var ew = this.expandWord(words[i]);
        for (var j2 = 0; j2 < ew.length; j2++) argv.push(ew[j2]);
      }
      if (argv.length && this.aliases[argv[0]]) argv = this.aliases[argv[0]].split(/\s+/).concat(argv.slice(1));
      if (!argv.length) {
        for (var a = 0; a < assigns.length; a++) {
          var v = this.expandWord({ parts: assigns[a].parts }, true)[0] || '';
          if (assigns[a].append) { var cur = this.env.get(assigns[a].name); this.env.set(assigns[a].name, (cur === undefined ? '' : cur) + v); }
          else this.env.setLocal(assigns[a].name, v);
        }
        return 0;
      }
      var name = argv[0], args = argv.slice(1);
      var savedVars = [];
      for (var b = 0; b < assigns.length; b++) {
        var val = this.expandWord({ parts: assigns[b].parts }, true)[0] || '';
        savedVars.push([assigns[b].name, this.env.get(assigns[b].name)]);
        if (assigns[b].append) { var cur2 = this.env.get(assigns[b].name); this.env.set(assigns[b].name, (cur2 === undefined ? '' : cur2) + val); }
        else this.env.set(assigns[b].name, val);
      }
      var st = 0;
      try { st = this.dispatch(name, args, io); }
      finally {
        for (var c = savedVars.length - 1; c >= 0; c--) {
          var nm = savedVars[c][0], old = savedVars[c][1];
          if (old === undefined) this.env.unset(nm); else this.env.set(nm, old);
        }
      }
      this.lastStatus = st;
      return st;
    } catch (e) {
      if (e && e.exit !== undefined) { this.lastStatus = e.exit; return e.exit; }
      throw e;
    } finally {
      this.io = savedIO;
      if (outerIO && outerIO.stdin !== undefined) outerIO.stdin = this.stdinBuf;
    }
  };
  Shell.prototype.dispatch = function (name, args, io) {
    var fn = this.env.getFunc(name);
    if (fn) return this.callFunc(fn, args, io);
    var bi = L.builtins[name];
    if (bi) return bi.call(this, args, io);
    var cmd = L.commands[name];
    if (cmd) return cmd.call(this, args, io);
    if (name.indexOf('/') >= 0) return this.execPath(name, args, io);
    var pathv = this.env.get('PATH') || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
    var dirs = pathv.split(':');
    for (var i = 0; i < dirs.length; i++) {
      var p = (dirs[i] || '.') + '/' + name;
      if (this.isExec(p)) return this.execPath(p, args, io);
    }
    this.io.err('bash: ' + name + ': command not found\n');
    return 127;
  };
  Shell.prototype.isExec = function (p) {
    try {
      var r = fsx.resolve(this.sys, p);
      if (r.node.t === 'd' || !fsx.canX(this.sys, r.node)) return false;
      return true;
    } catch (e) { return false; }
  };
  Shell.prototype.execPath = function (p, args, io) {
    var r;
    try { r = fsx.resolve(this.sys, p); }
    catch (e) { this.io.err('bash: ' + p + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 127; }
    var n = r.node;
    if (n.t === 'd') { this.io.err('bash: ' + p + ': Is a directory\n'); return 126; }
    if (!fsx.canX(this.sys, n)) { this.io.err('bash: ' + p + ': Permission denied\n'); return 126; }
    if (n.t !== 'f') { this.io.err('bash: ' + p + ': cannot execute binary file\n'); return 126; }
    var src = n.c;
    if (/^#!/.test(src)) {
      var interp = src.split('\n')[0].slice(2).trim().split(/\s+/);
      if (interp[0] && /bash|sh$/.test(interp[0])) return this.runScript(src, args, p);
      this.io.err('bash: ' + p + ': ' + (interp[0] || '?') + ': bad interpreter\n');
      return 126;
    }
    return this.runScript(src, args, p);
  };
  Shell.prototype.runScript = function (src, args, path) {
    var saved = { pos: this.positional, fn: this.funcName, argv0: this.sys.argv0 };
    this.sys.argv0 = path || 'bash';
    var st = 0;
    try {
      var s = new Shell(this.sys, { write: this.io.write, err: this.io.err });
      var self2 = this;
      // 共享 stdin：子 shell 的 read 消费父 shell 的缓冲
      Object.defineProperty(s, 'stdinBuf', {
        get: function () { return self2.stdinBuf; },
        set: function (v) { self2.stdinBuf = v; },
        configurable: true
      });
      s.env = this.env; s.aliases = this.aliases; s.positional = args.slice();
      s.funcName = path || ''; s.depth = this.depth + 1; s.trace = this.trace;
      s.sys.argv0 = path || 'bash';
      st = s.run(src);
      this.lastStatus = s.lastStatus;
    } catch (e) {
      if (e && e.exit !== undefined) st = e.exit; else throw e;
    } finally {
      this.positional = saved.pos; this.funcName = saved.fn; this.sys.argv0 = saved.argv0;
    }
    return st;
  };
  Shell.prototype.callFunc = function (fn, args, io) {
    var saved = { pos: this.positional, fn: this.funcName, ret: this.returning, rs: this.returnStatus };
    this.positional = args.slice();
    this.funcName = fn.name;
    this.returning = false;
    var st = 0;
    try { st = this.execList(fn.body); }
    catch (e) { if (e && e.exit !== undefined) st = e.exit; else throw e; }
    if (this.returning) st = this.returnStatus;
    this.positional = saved.pos; this.funcName = saved.fn;
    this.returning = saved.ret; this.returnStatus = saved.rs;
    this.lastStatus = st;
    return st;
  };

  /* --- test / [[ ]] --- */
  Shell.prototype.evalCond = function (toks) {
    var args = [];
    for (var i = 0; i < toks.length; i++) args.push.apply(args, this.expandWord(toks[i], true));
    return this.testExpr(args);
  };
  Shell.prototype.testExpr = function (args) {
    var self = this;
    function parse(idx) {
      if (idx >= args.length) return false;
      var a = args[idx];
      if (a === '!') return !parse(idx + 1);
      if (a === '(') {
        var depth = 1, j = idx + 1;
        while (j < args.length && depth > 0) { if (args[j] === '(') depth++; else if (args[j] === ')') depth--; if (depth === 0) break; j++; }
        var r = self.testExpr(args.slice(idx + 1, j));
        var k = j + 1;
        while (k < args.length && (args[k] === '-a' || args[k] === '-o')) {
          var op = args[k];
          var r2;
          if (args[k + 1] === '(') {
            var d2 = 1, m = k + 1;
            while (m < args.length && d2 > 0) { if (args[m] === '(') d2++; else if (args[m] === ')') d2--; if (d2 === 0) break; m++; }
            r2 = self.testExpr(args.slice(k + 1, m)); k = m + 1;
          } else { r2 = self.testExpr(args.slice(k + 1)); k += 2; }
          r = op === '-a' ? (r && r2) : (r || r2);
        }
        return r;
      }
      var OPS = ['=', '==', '!=', '<', '>', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '-nt', '-ot', '-ef'];
      if (idx + 2 < args.length && OPS.indexOf(args[idx + 1]) >= 0) {
        var op2 = args[idx + 1], l = args[idx], rr = args[idx + 2], res = false;
        switch (op2) {
          case '=': case '==': res = l === rr; break;
          case '!=': res = l !== rr; break;
          case '<': res = l < rr; break;
          case '>': res = l > rr; break;
          case '-eq': res = (+l) === (+rr); break;
          case '-ne': res = (+l) !== (+rr); break;
          case '-lt': res = (+l) < (+rr); break;
          case '-le': res = (+l) <= (+rr); break;
          case '-gt': res = (+l) > (+rr); break;
          case '-ge': res = (+l) >= (+rr); break;
          case '-nt': res = self.mtimeOf(l) > self.mtimeOf(rr); break;
          case '-ot': res = self.mtimeOf(l) < self.mtimeOf(rr); break;
          case '-ef': res = self.sameFile(l, rr); break;
        }
        var k2 = idx + 3;
        while (k2 < args.length && (args[k2] === '-a' || args[k2] === '-o')) {
          var op3 = args[k2];
          var r3 = self.testExpr(args.slice(k2 + 1));
          res = op3 === '-a' ? (res && r3) : (res || r3);
          break;
        }
        return res;
      }
      if (idx + 1 < args.length && /^-[eFdLhbcspSgkrwxunRNOt]$/.test(a)) {
        var r4 = self.fileTest(a, args[idx + 1]);
        var k3 = idx + 2;
        while (k3 < args.length && (args[k3] === '-a' || args[k3] === '-o')) {
          var op4 = args[k3];
          var r5 = self.testExpr(args.slice(k3 + 1));
          r4 = op4 === '-a' ? (r4 && r5) : (r4 || r5);
          break;
        }
        return r4;
      }
      if (a === '-z') return (args[idx + 1] || '') === '';
      if (a === '-n') return (args[idx + 1] || '') !== '';
      if (idx + 1 < args.length && (args[idx + 1] === '-a' || args[idx + 1] === '-o')) {
        var op5 = args[idx + 1];
        var r6 = self.testExpr(args.slice(idx + 2));
        var first = a !== '';
        return op5 === '-a' ? (first && r6) : (first || r6);
      }
      return a !== '';
    }
    return parse(0);
  };
  Shell.prototype.mtimeOf = function (p) { try { return fsx.stat(this.sys, p).node.mt; } catch (e) { return 0; } };
  Shell.prototype.sameFile = function (a, b) { try { return fsx.stat(this.sys, a).node.ino === fsx.stat(this.sys, b).node.ino; } catch (e) { return false; } };
  Shell.prototype.fileTest = function (op, p) {
    var n = null;
    try { n = fsx.resolve(this.sys, p).node; } catch (e) { n = null; }
    switch (op) {
      case '-e': case '-a': return !!n;
      case '-f': return !!n && n.t === 'f';
      case '-d': return !!n && n.t === 'd';
      case '-L': case '-h': return !!n && n.t === 'l';
      case '-b': return !!n && n.t === 'b';
      case '-c': return !!n && n.t === 'c';
      case '-p': return !!n && n.t === 'p';
      case '-S': return !!n && n.t === 's';
      case '-s': return !!n && fsx.sizeOf(this.sys, n) > 0;
      case '-g': return !!n && !!(n.m & 0o2000);
      case '-u': return !!n && !!(n.m & 0o4000);
      case '-k': return !!n && !!(n.m & 0o1000);
      case '-r': return !!n && fsx.canR(this.sys, n);
      case '-w': return !!n && fsx.canW(this.sys, n);
      case '-x': return !!n && fsx.canX(this.sys, n);
      case '-R': return !!n && (this.sys.uid === 0 || n.u === this.sys.uid);
      case '-O': return !!n && n.u === this.sys.uid;
      case '-G': return !!n && this.sys.gids.indexOf(n.g) >= 0;
      case '-N': return !!n && n.mt > n.at;
      case '-t': return false;
      default: return false;
    }
  };

  L.Shell = Shell;
  L.Env = Env;
  L.parse = parse;
  L.tokenize = tokenize;
  L.builtins = {};
  L.commands = {};
})(Lab);

/* ============ 03-builtins.js ============ */

/* ===== 03-builtins.js · Shell 内建命令 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, A = L.accounts, U = L.util;
  var B = L.builtins;

  function out(sh, io, s) { (io && io.write ? io : sh.io).write(s); }
  function err(sh, io, s) { (io && io.err ? io : sh.io).err(s); }

  B[':'] = function () { return 0; };
  B['true'] = function () { return 0; };
  B['false'] = function () { return 1; };

  B['echo'] = function (args, io) {
    var sh = this, nl = true, i = 0, interpret = false;
    while (i < args.length && /^-[neE]+$/.test(args[i])) {
      var f = args[i];
      if (f.indexOf('n') >= 0) nl = false;
      if (f.indexOf('e') >= 0) interpret = true;
      if (f.indexOf('E') >= 0) interpret = false;
      i++;
    }
    var s = args.slice(i).join(' ');
    if (interpret) s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\r/g, '\r').replace(/\\\\/g, '\\').replace(/\\a/g, '\x07').replace(/\\b/g, '\b').replace(/\\0/g, '\0');
    out(sh, io, s + (nl ? '\n' : ''));
    return 0;
  };
  B['printf'] = function (args, io) {
    var sh = this;
    if (!args.length) return 0;
    var f = args[0], rest = args.slice(1), idx = 0;
    var s = f.replace(/\\(.)|%%|%([-+ 0#]*)(\d+)?(?:\.(\d+))?([sdioxXucfeg])/g, function (m, esc, flag, wid, prec, conv) {
      if (esc) return { n: '\n', t: '\t', r: '\r', '\\': '\\', a: '\x07', b: '\b' }[esc] || esc;
      if (m === '%%') return '%';
      var v = rest[idx++];
      if (v === undefined) v = '';
      switch (conv) {
        case 'd': case 'i': v = String(Math.trunc(+v || 0)); break;
        case 'o': v = (Math.trunc(+v || 0) >>> 0).toString(8); break;
        case 'x': v = (Math.trunc(+v || 0) >>> 0).toString(16); break;
        case 'X': v = (Math.trunc(+v || 0) >>> 0).toString(16).toUpperCase(); break;
        case 'c': v = String.fromCharCode(+v || 0); break;
        case 'f': case 'e': case 'g': v = (+v || 0).toFixed(prec ? +prec : 6); break;
        case 's': default: v = String(v);
      }
      if (prec && conv === 's') v = v.slice(0, +prec);
      var w = wid ? +wid : 0;
      if (w > v.length) {
        var pad = new Array(w - v.length + 1).join(' ');
        if (flag && flag.indexOf('-') >= 0) v = v + pad; else v = pad + v;
      }
      return v;
    });
    out(sh, io, s);
    return 0;
  };

  B['cd'] = function (args) {
    var sh = this, sys = sh.sys, p = args[0];
    if (p === '-' && sh.env.get('OLDPWD')) { p = sh.env.get('OLDPWD'); out(sh, null, p + '\n'); }
    var target = p || sh.env.get('HOME') || '/';
    var r;
    try { r = fsx.resolve(sys, target); }
    catch (e) { err(sh, null, 'bash: cd: ' + target + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    if (r.node.t !== 'd') { err(sh, null, 'bash: cd: ' + target + ': Not a directory\n'); return 1; }
    if (!fsx.canX(sys, r.node)) { err(sh, null, 'bash: cd: ' + target + ': Permission denied\n'); return 1; }
    sh.env.set('OLDPWD', sys.cwd);
    sys.cwd = r.path;
    sh.env.set('PWD', r.path);
    return 0;
  };
  B['pwd'] = function (args, io) { out(this, io, this.sys.cwd + '\n'); return 0; };

  B['export'] = function (args, io) {
    var sh = this;
    if (!args.length) {
      var all = sh.env.all(), ks = Object.keys(all).sort();
      for (var i = 0; i < ks.length; i++) out(sh, io, 'declare -x ' + ks[i] + '="' + String(all[ks[i]]).replace(/"/g, '\\"') + '"\n');
      return 0;
    }
    for (var j = 0; j < args.length; j++) {
      var a = args[j], eq = a.indexOf('=');
      if (eq > 0) sh.env.set(a.slice(0, eq), a.slice(eq + 1));
      else if (sh.env.get(a) === undefined) sh.env.set(a, '');
    }
    return 0;
  };
  B['declare'] = function (args, io) {
    var sh = this, i = 0, mode = '', name, val;
    while (i < args.length && /^-[a-zA-Z]+$/.test(args[i])) { mode += args[i].slice(1); i++; }
    if (i >= args.length) {
      var all = sh.env.all(), ks = Object.keys(all).sort();
      for (var k = 0; k < ks.length; k++) out(sh, io, 'declare -- ' + ks[k] + '="' + String(all[ks[k]]).replace(/"/g, '\\"') + '"\n');
      return 0;
    }
    for (; i < args.length; i++) {
      var a = args[i], eq = a.indexOf('=');
      name = eq > 0 ? a.slice(0, eq) : a;
      val = eq > 0 ? a.slice(eq + 1) : '';
      if (mode.indexOf('a') >= 0 || mode.indexOf('A') >= 0) {
        var arr = val.replace(/^\(|\)$/g, '').split(/\s+/).filter(Boolean);
        sh.env.set(name, arr);
      } else if (mode.indexOf('i') >= 0) sh.env.set(name, String(Math.trunc(+val || 0)));
      else sh.env.set(name, val);
    }
    return 0;
  };
  B['typeset'] = B['declare'];
  B['readonly'] = function (args, io) { return B['export'].call(this, args, io); };
  B['unset'] = function (args) { for (var i = 0; i < args.length; i++) this.env.unset(args[i]); return 0; };
  B['local'] = function (args) {
    var sh = this;
    for (var i = 0; i < args.length; i++) {
      var a = args[i], eq = a.indexOf('=');
      if (eq > 0) sh.env.setLocal(a.slice(0, eq), a.slice(eq + 1));
      else sh.env.setLocal(a, sh.env.get(a) === undefined ? '' : sh.env.get(a));
    }
    return 0;
  };
  B['set'] = function (args) {
    var sh = this;
    var i = 0;
    while (i < args.length && /^-[a-zA-Z]+$/.test(args[i])) { if (args[i].indexOf('e') >= 0) sh.trace = true; i++; }
    if (i < args.length) sh.positional = args.slice(i);
    return 0;
  };
  B['shopt'] = function (args) { return 0; };

  B['alias'] = function (args, io) {
    var sh = this;
    if (!args.length) { for (var k in sh.aliases) out(sh, io, "alias " + k + "='" + sh.aliases[k] + "'\n"); return 0; }
    for (var i = 0; i < args.length; i++) {
      var a = args[i], eq = a.indexOf('=');
      if (eq > 0) sh.aliases[a.slice(0, eq)] = a.slice(eq + 1).replace(/^['"]|['"]$/g, '');
      else if (sh.aliases[a]) out(sh, io, "alias " + a + "='" + sh.aliases[a] + "'\n");
    }
    return 0;
  };
  B['unalias'] = function (args) { for (var i = 0; i < args.length; i++) delete this.aliases[args[i]]; return 0; };

  B['read'] = function (args, io) {
    var sh = this, sys = sh.sys;
    var i = 0, prompt = null, names = [], raw = false;
    while (i < args.length && /^-[a-zA-Z]+$/.test(args[i])) {
      var f = args[i];
      if (f.indexOf('p') >= 0) { prompt = args[i + 1]; i++; }
      if (f.indexOf('r') >= 0) raw = true;
      i++;
    }
    names = args.slice(i);
    // stdin 统一由 sh.stdinBuf 持有（子 shell 通过 defineProperty 共享父 shell 的缓冲）
    var src = sh.stdinBuf || '';
    var nl = src.indexOf('\n');
    var line = nl < 0 ? src : src.slice(0, nl);
    sh.stdinBuf = nl < 0 ? '' : src.slice(nl + 1);
    if (io) io.stdin = sh.stdinBuf;
    if (prompt) err(sh, io, prompt);
    if (!raw) line = line.replace(/\\/g, '');
    if (!names.length) { sh.env.set('REPLY', line); return 0; }
    var IFS = sh.env.get('IFS') || ' \t\n';
    var fields = line.split(new RegExp('[' + L.util.reEsc(IFS) + ']+')).filter(function (x, idx, arr) { return !(idx === arr.length - 1 && x === ''); });
    for (var j = 0; j < names.length; j++) {
      if (j === names.length - 1) {
        var restv = line.split(new RegExp('[' + L.util.reEsc(IFS) + ']+')).slice(j).join(' ');
        sh.env.set(names[j], restv);
      } else sh.env.set(names[j], fields[j] === undefined ? '' : fields[j]);
    }
    return (line === '' && nl < 0) ? 1 : 0;
  };

  B['eval'] = function (args) { return this.run(args.join(' ')); };
  B['exec'] = function () { return 0; };
  B['source'] = function (args) {
    var sh = this;
    if (!args.length) return 0;
    try { var s = fsx.readFile(sh.sys, args[0]); return sh.run(s); }
    catch (e) { err(sh, null, 'bash: ' + args[0] + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
  };
  B['.'] = B['source'];

  B['exit'] = function (args) { throw { exit: args.length ? (+args[0] || 0) : this.lastStatus }; };
  B['return'] = function (args) { this.returning = true; this.returnStatus = args.length ? (+args[0] || 0) : this.lastStatus; return this.returnStatus; };
  B['break'] = function (args) { this.breakLevel = args.length ? Math.max(1, +args[0] || 1) : 1; return 0; };
  B['continue'] = function (args) { this.continueLevel = args.length ? Math.max(1, +args[0] || 1) : 1; return 0; };

  B['shift'] = function (args) { var n = args.length ? (+args[0] || 1) : 1; this.positional = this.positional.slice(n); return 0; };

  B['test'] = function (args) {
    if (!args.length) return 1;
    var ok = this.testExpr(args);
    if (ok && args.indexOf('-r') >= 0 && this.sys) this.sys.__testedReadable = true;
    return ok ? 0 : 1;
  };
  B['['] = function (args) {
    if (args.length && args[args.length - 1] === ']') args = args.slice(0, -1);
    if (!args.length) return 1;
    var ok = this.testExpr(args);
    if (ok && args.indexOf('-r') >= 0 && this.sys) this.sys.__testedReadable = true;
    return ok ? 0 : 1;
  };
  B['let'] = function (args) { return this.arith(args.join(' ')) ? 0 : 1; };

  B['trap'] = function () { return 0; };
  B['type'] = function (args, io) {
    var sh = this;
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (sh.env.getFunc(a)) out(sh, io, a + ' is a function\n');
      else if (L.builtins[a]) out(sh, io, a + ' is a shell builtin\n');
      else if (L.commands[a]) out(sh, io, a + ' is /usr/bin/' + a + '\n');
      else { out(sh, io, 'bash: type: ' + a + ': not found\n'); return 1; }
    }
    return 0;
  };
  B['command'] = function (args, io) {
    var sh = this;
    if (args.length && args[0] === '-v') {
      for (var i = 1; i < args.length; i++) {
        var a = args[i];
        if (L.builtins[a] || L.commands[a] || sh.env.getFunc(a)) out(sh, io, a + '\n');
        else return 1;
      }
      return 0;
    }
    if (!args.length) return 0;
    return sh.dispatch(args[0], args.slice(1), io);
  };
  B['builtin'] = function (args, io) { return args.length ? this.dispatch(args[0], args.slice(1), io) : 0; };
  B['hash'] = function () { return 0; };
  B['umask'] = function (args, io) {
    var sh = this;
    if (!args.length) { out(sh, io, '0' + sh.sys.umask.toString(8).padStart(3, '0') + '\n'); return 0; }
    var v = parseInt(args[0], 8);
    if (!isNaN(v)) sh.sys.umask = v & 0o777;
    return 0;
  };
  B['times'] = function (args, io) { out(this, io, '0m0.000s 0m0.000s\n0m0.000s 0m0.000s\n'); return 0; };
  B['ulimit'] = function (args, io) {
    var sh = this;
    var i = 0, f = '';
    while (i < args.length && /^-/.test(args[i])) { f += args[i]; i++; }
    if (f.indexOf('n') >= 0 || i >= args.length) out(sh, io, f.indexOf('u') >= 0 ? 'unlimited\n' : '1024\n');
    else out(sh, io, 'unlimited\n');
    return 0;
  };
  B['wait'] = function () { return 0; };
  B['jobs'] = function (args, io) { out(this, io, ''); return 0; };
  B['fg'] = function () { return 0; };
  B['bg'] = function () { return 0; };
  B['history'] = function (args, io) {
    var sh = this;
    var h = sh.sys.history || [];
    for (var i = 0; i < h.length; i++) out(sh, io, U.lpad(i + 1, 4) + '  ' + h[i] + '\n');
    return 0;
  };
  B['help'] = function (args, io) {
    var sh = this;
    if (!args.length) {
      out(sh, io, 'GNU bash, version 5.1.16(1)-release (x86_64-pc-linux-gnu)\n\n');
      out(sh, io, '内建命令：\n');
      out(sh, io, Object.keys(L.builtins).sort().join('  ') + '\n');
      return 0;
    }
    return 0;
  };
  B['clear'] = function (args, io) { out(this, io, '\x1b[2J\x1b[H'); return 0; };
  B['time'] = function (args) {
    var sh = this;
    if (!args.length) return 0;
    var t0 = Date.now();
    var st = sh.run(args.join(' '));
    var d = ((Date.now() - t0) / 1000).toFixed(3);
    err(sh, null, '\nreal\t0m' + d + 's\nuser\t0m0.001s\nsys\t0m0.000s\n');
    return st;
  };
  B['getopts'] = function () { return 1; };
  B['mapfile'] = function (args) {
    var sh = this, name = 'MAPFILE';
    for (var i = 0; i < args.length; i++) if (!/^-/.test(args[i])) { name = args[i]; break; }
    var src = (sh.io && sh.io.stdin !== undefined) ? sh.io.stdin : sh.stdinBuf;
    sh.env.set(name, src.split('\n').filter(function (x, idx, a) { return !(idx === a.length - 1 && x === ''); }));
    return 0;
  };
  B['readarray'] = B['mapfile'];

  /* ---------- sh / bash：-c 执行字符串，或执行脚本文件 ---------- */
  function shRun(sh, args, io) {
    var i = 0, cmdStr = null, login = false;
    while (i < args.length && /^-[a-zA-Z]+$/.test(args[i])) {
      var fl = args[i];
      if (fl.indexOf('c') >= 0) { cmdStr = args[i + 1]; i += 2; continue; }
      if (fl.indexOf('l') >= 0) login = true;
      i++;
    }
    if (cmdStr !== null) {
      var rest = args.slice(i);
      var saved = { pos: sh.positional, fn: sh.funcName, a0: sh.sys.argv0 };
      // sh -c CMD NAME arg1 arg2 → $0=NAME, $1=arg1 ...
      if (rest.length) { sh.sys.argv0 = rest[0]; sh.positional = rest.slice(1); }
      else sh.positional = [];
      var st = 0;
      try { st = sh.run(cmdStr); }
      catch (e) { if (e && e.exit !== undefined) st = e.exit; else throw e; }
      sh.positional = saved.pos; sh.funcName = saved.fn; sh.sys.argv0 = saved.a0;
      return st;
    }
    if (i >= args.length) {
      // 交互模式：读 stdin
      var src = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
      return src ? sh.run(src) : 0;
    }
    var file = args[i];
    var content;
    try { content = fsx.readFile(sh.sys, file); }
    catch (e) { err(sh, io, 'bash: ' + file + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 127; }
    return sh.runScript(content, args.slice(i + 1), file);
  }
  L.commands.sh = function (args, io) { return shRun(this, args, io); };
  L.commands.bash = function (args, io) { return shRun(this, args, io); };
  L.commands.dash = function (args, io) { return shRun(this, args, io); };
})(Lab);


/* ============ 04-cmd-file.js ============ */

/* ===== 04-cmd-file.js · 文件与目录命令 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, A = L.accounts, U = L.util, C = L.C;
  var X = L.commands;
  var T0 = 1700000000000;

  function out(sh, io, s) { (io && io.write ? io : sh.io).write(s); }
  function err(sh, io, s) { (io && io.err ? io : sh.io).err(s); }
  function bail(sh, io, cmd, p, e) { err(sh, io, cmd + ': ' + (e.path || p) + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }

  /* ---------- ls ---------- */
  X.ls = function (args, io) {
    var sh = this, sys = sh.sys;
    var pa = L.parseArgs(args, { short: 'alhArRtFd1iS', val: '' });
    var o = pa.o, paths = pa.rest.length ? pa.rest : ['.'];
    var showAll = !!o.a, showAlmost = !!o.A, long = !!o.l, human = !!o.h, rec = !!o.R, dirOnly = !!o.d, rev = !!o.r, tsort = !!o.t, inode = !!o.i, one = !!o['1'] || (!long && !o.F);
    var multi = paths.length > 1, first = true, status = 0;
    function colorName(n, name) {
      if (n.t === 'd') return C.blue(name);
      if (n.t === 'l') return C.cyan(name);
      if (n.t === 'f' && (n.m & 0o111)) return C.green(name);
      return name;
    }
    function renderList(names, base, isDirList) {
      if (!names.length) return;
      if (long) {
        var rows = [], total = 0;
        for (var i = 0; i < names.length; i++) {
          var p = base === '.' ? names[i] : (base === '/' ? '/' + names[i] : base + '/' + names[i]);
          var r;
          try { r = fsx.lstat(sys, p); } catch (e) { continue; }
          var n = r.node, st = fsx.statOf(sys, n);
          total += Math.ceil(st.size / 1024);
          var link = '';
          if (n.t === 'l') link = ' -> ' + n.c;
          var sz = human ? U.human(st.size) : String(st.size);
          rows.push((inode ? U.lpad(st.ino, 8) + ' ' : '') + fsx.modeStr(n) + ' ' + U.lpad(st.nlink, 2) + ' ' +
            U.rpad(A.uname(sys, n.u), 8) + ' ' + U.rpad(A.gname(sys, n.g), 8) + ' ' + U.lpad(sz, 8) + ' ' +
            U.fmtLsTime(n.mt) + ' ' + colorName(n, names[i]) + link);
        }
        if (isDirList) out(sh, io, 'total ' + total + '\n');
        out(sh, io, rows.join('\n') + (rows.length ? '\n' : ''));
        return;
      }
      var items = names.map(function (nm) {
        var p = base === '.' ? nm : (base === '/' ? '/' + nm : base + '/' + nm);
        try { var n2 = fsx.lstat(sys, p).node; return colorName(n2, nm); } catch (e) { return nm; }
      });
      if (one) { out(sh, io, items.join('\n') + (items.length ? '\n' : '')); return; }
      var w = 0, i2;
      for (i2 = 0; i2 < items.length; i2++) w = Math.max(w, items[i2].replace(/\x1b\[\d+m/g, '').length);
      var cols = Math.max(1, Math.floor(80 / (w + 2))), lines = [];
      for (i2 = 0; i2 < items.length; i2 += cols) {
        var row = items.slice(i2, i2 + cols).map(function (x) { return U.rpad(x, w + 2); });
        lines.push(row.join('').replace(/\s+$/, ''));
      }
      out(sh, io, lines.join('\n') + '\n');
    }
    function listPath(p) {
      var r;
      try { r = fsx.resolve(sys, p, { follow: false }); }
      catch (e) { status = 1; err(sh, io, 'ls: cannot access \'' + p + '\': ' + (L.ERR[e.code] || e.message) + '\n'); return; }
      if (r.node.t === 'd' && !dirOnly) {
        var names = fsx.listDir(sys, r.node).filter(function (nm) {
          if (showAll) return true;
          if (showAlmost) return nm !== '.' && nm !== '..';
          return nm.charAt(0) !== '.';
        });
        if (showAll) names = ['.', '..'].concat(names);
        var withStat = names.map(function (nm) {
          var pp = (r.path === '/' ? '' : r.path) + '/' + nm;
          var n = null; try { n = fsx.lstat(sys, pp).node; } catch (e) { n = null; }
          return { nm: nm, n: n };
        });
        if (tsort) withStat.sort(function (a, b) { return (b.n ? b.n.mt : 0) - (a.n ? a.n.mt : 0); });
        else withStat.sort(function (a, b) { return a.nm < b.nm ? -1 : a.nm > b.nm ? 1 : 0; });
        if (rev) withStat.reverse();
        var base = r.path;
        if (multi) out(sh, io, (first ? '' : '\n') + base + ':\n');
        first = false;
        renderList(withStat.map(function (x) { return x.nm; }), base, true);
        if (rec) {
          for (var i = 0; i < withStat.length; i++) {
            var x = withStat[i];
            if (x.n && x.n.t === 'd' && x.nm !== '.' && x.nm !== '..') {
              listPath((base === '/' ? '' : base) + '/' + x.nm);
            }
          }
        }
      } else {
        if (multi) out(sh, io, (first ? '' : '\n') + p + '\n');
        first = false;
        // 非目录（或 -d）：只列出该条目本身
        var base2 = fsx.dirName(r.path), nm2 = fsx.baseName(r.path);
        renderList([nm2], base2 === '/' ? '/' : (base2 === '.' ? '.' : base2), false);
      }
    }
    for (var i = 0; i < paths.length; i++) listPath(paths[i]);
    return status;
  };

  /* ---------- 通用 cat ---------- */
  function readLines(sh, p) {
    var s = fsx.readFile(sh.sys, p);
    return s.split('\n');
  }
  X.cat = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'nbAsTE', val: '' }), o = pa.o;
    var files = pa.rest.length ? pa.rest : ['-'];
    var n = 0, status = 0, buf = '';
    for (var i = 0; i < files.length; i++) {
      var f = files[i], s;
      try { s = f === '-' ? ((io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf) : fsx.readFile(sh.sys, f); }
      catch (e) { err(sh, io, 'cat: ' + f + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      if (o.A) s = s.replace(/\$/gm, '$');
      if (o.b || o.n) {
        var lines = s.split('\n'), last = lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
        for (var k = 0; k < last; k++) {
          var l = lines[k];
          if (o.b && !l.length) { buf += l + '\n'; continue; }
          n++;
          buf += U.lpad(n, 6) + '\t' + l + (o.E ? '$' : '') + '\n';
        }
      } else buf += s;
    }
    out(sh, io, buf);
    return status;
  };
  X.tac = function (args, io) {
    var sh = this;
    try {
      var s = fsx.readFile(sh.sys, args[0]);
      var lines = s.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      out(sh, io, lines.reverse().join('\n') + '\n');
      return 0;
    } catch (e) { return bail(sh, io, 'tac', args[0], e); }
  };

  /* ---------- head / tail ---------- */
  X.head = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'c', val: 'n', long: { lines: 1, bytes: 1 } });
    var n = 10, o = pa.o;
    if (o.n !== undefined) n = parseInt(o.n, 10);
    if (o.lines !== undefined) n = parseInt(o.lines, 10);
    var files = pa.rest.length ? pa.rest : ['-'], status = 0;
    for (var i = 0; i < files.length; i++) {
      var s;
      try { s = files[i] === '-' ? ((io && io.stdin) || '') : fsx.readFile(sh.sys, files[i]); }
      catch (e) { err(sh, io, 'head: cannot open \'' + files[i] + '\' for reading: ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      if (files.length > 1) out(sh, io, (i ? '\n' : '') + '==> ' + files[i] + ' <==\n');
      if (o.c !== undefined || o.bytes !== undefined) { out(sh, io, s.slice(0, parseInt(o.c || o.bytes, 10))); continue; }
      var lines = s.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      out(sh, io, lines.slice(0, n).join('\n') + (lines.slice(0, n).length ? '\n' : ''));
    }
    return status;
  };
  X.tail = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'c', val: 'n', long: { lines: 1, bytes: 1 } });
    var n = 10, o = pa.o, plus = false;
    var nv = o.n !== undefined ? o.n : (o.lines !== undefined ? o.lines : '10');
    if (String(nv).charAt(0) === '+') { plus = true; n = parseInt(String(nv).slice(1), 10); }
    else n = parseInt(nv, 10);
    var files = pa.rest.length ? pa.rest : ['-'], status = 0;
    for (var i = 0; i < files.length; i++) {
      var s;
      try { s = files[i] === '-' ? ((io && io.stdin) || '') : fsx.readFile(sh.sys, files[i]); }
      catch (e) { err(sh, io, 'tail: cannot open \'' + files[i] + '\' for reading: ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      if (files.length > 1) out(sh, io, (i ? '\n' : '') + '==> ' + files[i] + ' <==\n');
      if (o.c !== undefined || o.bytes !== undefined) { var cb = parseInt(o.c || o.bytes, 10); out(sh, io, s.slice(-cb)); continue; }
      var lines = s.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      var got = plus ? lines.slice(n - 1) : lines.slice(-n);
      out(sh, io, got.join('\n') + (got.length ? '\n' : ''));
    }
    return status;
  };

  /* ---------- wc ---------- */
  X.wc = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'lwcmL', val: '' }), o = pa.o;
    var files = pa.rest.length ? pa.rest : ['-'], status = 0, buf = '';
    var any = o.l || o.w || o.c || o.m;
    var tot = { l: 0, w: 0, c: 0 };
    function fmt(r, name) {
      var parts = [];
      if (!any || o.l) parts.push(U.lpad(r.l, 7));
      if (!any || o.w) parts.push(U.lpad(r.w, 7));
      if (!any || o.c || o.m) parts.push(U.lpad(r.c, 7));
      return parts.join('') + (name ? ' ' + name : '') + '\n';
    }
    for (var i = 0; i < files.length; i++) {
      var s;
      try { s = files[i] === '-' ? ((io && io.stdin) || '') : fsx.readFile(sh.sys, files[i]); }
      catch (e) { err(sh, io, 'wc: ' + files[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      var r = { l: (s.match(/\n/g) || []).length, w: s.split(/\s+/).filter(Boolean).length, c: U.blen(s) };
      tot.l += r.l; tot.w += r.w; tot.c += r.c;
      buf += fmt(r, files[i] === '-' ? '' : files[i]);
    }
    if (files.length > 1) buf += fmt(tot, 'total');
    out(sh, io, buf);
    return status;
  };

  /* ---------- mkdir / rmdir / rm ---------- */
  X.mkdir = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'pmv', val: 'm' }), o = pa.o;
    var mode = o.m ? parseInt(o.m, 8) : undefined, status = 0;
    if (!pa.rest.length) { err(sh, io, 'mkdir: missing operand\n'); return 1; }
    for (var i = 0; i < pa.rest.length; i++) {
      try { if (o.p) fsx.mkdirp(sh.sys, pa.rest[i], mode); else fsx.mkdir(sh.sys, pa.rest[i], mode); }
      catch (e) { err(sh, io, 'mkdir: cannot create directory \'' + pa.rest[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };
  X.rmdir = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'p', val: '' }), status = 0;
    if (!pa.rest.length) { err(sh, io, 'rmdir: missing operand\n'); return 1; }
    for (var i = 0; i < pa.rest.length; i++) {
      try {
        fsx.rmdir(sh.sys, pa.rest[i]);
        if (pa.o.p) {
          var p = fsx.normalize(pa.rest[i]);
          while (p && p !== '/' && p !== '.') { p = fsx.dirName(p); try { fsx.rmdir(sh.sys, p); } catch (e2) { break; } }
        }
      } catch (e) { err(sh, io, 'rmdir: failed to remove \'' + pa.rest[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };
  X.rm = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'rfvi', val: '' }), o = pa.o, status = 0;
    var targets = pa.rest;
    if (!targets.length) { err(sh, io, 'rm: missing operand\n'); return 1; }
    if (!o.f && !o.r && !o.R) {
      for (var t = 0; t < targets.length; t++) {
        if (targets[t] === '/' || targets[t] === '.') { err(sh, io, 'rm: it is dangerous to operate recursively on \'' + targets[t] + '\'\n'); return 1; }
      }
    }
    function rmOne(p) {
      var r;
      try { r = fsx.lstat(sh.sys, p); }
      catch (e) { if (o.f) return; throw e; }
      if (r.node.t === 'd') {
        if (!o.r && !o.R) { var e2 = new Error(); e2.code = 'EISDIR'; e2.path = p; throw e2; }
        var names = fsx.listDir(sh.sys, r.node);
        for (var i = 0; i < names.length; i++) rmOne((r.path === '/' ? '' : r.path) + '/' + names[i]);
        fsx.rmdir(sh.sys, p);
      } else fsx.unlink(sh.sys, p);
    }
    for (var i = 0; i < targets.length; i++) {
      try { rmOne(targets[i]); }
      catch (e) {
        if (o.f && e.code === 'ENOENT') continue;
        err(sh, io, 'rm: cannot remove \'' + targets[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n');
        status = 1;
      }
    }
    return status;
  };

  /* ---------- cp / mv ---------- */
  function cpOne(sh, src, dst, o, io, cmd) {
    var r;
    try { r = fsx.stat(sh.sys, src); } catch (e) { throw e; }
    var n = r.node;
    var dr;
    try { dr = fsx.stat(sh.sys, dst); } catch (e2) { dr = null; }
    var target = dst;
    if (dr && dr.node.t === 'd') target = fsx.joinPath(dr.path, fsx.baseName(src));
    if (n.t === 'd' && !o.r && !o.R && !o.a) { var e3 = new Error(); e3.code = 'EISDIR'; e3.path = src; throw e3; }
    var rr;
    try { rr = fsx.resolve(sh.sys, target); } catch (e4) { rr = null; }
    if (rr && rr.node === n) return;
    if (n.t === 'd') {
      var names = fsx.listDir(sh.sys, n);
      if (!rr) fsx.mkdirp(sh.sys, target, n.m & 0o7777);
      for (var i = 0; i < names.length; i++) cpOne(sh, fsx.joinPath(r.path, names[i]), fsx.joinPath(target, names[i]), o, io, cmd);
      return;
    }
    var rp = fsx.resolveParent(sh.sys, target);
    if (!fsx.canW(sh.sys, rp.dir)) { var e5 = new Error(); e5.code = 'EACCES'; e5.path = rp.path; throw e5; }
    var c = fsx.copyNode(sh.sys, n, rp.name);
    if (o.p || o.a) { c.mt = n.mt; c.at = n.at; c.m = n.m; c.u = n.u; c.g = n.g; }
    rp.dir.c[rp.name] = c;
    rp.dir.mt = sh.sys.now();
  }
  X.cp = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'rRaPpfiv', val: '' }), o = pa.o;
    if (pa.rest.length < 2) { err(sh, io, 'cp: missing destination file operand\n'); return 1; }
    var dst = pa.rest[pa.rest.length - 1], srcs = pa.rest.slice(0, -1), status = 0;
    var dr = null;
    try { dr = fsx.stat(sh.sys, dst); } catch (e) { dr = null; }
    if (srcs.length > 1 && !(dr && dr.node.t === 'd')) { err(sh, io, 'cp: target \'' + dst + '\' is not a directory\n'); return 1; }
    for (var i = 0; i < srcs.length; i++) {
      try { cpOne(sh, srcs[i], dst, o, io, 'cp'); }
      catch (e) { err(sh, io, 'cp: cannot copy \'' + srcs[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };
  X.mv = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'fivn', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'mv: missing destination file operand\n'); return 1; }
    var dst = pa.rest[pa.rest.length - 1], srcs = pa.rest.slice(0, -1), status = 0;
    var dr = null;
    try { dr = fsx.stat(sh.sys, dst); } catch (e) { dr = null; }
    if (srcs.length > 1 && !(dr && dr.node.t === 'd')) { err(sh, io, 'mv: target \'' + dst + '\' is not a directory\n'); return 1; }
    for (var i = 0; i < srcs.length; i++) {
      var target = dst;
      if (dr && dr.node.t === 'd') target = fsx.joinPath(dr.path, fsx.baseName(srcs[i]));
      try { fsx.rename(sh.sys, srcs[i], target); }
      catch (e) { err(sh, io, 'mv: cannot move \'' + srcs[i] + '\' to \'' + dst + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };

  /* ---------- ln ---------- */
  X.ln = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'sfnv', val: '' }), o = pa.o;
    if (pa.rest.length < 2) { err(sh, io, 'ln: missing file operand\n'); return 1; }
    var tgt = pa.rest[0], linkPath = pa.rest[1];
    var dr = null;
    try { dr = fsx.stat(sh.sys, linkPath); } catch (e) { dr = null; }
    if (dr && dr.node.t === 'd') linkPath = fsx.joinPath(dr.path, fsx.baseName(tgt));
    try {
      if (o.f) { try { fsx.unlink(sh.sys, linkPath); } catch (e2) { } }
      if (o.s) fsx.symlink(sh.sys, tgt, linkPath); else fsx.link(sh.sys, tgt, linkPath);
      return 0;
    } catch (e) { err(sh, io, 'ln: failed to create ' + (o.s ? 'symbolic' : 'hard') + ' link \'' + linkPath + '\': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
  };

  /* ---------- touch ---------- */
  X.touch = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'ac', val: 'd' });
    if (!pa.rest.length) { err(sh, io, 'touch: missing file operand\n'); return 1; }
    var status = 0;
    for (var i = 0; i < pa.rest.length; i++) {
      try {
        if (pa.o.c && !fsx.exists(sh.sys, pa.rest[i])) continue;
        fsx.touch(sh.sys, pa.rest[i]);
      } catch (e) { err(sh, io, 'touch: cannot touch \'' + pa.rest[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };

  /* ---------- chmod / chown / chgrp ---------- */
  function chmodTarget(sh, p, mode, recursive, io, cmd) {
    var r;
    try { r = fsx.lstat(sh.sys, p); } catch (e) { err(sh, io, cmd + ': cannot access \'' + p + '\': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    try {
      if (mode === null) fsx.chmod(sh.sys, p, fsx.parseMode('u-s,g-s,o-t', r.node.m, r.node.t === 'd'));
      else fsx.chmod(sh.sys, p, mode);
    } catch (e) { err(sh, io, cmd + ': changing permissions of \'' + p + '\': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    if (recursive && r.node.t === 'd') {
      var names = fsx.listDir(sh.sys, r.node);
      for (var i = 0; i < names.length; i++) chmodTarget(sh, (r.path === '/' ? '' : r.path) + '/' + names[i], mode, true, io, cmd);
    }
    return 0;
  }
  X.chmod = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'Rvc', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'chmod: missing operand\n'); return 1; }
    var spec = pa.rest[0], targets = pa.rest.slice(1), status = 0, mode = null;
    if (!/^[0-7]{1,4}$/.test(spec) && !/^[ugoa]*[+\-=][rwxXst]*$/.test(spec) && !/^([ugoa]*[+\-=][rwxXst]*)(,[ugoa]*[+\-=][rwxXst]*)*$/.test(spec)) {
      err(sh, io, 'chmod: invalid mode: \'' + spec + '\'\n'); return 1;
    }
    for (var i = 0; i < targets.length; i++) {
      var r;
      try { r = fsx.lstat(sh.sys, targets[i]); } catch (e) { err(sh, io, 'chmod: cannot access \'' + targets[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      var m = /^[0-7]{1,4}$/.test(spec) ? parseInt(spec, 8) : fsx.parseMode(spec, r.node.m, r.node.t === 'd');
      var st = chmodTarget(sh, targets[i], m, !!pa.o.R, io, 'chmod');
      if (st) status = st;
    }
    return status;
  };
  function chownDo(sh, spec, targets, recursive, io, cmd) {
    var status = 0;
    var parts = spec.split(':');
    var u = parts[0] ? A.findUser(sh.sys, parts[0]) : null;
    var g = parts.length > 1 && parts[1] ? A.findGroup(sh.sys, parts[1]) : null;
    if (parts[0] && !u) { err(sh, io, cmd + ': invalid user: \'' + parts[0] + '\'\n'); return 1; }
    if (parts.length > 1 && parts[1] && !g) { err(sh, io, cmd + ': invalid group: \'' + parts[1] + '\'\n'); return 1; }
    function one(p) {
      try { fsx.chown(sh.sys, p, u ? u.uid : null, g ? g.gid : null); }
      catch (e) { err(sh, io, cmd + ': changing ownership of \'' + p + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; return; }
      if (recursive) {
        var r; try { r = fsx.stat(sh.sys, p); } catch (e2) { return; }
        if (r.node.t === 'd') {
          var names = fsx.listDir(sh.sys, r.node);
          for (var i = 0; i < names.length; i++) one((r.path === '/' ? '' : r.path) + '/' + names[i]);
        }
      }
    }
    for (var i = 0; i < targets.length; i++) one(targets[i]);
    return status;
  }
  X.chown = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'RvcHh', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'chown: missing operand\n'); return 1; }
    return chownDo(sh, pa.rest[0], pa.rest.slice(1), !!pa.o.R, io, 'chown');
  };
  X.chgrp = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'RvcH', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'chgrp: missing operand\n'); return 1; }
    return chownDo(sh, ':' + pa.rest[0], pa.rest.slice(1), !!pa.o.R, io, 'chgrp');
  };

  /* ---------- stat / file / du / df ---------- */
  X.stat = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'Lfc', val: 'c' }), status = 0;
    if (!pa.rest.length) { err(sh, io, 'stat: missing operand\n'); return 1; }
    for (var i = 0; i < pa.rest.length; i++) {
      var r;
      try { r = pa.o.L ? fsx.stat(sh.sys, pa.rest[i]) : fsx.lstat(sh.sys, pa.rest[i]); }
      catch (e) { err(sh, io, 'stat: cannot statx \'' + pa.rest[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      var n = r.node, st = fsx.statOf(sh.sys, n);
      if (pa.o.c) {
        var F = {
          '%h': st.nlink, '%s': st.size, '%i': st.ino, '%n': r.path,
          '%a': ('000' + (n.m & 0o777).toString(8)).slice(-3),
          '%A': fsx.modeStr(n), '%u': st.uid, '%g': st.gid,
          '%U': A.uname(sh.sys, n.u), '%G': A.gname(sh.sys, n.g),
          '%F': ({ d: 'directory', f: 'regular file', l: 'symbolic link', b: 'block special file', c: 'character special file' })[n.t] || 'regular file',
          '%y': U.fmtFull(n.mt), '%x': U.fmtFull(n.at), '%z': U.fmtFull(n.ct),
          '%b': Math.ceil(st.size / 512), '%B': 512, '%d': 2049, '%D': 802,
          '%f': (n.m & 0o7777).toString(16), '%t': '8', '%T': '2',
          '%W': '-', '%w': '-'
        };
        var line = String(pa.o.c).replace(/%[a-zA-Z]/g, function (m) { return F[m] !== undefined ? String(F[m]) : m; });
        out(sh, io, line + '\n');
        continue;
      }
      out(sh, io, '  File: ' + r.path + '\n');
      out(sh, io, '  Size: ' + st.size + '\t\tBlocks: ' + Math.ceil(st.size / 512) + '          IO Block: 4096   ' + ({ d: 'directory', f: 'regular file', l: 'symbolic link', b: 'block special file', c: 'character special file' })[n.t] + '\n');
      out(sh, io, 'Device: 8,2\tInode: ' + st.ino + '          Links: ' + st.nlink + '\n');
      out(sh, io, 'Access: (' + ('0000' + (n.m & 0o7777).toString(8)).slice(-4) + '/' + fsx.modeStr(n).slice(1) + ')  Uid: (' + n.u + '/ ' + A.uname(sh.sys, n.u) + ')   Gid: (' + n.g + '/ ' + A.gname(sh.sys, n.g) + ')\n');
      out(sh, io, 'Access: ' + U.fmtFull(n.at) + '\n');
      out(sh, io, 'Modify: ' + U.fmtFull(n.mt) + '\n');
      out(sh, io, 'Change: ' + U.fmtFull(n.ct) + '\n');
      out(sh, io, ' Birth: -\n');
    }
    return status;
  };
  X.file = function (args, io) {
    var sh = this, status = 0;
    for (var i = 0; i < args.length; i++) {
      var r;
      try { r = fsx.lstat(sh.sys, args[i]); } catch (e) { err(sh, io, 'file: cannot open \'' + args[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      var n = r.node, d;
      if (n.t === 'd') d = 'directory';
      else if (n.t === 'l') d = 'symbolic link to ' + n.c;
      else if (n.t === 'b') d = 'block special';
      else if (n.t === 'c') d = 'character special';
      else if (n.rd) d = n.c ? 'data' : 'empty';
      else if (n.c === '') d = 'empty';
      else if (/^#!/.test(n.c)) d = 'a ' + (n.c.split('\n')[0].slice(2).trim().split(/\s+/)[0] || 'shell') + ' script, ASCII text executable';
      else if (/^[\x00-\x08\x0e-\x1f]/.test(n.c)) d = 'data';
      else if (/^\s*<\?xml/.test(n.c)) d = 'XML 1.0 document, ASCII text';
      else if (/^\s*<!DOCTYPE html|^\s*<html/i.test(n.c)) d = 'HTML document, ASCII text';
      else if (/^\s*[{[]/.test(n.c) && /"\w+"\s*:/.test(n.c)) d = 'JSON data';
      else if (/[^\x00-\x7f]/.test(n.c)) d = 'UTF-8 Unicode text';
      else d = 'ASCII text';
      out(sh, io, args[i] + ': ' + d + '\n');
    }
    return status;
  };
  X.du = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'shcak', val: 'B' }), o = pa.o, status = 0;
    var targets = pa.rest.length ? pa.rest : ['.'];
    function humanize(b) { return o.h ? U.human(b) : String(o.k ? Math.ceil(b / 1024) : Math.ceil(b / 1024)); }
    function walk(p, depth, top) {
      var r;
      try { r = fsx.stat(sh.sys, p); } catch (e) { return null; }
      var n = r.node;
      if (n.t === 'd') {
        var names = fsx.listDir(sh.sys, n), total = 4096;
        for (var i = 0; i < names.length; i++) {
          var c = walk((r.path === '/' ? '' : r.path) + '/' + names[i], depth + 1, false);
          if (c) total += c.size;
        }
        if (!o.s || top) out(sh, io, humanize(total) + '\t' + p + '\n');
        return { size: total };
      }
      var sz = fsx.sizeOf(sh.sys, n);
      if (!o.s) out(sh, io, humanize(sz) + '\t' + p + '\n');
      return { size: sz };
    }
    for (var i = 0; i < targets.length; i++) {
      var rr = walk(targets[i], 0, true);
      if (!rr) { err(sh, io, 'du: cannot access \'' + targets[i] + '\': No such file or directory\n'); status = 1; }
    }
    return status;
  };
  X.df = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'hTHi', val: '' }), o = pa.o;
    var buf = '';
    if (!o.T && !o.i) buf += 'Filesystem     ' + (o.h ? '' : '1K-blocks      ') + 'Used Available Use% Mounted on\n';
    var list = sh.sys.mounts.filter(function (m) { return m.size > 0 || /^tmpfs/.test(m.src); });
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      var avail = Math.max(0, m.size - m.used);
      var pct = m.size ? Math.round(m.used / m.size * 100) : 0;
      var s1 = o.h ? U.human(m.size) : String(Math.round(m.size / 1024));
      var s2 = o.h ? U.human(m.used) : String(Math.round(m.used / 1024));
      var s3 = o.h ? U.human(avail) : String(Math.round(avail / 1024));
      var col = function (s, w) { return o.h ? U.lpad(s, 6) : U.lpad(s, 11); };
      buf += U.rpad(m.src, 14) + col(s1, 11) + col(s2, 11) + col(s3, 11) + ' ' + U.lpad(pct + '%', 4) + ' ' + m.target + (o.T ? '  ' + m.type : '') + '\n';
    }
    out(sh, io, buf);
    return 0;
  };

  /* ---------- find ---------- */
  X.find = function (args, io) {
    var sh = this, sys = sh.sys;
    var paths = [], i = 0, o = { name: null, type: null, maxdepth: null, mindepth: null, size: null, exec: null, print0: false, delete: false, user: null, perm: null, iname: null, empty: false, newer: null };
    while (i < args.length) {
      var a = args[i];
      if (a === '-name') { o.name = args[++i]; }
      else if (a === '-iname') { o.iname = args[++i]; }
      else if (a === '-type') { o.type = args[++i]; }
      else if (a === '-maxdepth') { o.maxdepth = parseInt(args[++i], 10); }
      else if (a === '-mindepth') { o.mindepth = parseInt(args[++i], 10); }
      else if (a === '-size') { o.size = args[++i]; }
      else if (a === '-user') { o.user = args[++i]; }
      else if (a === '-perm') { o.perm = args[++i]; }
      else if (a === '-empty') { o.empty = true; }
      else if (a === '-newer') { o.newer = args[++i]; }
      else if (a === '-print') { }
      else if (a === '-print0') { o.print0 = true; }
      else if (a === '-delete') { o.delete = true; }
      else if (a === '-exec') {
        var cmd = [];
        i++;
        while (i < args.length && args[i] !== ';' && args[i] !== '+') cmd.push(args[i++]);
        if (args[i] === ';' || args[i] === '+') i++;
        o.exec = cmd;
      }
      else if (a === '-a' || a === '-and' || a === '-o' || a === '-or') { }
      else if (a.charAt(0) === '-') { i++; }
      else paths.push(a);
      i++;
    }
    if (!paths.length) paths = ['.'];
    var status = 0, results = [];
    function match(n, path, depth) {
      if (o.mindepth !== null && depth < o.mindepth) return false;
      if (o.name !== null && !L.globMatch(o.name, fsx.baseName(path))) return false;
      if (o.iname !== null && !L.globMatch(o.iname.toLowerCase(), fsx.baseName(path).toLowerCase())) return false;
      if (o.type !== null) {
        var tt = n.t === 'd' ? 'd' : (n.t === 'l' ? 'l' : (n.t === 'f' ? 'f' : (n.t === 'b' ? 'b' : 'c')));
        if (tt !== o.type) return false;
      }
      if (o.size !== null) {
        var m = /^([+-]?)(\d+)([ckMGb]?)$/.exec(o.size);
        if (m) {
          var sz = fsx.sizeOf(sys, n), want = +m[2] * ({ c: 1, k: 1024, M: 1048576, G: 1073741824, b: 512, '': 512 })[m[3]];
          var units = m[3] === '' || m[3] === 'b' ? Math.ceil(sz / 512) : (m[3] === 'c' ? sz : Math.ceil(sz / want));
          if (m[3] === '' || m[3] === 'b') units = Math.ceil(sz / 512);
          else if (m[3] !== 'c') units = Math.ceil(sz / want);
          else units = sz;
          if (m[1] === '+') { if (!(units > +m[2])) return false; }
          else if (m[1] === '-') { if (!(units < +m[2])) return false; }
          else if (units !== +m[2]) return false;
        }
      }
      if (o.user !== null) { var u = A.findUser(sys, o.user); if (!u || n.u !== u.uid) return false; }
      if (o.perm !== null) {
        var pm = parseInt(o.perm, 8);
        if (!isNaN(pm) && (n.m & 0o777) !== pm) return false;
      }
      if (o.empty && !(fsx.sizeOf(sys, n) === 0 || (n.t === 'd' && fsx.listDir(sys, n).length === 0))) return false;
      if (o.newer !== null) { try { if (!(n.mt > fsx.stat(sys, o.newer).node.mt)) return false; } catch (e) { return false; } }
      return true;
    }
    function walk(p, depth) {
      var r;
      try { r = fsx.lstat(sys, p); } catch (e) { return; }
      var n = r.node;
      if (match(n, r.path, depth)) {
        results.push(r.path);
        if (o.exec) {
          var argv = o.exec.map(function (x) { return x === '{}' ? r.path : x; });
          if (argv.indexOf(r.path) < 0) argv.push(r.path);
          sh.dispatch(argv[0], argv.slice(1), io);
        }
        if (o.delete) { try { if (n.t === 'd') fsx.rmdir(sys, r.path); else fsx.unlink(sys, r.path); } catch (e) { } return; }
      }
      if (n.t === 'd' && (o.maxdepth === null || depth < o.maxdepth)) {
        var names = fsx.listDir(sys, n);
        for (var k = 0; k < names.length; k++) walk((r.path === '/' ? '' : r.path) + '/' + names[k], depth + 1);
      }
    }
    for (var j = 0; j < paths.length; j++) {
      if (!fsx.exists(sys, paths[j])) { err(sh, io, 'find: \'' + paths[j] + '\': No such file or directory\n'); status = 1; continue; }
      walk(paths[j], 0);
    }
    if (!o.delete) {
      var disp = results.map(function (x) { return sh.sys.cwd === '/' && x.charAt(0) === '/' ? x : (x === sh.sys.cwd ? '.' : x); });
      out(sh, io, disp.join(o.print0 ? '\0' : '\n') + (results.length && !o.print0 ? '\n' : ''));
    }
    return status;
  };

  /* ---------- grep ---------- */
  X.grep = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'invcloEFhrwxqs', val: 'e' }), o = pa.o;
    var pats = [];
    if (o.e) pats.push(o.e);
    var rest = pa.rest;
    if (!pats.length) {
      if (!rest.length) { err(sh, io, 'Usage: grep [OPTION]... PATTERNS [FILE]...\n'); return 2; }
      pats.push(rest.shift());
    }
    var sources = rest.length ? rest : ['-'];
    var flags = '';
    if (o.i) flags += 'i';
    if (o.x) flags += '';
    var res = [];
    try {
      var regs = pats.map(function (p) { return new RegExp(o.x ? '^' + p + '$' : p, flags); });
    } catch (e) { err(sh, io, 'grep: invalid regular expression\n'); return 2; }
    var status = 1, anyFile = sources.length > 1 || o.r;
    function doText(text, name) {
      var lines = text.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      var total = 0, matched = 0, buf = '';
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i], hit = false;
        for (var k = 0; k < regs.length; k++) { if (regs[k].test(ln)) { hit = true; break; } }
        if (o.v) hit = !hit;
        if (!hit) continue;
        matched++; total++;
        if (o.c) continue;
        if (o.q) continue;
        var prefix = '';
        if (anyFile && name) prefix = name + ':';
        if (o.n) prefix += (i + 1) + ':';
        buf += prefix + (o.o ? ln.match(regs[0])[0] : ln) + '\n';
      }
      if (o.c) { res.push((anyFile && name ? name + ':' : '') + matched + '\n'); return matched; }
      if (o.q) return matched;
      if (o.l) { if (matched) res.push(name + '\n'); return matched; }
      res.push(buf);
      return matched;
    }
    function walkFile(p) {
      var r;
      try { r = fsx.stat(sh.sys, p); } catch (e) { err(sh, io, 'grep: ' + p + ': ' + (L.ERR[e.code] || e.message) + '\n'); return; }
      if (r.node.t === 'd') {
        if (!o.r) { err(sh, io, 'grep: ' + p + ': Is a directory\n'); return; }
        var names = fsx.listDir(sh.sys, r.node);
        for (var i = 0; i < names.length; i++) walkFile((r.path === '/' ? '' : r.path) + '/' + names[i]);
        return;
      }
      var text;
      try { text = fsx.readFile(sh.sys, p); } catch (e) { err(sh, io, 'grep: ' + p + ': ' + (L.ERR[e.code] || e.message) + '\n'); return; }
      if (o.I && /^\x00/.test(text)) return;
      if (doText(text, p) > 0) status = 0;
    }
    for (var i = 0; i < sources.length; i++) {
      if (sources[i] === '-') {
        var s = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
        if (doText(s, '(standard input)') > 0) status = 0;
      } else walkFile(sources[i]);
    }
    if (o.c || o.l || !o.q) out(sh, io, res.join(''));
    return o.q ? (status === 0 ? 0 : 1) : status;
  };
  X.egrep = X.grep;
  X.fgrep = X.grep;

  /* ---------- sort / uniq / cut / tr / paste ---------- */
  X.sort = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'rnubfdu', val: 'kt' }), o = pa.o;
    var files = pa.rest.length ? pa.rest : ['-'], status = 0, all = '';
    for (var i = 0; i < files.length; i++) {
      try { all += files[i] === '-' ? ((io && io.stdin) || '') : fsx.readFile(sh.sys, files[i]); }
      catch (e) { err(sh, io, 'sort: ' + files[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    var lines = all.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (o.f) { var del = o.f; lines.sort(function (a, b) { var x = a.split(del)[1] || '', y = b.split(del)[1] || ''; return x < y ? -1 : x > y ? 1 : 0; }); }
    else if (o.k) {
      var k = parseInt(o.k, 10) || 1;
      var sep = /\s+/;
      lines.sort(function (a, b) {
        var x = a.trim().split(sep)[k - 1] || '', y = b.trim().split(sep)[k - 1] || '';
        var nx = parseFloat(x), ny = parseFloat(y);
        if (!isNaN(nx) && !isNaN(ny)) return nx - ny;
        return x < y ? -1 : x > y ? 1 : 0;
      });
    } else lines.sort();
    if (o.n) lines.sort(function (a, b) { return (parseFloat(a) || 0) - (parseFloat(b) || 0); });
    if (o.r) lines.reverse();
    if (o.u) { var seen = {}, outL = []; for (var j = 0; j < lines.length; j++) if (!seen[lines[j]]) { seen[lines[j]] = 1; outL.push(lines[j]); } lines = outL; }
    out(sh, io, lines.join('\n') + (lines.length ? '\n' : ''));
    return status;
  };
  X.uniq = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'cdiu', val: 'f' }), o = pa.o;
    var files = pa.rest, status = 0, all = '';
    try { all = files.length && files[0] !== '-' ? fsx.readFile(sh.sys, files[0]) : ((io && io.stdin) || ''); }
    catch (e) { err(sh, io, 'uniq: ' + files[0] + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    var lines = all.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var buf = '', prev = null, cnt = 0;
    function key(l) { return o.f ? (l.trim().split(/\s+/)[+o.f - 1] || '') : l; }
    function flush() {
      if (prev === null) return;
      if (o.d) { if (cnt > 1) buf += (o.c ? cnt + ' ' : '') + prev + '\n'; }
      else if (o.u) { if (cnt === 1) buf += prev + '\n'; }
      else buf += (o.c ? cnt + ' ' : '') + prev + '\n';
    }
    for (var i = 0; i < lines.length; i++) {
      var k = key(lines[i]);
      if (prev !== null && key(prev) === k) cnt++;
      else { flush(); prev = lines[i]; cnt = 1; }
    }
    flush();
    out(sh, io, buf);
    return status;
  };
  X.cut = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'd', val: 'dfc', long: { delimiter: 1, fields: 1, characters: 1 } }), o = pa.o;
    var d = o.d !== undefined ? o.d : (o.delimiter !== undefined ? o.delimiter : '\t');
    var spec = o.f !== undefined ? o.f : (o.fields !== undefined ? o.fields : (o.c !== undefined ? o.c : (o.characters !== undefined ? o.characters : null)));
    if (spec === null) { err(sh, io, 'cut: you must specify a list of bytes, characters, or fields\n'); return 1; }
    var isChar = (o.c !== undefined || o.characters !== undefined);
    var idxs = [];
    String(spec).split(',').forEach(function (part) {
      var m = /^(\d*)-(\d*)$/.exec(part);
      if (m) { var a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : 999; for (var x = a; x <= b; x++) idxs.push(x); }
      else idxs.push(+part);
    });
    var files = pa.rest.length ? pa.rest : ['-'], status = 0, buf = '';
    for (var i = 0; i < files.length; i++) {
      var s;
      try { s = files[i] === '-' ? ((io && io.stdin) || '') : fsx.readFile(sh.sys, files[i]); }
      catch (e) { err(sh, io, 'cut: ' + files[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      var lines = s.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      for (var k = 0; k < lines.length; k++) {
        var ln = lines[k], got = [];
        if (isChar) { idxs.forEach(function (x) { if (x >= 1 && x <= ln.length) got.push(ln[x - 1]); }); buf += got.join('') + '\n'; continue; }
        var f = ln.split(d);
        idxs.forEach(function (x) { if (x >= 1 && x <= f.length) got.push(f[x - 1]); });
        buf += got.join(d) + '\n';
      }
    }
    out(sh, io, buf);
    return status;
  };
  X.tr = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'cds', val: '' }), o = pa.o;
    var s = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
    var set1 = args[0] || '', set2 = args[1] || '';
    function expand(set) {
      var out = '', i = 0;
      while (i < set.length) {
        if (set[i + 1] === '-' && set[i + 2]) { for (var c = set.charCodeAt(i); c <= set.charCodeAt(i + 2); c++) out += String.fromCharCode(c); i += 3; }
        else if (set[i] === '\\' && set[i + 1] === 'n') { out += '\n'; i += 2; }
        else if (set[i] === '\\' && set[i + 1] === 't') { out += '\t'; i += 2; }
        else { out += set[i]; i++; }
      }
      return out;
    }
    var a = expand(set1), b = expand(set2), res = '';
    if (o.d) {
      for (var i = 0; i < s.length; i++) if (a.indexOf(s[i]) < 0) res += s[i];
    } else if (o.s) {
      var last = null;
      for (var j = 0; j < s.length; j++) {
        var ch = a.indexOf(s[j]) >= 0 ? (b[0] || s[j]) : s[j];
        if (ch !== last) res += ch;
        last = ch;
      }
    } else {
      for (var k = 0; k < s.length; k++) {
        var idx = a.indexOf(s[k]);
        res += idx >= 0 ? (b[idx] !== undefined ? b[idx] : b[b.length - 1] || s[k]) : s[k];
      }
    }
    out(sh, io, res);
    return 0;
  };

  /* ---------- tree ---------- */
  X.tree = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'ad', val: 'L' }), o = pa.o;
    var root = pa.rest[0] || '.';
    var r;
    try { r = fsx.resolve(sys, root); } catch (e) { err(sh, io, root + ' [error opening dir]\n\n0 directories, 0 files\n'); return 1; }
    if (r.node.t !== 'd') { out(sh, io, root + '\n\n0 directories, 1 file\n'); return 0; }
    var dirs = 0, files = 0, buf = root + '\n';
    var maxDepth = o.L ? parseInt(o.L, 10) : 99;
    (function walk(n, prefix, depth) {
      if (depth >= maxDepth) return;
      var names = fsx.listDir(sys, n).filter(function (x) { return o.a || x.charAt(0) !== '.'; }).sort();
      for (var i = 0; i < names.length; i++) {
        var last = i === names.length - 1;
        var c = fsx.child(sys, n, names[i]);
        buf += prefix + (last ? '└── ' : '├── ') + names[i] + '\n';
        if (c && c.t === 'd') { dirs++; walk(c, prefix + (last ? '    ' : '│   '), depth + 1); }
        else files++;
      }
    })(r.node, '', 0);
    buf += '\n' + dirs + ' directories, ' + files + ' files\n';
    out(sh, io, buf);
    return 0;
  };

  /* ---------- basename / dirname / readlink / realpath ---------- */
  X.basename = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'as', val: '' });
    if (!pa.rest.length) { err(sh, io, 'basename: missing operand\n'); return 1; }
    var b = fsx.baseName(pa.rest[0]);
    if (pa.o.s && b.slice(-pa.o.s.length) === pa.o.s) b = b.slice(0, -pa.o.s.length);
    out(sh, io, b + '\n');
    return 0;
  };
  X.dirname = function (args, io) {
    if (!args.length) { err(this, io, 'dirname: missing operand\n'); return 1; }
    out(this, io, fsx.dirName(args[args.length - 1]) + '\n');
    return 0;
  };
  X.readlink = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'f', val: '' });
    if (!pa.rest.length) { err(sh, io, 'readlink: missing operand\n'); return 1; }
    try {
      var r = fsx.lstat(sh.sys, pa.rest[0]);
      if (r.node.t !== 'l') { err(sh, io, 'readlink: ' + pa.rest[0] + ': Invalid argument\n'); return 1; }
      if (pa.o.f) { out(sh, io, fsx.resolve(sh.sys, pa.rest[0]).path + '\n'); return 0; }
      out(sh, io, r.node.c + '\n');
      return 0;
    } catch (e) { return bail(sh, io, 'readlink', pa.rest[0], e); }
  };
  X.realpath = function (args, io) {
    var sh = this;
    if (!args.length) { err(sh, io, 'realpath: missing operand\n'); return 1; }
    try { out(sh, io, fsx.resolve(sh.sys, args[0]).path + '\n'); return 0; }
    catch (e) { return bail(sh, io, 'realpath', args[0], e); }
  };

  /* ---------- dd / truncate ---------- */
  X.dd = function (args, io) {
    var sh = this, o = {};
    for (var i = 0; i < args.length; i++) { var eq = args[i].indexOf('='); if (eq > 0) o[args[i].slice(0, eq)] = args[i].slice(eq + 1); }
    var bs = o.bs ? parseInt(o.bs, 10) : 512, count = o.count ? parseInt(o.count, 10) : 0;
    var total = (o.if ? (function () { try { return U.blen(fsx.readFile(sh.sys, o.if)); } catch (e) { return 0; } })() : 0);
    var bytes = count ? Math.min(total || count * bs, count * bs) : total;
    if (o.if && !o.count) bytes = total;
    var data = o.if ? (function () { try { return fsx.readFile(sh.sys, o.if).slice(0, bytes); } catch (e) { return ''; } })() : new Array(Math.min(bytes, 1048576) + 1).join('\0');
    if (o.of) { try { fsx.writeFile(sh.sys, o.of, data); } catch (e) { err(sh, io, 'dd: error writing \'' + o.of + '\': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; } }
    else out(sh, io, data);
    var recs = Math.ceil(U.blen(data) / bs);
    err(sh, io, recs + '+0 records in\n' + recs + '+0 records out\n' + U.blen(data) + ' bytes copied\n');
    return 0;
  };
  X.truncate = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'c', val: 's' }), o = pa.o;
    if (!pa.rest.length) { err(sh, io, 'truncate: missing file operand\n'); return 1; }
    var size = o.s ? parseInt(String(o.s).replace(/^[+-]/, ''), 10) : 0;
    for (var i = 0; i < pa.rest.length; i++) {
      try {
        var cur = fsx.exists(sh.sys, pa.rest[i]) ? fsx.readFile(sh.sys, pa.rest[i]) : '';
        var sign = /^[-+]/.test(String(o.s)) ? String(o.s)[0] : '';
        var next = sign === '+' ? cur + new Array(size + 1).join('\0') : (sign === '-' ? cur.slice(0, Math.max(0, cur.length - size)) : new Array(size + 1).join('\0'));
        fsx.writeFile(sh.sys, pa.rest[i], next);
      } catch (e) { err(sh, io, 'truncate: cannot open \'' + pa.rest[i] + '\': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    }
    return 0;
  };
  X.split = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'd', val: 'lb' }), o = pa.o;
    var n = o.l ? parseInt(o.l, 10) : 1000;
    var src = pa.rest.length && pa.rest[0] !== '-' ? pa.rest[0] : ((io && io.stdin) || '');
    var prefix = pa.rest.length > 1 ? pa.rest[1] : 'x';
    var s;
    try { s = fsx.readFile(sh.sys, src); } catch (e) { return bail(sh, io, 'split', src, e); }
    var lines = s.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var idx = 0;
    for (var i = 0; i < lines.length; i += n) {
      var name = prefix + (o.d ? String(idx).padStart(2, '0') : String.fromCharCode(97 + idx));
      try { fsx.writeFile(sh.sys, name, lines.slice(i, i + n).join('\n') + '\n'); } catch (e) { return bail(sh, io, 'split', name, e); }
      idx++;
    }
    return 0;
  };
  X.comm = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: '123', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'comm: missing operand\n'); return 1; }
    var a, b;
    try { a = fsx.readFile(sh.sys, pa.rest[0]).split('\n'); b = fsx.readFile(sh.sys, pa.rest[1]).split('\n'); }
    catch (e) { return bail(sh, io, 'comm', pa.rest[0], e); }
    if (a[a.length - 1] === '') a.pop();
    if (b[b.length - 1] === '') b.pop();
    var buf = '', i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (j >= b.length || (i < a.length && a[i] < b[j])) { if (!pa.o['1']) buf += (pa.o['2'] ? '\t' : '') + a[i] + '\n'; i++; }
      else if (i >= a.length || b[j] < a[i]) { if (!pa.o['2']) buf += (pa.o['1'] ? '\t' : '') + b[j] + '\n'; j++; }
      else { if (!pa.o['3']) buf += (pa.o['1'] ? '\t' : '') + (pa.o['2'] ? '\t' : '') + a[i] + '\n'; i++; j++; }
    }
    out(sh, io, buf);
    return 0;
  };
  X.diff = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'uqr', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'diff: missing operand\n'); return 1; }
    var a, b;
    try { a = fsx.readFile(sh.sys, pa.rest[0]).split('\n'); b = fsx.readFile(sh.sys, pa.rest[1]).split('\n'); }
    catch (e) { return bail(sh, io, 'diff', pa.rest[0], e); }
    if (a[a.length - 1] === '') a.pop();
    if (b[b.length - 1] === '') b.pop();
    if (a.join('\n') === b.join('\n')) return 0;
    if (pa.o.q) { out(sh, io, 'Files ' + pa.rest[0] + ' and ' + pa.rest[1] + ' differ\n'); return 1; }
    var buf = pa.o.u ? ('--- ' + pa.rest[0] + '\n+++ ' + pa.rest[1] + '\n@@ -1,' + a.length + ' +1,' + b.length + ' @@\n') : '';
    var i = 0;
    while (i < a.length || i < b.length) {
      if (i < a.length && i < b.length && a[i] === b[i]) { if (pa.o.u) buf += ' ' + a[i] + '\n'; i++; continue; }
      if (i < a.length) { buf += (pa.o.u ? '-' : '< ') + a[i] + '\n'; }
      if (i < b.length) { buf += (pa.o.u ? '+' : '> ') + b[i] + '\n'; }
      i++;
    }
    out(sh, io, buf);
    return 1;
  };
  X.md5sum = function (args, io) {
    var sh = this, status = 0;
    function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; } return ('00000000' + (h >>> 0).toString(16)).slice(-8); }
    for (var i = 0; i < args.length; i++) {
      try { out(sh, io, hash(fsx.readFile(sh.sys, args[i])) + '  ' + args[i] + '\n'); }
      catch (e) { err(sh, io, 'md5sum: ' + args[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };
  X.sha256sum = function (args, io) {
    var sh = this, status = 0;
    function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; var out2 = ''; for (var k = 0; k < 8; k++) { out2 += ('00000000' + ((h * (k + 7)) >>> 0).toString(16)).slice(-8); } return out2; }
    for (var i = 0; i < args.length; i++) {
      try { out(sh, io, hash(fsx.readFile(sh.sys, args[i])) + '  ' + args[i] + '\n'); }
      catch (e) { err(sh, io, 'sha256sum: ' + args[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; }
    }
    return status;
  };
  X.tee = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'a', val: '' });
    var s = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
    out(sh, io, s);
    for (var i = 0; i < pa.rest.length; i++) {
      try {
        var cur = pa.o.a && fsx.exists(sh.sys, pa.rest[i]) ? fsx.readFile(sh.sys, pa.rest[i]) : '';
        fsx.writeFile(sh.sys, pa.rest[i], cur + s);
      } catch (e) { err(sh, io, 'tee: ' + pa.rest[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    }
    return 0;
  };
  X.xargs = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: '0rt', val: 'n' });
    var s = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
    var items = s.split(/\s+/).filter(Boolean);
    if (pa.rest.length < 1) { err(sh, io, 'xargs: missing command\n'); return 1; }
    var n = pa.o.n ? parseInt(pa.o.n, 10) : 0, st = 0;
    var cmd = pa.rest[0], fixed = pa.rest.slice(1);
    var batches = n ? [] : [items];
    if (n) for (var i = 0; i < items.length; i += n) batches.push(items.slice(i, i + n));
    for (var b = 0; b < batches.length; b++) {
      var argv = fixed.concat(batches[b]);
      if (!argv.length) continue;
      st = sh.dispatch(cmd, argv, io);
    }
    return st;
  };
  X.sed = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'nrie', val: 'e' }), o = pa.o;
    var scripts = [];
    if (o.e) scripts.push(o.e);
    var rest = pa.rest;
    if (!scripts.length) {
      if (!rest.length) { err(sh, io, 'sed: no script specified\n'); return 1; }
      scripts.push(rest.shift());
    }
    var files = rest.length ? rest : ['-'], status = 0, buf = '';
    for (var f = 0; f < files.length; f++) {
      var s;
      try { s = files[f] === '-' ? ((io && io.stdin) || '') : fsx.readFile(sh.sys, files[f]); }
      catch (e) { err(sh, io, 'sed: can\'t read ' + files[f] + ': ' + (L.ERR[e.code] || e.message) + '\n'); status = 1; continue; }
      var lines = s.split('\n');
      if (lines.length && lines[lines.length - 1] === '') lines.pop();
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i];
        for (var k = 0; k < scripts.length; k++) {
          var sc = scripts[k];
          var m = /^s(.)(.*?)(?<!\\)\1(.*?)(?<!\\)\1([gip]*)$/.exec(sc);
          if (m) {
            var re = new RegExp(m[2], m[5].indexOf('g') >= 0 ? 'g' + (m[5].indexOf('i') >= 0 ? 'i' : '') : (m[5].indexOf('i') >= 0 ? 'i' : ''));
            ln = ln.replace(re, m[3]);
          } else if (/^\/(.*)\/d$/.test(sc)) {
            if (new RegExp(sc.slice(1, -2)).test(ln)) ln = null;
          } else if (/^\/(.*)\/p$/.test(sc)) {
            if (new RegExp(sc.slice(1, -2)).test(ln) && !o.n) buf += ln + '\n';
          }
        }
        if (ln !== null && !o.n) buf += ln + '\n';
      }
    }
    out(sh, io, buf);
    return status;
  };
  X.awk = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'F', val: 'F' }), o = pa.o;
    var prog = pa.rest.length ? pa.rest[0] : '';
    var files = pa.rest.slice(1);
    var s = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
    if (files.length) {
      s = '';
      for (var f = 0; f < files.length; f++) { try { s += fsx.readFile(sh.sys, files[f]); } catch (e) { err(sh, io, 'awk: can\'t open file ' + files[f] + '\n'); return 1; } }
    }
    var FS = o.F || ' ';
    var lines = s.split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    var buf = '';
    var mPrint = /^\s*\{?\s*print\s+(.*?)\s*\}?\s*$/.exec(prog) || /^\s*\{?\s*print\s*\}?\s*$/.exec(prog);
    var mMatch = /^\s*(.+?)\s*\{/.exec(prog);
    var cond = null;
    if (mMatch && !/^\s*\{/.test(prog)) cond = mMatch[1];
    var pat = mPrint ? mPrint[1] : null;
    for (var i = 0; i < lines.length; i++) {
      var fields = FS === ' ' ? lines[i].trim().split(/\s+/) : lines[i].split(FS);
      var fnum = 0;
      var ok = true;
      if (cond) {
        ok = false;
        var cm = /^\$(0|\d+)\s*(==|!=|~)\s*"?([^"]*)"?$/.exec(cond.trim());
        if (cm) {
          fnum = cm[1] === '0' ? 0 : +cm[1];
          var val = fnum === 0 ? lines[i] : (fields[fnum - 1] || '');
          if (cm[2] === '==') ok = val === cm[3];
          else if (cm[2] === '!=') ok = val !== cm[3];
          else ok = new RegExp(cm[3]).test(val);
        } else if (/^\/.*\/$/.test(cond.trim())) ok = new RegExp(cond.trim().slice(1, -1)).test(lines[i]);
      }
      if (!ok) continue;
      if (pat === null || pat === undefined || pat === '') { buf += lines[i] + '\n'; continue; }
      var outPieces = pat.split(',').map(function (p) {
        p = p.trim();
        var pm = /^\$(\d+)$/.exec(p);
        if (pm) { var n = +pm[1]; return n === 0 ? lines[i] : (fields[n - 1] || ''); }
        if (p === 'NF') return String(fields.length);
        if (p === 'NR') return String(i + 1);
        return p.replace(/^"|"$/g, '');
      });
      buf += outPieces.join(' ') + '\n';
    }
    out(sh, io, buf);
    return 0;
  };
})(Lab);


/* ============ 05-cmd-user.js ============ */

/* ===== 05-cmd-user.js · 用户/组/进程 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, A = L.accounts, U = L.util;
  var X = L.commands;
  function out(sh, io, s) { (io && io.write ? io : sh.io).write(s); }
  function err(sh, io, s) { (io && io.err ? io : sh.io).err(s); }
  function needRoot(sh, io, cmd) { if (sh.sys.uid !== 0) { err(sh, io, cmd + ': may not be used by non-root users\n'); return false; } return true; }

  X.whoami = function (args, io) { out(this, io, A.uname(this.sys, this.sys.uid) + '\n'); return 0; };
  X.logname = X.whoami;
  X.id = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'unrG', val: 'u' }), o = pa.o;
    var who = pa.rest[0] ? A.findUser(sys, pa.rest[0]) : A.findUser(sys, sys.uid);
    if (!who) { err(sh, io, 'id: \'' + pa.rest[0] + '\': no such user\n'); return 1; }
    var gs = A.groupsOf(sys, who), gn = A.groupNames(sys, who);
    if (o.G) { out(sh, io, gn.join(' ') + '\n'); return 0; }
    if (o.g) { out(sh, io, (o.n ? gn : gs).join(o.r ? ',' : ' ') + '\n'); return 0; }
    if (o.u) { out(sh, io, (o.n ? who.name : who.uid) + '\n'); return 0; }
    out(sh, io, 'uid=' + who.uid + '(' + who.name + ') gid=' + who.gid + '(' + A.gname(sys, who.gid) + ') groups=' +
      gs.map(function (g, i) { return g + '(' + gn[i] + ')'; }).join(',') + '\n');
    return 0;
  };
  X.groups = function (args, io) {
    var sh = this, sys = sh.sys;
    var who = args[0] ? A.findUser(sys, args[0]) : A.findUser(sys, sys.uid);
    if (!who) { err(sh, io, 'groups: \'' + args[0] + '\': no such user\n'); return 1; }
    out(sh, io, who.name + ' : ' + A.groupNames(sys, who).join(' ') + '\n');
    return 0;
  };
  X.who = function (args, io) { out(this, io, 'ubuntu   pts/0        ' + U.fmtFull(this.sys.now()) + '\n'); return 0; };
  X.w = function (args, io) {
    var sh = this, sys = sh.sys;
    var up = Math.round((sys.now() - sys.bootTime) / 1000);
    out(sh, io, ' ' + U.pad2(new Date(sys.now()).getHours()) + ':' + U.pad2(new Date(sys.now()).getMinutes()) +
      ' up ' + Math.floor(up / 3600) + ':' + U.pad2(Math.floor(up % 3600 / 60)) + ',  1 user,  load average: 0.08, 0.12, 0.10\n');
    out(sh, io, 'USER     TTY      FROM             LOGIN@   IDLE   JCPU   PCPU WHAT\n');
    out(sh, io, 'ubuntu   pts/0    192.168.1.10     09:12    0.00s  0.02s  0.00s -bash\n');
    return 0;
  };
  X.users = function (args, io) { out(this, io, 'ubuntu\n'); return 0; };
  X.tty = function (args, io) { out(this, io, '/dev/pts/0\n'); return 0; };

  function setIdentity(sys, u) { sys.uid = u.uid; sys.gids = A.groupsOf(sys, u); sys.home = u.home; sys.user = u.name; }
  X.su = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'lc', val: '' });
    var name = pa.rest[0] || 'root';
    var u = A.findUser(sys, name);
    if (!u) { err(sh, io, 'su: user ' + name + ' does not exist\n'); return 1; }
    if (sys.uid !== 0 && (u.shell.indexOf('nologin') >= 0 || u.shell === '/bin/false')) { err(sh, io, 'su: Authentication failure\n'); return 1; }
    setIdentity(sys, u);
    sh.env.set('USER', u.name); sh.env.set('HOME', u.home); sh.env.set('LOGNAME', u.name);
    if (pa.o.l) {
      var reset = { HOME: u.home, USER: u.name, LOGNAME: u.name, SHELL: u.shell, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' };
      for (var k in reset) sh.env.set(k, reset[k]);
    }
    if (pa.o.c) return sh.run(pa.rest.slice(1).join(' '));
    return 0;
  };
  X.sudo = function (args, io) {
    var sh = this, sys = sh.sys;
    // 只解析 sudo 自己的选项；遇到第一个非选项参数即停止，其余交给子命令
    var o = {}, rest = [], i = 0, noMore = false;
    while (i < args.length) {
      var a = args[i];
      if (noMore || a === '--' || a === '-' || a === '' || a.charAt(0) !== '-') { rest = args.slice(i); break; }
      if (a === '--') { noMore = true; i++; continue; }
      if (a === '-u' || a === '--user') { o.u = args[i + 1]; i += 2; continue; }
      if (a === '-l' || a === '--list') { o.l = true; i++; continue; }
      if (a === '-n' || a === '-E' || a === '-H' || a === '-i' || a === '-S' || a === '-k' || a === '-K') { o[a.slice(1)] = true; i++; continue; }
      // 未知选项：视为子命令的参数
      rest = args.slice(i); break;
    }
    if (!rest.length && !o.l) { err(sh, io, 'usage: sudo -h | -K | -k | -V\n'); return 1; }
    var me = A.findUser(sys, sys.uid);
    if (sys.uid !== 0 && (!me || A.groupsOf(sys, me).indexOf(27) < 0)) {
      err(sh, io, me.name + ' is not in the sudoers file.  This incident will be reported.\n');
      return 1;
    }
    if (o.l) {
      out(sh, io, 'Matching Defaults entries for ' + me.name + ' on ubuntu:\n    env_reset, mail_badpass, secure_path=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin\n\nUser ' + me.name + ' may run the following commands on ubuntu:\n    (ALL : ALL) ALL\n');
      return 0;
    }
    var target = o.u ? A.findUser(sys, o.u) : A.findUser(sys, 0);
    if (!target) { err(sh, io, 'sudo: unknown user: ' + o.u + '\n'); return 1; }
    var prev = { uid: sys.uid, gids: sys.gids, home: sys.home, user: sys.user };
    setIdentity(sys, target);
    sh.env.set('USER', target.name); sh.env.set('HOME', target.home); sh.env.set('LOGNAME', target.name);
    try { return sh.dispatch(rest[0], rest.slice(1), io); }
    finally {
      sys.uid = prev.uid; sys.gids = prev.gids; sys.home = prev.home; sys.user = prev.user;
      sh.env.set('USER', prev.user); sh.env.set('HOME', prev.home); sh.env.set('LOGNAME', prev.user);
    }
  };
  X.passwd = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'Slu', val: '' });
    var o = pa.o, name = pa.rest[0];
    var me = A.findUser(sys, sys.uid);
    if (o.S) {
      var u = A.findUser(sys, name || me.name);
      if (!u) { err(sh, io, 'passwd: user \'' + name + '\' does not exist\n'); return 1; }
      out(sh, io, u.name + ' ' + (u.locked ? 'L' : 'P') + ' ' + U.fmtFull(sys.now()).slice(0, 10) + ' 0 99999 7 -1\n');
      return 0;
    }
    if (sys.uid !== 0 && name && name !== me.name) { err(sh, io, 'passwd: You may not view or modify password information for ' + name + '.\n'); return 1; }
    var tgt = A.findUser(sys, name || me.name);
    if (!tgt) { err(sh, io, 'passwd: user \'' + name + '\' does not exist\n'); return 1; }
    var src = sh.io.stdin !== undefined ? sh.io.stdin : sh.stdinBuf;
    var nl = src.indexOf('\n');
    var pw = nl < 0 ? src : src.slice(0, nl);
    if (!pw) { err(sh, io, 'passwd: password unchanged\n'); return 1; }
    tgt.pw = '$6$' + pw; tgt.locked = false;
    A.sync(sys);
    err(sh, io, 'passwd: password updated successfully\n');
    return 0;
  };

  X.useradd = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'mMkNG', val: 'ugdsGc' });
    var o = pa.o, names = pa.rest;
    if (!names.length) { err(sh, io, 'Usage: useradd [options] LOGIN\n'); return 1; }
    if (!needRoot(sh, io, 'useradd')) return 1;
    var status = 0;
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      if (!/^[a-z_][a-z0-9_-]*$/.test(name)) { err(sh, io, 'useradd: invalid user name \'' + name + '\'\n'); status = 1; continue; }
      if (A.findUser(sys, name)) { err(sh, io, 'useradd: user \'' + name + '\' already exists\n'); status = 1; continue; }
      var gid;
      if (o.g) {
        var gg = A.findGroup(sys, o.g);
        if (!gg) { err(sh, io, 'useradd: group \'' + o.g + '\' does not exist\n'); status = 1; continue; }
        gid = gg.gid;
      } else {
        var ng = { name: name, gid: sys.nextGid++, members: [] };
        while (A.findGroup(sys, ng.gid)) ng.gid = sys.nextGid++;
        sys.groups.push(ng);
        gid = ng.gid;
      }
      var uid = o.u ? parseInt(o.u, 10) : sys.nextUid;
      while (A.findUser(sys, uid)) uid = sys.nextUid++;
      var u = { name: name, uid: uid, gid: gid, home: o.d || ('/home/' + name), shell: o.s || '/bin/bash', gecos: o.c || '', pw: '*', locked: true, comment: '' };
      sys.users.push(u);
      if (sys.nextUid <= uid) sys.nextUid = uid + 1;
      if (o.G) {
        String(o.G).split(',').forEach(function (gn) {
          var g2 = A.findGroup(sys, gn);
          if (!g2) { err(sh, io, 'useradd: group \'' + gn + '\' does not exist\n'); return; }
          if (g2.members.indexOf(name) < 0) g2.members.push(name);
        });
      }
      if (o.m) {
        try { fsx.mkdirp(sys, u.home); fsx.chown(sys, u.home, uid, gid); fsx.chmod(sys, u.home, 0o750); }
        catch (e) { }
      }
      if (o.p) { u.pw = '$6$' + o.p; u.locked = false; }
    }
    A.sync(sys);
    return status;
  };
  X.usermod = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'a', val: 'ugdsGclLU' });
    var o = pa.o, names = pa.rest;
    if (!names.length) { err(sh, io, 'Usage: usermod [options] LOGIN\n'); return 1; }
    if (!needRoot(sh, io, 'usermod')) return 1;
    var status = 0;
    for (var i = 0; i < names.length; i++) {
      var u = A.findUser(sys, names[i]);
      if (!u) { err(sh, io, 'usermod: user \'' + names[i] + '\' does not exist\n'); status = 1; continue; }
      if (o.u) {
        var nu = parseInt(o.u, 10), ex = A.findUser(sys, nu);
        if (ex && ex !== u) { err(sh, io, 'usermod: UID \'' + o.u + '\' already in use\n'); status = 1; continue; }
        u.uid = nu;
        if (sys.nextUid <= nu) sys.nextUid = nu + 1;
      }
      if (o.g) {
        var g = A.findGroup(sys, o.g);
        if (!g) { err(sh, io, 'usermod: group \'' + o.g + '\' does not exist\n'); status = 1; continue; }
        u.gid = g.gid;
      }
      if (o.d) {
        var old = u.home;
        u.home = o.d;
        if (o.m && fsx.exists(sys, old)) {
          try { fsx.rename(sys, old, o.d); }
          catch (e) { err(sh, io, 'usermod: cannot move home directory ' + old + ' to ' + o.d + '\n'); status = 1; }
        }
      }
      if (o.s) u.shell = o.s;
      if (o.c) u.gecos = o.c;
      if (o.l) {
        if (A.findUser(sys, o.l)) { err(sh, io, 'usermod: user \'' + o.l + '\' already exists\n'); status = 1; continue; }
        var oldName = u.name;
        u.name = o.l;
        sys.groups.forEach(function (g2) { var k = g2.members.indexOf(oldName); if (k >= 0) g2.members[k] = o.l; });
      }
      if (o.G) {
        if (!o.a) sys.groups.forEach(function (g3) { var k = g3.members.indexOf(u.name); if (k >= 0) g3.members.splice(k, 1); });
        String(o.G).split(',').forEach(function (gn) {
          var g4 = A.findGroup(sys, gn);
          if (!g4) { err(sh, io, 'usermod: group \'' + gn + '\' does not exist\n'); return; }
          if (g4.members.indexOf(u.name) < 0) g4.members.push(u.name);
        });
      }
      if (o.L) u.locked = true;
      if (o.U) u.locked = false;
    }
    A.sync(sys);
    return status;
  };
  X.userdel = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'rf', val: '' });
    if (!pa.rest.length) { err(sh, io, 'Usage: userdel [options] LOGIN\n'); return 1; }
    if (!needRoot(sh, io, 'userdel')) return 1;
    var status = 0;
    for (var i = 0; i < pa.rest.length; i++) {
      var u = A.findUser(sys, pa.rest[i]);
      if (!u) { err(sh, io, 'userdel: user \'' + pa.rest[i] + '\' does not exist\n'); status = 1; continue; }
      if (u.uid === 0) { err(sh, io, 'userdel: user root is currently used by process 1\n'); status = 1; continue; }
      if (u.uid === sys.uid) { err(sh, io, 'userdel: user ' + u.name + ' is currently used by process ' + sys.ppid + '\n'); status = 1; continue; }
      if (pa.o.r) {
        try { if (fsx.exists(sys, u.home)) L.commands.rm.call(sh, ['-rf', u.home], io); } catch (e) { }
        try { fsx.unlink(sys, '/var/mail/' + u.name); } catch (e2) { }
      }
      sys.users.splice(sys.users.indexOf(u), 1);
      sys.groups.forEach(function (g) { var k = g.members.indexOf(u.name); if (k >= 0) g.members.splice(k, 1); });
      var ug = A.findGroup(sys, u.gid);
      if (ug && ug.name === u.name && !ug.members.length) sys.groups.splice(sys.groups.indexOf(ug), 1);
    }
    A.sync(sys);
    return status;
  };

  X.groupadd = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'fr', val: 'g' });
    if (!pa.rest.length) { err(sh, io, 'Usage: groupadd [options] GROUP\n'); return 1; }
    if (!needRoot(sh, io, 'groupadd')) return 1;
    var status = 0;
    for (var i = 0; i < pa.rest.length; i++) {
      var name = pa.rest[i];
      if (A.findGroup(sys, name)) { err(sh, io, 'groupadd: group \'' + name + '\' already exists\n'); status = 1; continue; }
      var gid = pa.o.g ? parseInt(pa.o.g, 10) : sys.nextGid;
      while (A.findGroup(sys, gid)) gid = sys.nextGid++;
      sys.groups.push({ name: name, gid: gid, members: [] });
      if (sys.nextGid <= gid) sys.nextGid = gid + 1;
    }
    A.sync(sys);
    return status;
  };
  X.groupmod = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: '', val: 'gn' });
    if (!pa.rest.length) { err(sh, io, 'Usage: groupmod [options] GROUP\n'); return 1; }
    if (!needRoot(sh, io, 'groupmod')) return 1;
    var name = pa.rest[pa.rest.length - 1], g = A.findGroup(sys, name);
    if (!g) { err(sh, io, 'groupmod: group \'' + name + '\' does not exist\n'); return 1; }
    if (pa.o.n) {
      if (A.findGroup(sys, pa.o.n)) { err(sh, io, 'groupmod: group \'' + pa.o.n + '\' already exists\n'); return 1; }
      g.name = pa.o.n;
    }
    if (pa.o.g) {
      var ng = parseInt(pa.o.g, 10), ex = A.findGroup(sys, ng);
      if (ex && ex !== g) { err(sh, io, 'groupmod: GID \'' + ng + '\' already exists\n'); return 1; }
      g.gid = ng;
    }
    A.sync(sys);
    return 0;
  };
  X.groupdel = function (args, io) {
    var sh = this, sys = sh.sys;
    if (!args.length) { err(sh, io, 'Usage: groupdel GROUP\n'); return 1; }
    if (!needRoot(sh, io, 'groupdel')) return 1;
    var g = A.findGroup(sys, args[0]);
    if (!g) { err(sh, io, 'groupdel: group \'' + args[0] + '\' does not exist\n'); return 1; }
    for (var i = 0; i < sys.users.length; i++) {
      if (sys.users[i].gid === g.gid) { err(sh, io, 'groupdel: cannot remove the primary group of user \'' + sys.users[i].name + '\'\n'); return 1; }
    }
    sys.groups.splice(sys.groups.indexOf(g), 1);
    A.sync(sys);
    return 0;
  };
  X.gpasswd = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'aAdMr', val: '' }), o = pa.o;
    if (!needRoot(sh, io, 'gpasswd')) return 1;
    if (o.M) {
      var g = A.findGroup(sys, pa.rest[0]);
      if (!g) { err(sh, io, 'gpasswd: group \'' + pa.rest[0] + '\' does not exist\n'); return 1; }
      g.members = String(o.M).split(',').filter(Boolean);
      A.sync(sys);
      return 0;
    }
    if (o.a || o.d) {
      if (pa.rest.length < 2) { err(sh, io, 'Usage: gpasswd -a USER GROUP\n'); return 1; }
      var u = A.findUser(sys, pa.rest[0]), gg = A.findGroup(sys, pa.rest[1]);
      if (!u) { err(sh, io, 'gpasswd: user \'' + pa.rest[0] + '\' does not exist\n'); return 1; }
      if (!gg) { err(sh, io, 'gpasswd: group \'' + pa.rest[1] + '\' does not exist\n'); return 1; }
      var k = gg.members.indexOf(u.name);
      if (o.a && k < 0) gg.members.push(u.name);
      if (o.d && k >= 0) gg.members.splice(k, 1);
      A.sync(sys);
      return 0;
    }
    err(sh, io, 'Usage: gpasswd [options] GROUP\n');
    return 1;
  };
  X.newgrp = function (args, io) {
    var sh = this, sys = sh.sys;
    if (!args.length) { err(sh, io, 'Usage: newgrp GROUP\n'); return 1; }
    var g = A.findGroup(sys, args[0]);
    if (!g) { err(sh, io, 'newgrp: group \'' + args[0] + '\' does not exist\n'); return 1; }
    var me = A.findUser(sys, sys.uid);
    if (sys.uid !== 0 && g.members.indexOf(me.name) < 0 && me.gid !== g.gid) { err(sh, io, 'newgrp: Permission denied\n'); return 1; }
    sys.gids = [g.gid].concat(sys.gids.filter(function (x) { return x !== g.gid; }));
    return 0;
  };

  X.ps = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'efauxjlr', val: '' }), o = pa.o;
    // BSD 风格无横线组合：ps aux / ps ef
    for (var bi = 0; bi < args.length; bi++) {
      var ba = args[bi];
      if (ba.charAt(0) !== '-' && /^[a-zA-Z]+$/.test(ba)) {
        for (var bj = 0; bj < ba.length; bj++) { var bc = ba.charAt(bj); if ('efauxjlr'.indexOf(bc) >= 0) o[bc] = true; }
      }
    }
    var all = !!(o.e || o.a || o.f || o.x || o.u);
    var showUser = !!(o.u || o.f || o.l);
    // ps aux 这类组合：任何 -a/-x 都应显示全部进程
    if (o.a || o.x) all = true;
    if (o.u || (o.a && o.x)) showUser = true;
    var list = sys.procs.filter(function (p) { return all || p.uid === sys.uid; });
    var buf = '';
    if (showUser) {
      buf += 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n';
      list.forEach(function (p) {
        buf += U.rpad(p.user, 12) + U.lpad(p.pid, 5) + U.lpad(p.cpu.toFixed(1), 5) + U.lpad(p.mem.toFixed(1), 5) +
          U.lpad(p.vsz, 7) + U.lpad(p.rss, 6) + ' ' + U.rpad(p.tty, 8) + ' ' + U.rpad(p.state + (p.nice ? 'N' : ''), 4) +
          ' ' + U.fmtLsTime(p.start).slice(7) + ' ' + U.lpad(p.time, 6) + ' ' + p.cmd + '\n';
      });
    } else if (o.j) {
      buf += '   PID  PGID   SID TTY          TIME CMD\n';
      list.forEach(function (q) { buf += U.lpad(q.pid, 6) + U.lpad(q.pid, 6) + U.lpad(q.pid, 6) + ' ' + U.rpad(q.tty, 9) + ' ' + U.lpad(q.time, 8) + ' ' + q.cmd + '\n'; });
    } else {
      buf += '    PID TTY          TIME CMD\n';
      list.forEach(function (r) { buf += U.lpad(r.pid, 7) + ' ' + U.rpad(r.tty, 9) + ' ' + U.lpad(r.time, 8) + ' ' + r.cmd + '\n'; });
    }
    out(sh, io, buf);
    return 0;
  };
  X.top = function (args, io) {
    var sh = this, sys = sh.sys;
    var up = Math.round((sys.now() - sys.bootTime) / 1000);
    var buf = 'top - ' + U.pad2(new Date(sys.now()).getHours()) + ':' + U.pad2(new Date(sys.now()).getMinutes()) + ':' + U.pad2(new Date(sys.now()).getSeconds()) +
      ' up ' + Math.floor(up / 60) + ' min,  1 user,  load average: 0.08, 0.12, 0.10\n';
    buf += 'Tasks: ' + sys.procs.length + ' total,   1 running, ' + (sys.procs.length - 1) + ' sleeping,   0 stopped,   0 zombie\n';
    buf += '%Cpu(s):  1.3 us,  0.7 sy,  0.0 ni, 97.9 id,  0.1 wa,  0.0 hi,  0.0 si,  0.0 st\n';
    buf += 'MiB Mem :   3944.3 total,   1234.9 free,   1587.1 used,   1122.3 buff/cache\n';
    buf += 'MiB Swap:   2048.0 total,   2048.0 free,      0.0 used.   2355.0 avail Mem\n\n';
    buf += '    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND\n';
    sys.procs.slice().sort(function (a, b) { return b.cpu - a.cpu; }).slice(0, 15).forEach(function (p) {
      buf += U.lpad(p.pid, 7) + ' ' + U.rpad(p.user, 9) + ' 20   0 ' + U.lpad((p.vsz / 1024).toFixed(1) + 'm', 8) + ' ' +
        U.lpad((p.rss / 1024).toFixed(1) + 'm', 7) + ' ' + U.lpad((p.rss / 2048).toFixed(1) + 'm', 7) + ' ' + p.state + ' ' +
        U.lpad(p.cpu.toFixed(1), 5) + ' ' + U.lpad(p.mem.toFixed(1), 5) + '   0:00.0' + U.lpad(p.time, 6) + ' ' + p.name + '\n';
    });
    out(sh, io, buf);
    return 0;
  };
  X.pstree = function (args, io) {
    var sh = this, sys = sh.sys, byPpid = {}, buf = '';
    sys.procs.forEach(function (p) { (byPpid[p.ppid] = byPpid[p.ppid] || []).push(p); });
    (function walk(pid, prefix) {
      (byPpid[pid] || []).forEach(function (p, i, arr) {
        var last = i === arr.length - 1;
        buf += prefix + (pid === 0 ? '' : (last ? '└──' : '├──')) + p.name + '(' + p.pid + ')\n';
        walk(p.pid, prefix + (pid === 0 ? '' : (last ? '   ' : '│  ')));
      });
    })(0, '');
    out(sh, io, buf);
    return 0;
  };
  X.kill = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'l', val: 's' }), o = pa.o;
    if (o.l) {
      out(sh, io, ' 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 4) SIGILL\t 5) SIGTRAP\n 6) SIGABRT\t 7) SIGBUS\t 8) SIGFPE\t 9) SIGKILL\t10) SIGUSR1\n11) SIGSEGV\t12) SIGUSR2\t13) SIGPIPE\t14) SIGALRM\t15) SIGTERM\n');
      return 0;
    }
    var sig = 15;
    if (o.s) sig = isNaN(+o.s) ? ({ TERM: 15, KILL: 9, HUP: 1, INT: 2, QUIT: 3, USR1: 10, USR2: 12 })[String(o.s).replace(/^SIG/, '').toUpperCase()] || 15 : +o.s;
    if (!pa.rest.length) { err(sh, io, 'kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ...\n'); return 1; }
    var status = 0;
    for (var i = 0; i < pa.rest.length; i++) {
      var pid = parseInt(pa.rest[i], 10);
      if (isNaN(pid)) { err(sh, io, 'kill: ' + pa.rest[i] + ': arguments must be process or job IDs\n'); status = 1; continue; }
      var p = L.procs.find(sys, pid);
      if (!p) { err(sh, io, 'kill: (' + pid + ') - No such process\n'); status = 1; continue; }
      if (pid === 1 || pid === sys.ppid) { err(sh, io, 'kill: (' + pid + ') - Operation not permitted\n'); status = 1; continue; }
      if (sys.uid !== 0 && p.uid !== sys.uid) { err(sh, io, 'kill: (' + pid + ') - Operation not permitted\n'); status = 1; continue; }
      L.procs.kill(sys, pid, sig);
    }
    return status;
  };
  X.killall = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'l', val: 's' });
    if (pa.o.l) { out(sh, io, 'HUP INT QUIT ILL TRAP ABRT BUS FPE KILL USR1 SEGV USR2 PIPE ALRM TERM\n'); return 0; }
    if (!pa.rest.length) { err(sh, io, 'killall: no process name specified\n'); return 1; }
    var status = 0;
    pa.rest.forEach(function (nm) {
      var list = sys.procs.filter(function (p) { return p.name === nm || p.cmd.indexOf(nm) === 0; });
      if (!list.length) { err(sh, io, nm + ': no process found\n'); status = 1; return; }
      list.forEach(function (p) {
        if (p.pid === 1 || p.pid === sys.ppid) { err(sh, io, 'killall: (' + p.pid + ') - Operation not permitted\n'); status = 1; return; }
        if (sys.uid !== 0 && p.uid !== sys.uid) { err(sh, io, 'killall: (' + p.pid + ') - Operation not permitted\n'); status = 1; return; }
        L.procs.kill(sys, p.pid, 15);
      });
    });
    return status;
  };
  X.pgrep = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'f', val: 'u' });
    if (!pa.rest.length) { err(sh, io, 'pgrep: pattern not specified\n'); return 1; }
    var pat = new RegExp(pa.rest[0]);
    var list = sys.procs.filter(function (p) {
      if (pa.o.u) { var u = A.findUser(sys, pa.o.u); if (!u || p.uid !== u.uid) return false; }
      return pat.test(pa.o.f ? p.cmd : p.name);
    });
    out(sh, io, list.map(function (p) { return p.pid; }).join('\n') + (list.length ? '\n' : ''));
    return list.length ? 0 : 1;
  };
  X.pidof = function (args, io) {
    var sh = this, sys = sh.sys;
    if (!args.length) { err(sh, io, 'pidof: no process name specified\n'); return 1; }
    var list = sys.procs.filter(function (p) { return p.name === args[0]; });
    out(sh, io, list.map(function (p) { return p.pid; }).join(' ') + (list.length ? '\n' : ''));
    return list.length ? 0 : 1;
  };
  X.nice = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: '', val: 'n' }), rest = pa.rest;
    if (rest.length && /^-?\d+$/.test(rest[0])) rest.shift();
    if (!rest.length) { out(sh, io, '0\n'); return 0; }
    return sh.dispatch(rest[0], rest.slice(1), io);
  };
  X.renice = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: '', val: 'n' });
    var pid = parseInt(pa.rest[pa.rest.length - 1], 10), p = L.procs.find(sys, pid);
    if (!p) { err(sh, io, 'renice: ' + pid + ': No such process\n'); return 1; }
    p.nice = pa.o.n !== undefined ? parseInt(pa.o.n, 10) : 10;
    out(sh, io, pid + ': old priority 0, new priority ' + p.nice + '\n');
    return 0;
  };
  X.nohup = function (args, io) {
    var sh = this;
    if (!args.length) { err(sh, io, 'nohup: missing operand\n'); return 1; }
    var st = sh.dispatch(args[0], args.slice(1), io);
    err(sh, io, 'nohup: ignoring input and appending output to \'nohup.out\'\n');
    return st;
  };
  X.sleep = function () { return 0; };
  X.date = function (args, io) {
    var sh = this, d = new Date(sh.sys.now());
    if (!args.length) {
      out(sh, io, U.DOW[d.getDay()] + ' ' + U.MON[d.getMonth()] + ' ' + d.getDate() + ' ' + U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) + ':' + U.pad2(d.getSeconds()) + ' CST ' + d.getFullYear() + '\n');
      return 0;
    }
    var f = args[args.length - 1].replace(/^\+/, '');
    var rep = {
      '%Y': d.getFullYear(), '%m': U.pad2(d.getMonth() + 1), '%d': U.pad2(d.getDate()),
      '%H': U.pad2(d.getHours()), '%M': U.pad2(d.getMinutes()), '%S': U.pad2(d.getSeconds()),
      '%F': d.getFullYear() + '-' + U.pad2(d.getMonth() + 1) + '-' + U.pad2(d.getDate()),
      '%T': U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) + ':' + U.pad2(d.getSeconds()),
      '%s': Math.round(d.getTime() / 1000), '%A': U.DOW[d.getDay()], '%B': U.MON[d.getMonth()],
      '%y': String(d.getFullYear()).slice(-2), '%j': String(Math.ceil((d - new Date(d.getFullYear(), 0, 0)) / 86400000)).padStart(3, '0'),
      '%p': d.getHours() < 12 ? 'AM' : 'PM', '%I': U.pad2(d.getHours() % 12 || 12)
    };
    out(sh, io, f.replace(/%[a-zA-Z%]/g, function (m) { return rep[m] !== undefined ? rep[m] : m; }) + '\n');
    return 0;
  };
  X.uname = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'asnrvmo', val: '' }), o = pa.o;
    var n = 'ubuntu', r = '5.15.0-91-generic', v = '#101-Ubuntu SMP Tue Nov 14 13:30:08 UTC 2023', m = 'x86_64';
    if (o.a) { out(sh, io, 'Linux ' + n + ' ' + r + ' ' + v + ' ' + m + ' GNU/Linux\n'); return 0; }
    if (o.n) { out(sh, io, n + '\n'); return 0; }
    if (o.r) { out(sh, io, r + '\n'); return 0; }
    if (o.v) { out(sh, io, v + '\n'); return 0; }
    if (o.m) { out(sh, io, m + '\n'); return 0; }
    if (o.p) { out(sh, io, m + '\n'); return 0; }
    if (o.o) { out(sh, io, 'GNU/Linux\n'); return 0; }
    if (o.s) { out(sh, io, 'Linux\n'); return 0; }
    out(sh, io, 'Linux\n');
    return 0;
  };
  X.hostname = function (args, io) {
    var sh = this;
    if (!args.length) { out(sh, io, sh.sys.hostname + '\n'); return 0; }
    sh.sys.hostname = args[0];
    try { fsx.writeFile(sh.sys, '/etc/hostname', args[0] + '\n'); } catch (e) { }
    return 0;
  };
  X.uptime = function (args, io) {
    var sh = this, up = Math.round((sh.sys.now() - sh.sys.bootTime) / 1000), d = new Date(sh.sys.now());
    out(sh, io, ' ' + U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) + ':' + U.pad2(d.getSeconds()) +
      ' up ' + Math.floor(up / 3600) + ':' + U.pad2(Math.floor(up % 3600 / 60)) + ',  1 user,  load average: 0.08, 0.12, 0.10\n');
    return 0;
  };
  X.free = function (args, io) {
    var sh = this, pa = L.parseArgs(args, { short: 'hm', val: '' });
    var buf = '               total        used        free      shared  buff/cache   available\n';
    if (pa.o.m) {
      buf += 'Mem:            3944        1550        1235          20        1159        2355\n';
      buf += 'Swap:           2048           0        2048\n';
    } else {
      buf += 'Mem:         4039012     1587124     1264512       20480     1187376     2411520\n';
      buf += 'Swap:        2097148           0     2097148\n';
    }
    out(sh, io, buf);
    return 0;
  };
  X.lscpu = function (args, io) {
    out(this, io, 'Architecture:                    x86_64\nCPU op-mode(s):                  32-bit, 64-bit\nByte Order:                      Little Endian\nCPU(s):                          2\nOn-line CPU(s) list:             0,1\nVendor ID:                       GenuineIntel\nModel name:                      Intel(R) Xeon(R) CPU @ 2.50GHz\nThread(s) per core:              1\nCore(s) per socket:              2\nSocket(s):                       1\nCPU MHz:                         2499.998\nBogoMIPS:                        4999.99\nHypervisor vendor:                 KVM\nVirtualization type:               full\nL1d cache:                       32 KiB\nL1i cache:                       32 KiB\nL2 cache:                        1 MiB\nL3 cache:                        35 MiB\n');
    return 0;
  };

  /* ---------- which / whereis ---------- */
  X.which = function (args, io) {
    var sh = this, sys = sh.sys, status = 0;
    if (!args.length) { err(sh, io, 'which: no arguments\n'); return 1; }
    var pathv = sh.env.get('PATH') || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
    var dirs = pathv.split(':');
    for (var i = 0; i < args.length; i++) {
      var a = args[i], found = null;
      if (a.indexOf('/') >= 0) { if (sh.isExec(a)) found = a; }
      else {
        for (var k = 0; k < dirs.length; k++) {
          var p = (dirs[k] || '.') + '/' + a;
          if (sh.isExec(p)) { found = p; break; }
        }
      }
      if (found) out(sh, io, found + '\n');
      else { status = 1; }
    }
    return status;
  };
  X.whereis = function (args, io) {
    var sh = this;
    for (var i = 0; i < args.length; i++) {
      var a = args[i], bin = null, man = null;
      if (L.commands[a] || L.builtins[a]) bin = '/usr/bin/' + a;
      if (fsx.exists(sh.sys, '/usr/share/man/man1/' + a + '.1.gz')) man = '/usr/share/man/man1/' + a + '.1.gz';
      out(sh, io, a + ':' + (bin ? ' ' + bin : '') + (man ? ' ' + man : '') + '\n');
    }
    return 0;
  };
})(Lab);


/* ============ 06-cmd-disk.js ============ */

/* ===== 06-cmd-disk.js · 磁盘/挂载/软件包/压缩 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, A = L.accounts, U = L.util, mk = L.mk;
  var X = L.commands;
  function out(sh, io, s) { (io && io.write ? io : sh.io).write(s); }
  function err(sh, io, s) { (io && io.err ? io : sh.io).err(s); }
  function needRoot(sh, io, cmd) { if (sh.sys.uid !== 0) { err(sh, io, cmd + ': may not be used by non-root users\n'); return false; } return true; }

  /* ================= lsblk / blkid ================= */
  X.lsblk = function (args, io) {
    var sh = this, sys = sh.sys;
    var buf = 'NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS\n';
    Object.keys(sys.disks).forEach(function (k) {
      var d = sys.disks[k];
      buf += U.rpad(d.name, 7) + U.lpad('8:0', 7) + U.lpad('0', 3) + U.lpad(U.human(d.size), 5) + U.lpad('0', 3) + ' disk \n';
      d.parts.forEach(function (p) {
        var mp = '';
        for (var i = 0; i < sys.mounts.length; i++) if (sys.mounts[i].src === '/dev/' + d.name + p.n) mp = sys.mounts[i].target;
        buf += U.rpad(d.name + p.n, 7) + U.lpad('8:' + p.n, 7) + U.lpad('0', 3) + U.lpad(U.human(p.size), 5) + U.lpad('0', 3) + ' part ' + mp + '\n';
      });
    });
    sys.loopDevs.forEach(function (l) {
      var mp = '';
      for (var i = 0; i < sys.mounts.length; i++) if (sys.mounts[i].src === '/dev/' + l.name) mp = sys.mounts[i].target;
      buf += U.rpad(l.name, 7) + U.lpad('7:' + l.name.slice(4), 7) + U.lpad('0', 3) + U.lpad(U.human(l.size), 5) + U.lpad('1', 3) + ' loop ' + mp + '\n';
    });
    buf += U.rpad('sr0', 7) + U.lpad('11:0', 7) + U.lpad('1', 3) + U.lpad(U.human(sys.cdrom.size), 5) + U.lpad('0', 3) + ' rom  \n';
    out(sh, io, buf);
    return 0;
  };
  X.blkid = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: '', val: 't' });
    var buf = '';
    Object.keys(sys.disks).forEach(function (k) {
      sys.disks[k].parts.forEach(function (p) {
        if (!p.fstype) return;
        if (pa.o.t && p.fstype !== pa.o.t) return;
        buf += '/dev/' + sys.disks[k].name + p.n + ': UUID="' + p.uuid + '"' + (p.label ? ' LABEL="' + p.label + '"' : '') + ' TYPE="' + p.fstype + '" PARTUUID="' + p.uuid.slice(0, 8) + '-01"\n';
      });
    });
    out(sh, io, buf);
    return 0;
  };

  /* ================= fdisk ================= */
  var TYPES = { '05': 'Extended', '07': 'HPFS/NTFS/exFAT', '0b': 'W95 FAT32', '82': 'Linux swap / Solaris', '83': 'Linux', '8e': 'Linux LVM', 'ef': 'EFI (FAT-12/16/32)' };
  X.fdisk = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'l', val: '' });
    if (pa.o.l) {
      var buf = '';
      var devs = pa.rest.length ? pa.rest : ['/dev/sda'];
      devs.forEach(function (d) {
        var name = d.replace(/^\/dev\//, ''), dk = sys.disks[name];
        if (!dk) { buf += d + ': cannot open\n'; return; }
        buf += 'Disk ' + d + ': ' + U.human(dk.size) + ', ' + dk.size + ' bytes, ' + Math.round(dk.size / 512) + ' sectors\n';
        buf += 'Units: sectors of 1 * 512 = 512 bytes\n';
        buf += 'Sector size (logical/physical): 512 bytes / 512 bytes\n';
        buf += 'I/O size (minimum/optimal): 512 bytes / 512 bytes\n';
        buf += 'Disklabel type: ' + (dk.gpt ? 'gpt' : 'dos') + '\n';
        buf += 'Disk identifier: 0x' + (dk.id || 'c1a2b3d4') + '\n\n';
        if (!dk.parts.length) return;
        buf += 'Device       Start      End  Sectors  Size Type\n';
        dk.parts.forEach(function (p) {
          buf += U.rpad(d + p.n, 12) + U.lpad(p.start, 9) + U.lpad(p.end, 9) + U.lpad(p.end - p.start + 1, 9) + U.lpad(U.human(p.size), 6) + ' ' + p.type + '\n';
        });
        buf += '\n';
      });
      out(sh, io, buf);
      return 0;
    }
    if (!pa.rest.length) { err(sh, io, 'fdisk: no device specified\n'); return 1; }
    if (!needRoot(sh, io, 'fdisk')) return 1;
    var devPath = pa.rest[0], devName = devPath.replace(/^\/dev\//, '');
    var disk = sys.disks[devName];
    if (!disk) { err(sh, io, 'fdisk: cannot open ' + devPath + ': No such file or directory\n'); return 1; }
    var src = (io && io.stdin !== undefined) ? io.stdin : sh.stdinBuf;
    var lines = src.split('\n'), li = 0;
    function next() { return li < lines.length ? lines[li++] : ''; }
    out(sh, io, '\nWelcome to fdisk (util-linux 2.37.2).\nChanges will remain in memory only, until you decide to write them.\nBe careful before using the write command.\n\n');
    var maxSec = Math.round(disk.size / 512) - 1;
    while (true) {
      out(sh, io, '\nCommand (m for help): ');
      var cmd = next().trim();
      if (!cmd) { if (li >= lines.length) { out(sh, io, '\n'); break; } continue; }
      var c0 = cmd.charAt(0);
      if (c0 === 'm') {
        out(sh, io, '\nHelp:\n\n  Generic\n   d   delete a partition\n   F   list free unpartitioned space\n   l   list known partition types\n   n   add a new partition\n   p   print the partition table\n   t   change a partition type\n   u   change display/entry units\n   v   verify the partition table\n\n  Misc\n   m   print this menu\n\n  Save & Exit\n   w   write table to disk and exit\n   q   quit without saving changes\n\n');
      } else if (c0 === 'p') {
        out(sh, io, '\nDisk ' + devPath + ': ' + U.human(disk.size) + ', ' + disk.size + ' bytes, ' + Math.round(disk.size / 512) + ' sectors\n');
        out(sh, io, 'Units: sectors of 1 * 512 = 512 bytes\nSector size (logical/physical): 512 bytes / 512 bytes\n');
        out(sh, io, 'I/O size (minimum/optimal): 512 bytes / 512 bytes\nDisklabel type: dos\nDisk identifier: 0x' + (disk.id || 'c1a2b3d4') + '\n\n');
        out(sh, io, 'Device       Start      End  Sectors  Size Type\n');
        disk.parts.forEach(function (p) {
          out(sh, io, U.rpad(devPath + p.n, 12) + U.lpad(p.start, 9) + U.lpad(p.end, 9) + U.lpad(p.end - p.start + 1, 9) + U.lpad(U.human(p.size), 6) + ' ' + p.type + '\n');
        });
      } else if (c0 === 'n') {
        var ptype = next().trim();
        if (!/^[pe]$/.test(ptype)) { out(sh, io, 'Invalid partition type\n'); continue; }
        var pn = next().trim();
        var pnum = pn ? parseInt(pn, 10) : (disk.parts.length ? Math.max.apply(null, disk.parts.map(function (x) { return x.n; })) + 1 : 1);
        var first = next().trim(), last = next().trim();
        var startSec = first ? parseInt(first, 10) : (disk.parts.length ? Math.max.apply(null, disk.parts.map(function (x) { return x.end; })) + 1 : 2048);
        var endSec;
        if (!last || /^\+/.test(last)) {
          var sz = /^(\d+)([KMGT]?)$/.exec(last.replace(/^\+/, ''));
          var want = sz ? +sz[1] * ({ K: 1024, M: 1048576, G: 1073741824, T: 1099511627776, '': 512 })[sz[2]] : disk.size;
          endSec = Math.min(maxSec, startSec + Math.round(want / 512) - 1);
        } else endSec = parseInt(last, 10);
        if (isNaN(startSec) || isNaN(endSec) || endSec < startSec || endSec > maxSec) { out(sh, io, 'Value out of range.\n'); continue; }
        if (disk.parts.some(function (x) { return !(endSec < x.start || startSec > x.end); })) { out(sh, io, 'Partition ' + pnum + ' overlaps with previous partition.\n'); continue; }
        disk.parts.push({
          n: pnum, start: startSec, end: endSec, size: (endSec - startSec + 1) * 512,
          type: ptype === 'e' ? 'Extended' : 'Linux', typeCode: ptype === 'e' ? '05' : '83',
          boot: false, fstype: '', label: '', uuid: '', mkfs: false
        });
        disk.parts.sort(function (a, b) { return a.start - b.start; });
        out(sh, io, 'Created a new partition ' + pnum + ' of type \'' + (ptype === 'e' ? 'Extended' : 'Linux') + '\' and of size ' + U.human((endSec - startSec + 1) * 512) + '.\n');
      } else if (c0 === 'd') {
        var dn = next().trim();
        var num = dn ? parseInt(dn, 10) : (disk.parts.length ? disk.parts[disk.parts.length - 1].n : 0);
        var idx = -1;
        for (var k = 0; k < disk.parts.length; k++) if (disk.parts[k].n === num) idx = k;
        if (idx < 0) { out(sh, io, 'Partition ' + num + ' is not defined.\n'); continue; }
        var used = sys.mounts.some(function (m) { return m.src === devPath + num; });
        if (used) { out(sh, io, 'Partition ' + num + ' is in use.\n'); continue; }
        disk.parts.splice(idx, 1);
        out(sh, io, 'Partition ' + num + ' has been deleted.\n');
      } else if (c0 === 't') {
        var tn = next().trim(), tc = next().trim();
        var p2 = disk.parts.filter(function (x) { return x.n === parseInt(tn, 10); })[0];
        if (!p2) { out(sh, io, 'Partition number out of range\n'); continue; }
        if (!TYPES[tc]) { out(sh, io, 'Hex code (type L to list codes): ' + tc + '\n'); continue; }
        p2.typeCode = tc; p2.type = TYPES[tc];
        out(sh, io, 'Changed type of partition \'' + tn + '\' to \'' + p2.type + '\'.\n');
      } else if (c0 === 'l') {
        out(sh, io, ' 5 Extended\n 7 HPFS/NTFS/exFAT\n82 Linux swap / Solaris\n83 Linux\n8e Linux LVM\nef EFI (FAT-12/16/32)\n');
      } else if (c0 === 'F') {
        var used2 = 0;
        disk.parts.forEach(function (x) { used2 += x.end - x.start + 1; });
        out(sh, io, 'Free sectors: ' + (maxSec + 1 - used2) + '\n');
      } else if (c0 === 'w') {
        out(sh, io, 'The partition table has been altered.\nCalling ioctl() to re-read partition table.\nSyncing disks.\n\n');
        break;
      } else if (c0 === 'q') { out(sh, io, '\n'); break; }
      else if (c0 === 'u') { out(sh, io, 'Changing display/entry units to sectors (default).\n'); }
      else if (c0 === 'v') { out(sh, io, 'No errors detected.\n'); }
      else if (cmd) { out(sh, io, 'Unknown command \'' + cmd + '\'.\n'); }
    }
    return 0;
  };

  /* ================= mkfs / mkswap / fsck ================= */
  X.mkfs = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 't', val: 'tL' });
    if (!needRoot(sh, io, 'mkfs')) return 1;
    if (!pa.rest.length) { err(sh, io, 'mkfs: no device specified\n'); return 1; }
    var type = pa.o.t || 'ext4';
    if (!/^(ext2|ext3|ext4|vfat|ntfs|swap|xfs)$/.test(type)) { err(sh, io, 'mkfs: ' + type + ': unknown filesystem type\n'); return 1; }
    for (var i = 0; i < pa.rest.length; i++) {
      var dev = pa.rest[i].replace(/^\/dev\//, '');
      var pf = L.disks.findPart(sys, dev);
      if (!pf || !pf.part) { err(sh, io, 'mkfs: ' + pa.rest[i] + ': No such file or directory\n'); return 1; }
      if (sys.mounts.some(function (m) { return m.src === '/dev/' + dev; })) { err(sh, io, 'mkfs: ' + pa.rest[i] + ': is mounted\n'); return 1; }
      var p = pf.part;
      p.fstype = type; p.mkfs = true;
      // 重新格式化：清空设备内容
      var nr = mk('d', '', { m: 0o755, u: 0, g: 0, now: sys.now() });
      nr.ino = sys.seq.ino++;
      if (/^ext/.test(type)) { var lf2 = mk('d', 'lost+found', { m: 0o700, u: 0, g: 0, now: sys.now() }); lf2.ino = sys.seq.ino++; nr.c['lost+found'] = lf2; }
      p.root = nr;
      p.uuid = type === 'vfat' ? 'ABCD-1234' : (Math.random().toString(16).slice(2, 10) + '-' + Math.random().toString(16).slice(2, 6) + '-4' + Math.random().toString(16).slice(2, 5) + '-a' + Math.random().toString(16).slice(2, 5) + '-' + Math.random().toString(16).slice(2, 14));
      p.label = pa.o.L || '';
      var blocks = Math.round(p.size / 4096);
      out(sh, io, 'mke2fs 1.46.5 (30-Dec-2021)\n');
      out(sh, io, 'Creating filesystem with ' + blocks + ' 4k blocks and ' + Math.round(blocks / 8) + ' inodes\n');
      out(sh, io, 'Filesystem UUID: ' + p.uuid + '\n');
      if (p.label) out(sh, io, 'Filesystem volume label: ' + p.label + '\n');
      out(sh, io, 'Allocating group tables: done\nWriting inode tables: done\nCreating journal (16384 blocks): done\nWriting superblocks and filesystem accounting information: done\n\n');
    }
    return 0;
  };
  X.mkswap = function (args, io) {
    var sh = this, sys = sh.sys;
    if (!needRoot(sh, io, 'mkswap')) return 1;
    if (!args.length) { err(sh, io, 'mkswap: no device specified\n'); return 1; }
    var dev = args[0].replace(/^\/dev\//, ''), pf = L.disks.findPart(sys, dev);
    if (!pf || !pf.part) { err(sh, io, 'mkswap: ' + args[0] + ': No such file or directory\n'); return 1; }
    pf.part.fstype = 'swap';
    sys.swapDevs = sys.swapDevs.filter(function (s) { return s.name !== dev; });
    sys.swapDevs.push({ name: dev, type: 'partition', size: Math.round(pf.part.size / 1024), on: false });
    out(sh, io, 'Setting up swapspace version 1, size = ' + U.human(pf.part.size) + '\nno label, UUID=' + pf.part.uuid + '\n');
    return 0;
  };
  X.swapon = function (args, io) {
    var sh = this, sys = sh.sys;
    if (!args.length) {
      var buf = 'NAME      TYPE      SIZE USED PRIO\n';
      sys.swapDevs.filter(function (s) { return s.on; }).forEach(function (s) {
        buf += '/dev/' + U.rpad(s.name, 6) + ' partition ' + U.lpad(U.human(s.size * 1024), 5) + '    0   -2\n';
      });
      out(sh, io, buf);
      return 0;
    }
    if (!needRoot(sh, io, 'swapon')) return 1;
    var dev = args[0].replace(/^\/dev\//, '');
    var hit = sys.swapDevs.filter(function (s) { return s.name === dev; })[0];
    if (!hit) { err(sh, io, 'swapon: ' + args[0] + ': read swap header failed: Invalid argument\n'); return 1; }
    hit.on = true;
    return 0;
  };
  X.swapoff = function (args, io) {
    var sh = this, sys = sh.sys;
    if (!needRoot(sh, io, 'swapoff')) return 1;
    var dev = (args[0] || '').replace(/^\/dev\//, '');
    sys.swapDevs.forEach(function (s) { if (s.name === dev) s.on = false; });
    return 0;
  };
  X.fsck = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'af', val: 't' });
    if (!needRoot(sh, io, 'fsck')) return 1;
    if (!pa.rest.length) { err(sh, io, 'fsck: no devices specified\n'); return 1; }
    for (var i = 0; i < pa.rest.length; i++) {
      var dev = pa.rest[i].replace(/^\/dev\//, ''), pf = L.disks.findPart(sys, dev);
      if (!pf || !pf.part) { err(sh, io, 'fsck: ' + pa.rest[i] + ': No such file or directory\n'); return 1; }
      if (sys.mounts.some(function (m) { return m.src === '/dev/' + dev; })) { err(sh, io, 'fsck: ' + pa.rest[i] + ': is mounted\n'); return 1; }
      var blocks = Math.round(pf.part.size / 4096);
      out(sh, io, pa.rest[i] + ': clean, ' + Math.round(blocks * 0.12) + '/' + Math.round(blocks / 8) + ' files, ' + Math.round(blocks * 0.2) + '/' + blocks + ' blocks\n');
    }
    return 0;
  };

  /* ================= mount / umount ================= */
  X.mount = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'av', val: 't' }), o = pa.o;
    if (!pa.rest.length) {
      var buf = '';
      sys.mounts.forEach(function (m) { buf += m.src + ' on ' + m.target + ' type ' + m.type + ' (' + m.opts + ')\n'; });
      out(sh, io, buf);
      return 0;
    }
    if (!needRoot(sh, io, 'mount')) return 1;
    if (pa.rest.length < 2) { err(sh, io, 'mount: bad usage\nTry \'mount --help\' for more information.\n'); return 1; }
    var dev = pa.rest[0], target = pa.rest[1];
    var opts = 'rw,relatime';
    if (pa.rest.length > 2 && /^[a-z_,=0-9]+$/.test(pa.rest[2])) opts = pa.rest[2];
    if (/ro/.test(opts)) opts = opts;
    var r;
    try { r = fsx.stat(sys, target); } catch (e) { err(sh, io, 'mount: ' + target + ': mount point does not exist.\n'); return 1; }
    if (r.node.t !== 'd') { err(sh, io, 'mount: ' + target + ': not a directory\n'); return 1; }
    var tpath = fsx.normalize(target);
    if (L.mounts.find(sys, tpath)) { err(sh, io, 'mount: ' + target + ': already mounted.\n'); return 1; }
    var under = L.mounts.at(sys, tpath);
    if (under && /(^|,)ro(,|$)/.test(under.opts)) { err(sh, io, 'mount: ' + target + ': cannot mount on read-only file system\n'); return 1; }
    var fstype = o.t, size = 0;
    var devName = dev.replace(/^\/dev\//, '');
    var pf = L.disks.findPart(sys, devName);
    if (pf && pf.part) {
      if (!pf.part.fstype) { err(sh, io, 'mount: ' + dev + ': wrong fs type, bad option, bad superblock on ' + dev + ', missing codepage or helper program, or other error.\n'); return 1; }
      fstype = fstype || pf.part.fstype;
      size = pf.part.size;
    } else if (devName === 'sr0' || devName === 'cdrom') { fstype = fstype || 'iso9660'; size = sys.cdrom.size; }
    else if (devName === 'tmpfs') { fstype = 'tmpfs'; size = 100 * 1024 * 1024; }
    else {
      var loop = sys.loopDevs.filter(function (l) { return l.name === devName; })[0];
      if (loop) { fstype = fstype || 'squashfs'; size = loop.size; }
      else { err(sh, io, 'mount: ' + dev + ': special device ' + dev + ' does not exist.\n'); return 1; }
    }
    // 设备根节点：每个设备/分区有独立目录树，格式化后为空
    var devRoot = pf && pf.part ? pf.part.root : null;
    if (!devRoot) {
      devRoot = mk('d', '', { m: 0o755, u: 0, g: 0, now: sys.now() });
      devRoot.ino = sys.seq.ino++;
      if (pf && pf.part) pf.part.root = devRoot;
      else if (devName === 'sr0' || devName === 'cdrom') sys.cdrom.root = devRoot;
      else { var lp = sys.loopDevs.filter(function (l) { return l.name === devName; })[0]; if (lp) lp.root = devRoot; }
      // 光盘默认带内容
      if (devName === 'sr0' || devName === 'cdrom') {
        var rr = mk('f', 'README', { m: 0o444, u: 0, g: 0, c: 'Ubuntu 22.04.3 LTS amd64\n', now: sys.now() });
        rr.ino = sys.seq.ino++; devRoot.c['README'] = rr;
      }
      // 新格式化的 ext4 带上 lost+found
      if (pf && pf.part && /^ext/.test(fstype)) {
        var lf = mk('d', 'lost+found', { m: 0o700, u: 0, g: 0, now: sys.now() });
        lf.ino = sys.seq.ino++; devRoot.c['lost+found'] = lf;
      }
    }
    try { fsx.doMount(sys, tpath, devRoot, devName); } catch (e3) { err(sh, io, 'mount: ' + target + ': ' + (L.ERR[e3.code] || e3.message) + '\n'); return 1; }
    sys.mounts.push({ src: dev, target: tpath, type: fstype, opts: opts, size: size, used: 0, inodes: 0, iused: 0, dev: devName });
    return 0;
  };
  X.umount = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'af', val: '' });
    if (!pa.rest.length) { err(sh, io, 'umount: not mounted\n'); return 1; }
    if (!needRoot(sh, io, 'umount')) return 1;
    var status = 0;
    pa.rest.forEach(function (t) {
      var m = L.mounts.find(sys, fsx.normalize(t)) || sys.mounts.filter(function (x) { return x.src === t; })[0];
      if (!m) { err(sh, io, 'umount: ' + t + ': not mounted.\n'); status = 1; return; }
      if (['/', '/proc', '/sys', '/dev'].indexOf(m.target) >= 0) { err(sh, io, 'umount: ' + m.target + ': target is busy.\n'); status = 1; return; }
      sys.mounts.splice(sys.mounts.indexOf(m), 1);
      try { fsx.doUmount(sys, m.target); } catch (e) { }
    });
    return status;
  };

  /* ================= 软件包 ================= */
  function initPkgs(sys) {
    sys.pkgs = {
      'bash': { ver: '5.1-6ubuntu1', desc: 'GNU Bourne Again SHell', installed: true, size: 1850, deps: ['libc6'], files: ['/bin/bash'] },
      'coreutils': { ver: '8.32-4.1ubuntu1', desc: 'GNU core utilities', installed: true, size: 3400, deps: ['libc6'], files: ['/bin/ls', '/bin/cat', '/bin/cp', '/bin/mv', '/bin/rm'] },
      'vim': { ver: '2:8.2.3995-1ubuntu2', desc: 'Vi IMproved - enhanced vi editor', installed: true, size: 3420, deps: ['libc6'], files: ['/usr/bin/vim'] },
      'nano': { ver: '6.2-1', desc: 'small, friendly text editor inspired by Pico', installed: true, size: 1200, deps: ['libc6'], files: ['/usr/bin/nano'] },
      'gcc': { ver: '4:11.4.0-1ubuntu1~22.04', desc: 'GNU C compiler', installed: true, size: 25600, deps: ['libc6', 'binutils'], files: ['/usr/bin/gcc', '/usr/bin/g++'] },
      'make': { ver: '4.3-4.1build1', desc: 'utility for directing compilation', installed: true, size: 1800, deps: ['libc6'], files: ['/usr/bin/make'] },
      'gdb': { ver: '12.1-0ubuntu1~22.04', desc: 'GNU Debugger', installed: true, size: 9200, deps: ['libc6'], files: ['/usr/bin/gdb'] },
      'python3': { ver: '3.10.6-1~22.04', desc: 'interactive high-level object-oriented language', installed: true, size: 24800, deps: ['libc6'], files: ['/usr/bin/python3'] },
      'libc6': { ver: '2.35-0ubuntu3.6', desc: 'GNU C Library: Shared libraries', installed: true, size: 12800, deps: [], files: [] },
      'binutils': { ver: '2.38-4ubuntu2.6', desc: 'GNU assembler, linker and binary utilities', installed: true, size: 21000, deps: ['libc6'], files: ['/usr/bin/ld', '/usr/bin/as'] },
      'zlib1g': { ver: '1:1.2.11.dfsg-2ubuntu9.2', desc: 'compression library - runtime', installed: true, size: 180, deps: ['libc6'], files: [] },
      'openssh-server': { ver: '1:8.9p1-3ubuntu0.6', desc: 'secure shell (SSH) server', installed: true, size: 1200, deps: ['libc6'], files: ['/usr/sbin/sshd'] },
      'git': { ver: '1:2.34.1-1ubuntu1', desc: 'fast, scalable, distributed revision control system', installed: false, size: 9800, deps: ['libc6', 'zlib1g'], files: ['/usr/bin/git'] },
      'curl': { ver: '7.81.0-1ubuntu1.15', desc: 'command line tool for transferring data with URL syntax', installed: false, size: 1300, deps: ['libc6'], files: ['/usr/bin/curl'] },
      'wget': { ver: '1.21.2-2ubuntu1', desc: 'retrieves files from the web', installed: false, size: 2100, deps: ['libc6'], files: ['/usr/bin/wget'] },
      'tree': { ver: '1.8.0-1', desc: 'displays an indented directory tree, in color', installed: false, size: 120, deps: ['libc6'], files: ['/usr/bin/tree'] },
      'htop': { ver: '3.0.5-7build2', desc: 'interactive processes viewer', installed: false, size: 320, deps: ['libc6'], files: ['/usr/bin/htop'] },
      'nginx': { ver: '1.18.0-6ubuntu14.4', desc: 'small, powerful, scalable web/proxy server', installed: false, size: 1400, deps: ['libc6', 'zlib1g'], files: ['/usr/sbin/nginx', '/etc/nginx/nginx.conf'] },
      'apache2': { ver: '2.4.52-1ubuntu4.6', desc: 'Apache HTTP Server', installed: false, size: 5800, deps: ['libc6'], files: ['/usr/sbin/apache2'] },
      'build-essential': { ver: '12.9ubuntu3', desc: 'Informational list of build-essential packages', installed: false, size: 40, deps: ['gcc', 'make'], files: [] },
      'net-tools': { ver: '1.60+git20180626.aebd457-1ubuntu1', desc: 'NET-3 networking toolkit', installed: false, size: 760, deps: ['libc6'], files: ['/bin/netstat'] },
      'unzip': { ver: '6.0-26ubuntu3.1', desc: 'De-archiver for .zip files', installed: false, size: 420, deps: ['libc6'], files: ['/usr/bin/unzip'] }
    };
    sys.ppaSources = [];
  }
  function aptOp(sh, sub, pos, io, isGet) {
    var sys = sh.sys;
    if (sub === 'list') {
      var buf = 'Listing... Done\n';
      Object.keys(sys.pkgs).sort().forEach(function (k) {
        var p = sys.pkgs[k];
        buf += k + '/jammy ' + p.ver + ' amd64' + (p.installed ? ' [installed]' : '') + '\n';
      });
      out(sh, io, buf);
      return 0;
    }
    if (sub === 'show') {
      if (!pos.length) { err(sh, io, 'E: Specify a package\n'); return 1; }
      var p = sys.pkgs[pos[0]];
      if (!p) { err(sh, io, 'E: Unable to locate package ' + pos[0] + '\n'); return 1; }
      out(sh, io, 'Package: ' + pos[0] + '\nVersion: ' + p.ver + '\nPriority: optional\nSection: utils\nInstalled-Size: ' + p.size + '\nMaintainer: Ubuntu Developers <ubuntu-devel-discuss@lists.ubuntu.com>\nArchitecture: amd64\nDepends: ' + (p.deps || []).join(', ') + '\nDescription: ' + p.desc + '\n');
      return 0;
    }
    if (sub === 'search') {
      var q = pos[0] || '', b2 = '';
      Object.keys(sys.pkgs).sort().forEach(function (k) {
        if (k.indexOf(q) >= 0 || sys.pkgs[k].desc.toLowerCase().indexOf(q.toLowerCase()) >= 0) b2 += k + '/jammy,jammy-updates ' + sys.pkgs[k].ver + ' amd64\n  ' + sys.pkgs[k].desc + '\n\n';
      });
      out(sh, io, b2 || 'No packages found.\n');
      return 0;
    }
    if (sub === 'update') {
      out(sh, io, 'Hit:1 http://archive.ubuntu.com/ubuntu jammy InRelease\nGet:2 http://archive.ubuntu.com/ubuntu jammy-updates InRelease [126 kB]\nGet:3 http://security.ubuntu.com/ubuntu jammy-security InRelease [126 kB]\nFetched 252 kB in 1s (198 kB/s)\nReading package lists... Done\nBuilding dependency tree... Done\nReading state information... Done\n');
      return 0;
    }
    if (sub === 'upgrade' || sub === 'dist-upgrade' || sub === 'full-upgrade' || sub === 'autoremove' || sub === 'check') {
      out(sh, io, 'Reading package lists... Done\nBuilding dependency tree... Done\nReading state information... Done\nCalculating upgrade... Done\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n');
      return 0;
    }
    if (sub === 'clean' || sub === 'autoclean') { out(sh, io, ''); return 0; }
    if (sub === 'install' || sub === 'remove' || sub === 'purge' || sub === 'reinstall') {
      if (!pos.length) { err(sh, io, 'E: Specify at least one package to ' + sub + '\n'); return 1; }
      var pk = pos[0], pkg = sys.pkgs[pk];
      if (!pkg) { err(sh, io, 'E: Unable to locate package ' + pk + '\n'); return 1; }
      var log = 'Reading package lists... Done\nBuilding dependency tree... Done\nReading state information... Done\n';
      if (sub === 'install' || sub === 'reinstall') {
        if (pkg.installed && sub === 'install') {
          out(sh, io, pk + ' is already the newest version (' + pkg.ver + ').\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n');
          return 0;
        }
        var missing = (pkg.deps || []).filter(function (d) { return sys.pkgs[d] && !sys.pkgs[d].installed; });
        if (missing.length) log += 'The following additional packages will be installed:\n' + missing.map(function (d) { return '  ' + d + '\n'; }).join('');
        log += 'The following NEW packages will be installed:\n  ' + (missing.length ? missing.join(' ') + ' ' : '') + pk + '\n';
        var totalSize = pkg.size + missing.reduce(function (a, d) { return a + sys.pkgs[d].size; }, 0);
        log += '0 upgraded, ' + (missing.length + 1) + ' newly installed, 0 to remove and 0 not upgraded.\n';
        log += 'Need to get ' + totalSize + ' kB of archives.\n';
        log += 'Get:1 http://archive.ubuntu.com/ubuntu jammy/main amd64 ' + pk + ' amd64 ' + pkg.ver + ' [' + pkg.size + ' kB]\n';
        log += 'Selecting previously unselected package ' + pk + '.\n';
        log += '(Reading database ... 246780 files and directories currently installed.)\n';
        log += 'Preparing to unpack .../' + pk + '_' + pkg.ver + '_amd64.deb ...\n';
        log += 'Unpacking ' + pk + ' (' + pkg.ver + ') ...\n';
        log += 'Setting up ' + pk + ' (' + pkg.ver + ') ...\n';
        log += 'Processing triggers for man-db (2.10.2-1) ...\n';
        pkg.installed = true;
        missing.forEach(function (d) { sys.pkgs[d].installed = true; });
        (pkg.files || []).forEach(function (f) {
          try { fsx.writeFile(sys, f, '#!/bin/sh\n# ' + pk + ' ' + pkg.ver + '\necho "' + pk + ' version ' + pkg.ver + '"\n', { mode: 0o755 }); } catch (e) { }
        });
      } else {
        if (!pkg.installed) {
          out(sh, io, 'Package \'' + pk + '\' is not installed, so not removed\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n');
          return 0;
        }
        log += 'The following packages will be REMOVED:\n  ' + pk + '*\n';
        log += '0 upgraded, 0 newly installed, 1 to remove and 0 not upgraded.\n';
        log += 'Removing ' + pk + ' (' + pkg.ver + ') ...\n';
        log += 'Processing triggers for man-db (2.10.2-1) ...\n';
        pkg.installed = false;
        (pkg.files || []).forEach(function (f) { try { fsx.unlink(sys, f); } catch (e) { } });
      }
      out(sh, io, log);
      void isGet;
      return 0;
    }
    if (sub === 'download') {
      if (!pos.length) { err(sh, io, 'E: Specify at least one package to download\n'); return 1; }
      var pk2 = pos[0], pg = sys.pkgs[pk2];
      if (!pg) { err(sh, io, 'E: Unable to locate package ' + pk2 + '\n'); return 1; }
      try { fsx.writeFile(sys, pk2 + '_' + pg.ver + '_amd64.deb', '!<arch>\ndebian-binary   0           0           0     4       4\n' + pk2 + ' ' + pg.ver + '\n'); } catch (e) { }
      out(sh, io, 'Get:1 http://archive.ubuntu.com/ubuntu jammy/main amd64 ' + pk2 + ' amd64 ' + pg.ver + ' [' + pg.size + ' kB]\nFetched ' + pg.size + ' kB in 0s (0 B/s)\n');
      return 0;
    }
    err(sh, io, 'E: Invalid operation ' + sub + '\n');
    return 1;
  }
  X.apt = function (args, io) {
    if (!args.length) { err(this, io, 'apt 2.4.11 (amd64)\nUsage: apt [options] command\n'); return 1; }
    var pa = L.parseArgs(args.slice(1), { short: 'yq', val: '' });
    return aptOp(this, args[0], pa.rest, io, false);
  };
  X['apt-get'] = function (args, io) {
    if (!args.length) { err(this, io, 'apt 2.4.11 (amd64)\nUsage: apt-get [options] command\n'); return 1; }
    var pa = L.parseArgs(args.slice(1), { short: 'yqf', val: '' });
    return aptOp(this, args[0], pa.rest, io, true);
  };
  X['apt-cache'] = function (args, io) {
    var sh = this, sys = sh.sys, sub = args[0], pos = args.slice(1);
    if (sub === 'search') {
      var q = pos[0] || '', buf = '';
      Object.keys(sys.pkgs).sort().forEach(function (k) {
        if (k.indexOf(q) >= 0 || sys.pkgs[k].desc.toLowerCase().indexOf(q.toLowerCase()) >= 0) buf += k + ' - ' + sys.pkgs[k].desc + '\n';
      });
      out(sh, io, buf || '\n');
      return 0;
    }
    if (sub === 'show' || sub === 'showpkg') {
      var p = sys.pkgs[pos[0]];
      if (!p) { err(sh, io, 'E: No packages found\n'); return 1; }
      out(sh, io, 'Package: ' + pos[0] + '\nVersion: ' + p.ver + '\nArchitecture: amd64\nInstalled-Size: ' + p.size + '\nDepends: ' + (p.deps || []).join(', ') + '\nDescription: ' + p.desc + '\n');
      return 0;
    }
    if (sub === 'policy') {
      var p2 = sys.pkgs[pos[0]];
      if (!p2) { err(sh, io, 'N: Unable to locate package ' + pos[0] + '\n'); return 1; }
      out(sh, io, pos[0] + ':\n  Installed: ' + (p2.installed ? p2.ver : '(none)') + '\n  Candidate: ' + p2.ver + '\n  Version table:\n     ' + p2.ver + ' 500\n        500 http://archive.ubuntu.com/ubuntu jammy/main amd64 Packages\n');
      return 0;
    }
    if (sub === 'depends') {
      var p3 = sys.pkgs[pos[0]];
      if (!p3) { err(sh, io, 'E: No packages found\n'); return 1; }
      out(sh, io, pos[0] + '\n' + (p3.deps || []).map(function (d) { return '  Depends: ' + d + '\n'; }).join(''));
      return 0;
    }
    err(sh, io, 'E: Invalid operation ' + sub + '\n');
    return 1;
  };
  X['add-apt-repository'] = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'yrms', val: '' }), o = pa.o;
    if (!pa.rest.length) { err(sh, io, 'Error: need a repository as argument\n'); return 1; }
    if (!needRoot(sh, io, 'add-apt-repository')) return 1;
    var repo = pa.rest[0];
    var file = '/etc/apt/sources.list.d/' + repo.replace(/[^a-zA-Z0-9]/g, '-') + '.list';
    if (o.r) {
      var k = sys.ppaSources.indexOf(repo);
      if (k < 0) { err(sh, io, 'Error: no such repository: ' + repo + '\n'); return 1; }
      sys.ppaSources.splice(k, 1);
      try { fsx.unlink(sys, file); } catch (e) { }
      out(sh, io, 'Repository: \'' + repo + '\' removed\n');
      return 0;
    }
    sys.ppaSources.push(repo);
    try { fsx.writeFile(sys, file, 'deb https://ppa.launchpadcontent.net/' + repo.replace(/^ppa:/, '') + '/ubuntu jammy main\n'); } catch (e) { }
    out(sh, io, 'Repository: \'' + repo + '\'\nDescription:\nArchive for PPA\nMore info: https://launchpad.net/' + repo.replace(/^ppa:/, '') + '\nAdding repository.\nAdding PPA to the list of sources...\n');
    return 0;
  };
  X.dpkg = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'lsiSPrc', val: '' }), o = pa.o;
    if (o.l) {
      var buf = 'Desired=Unknown/Install/Remove/Purge/Hold\n| Status=Not/Inst/Conf-files/Unpacked/halF-conf/Half-inst/trig-aWait/Trig-pend\n|/ Err?=(none)/Reinst-required (Status,Err: uppercase=bad)\n||/ Name           Version      Architecture Description\n+++-==============-============-============-=================================\n';
      Object.keys(sys.pkgs).sort().forEach(function (k) {
        var p = sys.pkgs[k];
        buf += (p.installed ? 'ii' : 'un') + '  ' + U.rpad(k, 14) + ' ' + U.rpad(p.ver, 12) + ' ' + U.rpad('amd64', 12) + ' ' + p.desc + '\n';
      });
      out(sh, io, buf);
      return 0;
    }
    if (o.s) {
      var p = sys.pkgs[pa.rest[0]];
      if (!p) { err(sh, io, 'dpkg: package ' + pa.rest[0] + ' is not installed\n'); return 1; }
      out(sh, io, 'Package: ' + pa.rest[0] + '\nStatus: ' + (p.installed ? 'install ok installed' : 'purge ok not-installed') + '\nPriority: optional\nSection: utils\nInstalled-Size: ' + p.size + '\nArchitecture: amd64\nVersion: ' + p.ver + '\nDepends: ' + (p.deps || []).join(', ') + '\nDescription: ' + p.desc + '\n');
      return 0;
    }
    if (o.S) {
      var hit = '';
      Object.keys(sys.pkgs).forEach(function (k) {
        if (!sys.pkgs[k].installed) return;
        (sys.pkgs[k].files || []).forEach(function (f) { if (f === pa.rest[0]) hit += pa.rest[0] + ': ' + k + '\n'; });
      });
      if (!hit) { err(sh, io, 'dpkg-query: no path found matching pattern ' + pa.rest[0] + '\n'); return 1; }
      out(sh, io, hit);
      return 0;
    }
    if (o.i) {
      if (!needRoot(sh, io, 'dpkg')) return 1;
      var f = pa.rest[0], name = fsx.baseName(f).split('_')[0], pkg = sys.pkgs[name];
      try { fsx.readFile(sys, f); } catch (e) { err(sh, io, 'dpkg: error processing archive ' + f + ' (--install): cannot access archive: No such file or directory\n'); return 1; }
      var missing = pkg ? (pkg.deps || []).filter(function (d) { return sys.pkgs[d] && !sys.pkgs[d].installed; }) : [];
      if (missing.length) {
        err(sh, io, 'dpkg: dependency problems prevent configuration of ' + name + ':\n ' + name + ' depends on ' + missing.join(', ') + '; however:\n  Package ' + missing[0] + ' is not installed.\n\ndpkg: error processing archive ' + f + ' (--install):\n dependency problems - leaving unconfigured\n');
        return 1;
      }
      if (!pkg) sys.pkgs[name] = pkg = { ver: '1.0', desc: 'local package', installed: false, size: 100, deps: [], files: ['/usr/bin/' + name] };
      pkg.installed = true;
      (pkg.files || []).forEach(function (x) { try { fsx.writeFile(sys, x, '#!/bin/sh\necho "' + name + '"\n', { mode: 0o755 }); } catch (e) { } });
      out(sh, io, 'Selecting previously unselected package ' + name + '.\n(Reading database ... 246780 files and directories currently installed.)\nPreparing to unpack ' + f + ' ...\nUnpacking ' + name + ' (' + pkg.ver + ') ...\nSetting up ' + name + ' (' + pkg.ver + ') ...\n');
      return 0;
    }
    if (o.r || o.P) {
      if (!needRoot(sh, io, 'dpkg')) return 1;
      var n2 = pa.rest[0];
      if (!sys.pkgs[n2] || !sys.pkgs[n2].installed) { err(sh, io, 'dpkg: warning: ignoring request to remove ' + n2 + ' which isn\'t installed\n'); return 1; }
      sys.pkgs[n2].installed = false;
      out(sh, io, '(Reading database ... 246780 files and directories currently installed.)\nRemoving ' + n2 + ' (' + sys.pkgs[n2].ver + ') ...\n');
      return 0;
    }
    if (o.c) {
      var n3 = pa.rest[0];
      if (!sys.pkgs[n3]) { err(sh, io, 'dpkg: package ' + n3 + ' is not installed\n'); return 1; }
      out(sh, io, 'Setting up ' + n3 + ' (' + sys.pkgs[n3].ver + ') ...\n');
      return 0;
    }
    err(sh, io, 'dpkg: need an action option\n');
    return 1;
  };

  /* ================= tar / gzip / zip ================= */
  X.tar = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'xctzvjfCp', val: 'fC' }), o = pa.o;
    var Cdir = o.C || null;
    var mode = '';
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a.charAt(0) === '-' && a.length > 1) mode += a.slice(1);
      else if (!mode && !/^-/.test(a) && a.length <= 6 && /^[xctzvjfC]+$/.test(a)) mode += a;
    }
    var file = o.f;
    var rest = pa.rest.filter(function (x) { return x !== file; });
    if (mode.indexOf('c') >= 0) {
      if (!file) { err(sh, io, 'tar: Refusing to write archive contents to terminal\n'); return 1; }
      if (!rest.length) { err(sh, io, 'tar: Cowardly refusing to create an empty archive\n'); return 1; }
      var entries = {}, status = 0;
      function addEntry(p, arc) {
        var r;
        try { r = fsx.stat(sys, p); } catch (e) { err(sh, io, 'tar: ' + p + ': Cannot stat: No such file or directory\n'); status = 1; return; }
        var n = r.node;
        if (n.t === 'd') {
          fsx.listDir(sys, n).forEach(function (nm) { addEntry((r.path === '/' ? '' : r.path) + '/' + nm, arc + '/' + nm); });
        } else entries[arc] = { t: n.t, m: n.m, u: n.u, g: n.g, c: n.c, mt: n.mt };
      }
      rest.forEach(function (f) { addEntry(f, fsx.baseName(f)); });
      try { fsx.writeFile(sys, file, '#TAR#' + JSON.stringify(entries), { mode: 0o644 }); }
      catch (e) { err(sh, io, 'tar: ' + file + ': Cannot open: ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
      if (mode.indexOf('v') >= 0) Object.keys(entries).sort().forEach(function (k) { out(sh, io, k + '\n'); });
      return status;
    }
    if (mode.indexOf('t') >= 0 || mode.indexOf('x') >= 0) {
      var data;
      if (file) { try { data = fsx.readFile(sys, file); } catch (e) { err(sh, io, 'tar: ' + file + ': Cannot open: ' + (L.ERR[e.code] || e.message) + '\n'); return 1; } }
      else data = (io && io.stdin) || '';
      if (data.indexOf('#TAR#') !== 0) { err(sh, io, 'tar: This does not look like a tar archive\ntar: Exiting with failure status due to previous errors\n'); return 2; }
      var obj;
      try { obj = JSON.parse(data.slice(5)); } catch (e2) { err(sh, io, 'tar: This does not look like a tar archive\n'); return 2; }
      var keys = Object.keys(obj).sort();
      if (mode.indexOf('t') >= 0) {
        var buf = '';
        keys.forEach(function (k) {
          var e = obj[k];
          buf += fsx.modeStr(e) + ' ' + U.rpad(A.uname(sys, e.u), 8) + ' ' + U.rpad(A.gname(sys, e.g), 8) + ' ' + U.lpad(U.blen(e.c || ''), 8) + ' ' + U.fmtLsTime(e.mt) + ' ' + k + '\n';
        });
        out(sh, io, buf);
        return 0;
      }
      var dest = Cdir || '.';
      try { fsx.mkdirp(sys, dest); } catch (e3) { }
      var st2 = 0;
      keys.forEach(function (k) {
        if (rest.length && rest.indexOf(k) < 0 && rest.indexOf(fsx.baseName(k)) < 0) return;
        var ent = obj[k], target = fsx.joinPath(dest, k);
        try {
          fsx.mkdirp(sys, fsx.dirName(target));
          if (ent.t === 'd') fsx.mkdirp(sys, target);
          else if (ent.t === 'l') fsx.symlink(sys, ent.c, target);
          else fsx.writeFile(sys, target, ent.c, { mode: ent.m });
        } catch (e4) { err(sh, io, 'tar: ' + k + ': Cannot open: ' + (L.ERR[e4.code] || e4.message) + '\n'); st2 = 1; }
        if (mode.indexOf('v') >= 0) out(sh, io, k + '\n');
      });
      return st2;
    }
    err(sh, io, 'tar: You must specify one of the \'-Acdtrux\' options\n');
    return 1;
  };
  X.gzip = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'dcfk', val: '' }), o = pa.o;
    var files = pa.rest.length ? pa.rest : ['-'];
    for (var i = 0; i < files.length; i++) {
      if (files[i] === '-') {
        var s = (io && io.stdin) || '';
        out(sh, io, o.d ? (s.indexOf('#GZ#') === 0 ? JSON.parse(s.slice(5)) : s) : '#GZ#' + JSON.stringify(s));
        continue;
      }
      try {
        var src = fsx.readFile(sys, files[i]);
        if (o.d) {
          var raw = src.indexOf('#GZ#') === 0 ? JSON.parse(src.slice(5)) : src;
          fsx.writeFile(sys, files[i].replace(/\.gz$/, ''), raw);
          fsx.unlink(sys, files[i]);
        } else {
          fsx.writeFile(sys, files[i] + '.gz', '#GZ#' + JSON.stringify(src));
          if (!o.c) fsx.unlink(sys, files[i]);
        }
      } catch (e) { err(sh, io, 'gzip: ' + files[i] + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    }
    return 0;
  };
  X.gunzip = function (args, io) { return X.gzip.call(this, ['-d'].concat(args), io); };
  X.zip = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'r', val: '' });
    if (pa.rest.length < 2) { err(sh, io, 'zip error: Nothing to do!\n'); return 1; }
    var archive = pa.rest[0], files = pa.rest.slice(1), entries = {};
    function add(p, arc) {
      var r;
      try { r = fsx.stat(sys, p); } catch (e) { return; }
      if (r.node.t === 'd') fsx.listDir(sys, r.node).forEach(function (n) { add((r.path === '/' ? '' : r.path) + '/' + n, arc + '/' + n); });
      else entries[arc] = { t: r.node.t, m: r.node.m, c: r.node.c, mt: r.node.mt };
    }
    files.forEach(function (f) { add(f, fsx.baseName(f)); });
    try { fsx.writeFile(sys, archive, '#ZIP#' + JSON.stringify(entries)); }
    catch (e) { err(sh, io, 'zip: ' + archive + ': ' + (L.ERR[e.code] || e.message) + '\n'); return 1; }
    out(sh, io, Object.keys(entries).map(function (k) { return '  adding: ' + k + '\n'; }).join(''));
    return 0;
  };
  X.unzip = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'l', val: 'd' });
    if (!pa.rest.length) { err(sh, io, 'UnZip 6.00 of 28 April 2007, by Info-ZIP.\n'); return 1; }
    var archive = pa.rest[0], data;
    try { data = fsx.readFile(sys, archive); } catch (e) { err(sh, io, 'unzip: cannot find or open ' + archive + '\n'); return 1; }
    if (data.indexOf('#ZIP#') !== 0) { err(sh, io, 'unzip: cannot find zipfile directory in ' + archive + '\n'); return 1; }
    var obj = JSON.parse(data.slice(5)), keys = Object.keys(obj).sort();
    if (pa.o.l) {
      var buf = 'Archive:  ' + archive + '\n  Length      Date    Time    Name\n---------  ---------- -----   ----\n';
      keys.forEach(function (k) { buf += U.lpad(U.blen(obj[k].c || ''), 9) + '  ' + U.fmtLsTime(obj[k].mt) + '   ' + k + '\n'; });
      buf += '---------                     -------\n' + U.lpad(keys.reduce(function (a, k) { return a + U.blen(obj[k].c || ''); }, 0), 9) + '                     ' + keys.length + ' files\n';
      out(sh, io, buf);
      return 0;
    }
    var dest = pa.o.d || '.';
    keys.forEach(function (k) {
      var t = fsx.joinPath(dest, k);
      try { fsx.mkdirp(sys, fsx.dirName(t)); fsx.writeFile(sys, t, obj[k].c, { mode: obj[k].m }); } catch (e) { }
    });
    out(sh, io, 'Archive:  ' + archive + '\n' + keys.map(function (k) { return '  inflating: ' + k + '\n'; }).join(''));
    return 0;
  };

  L.initPkgs = initPkgs;
})(Lab);


/* ============ 07-init.js ============ */
/* ===== 07-init.js · Ubuntu 22.04 文件系统树 + 系统引导 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, mk = L.mk, A = L.accounts;
  var T0 = new Date('2026-12-05T09:00:00+08:00').getTime();
  var BR = String.fromCharCode(36, 123);
  var PS1D = BR + "debian_chroot:+($debian_chroot)}";

  function buildFs(sys) {
    var root = mk('d', '', { m: 0o755, u: 0, g: 0, now: T0 });
    root.ino = 1;
    sys.root = root;
    sys.seq = { ino: 2 };
    sys.mounts = [];
    sys.umask = 0o022;
    sys.hostname = 'ubuntu';
    sys.bootTime = T0 - 3600 * 1000;
    sys.now = function () { return sys.clock; };
    sys.clock = T0;
    sys.pid = 320;
    sys.ppid = 320;
    sys.argv0 = 'bash';
    sys.lastBgPid = 0;
    sys.history = [];
    sys.gids = [0];
    sys.uid = 0;
    sys.user = 'root';

    function D(p, mode, u, g) {
      var n = mk('d', fsx.baseName(p), { m: mode === undefined ? 0o755 : mode, u: u || 0, g: g || 0, now: T0 });
      n.ino = sys.seq.ino++;
      var rp = fsx.resolveParent(sys, p);
      rp.dir.c[rp.name] = n;
      return n;
    }
    function F(p, content, mode, u, g) {
      var dp = fsx.dirName(p);
      if (dp !== '/' && !fsx.exists(sys, dp)) fsx.mkdirp(sys, dp);
      var n = mk('f', fsx.baseName(p), { m: mode === undefined ? 0o644 : mode, u: u || 0, g: g || 0, c: content, now: T0 });
      n.ino = sys.seq.ino++;
      var rp = fsx.resolveParent(sys, p);
      rp.dir.c[rp.name] = n;
      return n;
    }
    function Lk(p, target, u, g) {
      var dp = fsx.dirName(p);
      if (dp !== '/' && !fsx.exists(sys, dp)) fsx.mkdirp(sys, dp);
      var n = mk('l', fsx.baseName(p), { m: 0o777, u: u || 0, g: g || 0, c: target, now: T0 });
      n.ino = sys.seq.ino++;
      var rp = fsx.resolveParent(sys, p);
      rp.dir.c[rp.name] = n;
      return n;
    }

    ['/bin','/boot','/dev','/etc','/home','/lib','/lib64','/media','/mnt','/opt','/proc','/root','/run','/sbin','/srv','/sys','/tmp','/usr','/var'].forEach(function (p) {
      D(p, p === '/tmp' ? 0o1777 : (p === '/root' ? 0o700 : 0o755));
    });
    [
      '/boot/grub',
      '/etc/apt',
      '/etc/apt/sources.list.d',
      '/etc/apt/trusted.gpg.d',
      '/etc/apt/apt.conf.d',
      '/etc/cron.d',
      '/etc/cron.daily',
      '/etc/init.d',
      '/etc/network',
      '/etc/skel',
      '/etc/ssh',
      '/etc/systemd',
      '/etc/systemd/system',
      '/etc/default',
      '/etc/pam.d',
      '/etc/ld.so.conf.d',
      '/etc/alternatives',
      '/etc/logrotate.d',
      '/etc/rsyslog.d',
      '/etc/security',
      '/etc/udev',
      '/etc/xdg',
      '/etc/opt',
      '/etc/update-motd.d',
      '/etc/bash_completion.d',
      '/etc/dpkg',
      '/etc/dpkg/dpkg.cfg.d',
      '/lib/systemd',
      '/lib/systemd/system',
      '/lib/modules',
      '/lib/modules/5.15.0-91-generic',
      '/lib/modules/5.15.0-91-generic/kernel',
      '/lib/x86_64-linux-gnu',
      '/lib/firmware',
      '/media/cdrom',
      '/mnt/disk1',
      '/opt/google',
      '/run/log',
      '/run/systemd',
      '/run/user',
      '/usr/bin',
      '/usr/sbin',
      '/usr/lib',
      '/usr/lib/gcc',
      '/usr/lib/gcc/x86_64-linux-gnu',
      '/usr/lib/gcc/x86_64-linux-gnu/11',
      '/usr/lib/gcc/x86_64-linux-gnu/11/include',
      '/usr/include',
      '/usr/include/x86_64-linux-gnu',
      '/usr/share',
      '/usr/share/doc',
      '/usr/share/man',
      '/usr/share/man/man1',
      '/usr/share/dict',
      '/usr/share/common-licenses',
      '/usr/local',
      '/usr/local/bin',
      '/usr/local/sbin',
      '/usr/local/lib',
      '/usr/local/include',
      '/usr/local/share',
      '/usr/local/src',
      '/var/cache',
      '/var/cache/apt',
      '/var/cache/apt/archives',
      '/var/cache/apt/archives/partial',
      '/var/lib',
      '/var/lib/apt',
      '/var/lib/apt/lists',
      '/var/lib/apt/lists/partial',
      '/var/lib/dpkg',
      '/var/lib/dpkg/info',
      '/var/lib/dpkg/updates',
      '/var/lib/systemd',
      '/var/log',
      '/var/log/apt',
      '/var/log/nginx',
      '/var/log/journal',
      '/var/mail',
      '/var/spool',
      '/var/spool/cron',
      '/var/spool/mail',
      '/var/www',
      '/var/www/html',
      '/var/opt',
      '/var/snap',
      '/snap',
      '/snap/core22',
      '/snap/core22/1122',
      '/snap/gnome-3-38-2004',
      '/snap/gnome-3-38-2004/143',
      '/snap/snapd',
      '/snap/snapd/21759',
      '/dev/pts',
      '/dev/fd'
    ].forEach(function (p) { D(p, 0o755); });
    D('/home/ubuntu', 0o750, 1000, 1000);
    D('/boot/efi', 0o700);
    D('/etc/sudoers.d', 0o750);
    D('/run/lock', 0o1777);
    D('/run/user/1000', 0o700, 1000, 1000);
    D('/var/spool/cron/crontabs', 0o1730);
    D('/var/tmp', 0o1777);
    D('/var/backups', 0o700);
    D('/dev/shm', 0o1777);
    [
      '/home/ubuntu/Desktop',
      '/home/ubuntu/Documents',
      '/home/ubuntu/Documents/abc',
      '/home/ubuntu/Downloads',
      '/home/ubuntu/Music',
      '/home/ubuntu/Pictures',
      '/home/ubuntu/Public',
      '/home/ubuntu/Templates',
      '/home/ubuntu/Videos',
      '/home/ubuntu/work'
    ].forEach(function (p) { D(p, 0o755, 1000, 1000); });
    [
      '/home/ubuntu/.cache',
      '/home/ubuntu/.config',
      '/home/ubuntu/.local',
      '/home/ubuntu/.ssh',
      '/home/ubuntu/.local/share'
    ].forEach(function (p) { D(p, 0o700, 1000, 1000); });

    /* DYN_MARKER */

    F('/etc/hostname', 'ubuntu\n');
    F('/etc/hosts', '127.0.0.1	localhost\n127.0.1.1	ubuntu\n\n::1		localhost ip6-localhost ip6-loopback\nff02::1		ip6-allnodes\nff02::2		ip6-allrouters\n');
    F('/etc/resolv.conf', 'nameserver 127.0.0.53\noptions edns0 trust-ad\nsearch localdomain\n');
    F('/etc/os-release', 'PRETTY_NAME="Ubuntu 22.04.3 LTS"\nNAME="Ubuntu"\nVERSION_ID="22.04"\nVERSION="22.04.3 LTS (Jammy Jellyfish)"\nVERSION_CODENAME=jammy\nID=ubuntu\nID_LIKE=debian\nHOME_URL="https://www.ubuntu.com/"\nSUPPORT_URL="https://help.ubuntu.com/"\nBUG_REPORT_URL="https://bugs.launchpad.net/ubuntu/"\nUBUNTU_CODENAME=jammy\n');
    F('/etc/lsb-release', 'DISTRIB_ID=Ubuntu\nDISTRIB_RELEASE=22.04\nDISTRIB_CODENAME=jammy\nDISTRIB_DESCRIPTION="Ubuntu 22.04.3 LTS"\n');
    F('/etc/issue', 'Ubuntu 22.04.3 LTS \\n \\l\n\n');
    F('/etc/debian_version', '12.2\n');
    F('/etc/environment', 'PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin"\n');
    F('/etc/profile', '# /etc/profile: system-wide .profile file for the Bourne shell (sh(1))\n# and Bourne compatible shells (bash(1), ksh(1), ash(1), ...).\n\nif [ "${PS1-}" ]; then\n  if [ "${BASH-}" ] && [ "$BASH" != "/bin/sh" ]; then\n    if [ -f /etc/bash.bashrc ]; then\n      . /etc/bash.bashrc\n    fi\n  fi\nfi\n');
    F('/etc/bash.bashrc', '# System-wide .bashrc file for interactive bash(1) shells.\n\n[ -z "$PS1" ] && return\n\nshopt -s checkwinsize\n\nif [ -z "${debian_chroot:-}" ] && [ -r /etc/debian_chroot ]; then\n    debian_chroot=$(cat /etc/debian_chroot)\nfi\n\nPS1=\'${debian_chroot:+($debian_chroot)}\\u@\\h:\\w\\$ \'\n');
    F('/etc/shells', '/bin/sh\n/bin/bash\n/usr/bin/bash\n/bin/rbash\n/usr/bin/rbash\n/bin/dash\n/usr/bin/dash\n');
    F('/etc/fstab', '# /etc/fstab: static file system information.\n#\n# Use \'blkid\' to print the universally unique identifier for a device.\n#\n# <file system>                           <mount point>  <type>  <options>         <dump> <pass>\nUUID=6f3a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8 /              ext4    errors=remount-ro 0       1\nUUID=A1B2-C3D4                             /boot/efi      vfat    umask=0077        0       1\n/swapfile                                  none           swap    sw                0       0\n');
    F('/etc/mtab', '');
    F('/etc/passwd', '');
    F('/etc/shadow', '', 0o640);
    F('/etc/group', '');
    F('/etc/gshadow', '', 0o640);
    F('/etc/sudoers', 'Defaults	env_reset\nDefaults	mail_badpass\nDefaults	secure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"\nDefaults	use_pty\n\n# User privilege specification\nroot	ALL=(ALL:ALL) ALL\n\n# Members of the admin group may gain root privileges\n%admin ALL=(ALL) ALL\n\n# Allow members of group sudo to execute any command as any user\n%sudo	ALL=(ALL:ALL) ALL\n\n@includedir /etc/sudoers.d\n', 0o440);
    F('/etc/sudoers.d/README', '# As of Debian version 1.7.2p1-1, the default /etc/sudoers file\n# includes the directive:\n#\n# @includedir /etc/sudoers.d\n', 0o440);
    F('/etc/skel/.bashrc', '# ~/.bashrc: executed by bash(1) for non-login shells.\n\ncase $- in\n    *i*) ;;\n      *) return;;\nesac\n\nHISTCONTROL=ignoreboth\nHISTSIZE=1000\nHISTFILESIZE=2000\n\nshopt -s checkwinsize\n\nPS1=\'${debian_chroot:+($debian_chroot)}\\u@\\h:\\w\\$ \'\n\nalias ll=\'ls -alF\'\nalias la=\'ls -A\'\nalias l=\'ls -CF\'\n');
    F('/etc/skel/.profile', '# ~/.profile: executed by the command interpreter for login shells.\n\nif [ -n "$BASH_VERSION" ]; then\n    if [ -f "$HOME/.bashrc" ]; then\n	. "$HOME/.bashrc"\n    fi\nfi\n\nif [ -d "$HOME/bin" ] ; then\n    PATH="$HOME/bin:$PATH"\nfi\n');
    F('/etc/skel/.bash_logout', '# ~/.bash_logout: executed by bash(1) when login shell exits.\n\nif [ "$SHLVL" = 1 ]; then\n    [ -x /usr/bin/clear_console ] && /usr/bin/clear_console -q\nfi\n');
    F('/etc/crontab', '# /etc/crontab: system-wide crontab\n#\n# m h dom mon dow user  command\n17 *	* * *	root    cd / && run-parts --report /etc/cron.hourly\n25 6	* * *	root	test -x /usr/sbin/anacron || ( cd / && run-parts --report /etc/cron.daily )\n47 6	* * 7	root	test -x /usr/sbin/anacron || ( cd / && run-parts --report /etc/cron.weekly )\n52 6	1 * *	root	test -x /usr/sbin/anacron || ( cd / && run-parts --report /etc/cron.monthly )\n');
    F('/etc/cron.d/README', 'System-wide cron jobs.\n');
    F('/etc/apt/sources.list', 'deb http://archive.ubuntu.com/ubuntu jammy main restricted universe multiverse\ndeb http://archive.ubuntu.com/ubuntu jammy-updates main restricted universe multiverse\ndeb http://security.ubuntu.com/ubuntu jammy-security main restricted universe multiverse\n');
    F('/etc/apt/apt.conf.d/01autoremove', 'APT\n{\n  NeverAutoRemove\n  {\n    "^firmware-linux.*";\n  };\n};\n');
    F('/etc/default/grub', '# If you change this file, run \'update-grub\' afterwards to update\n# /boot/grub/grub.cfg.\nGRUB_DEFAULT=0\nGRUB_TIMEOUT_STYLE=hidden\nGRUB_TIMEOUT=0\nGRUB_DISTRIBUTOR=`lsb_release -i -s 2> /dev/null || echo Debian`\nGRUB_CMDLINE_LINUX_DEFAULT="quiet splash"\nGRUB_CMDLINE_LINUX=""\n');
    F('/etc/default/locale', 'LANG=en_US.UTF-8\n');
    F('/etc/default/keyboard', 'XKBMODEL="pc105"\nXKBLAYOUT="us"\nXKBVARIANT=""\nXKBOPTIONS=""\n');
    F('/etc/timezone', 'Asia/Shanghai\n');
    F('/etc/localtime', 'TZif2\n');
    F('/etc/services', 'tcpmux		1/tcp\nftp		21/tcp\nssh		22/tcp\ntelnet		23/tcp\nsmtp		25/tcp\nhttp		80/tcp\nhttps		443/tcp\n');
    F('/etc/protocols', 'ip	0	IP\nicmp	1	ICMP\ntcp	6	TCP\nudp	17	UDP\n');
    F('/etc/ld.so.conf', 'include /etc/ld.so.conf.d/*.conf\n');
    F('/etc/ld.so.cache', '');
    F('/etc/nsswitch.conf', 'passwd:         files systemd\ngroup:          files systemd\nshadow:         files\nhosts:          files dns\n');
    F('/etc/security/limits.conf', '# /etc/security/limits.conf\n#\n#Each line describes a limit for a user in the form:\n#<domain>        <type>  <item>  <value>\n\n*               soft    core            0\n*               hard    nofile          1024\nroot            hard    nofile          1048576\n');
    F('/etc/sysctl.conf', '# /etc/sysctl.conf - Configuration file for setting system variables\nnet.ipv4.ip_forward=1\nvm.swappiness=10\nkernel.pid_max=4194304\n');
    F('/etc/systemd/system.conf', '# This file is part of systemd.\n[Manager]\n#LogLevel=info\n#DefaultTimeoutStartSec=90s\n');
    F('/etc/systemd/journald.conf', '[Journal]\n#Storage=auto\n#Compress=yes\n');
    F('/etc/systemd/logind.conf', '[Login]\n#NAutoVTs=6\n#ReserveVT=6\n');
    F('/etc/ssh/sshd_config', 'Include /etc/ssh/sshd_config.d/*.conf\n\nPort 22\nListenAddress 0.0.0.0\n\nPermitRootLogin prohibit-password\n\nPubkeyAuthentication yes\n\nPasswordAuthentication yes\n\nUsePAM yes\nX11Forwarding yes\nPrintMotd no\nAcceptEnv LANG LC_*\nSubsystem	sftp	/usr/lib/openssh/sftp-server\n');
    F('/etc/network/interfaces', '# interfaces(5) file used by ifup(8) and ifdown(8)\nauto lo\niface lo inet loopback\n');
    F('/etc/init.d/README', 'Use \'systemctl\' to manage services.\n');
    F('/etc/alternatives/README', 'This directory contains links to the alternatives.\n');
    F('/etc/logrotate.conf', '# see "man logrotate" for details\nweekly\nrotate 4\ncreate\ninclude /etc/logrotate.d\n');
    F('/etc/dpkg/dpkg.cfg', 'force-confdef\nforce-confold\n');
    F('/etc/motd', 'Welcome to Ubuntu 22.04.3 LTS (GNU/Linux 5.15.0-91-generic x86_64)\n\n * Documentation:  https://help.ubuntu.com\n * Management:     https://landscape.canonical.com\n * Support:        https://ubuntu.com/advantage\n\n  System load:  0.08              Processes:             362\n  Usage of /:   30.5% of 19.52GB  Users logged in:       1\n  Memory usage: 39%               IPv4 address for ens3: 192.168.1.10\n  Swap usage:   0%\n\n0 updates can be applied immediately.\n\nLast login: Fri Dec  5 08:30:00 2026 from 192.168.1.10\n');
    F('/etc/pam.d/common-auth', 'auth	[success=1 default=ignore]	pam_unix.so nullok\nauth	requisite			pam_deny.so\n');
    F('/etc/update-motd.d/00-header', '#!/bin/sh\n[ -r /etc/lsb-release ] && . /etc/lsb-release\nif [ -z "$DISTRIB_DESCRIPTION" ]; then\n	echo "Welcome to $(lsb_release -d | cut -f2-)"\nelse\n	echo "Welcome to $DISTRIB_DESCRIPTION"\nfi\n', 0o755);
    F('/boot/vmlinuz-5.15.0-91-generic', 'Linux kernel binary image\n');
    F('/boot/initrd.img-5.15.0-91-generic', 'Initial RAM disk\n');
    F('/boot/System.map-5.15.0-91-generic', '0000000000000000 A _text\n');
    F('/boot/config-5.15.0-91-generic', 'CONFIG_LINUX=y\nCONFIG_EXT4_FS=y\nCONFIG_SYSTEMD=y\n');
    F('/boot/grub/grub.cfg', '#\n# DO NOT EDIT THIS FILE\n#\n# It is automatically generated by grub-mkconfig.\n#\n\nset default="0"\nset timeout=0\n\nmenuentry \'Ubuntu\' {\n	insmod gzio\n	insmod part_gpt\n	insmod ext2\n	search --no-floppy --fs-uuid --set=root 6f3a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8\n	linux	/vmlinuz-5.15.0-91-generic root=UUID=6f3a1b2c-4d5e-6f70-8192-a3b4c5d6e7f8 ro quiet splash\n	initrd	/initrd.img-5.15.0-91-generic\n}\n');
    F('/lib/systemd/systemd', '#!/bin/sh\n# systemd (PID 1)\necho "systemd 249 (249.11-0ubuntu3.11)"\n', 0o755);
    F('/sbin/init', '#!/bin/sh\nexec /lib/systemd/systemd\n', 0o755);
    F('/lib/systemd/system/multi-user.target', '[Unit]\nDescription=Multi-User System\nDocumentation=man:systemd.special(7)\nRequires=basic.target\nConflicts=rescue.service rescue.target\nAfter=basic.target rescue.service rescue.target\nAllowIsolate=yes\n');
    F('/lib/systemd/system/graphical.target', '[Unit]\nDescription=Graphical Interface\nDocumentation=man:systemd.special(7)\nRequires=multi-user.target\nAfter=multi-user.target\nAllowIsolate=yes\n');
    F('/lib/systemd/system/default.target', '[Unit]\nDescription=default.target\n');
    F('/lib/systemd/system/basic.target', '[Unit]\nDescription=Basic System\nDocumentation=man:systemd.special(7)\nAfter=sysinit.target\nWants=sockets.target timers.target paths.target slices.target\n');
    F('/lib/systemd/system/sysinit.target', '[Unit]\nDescription=System Initialization\nDocumentation=man:systemd.special(7)\nWants=local-fs.target swap.target\nAfter=local-fs.target swap.target\n');
    F('/lib/systemd/system/ssh.service', '[Unit]\nDescription=OpenBSD Secure Shell server\nAfter=network.target auditd.service\n\n[Service]\nType=notify\nExecStart=/usr/sbin/sshd -D\nExecReload=/bin/kill -HUP $MAINPID\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\nAlias=sshd.service\n');
    F('/lib/systemd/system/sshd.service', '[Unit]\nDescription=OpenBSD Secure Shell server\n\n[Service]\nExecStart=/usr/sbin/sshd -D\n\n[Install]\nWantedBy=multi-user.target\n');
    F('/lib/systemd/system/cron.service', '[Unit]\nDescription=Regular background program processing daemon\nAfter=remote-fs.target nss-user-lookup.target\n\n[Service]\nExecStart=/usr/sbin/cron -f -P\nExecReload=/bin/kill -HUP $MAINPID\nRestart=on-failure\n\n[Install]\nWantedBy=multi-user.target\n');
    F('/lib/systemd/system/nginx.service', '[Unit]\nDescription=A high performance web server and a reverse proxy server\nAfter=network.target nss-lookup.target\n\n[Service]\nType=forking\nPIDFile=/run/nginx.pid\nExecStartPre=/usr/sbin/nginx -t\nExecStart=/usr/sbin/nginx\nExecReload=/usr/sbin/nginx -s reload\n\n[Install]\nWantedBy=multi-user.target\n');
    F('/lib/systemd/system/apt-daily.timer', '[Unit]\nDescription=Daily apt download activities\n\n[Timer]\nOnCalendar=*-*-* 6,18:00\nRandomizedDelaySec=12h\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n');
    F('/lib/systemd/system/apt-daily.service', '[Unit]\nDescription=Daily apt download activities\n\n[Service]\nType=oneshot\nExecStart=/usr/lib/apt/apt.systemd.daily update\n');
    F('/usr/share/dict/words', 'apple\nbanana\ncherry\ndate\nelder\nfig\ngrape\n');
    F('/usr/share/doc/bash/copyright', 'This package was debianized by Matthias Klose.\n');
    F('/usr/share/doc/base-files/README', 'This package contains the basic filesystem hierarchy.\n');
    F('/usr/share/man/man1/ls.1.gz', 'ls - list directory contents\n');
    F('/usr/share/common-licenses/GPL-3', 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n');
    F('/usr/lib/gcc/x86_64-linux-gnu/11/include/stdio.h', '#ifndef _STDIO_H\n#define _STDIO_H\nint printf(const char *, ...);\n#endif\n');
    F('/usr/include/stdio.h', '#ifndef _STDIO_H\n#define _STDIO_H\nint printf(const char *, ...);\n#endif\n');
    F('/var/log/syslog', 'Dec  5 09:00:01 ubuntu systemd[1]: Started Regular background program processing daemon.\nDec  5 09:00:02 ubuntu cron[104]: (CRON) INFO (Running @reboot jobs)\nDec  5 09:00:03 ubuntu kernel: [    0.000000] Linux version 5.15.0-91-generic\n');
    F('/var/log/auth.log', 'Dec  5 09:00:00 ubuntu sshd[301]: Server listening on 0.0.0.0 port 22.\nDec  5 09:12:34 ubuntu sshd[318]: Accepted password for ubuntu from 192.168.1.10 port 51234 ssh2\n');
    F('/var/log/kern.log', 'Dec  5 09:00:00 ubuntu kernel: [    0.000000] Booting paravirtualized kernel on KVM\n');
    F('/var/log/dpkg.log', '2026-12-05 09:00:00 startup packages configure\n');
    F('/var/log/apt/history.log', 'Start-Date: 2026-12-05  09:00:00\nCommandline: apt-get install vim\nEnd-Date: 2026-12-05  09:00:05\n');
    F('/var/log/lastlog', '');
    F('/var/log/wtmp', '');
    F('/var/log/btmp', '');
    F('/var/lib/dpkg/status', 'Package: bash\nStatus: install ok installed\nVersion: 5.1-6ubuntu1\nArchitecture: amd64\n');
    F('/var/lib/dpkg/available', 'Package: bash\nVersion: 5.1-6ubuntu1\n');
    F('/var/lib/dpkg/info/bash.list', '/bin/bash\n/usr/share/man/man1/bash.1.gz\n');
    F('/var/lib/dpkg/info/bash.md5sums', 'd41d8cd98f00b204e9800998ecf8427e  bin/bash\n');
    F('/var/lib/apt/lists/archive.ubuntu.com_ubuntu_dists_jammy_main_binary-amd64_Packages', 'Package: bash\nVersion: 5.1-6ubuntu1\n');
    F('/var/cache/apt/archives/lock', '');
    F('/var/cache/apt/archives/partial/lock', '');
    F('/var/mail/ubuntu', '');
    F('/var/spool/cron/crontabs/ubuntu', '', 0o600, 1000, 104);
    F('/var/www/html/index.html', '<html><head><title>Welcome to nginx!</title></head><body><h1>Welcome to nginx!</h1></body></html>\n');
    F('/var/backups/passwd.bak', '');
    F('/var/backups/group.bak', '');
    F('/var/backups/shadow.bak', '', 0o640);
    F('/swapfile', 'swap\n', 0o600);
    F('/var/tmp/README', 'Temporary files.\n');
    F('/home/ubuntu/.bashrc', '# ~/.bashrc: executed by bash(1) for non-login shells.\n\ncase $- in\n    *i*) ;;\n      *) return;;\nesac\n\nHISTCONTROL=ignoreboth\nHISTSIZE=1000\nHISTFILESIZE=2000\n\nshopt -s checkwinsize\n\nPS1=\'${debian_chroot:+($debian_chroot)}\\u@\\h:\\w\\$ \'\n\nalias ll=\'ls -alF\'\nalias la=\'ls -A\'\nalias l=\'ls -CF\'\n', 0o644, 1000, 1000);
    F('/home/ubuntu/.profile', '# ~/.profile: executed by the command interpreter for login shells.\n\nif [ -n "$BASH_VERSION" ]; then\n    if [ -f "$HOME/.bashrc" ]; then\n	. "$HOME/.bashrc"\n    fi\nfi\n\nif [ -d "$HOME/bin" ] ; then\n    PATH="$HOME/bin:$PATH"\nfi\n', 0o644, 1000, 1000);
    F('/home/ubuntu/.bash_logout', '# ~/.bash_logout\n', 0o644, 1000, 1000);
    F('/home/ubuntu/.bash_history', 'ls -la\ncd /etc\ncat /etc/passwd\n', 0o600, 1000, 1000);
    F('/home/ubuntu/.ssh/authorized_keys', '', 0o600, 1000, 1000);
    F('/home/ubuntu/.ssh/known_hosts', '', 0o644, 1000, 1000);
    F('/home/ubuntu/.cache/motd.legal-displayed', '');
    F('/home/ubuntu/.local/share/nano', '');
    F('/home/ubuntu/.config/user-dirs.dirs', 'XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOCUMENTS_DIR="$HOME/Documents"\nXDG_DOWNLOAD_DIR="$HOME/Downloads"\n');
    F('/home/ubuntu/Desktop/README.txt', 'Ubuntu 22.04 LTS desktop.\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/notes.txt', 'Linux 期末复习笔记\n\n第 2 章  用户与组管理\n第 3 章  文件与目录管理\n第 4 章  磁盘存储管理\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/test.c', '#include <stdio.h>\n\nint main(void)\n{\n    printf("Hello, Ubuntu 22.04!\\n");\n    return 0;\n}\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/add.c', 'int add(int a, int b)\n{\n    return a + b;\n}\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/add.h', '#ifndef ADD_H\n#define ADD_H\nint add(int a, int b);\n#endif\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/hello.py', 'print("Hello, Ubuntu 22.04!")\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/abc/a.h', '#ifndef A_H\n#define A_H\nint calc_a(int x);\n#endif\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/abc/b.h', '#ifndef B_H\n#define B_H\nint calc_b(int x);\nint calc_c(int x);\n#endif\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/abc/a.c', '#include <stdio.h>\n#include "a.h"\nint calc_a(int x)\n{\n    return x + 10;\n}\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/abc/b.c', '#include "a.h"\n#include "b.h"\nint calc_b(int x)\n{\n    return calc_a(x) * 2;\n}\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/abc/c.c', '#include <stdio.h>\n#include "b.h"\nint calc_c(int x)\n{\n    return calc_b(x) + 1;\n}\nint main(void)\n{\n    printf("ABC result = %d\\n", calc_c(5));\n    return 0;\n}\n', 0o644, 1000, 1000);
    F('/home/ubuntu/Documents/greet.sh', '#!/bin/bash\necho "Hello from bash!"\n', 0o755, 1000, 1000);
    F('/home/ubuntu/Downloads/.keep', '');
    F('/home/ubuntu/work/README.md', '# 练习目录\n\n这里可以放脚本、源码和 Makefile。\n', 0o644, 1000, 1000);
    F('/home/ubuntu/work/data.txt', 'apple 3\nbanana 5\ncherry 2\ndate 8\nelder 1\n', 0o644, 1000, 1000);
    F('/root/.bashrc', '# ~/.bashrc: executed by bash(1) for non-login shells.\n\nPS1=\'\\u@\\h:\\w\\# \'\nalias ll=\'ls -alF\'\n', 0o644);
    F('/root/.profile', '# ~/.profile\n', 0o644);
    F('/root/.bash_history', '', 0o600);
    F('/tmp/.X11-unix', '', 0o1777);
    F('/srv/README', 'Service data.\n');
    F('/opt/google/chrome', '');
    F('/media/cdrom/README', 'Ubuntu 22.04.3 LTS amd64\n');
    F('/mnt/disk1/README', 'Mount point for /dev/sdb1.\n');
    F('/snap/core22/1122/meta', 'snap\n');
    F('/snap/snapd/21759/meta', 'snap\n');
    F('/lib/x86_64-linux-gnu/libc.so.6', 'ELF\n', 0o755);
    F('/lib/x86_64-linux-gnu/libm.so.6', 'ELF\n', 0o755);
    F('/lib64/ld-linux-x86-64.so.2', 'ELF\n', 0o755);

    /* ---- /usr/bin 占位 ---- */
    var BIN = ['bash','sh','dash','cat','ls','cp','mv','rm','mkdir','rmdir','touch','ln','chmod','chown','chgrp','pwd','echo','printf','head','tail','wc','sort','uniq','cut','tr','grep','egrep','fgrep','sed','awk','find','xargs','tee','diff','comm','split','truncate','dd','tar','gzip','gunzip','zip','unzip','md5sum','sha256sum','basename','dirname','readlink','realpath','stat','file','du','df','tree','ps','top','pstree','kill','killall','pgrep','pidof','nice','renice','nohup','whoami','id','groups','who','w','users','tty','su','sudo','passwd','useradd','usermod','userdel','groupadd','groupmod','groupdel','gpasswd','newgrp','uname','hostname','uptime','free','lscpu','date','sleep','lsblk','blkid','fdisk','parted','mkfs','mkswap','swapon','swapoff','fsck','mount','umount','apt','apt-get','apt-cache','add-apt-repository','dpkg','gcc','g++','make','gdb','python3','vim','nano','clear','history','env','export','alias','which','whereis','man','help','type','systemctl','journalctl','cron','crontab','at','service'];
    BIN.forEach(function (b) { F('/usr/bin/' + b, '#!/bin/sh\n# ' + b + '\n', 0o755); });
    ['ls','cat','cp','mv','rm','mkdir','rmdir','touch','ln','chmod','chown','chgrp','pwd','echo','sh','dash','bash','df','mount','umount','dd','tar','gzip','gunzip','sync','sleep','uname','hostname','login','kill','date','readlink'].forEach(function (b) { Lk('/bin/' + b, '/usr/bin/' + b); });
    ['fdisk','mkfs','fsck','swapon','swapoff','useradd','usermod','userdel','groupadd','groupmod','groupdel','gpasswd','reboot','shutdown','halt','poweroff','ifconfig','route','iptables','add-apt-repository','agetty','sysctl','ldconfig','update-grub','parted'].forEach(function (b) {
      F('/usr/sbin/' + b, '#!/bin/sh\n# ' + b + '\n', 0o755);
      Lk('/sbin/' + b, '/usr/sbin/' + b);
    });
    Lk('/usr/bin/python', 'python3');
    Lk('/usr/bin/vi', 'vim');

    /* /sys 与 /dev 的静态子目录（必须在标记 dyn 之前建好） */
    ['/sys/block','/sys/class','/sys/devices','/sys/fs','/sys/kernel','/sys/fs/cgroup','/dev/pts','/dev/shm','/dev/fd'].forEach(function (p) {
      var dp = fsx.dirName(p);
      if (dp !== '/' && !fsx.exists(sys, dp)) fsx.mkdirp(sys, dp);
      if (!fsx.exists(sys, p)) D(p, p === '/dev/shm' ? 0o1777 : (p === '/dev/pts' || p === '/dev/fd' ? 0o755 : 0o555));
    });
    return root;
  }

  function boot() {
    var sys = { seq: { ino: 2 } };
    buildFs(sys);
    A.init(sys);
    L.procs.init(sys);
    L.mounts.init(sys);
    L.disks.init(sys);
    L.cron.init(sys);
    if (L.initPkgs) L.initPkgs(sys);
    L.regDyn();
    /* 最后才把 /proc /sys /dev 标记为动态目录 */
    ['/proc','/sys','/dev'].forEach(function (p) {
      var n = fsx.resolve(sys, p).node;
      n.dyn = p.slice(1); n.m = 0o555;
    });
    fsx.resolve(sys, '/sys/block').node.dyn = 'sysblock';
    fsx.resolve(sys, '/sys/class').node.dyn = 'sysclass';
    fsx.resolve(sys, '/sys/fs').node.dyn = 'sysfs';
    ['/sys/devices','/sys/kernel','/sys/fs/cgroup'].forEach(function (p) { fsx.resolve(sys, p).node.dyn = 'sysplain'; });
    fsx.resolve(sys, '/dev/fd').node.dyn = 'devfd';
    fsx.resolve(sys, '/dev/pts').node.dyn = 'devpts';
    fsx.resolve(sys, '/dev/shm').node.dyn = 'devshm';
    var psn = mk('d', 'self', { m: 0o555, u: 0, g: 0, now: T0 });
    psn.ino = sys.seq.ino++; psn.dyn = 'procpid'; psn.pid = 320;
    fsx.resolve(sys, '/proc').node.c['self'] = psn;
    A.sync(sys);
    try {
      var s = '';
      sys.mounts.forEach(function (m) { s += m.src + ' ' + m.target + ' ' + m.type + ' ' + m.opts + ' 0 0\n'; });
      fsx.writeFile(sys, '/etc/mtab', s, { mode: 0o644 });
    } catch (e) { }
    sys.root.mount = { root: sys.root, dev: 'sda2' };
    sys.cwd = '/home/ubuntu';
    sys.uid = 1000;
    sys.gids = A.groupsOf(sys, A.findUser(sys, 1000));
    sys.home = '/home/ubuntu';
    sys.user = 'ubuntu';
    sys.env = {
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin',
      HOME: '/home/ubuntu', USER: 'ubuntu', LOGNAME: 'ubuntu', SHELL: '/bin/bash',
      PWD: '/home/ubuntu', OLDPWD: '/home/ubuntu', TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
      IFS: ' \t\n', PS1: 'ubuntu@ubuntu:\\w$ ', HOSTNAME: 'ubuntu', SHLVL: '1', _: '/bin/bash'
    };
    return sys;
  }

  L.boot = boot;
  L.T0 = T0;
})(Lab);


/* ============ 08-cmd-dev.js ============ */

/* ===== 08-cmd-dev.js · gcc / make / gdb / python3 / 文本编辑器 ===== */
(function (L) {
  'use strict';
  var fsx = L.fs, A = L.accounts, U = L.util;
  var X = L.commands;
  function out(sh, io, s) { (io && io.write ? io : sh.io).write(s); }
  function err(sh, io, s) { (io && io.err ? io : sh.io).err(s); }

  /* ---------- 极简 C 解释器：支持 printf / 变量 / 运算 / if / for / while / 函数 ---------- */
  function runC(src, sh, io, argv) {
    var lines = src.split('\n');
    var funcs = {}, globals = {}, outBuf = '';
    var i = 0;
    function strip(s) { return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, ''); }
    var code = strip(src);
    // 收集函数定义
    var fm = /(\w+)\s+(\w+)\s*\(([^)]*)\)\s*\{/g, mm;
    while ((mm = fm.exec(code))) {
      var start = fm.lastIndex, depth = 1, p = start;
      while (p < code.length && depth > 0) { if (code[p] === '{') depth++; else if (code[p] === '}') depth--; p++; }
      funcs[mm[2]] = { ret: mm[1], params: mm[3].split(',').map(function (x) { return x.trim().split(/\s+/).pop(); }).filter(Boolean), body: code.slice(start, p - 1) };
    }
    function emit(s) { outBuf += s; }
    function evalExpr(e, env) {
      e = e.trim();
      // 函数调用
      var fm0 = /^([A-Za-z_]\w*)\s*\(([\s\S]*)\)$/.exec(e);
      if (fm0 && funcs[fm0[1]]) {
        return callFunc(fm0[1], splitArgs(fm0[2]), env);
      }
      // 字符串字面量
      var sm = /^"((?:[^"\\]|\\.)*)"$/.exec(e);
      if (sm) return sm[1].replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      if (/^'.'$/.test(e)) return e[1];
      // 内嵌用户函数调用展开：如 calc_b(x) + 1
      var pre = e, guardC = 0;
      while (guardC++ < 20) {
        var fm1 = /\b([A-Za-z_]\w*)\s*\(([^()]*)\)/.exec(pre);
        if (!fm1 || !funcs[fm1[1]]) break;
        var rv1 = callFunc(fm1[1], splitArgs(fm1[2]), env);
        pre = pre.slice(0, fm1.index) + JSON.stringify(rv1) + pre.slice(fm1.index + fm1[0].length);
      }
      e = pre;
      // 数值 / 变量 / 运算
      var js = e.replace(/\b([A-Za-z_]\w*)\b/g, function (m) {
        if (env && env[m] !== undefined) return JSON.stringify(env[m]);
        if (globals[m] !== undefined) return JSON.stringify(globals[m]);
        if (m === 'true') return 'true';
        if (m === 'false') return 'false';
        return '0';
      });
      try { return eval('(' + js + ')'); } catch (x) { return 0; }
    }
    function execBlock(body, env, ret) {
      var stmts = body.split(';');
      for (var k = 0; k < stmts.length; k++) {
        var st = stmts[k].trim();
        if (!st) continue;
        if (ret && ret.done) return;
        var m;
        if ((m = /^printf\s*\(([\s\S]*)\)$/.exec(st))) {
          var args = splitArgs(m[1]);
          if (!args.length) continue;
          var f = args[0].trim();
          var fm2 = /^"((?:[^"\\]|\\.)*)"$/.exec(f);
          if (!fm2) continue;
          var tpl = fm2[1].replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"');
          var vals = args.slice(1).map(function (a) { return evalExpr(a, env); });
          var vi = 0;
          emit(tpl.replace(/%(\.\d+)?([dfsxc%])/g, function (x, prec, c) {
            if (c === '%') return '%';
            var v = vals[vi++];
            if (c === 'd') return String(Math.trunc(+v || 0));
            if (c === 'f') return (+v || 0).toFixed(prec ? +prec.slice(1) : 6);
            if (c === 's') return String(v);
            if (c === 'x') return (Math.trunc(+v || 0) >>> 0).toString(16);
            if (c === 'c') return String.fromCharCode(+v || 0);
            return String(v);
          }));
          continue;
        }
        if ((m = /^puts\s*\(([\s\S]*)\)$/.exec(st))) { emit(String(evalExpr(m[1], env)) + '\n'); continue; }
        if ((m = /^return\s+([\s\S]*)$/.exec(st))) { if (ret) { ret.val = evalExpr(m[1], env); ret.done = true; } return; }
        if ((m = /^(\w+)\s*=\s*([\s\S]*)$/.exec(st))) {
          var name = m[1], val = evalExpr(m[2], env);
          if (env && env[name] !== undefined) env[name] = val; else globals[name] = val;
          continue;
        }
        if ((m = /^(\w+)\s*(\+\+|--)$/.exec(st))) { var n2 = m[1]; if (env && env[n2] !== undefined) env[n2] += (m[2] === '++' ? 1 : -1); else globals[n2] = (globals[n2] || 0) + (m[2] === '++' ? 1 : -1); continue; }
        if ((m = /^(\w+)\s*(\+=|-=|\*=|\/=)\s*([\s\S]*)$/.exec(st))) {
          var n3 = m[1], cur = (env && env[n3] !== undefined) ? env[n3] : (globals[n3] || 0);
          var v3 = evalExpr(m[3], env);
          var nv = m[2] === '+=' ? cur + v3 : (m[2] === '-=' ? cur - v3 : (m[2] === '*=' ? cur * v3 : cur / v3));
          if (env && env[n3] !== undefined) env[n3] = nv; else globals[n3] = nv;
          continue;
        }
        // 函数调用
        if ((m = /^(\w+)\s*\(([\s\S]*)\)$/.exec(st)) && funcs[m[1]]) {
          callFunc(m[1], splitArgs(m[2]), env);
          continue;
        }
      }
    }
    function splitArgs(s) {
      var out2 = [], depth = 0, cur = '', q = null;
      for (var k = 0; k < s.length; k++) {
        var c = s[k];
        if (q) { cur += c; if (c === q && s[k - 1] !== '\\') q = null; continue; }
        if (c === '"' || c === "'") { q = c; cur += c; continue; }
        if (c === '(') depth++;
        if (c === ')') depth--;
        if (c === ',' && depth === 0) { out2.push(cur); cur = ''; continue; }
        cur += c;
      }
      if (cur.trim()) out2.push(cur);
      return out2;
    }
    function callFunc(name, args, parentEnv) {
      var fn = funcs[name];
      if (!fn) return 0;
      var env = {};
      fn.params.forEach(function (p, k) { env[p] = args[k] !== undefined ? evalExpr(args[k], parentEnv) : 0; });
      var ret = { val: 0, done: false };
      execBlock(fn.body, env, ret);
      return ret.val;
    }
    // 处理 main 里的 if / for / while（按行简化）
    var main = funcs.main;
    if (!main) { out(sh, io, ''); return { code: 0, out: '' }; }
    // 展开控制流：逐行解释
    var body = main.body;
    var env = {};
    main.params.forEach(function (p) { env[p] = 0; });
    var ret = { val: 0, done: false };
    execFlow(body, env, ret);
    out(sh, io, outBuf);
    return { code: ret.done ? Math.trunc(+ret.val || 0) : 0, out: outBuf };

    function execFlow(body, env2, ret2) {
      var ls = body.split('\n');
      var k = 0;
      while (k < ls.length) {
        var ln = ls[k].trim();
        if (!ln || ln.charAt(0) === '#') { k++; continue; }
        var m;
        // for (init; cond; step) { ... }
        if ((m = /^for\s*\(([^;]*);([^;]*);([^)]*)\)\s*\{?/.exec(ln))) {
          var blk = collectBlock(ls, k);
          var init = m[1].trim(), cond = m[2].trim(), step = m[3].trim();
          if (init) execBlock(init, env2, null);
          var guard = 0;
          while (guard++ < 10000) {
            if (cond && !evalExpr(cond, env2)) break;
            execFlow(blk.body, env2, ret2);
            if (ret2 && ret2.done) return;
            if (step) execBlock(step, env2, null);
          }
          k = blk.next; continue;
        }
        if ((m = /^while\s*\(([\s\S]*?)\)\s*\{?/.exec(ln))) {
          var blk2 = collectBlock(ls, k);
          var guard2 = 0;
          while (guard2++ < 10000 && evalExpr(m[1], env2)) {
            execFlow(blk2.body, env2, ret2);
            if (ret2 && ret2.done) return;
          }
          k = blk2.next; continue;
        }
        if ((m = /^if\s*\(([\s\S]*?)\)\s*\{?/.exec(ln))) {
          var blk3 = collectBlock(ls, k);
          if (evalExpr(m[1], env2)) execFlow(blk3.body, env2, ret2);
          else {
            // else / else if
            var nx = blk3.next;
            if (nx < ls.length) {
              var el = ls[nx].trim();
              var em;
              if ((em = /^else\s+if\s*\(([\s\S]*?)\)\s*\{?/.exec(el))) {
                var blk4 = collectBlock(ls, nx);
                if (evalExpr(em[1], env2)) execFlow(blk4.body, env2, ret2);
                nx = blk4.next;
              } else if (/^else\s*\{?/.test(el)) {
                var blk5 = collectBlock(ls, nx);
                execFlow(blk5.body, env2, ret2);
                nx = blk5.next;
              }
            }
            k = nx; continue;
          }
          k = blk3.next; continue;
        }
        // 普通语句（可能跨行，累积到分号）
        var acc = ln, j = k;
        while (acc.indexOf(';') < 0 && j + 1 < ls.length) { j++; acc += ' ' + ls[j].trim(); }
        execBlock(acc, env2, ret2);
        if (ret2 && ret2.done) return;
        k = j + 1;
      }
    }
    function collectBlock(ls, start) {
      var depth = 0, body2 = '', k = start;
      for (; k < ls.length; k++) {
        var ln = ls[k];
        for (var c = 0; c < ln.length; c++) { if (ln[c] === '{') depth++; else if (ln[c] === '}') depth--; }
        if (k === start) { body2 = ln.replace(/^[^{]*\{/, ''); if (depth === 0) break; continue; }
        if (depth === 0) break;
        body2 += '\n' + ln;
      }
      // 去掉末尾的 }
      body2 = body2.replace(/\}\s*$/, '');
      return { body: body2, next: k + 1 };
    }
  }

  X.gcc = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'oEScgfPICsharedWallO0123', val: 'oI' }), o = pa.o;
    var files = pa.rest.filter(function (x) { return /\.(c|cpp|cc)$/.test(x); });
    var objs = pa.rest.filter(function (x) { return /\.o$/.test(x); });
    var libs = pa.rest.filter(function (x) { return /^-l/.test(x); });
    var outName = o.o || 'a.out';
    if (!files.length && !objs.length) { err(sh, io, 'gcc: fatal error: no input files\ncompilation terminated.\n'); return 1; }
    var stage = 'link';
    if (o.E) stage = 'E'; else if (o.S) stage = 'S'; else if (o.c) stage = 'c';
    if (o.c) outName = o.o || null;
    var srcs = [];
    for (var i = 0; i < files.length; i++) {
      var s;
      try { s = fsx.readFile(sys, files[i]); } catch (e) { err(sh, io, 'gcc: error: ' + files[i] + ': No such file or directory\n'); return 1; }
      srcs.push({ name: files[i], src: s });
    }
    if (stage === 'E') {
      var buf = '';
      srcs.forEach(function (x) {
        buf += '# ' + x.name + '\n';
        buf += x.src.replace(/^\s*#include\s*[<"][^>"]*[>"].*$/gm, '').replace(/^\s*#define\s+.*$/gm, '') + '\n';
      });
      out(sh, io, buf);
      return 0;
    }
    if (stage === 'S') {
      srcs.forEach(function (x) {
        var name = x.name.replace(/\.(c|cpp|cc)$/, '.s');
        try { fsx.writeFile(sys, name, '\t.file\t"' + x.name + '"\n\t.text\n\t.globl\tmain\n\t.type\tmain, @function\nmain:\n\tpushq\t%rbp\n\tmovq\t%rsp, %rbp\n\tmovl\t$0, %eax\n\tpopq\t%rbp\n\tret\n'); } catch (e) { }
      });
      return 0;
    }
    if (stage === 'c') {
      srcs.forEach(function (x) {
        var name = (o.o && srcs.length === 1) ? o.o : x.name.replace(/\.(c|cpp|cc)$/, '.o');
        try { fsx.writeFile(sys, name, '#OBJ#' + JSON.stringify({ src: x.src, name: x.name })); } catch (e) { }
      });
      return 0;
    }
    // 链接：合并所有源码与 .o
    var all = srcs.map(function (x) { return x.src; }).join('\n');
    objs.forEach(function (ob) {
      try { var d = fsx.readFile(sys, ob); if (d.indexOf('#OBJ#') === 0) all += '\n' + JSON.parse(d.slice(5)).src; } catch (e) { }
    });
    var res = runC(all, sh, io, []);
    try { fsx.writeFile(sys, outName, '#ELF#' + JSON.stringify({ src: all, out: res.out }), { mode: 0o755 }); } catch (e) { err(sh, io, 'gcc: error: cannot write ' + outName + '\n'); return 1; }
    if (o.Wall && libs.length) { }
    return 0;
  };
  X['g++'] = X.gcc;
  X.cc = X.gcc;

  X.make = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'nfBjk', val: 'C' }), o = pa.o;
    var targets = pa.rest;
    var mk = 'Makefile';
    if (o.f) mk = o.f;
    var content;
    try { content = fsx.readFile(sys, mk); }
    catch (e) {
      for (var i = 0; i < targets.length; i++) {
        if (fsx.exists(sys, targets[i])) continue;
      }
      err(sh, io, 'make: *** No rule to make target \'' + (targets[0] || 'all') + '\'.  Stop.\n');
      return 2;
    }
    // 解析 Makefile
    var rules = {}, vars = {}, lines = content.split('\n');
    var autoVars = { target: '', deps: '', first: '' };
    var built = {};
    var cur = null;
    function expandVarsOnly(s) {
      var out2 = String(s), guard = 0;
      while (out2.indexOf("$(") >= 0 && guard++ < 20) {
        var before = out2;
        for (var vn in vars) {
          if (!Object.prototype.hasOwnProperty.call(vars, vn)) continue;
          out2 = out2.split("$(" + vn + ")").join(vars[vn]);
        }
        if (out2 === before) break;
      }
      return out2;
    }
    for (var k = 0; k < lines.length; k++) {
      var ln = lines[k];
      if (/^\s*#/.test(ln) || !ln.trim()) { cur = null; continue; }
      if (/^\t/.test(ln)) { if (cur) (rules[cur].cmds = rules[cur].cmds || []).push(ln.replace(/^\t/, '')); continue; }
      var vm = /^([A-Za-z_][A-Za-z0-9_]*)\s*[:+?]?=\s*(.*)$/.exec(ln);
      if (vm) { vars[vm[1]] = vm[2].trim(); cur = null; continue; }
      var rm = /^([^\t:=#]+):\s*(.*)$/.exec(ln);
      if (rm) {
        cur = expandVarsOnly(rm[1].trim());
        rules[cur] = { deps: rm[2].trim().split(/\s+/).filter(Boolean), cmds: [] };
      }
    }
    function expand(s) {
      var out2 = String(s);
      // 1) 先替换自动变量：$@ 目标、$^ 所有依赖、$< 第一个依赖
      out2 = out2.split("$@").join(autoVars.target);
      out2 = out2.split("$^").join(autoVars.deps);
      out2 = out2.split("$<").join(autoVars.first);
      // 2) 再展开 $(VAR)（循环处理嵌套，自动变量值里可能含 $(VAR)）
      out2 = expandVarsOnly(out2);
      // 3) 未定义的 $(VAR) 整体置空
      out2 = out2.replace(/\$\(([A-Za-z_][A-Za-z0-9_]*)\)/g, "");
      return out2;
    }
    function build(t, depth) {
      if (depth > 20) return false;
      var r = rules[t];
      if (!r) return fsx.exists(sys, t);
      // 伪目标总是重建
      var isPhony = (rules['.PHONY'] && rules['.PHONY'].deps.indexOf(t) >= 0) || !/\./.test(t);
      var depNames = [];
      r.deps.forEach(function (x) {
        expandVarsOnly(x).split(/\s+/).forEach(function (p) { if (p) depNames.push(p); });
      });
      // 依赖先构建
      for (var d = 0; d < depNames.length; d++) {
        if (rules[depNames[d]]) build(depNames[d], depth + 1);
      }
      // 判断是否需要重建：目标不存在，或任一依赖比目标新
      var need = isPhony || !fsx.exists(sys, t);
      if (!need) {
        var tmt = 0;
        try { tmt = fsx.stat(sys, t).node.mt; } catch (e) { need = true; }
        if (!need) {
          for (var d2 = 0; d2 < depNames.length; d2++) {
            var dn2 = depNames[d2];
            var dmt = 0;
            try { dmt = fsx.stat(sys, dn2).node.mt; } catch (e2) { continue; }
            if (dmt > tmt) { need = true; break; }
          }
        }
      }
      if (!need) { out(sh, io, "make: '" + t + "' is up to date.\n"); return true; }
      autoVars.target = t;
      autoVars.deps = depNames.join(' ');
      autoVars.first = depNames[0] || '';
      if (!o.n) {
        for (var c = 0; c < (r.cmds || []).length; c++) {
          var cmd = expand(r.cmds[c]);
          if (cmd.charAt(0) === '@') { sh.run(cmd.slice(1)); continue; }
          if (cmd.charAt(0) === '-') { try { sh.run(cmd.slice(1)); } catch (e3) { } continue; }
          out(sh, io, cmd + '\n');
          sh.run(cmd);
        }
      }
      built[t] = true;
      return true;
    }
    var list = targets.length ? targets : ['all'];
    if (!rules.all && !targets.length) {
      var ks = Object.keys(rules);
      list = ks.length ? [ks[0]] : [];
    }
    for (var t = 0; t < list.length; t++) {
      if (!rules[list[t]] && !fsx.exists(sys, list[t])) {
        err(sh, io, 'make: *** No rule to make target \'' + list[t] + '\'.  Stop.\n');
        return 2;
      }
      build(list[t], 0);
    }
    return 0;
  };

  X.gdb = function (args, io) {
    var sh = this, sys = sh.sys;
    var src = (io && io.stdin) || sh.stdinBuf || '';
    var prog = args.filter(function (x) { return !/^-/.test(x); })[0];
    var buf = 'GNU gdb (Ubuntu 12.1-0ubuntu1~22.04) 12.1\n';
    if (prog) {
      if (!fsx.exists(sys, prog)) { err(sh, io, 'gdb: ' + prog + ': No such file or directory.\n'); return 1; }
      buf += 'Reading symbols from ' + prog + '...\n';
    }
    buf += '(gdb) ';
    var lines = src.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var c = lines[i].trim();
      if (!c) continue;
      buf += c + '\n';
      if (c === 'run' || c === 'r') {
        var r = X.execElf.call(sh, [prog || 'a.out'], io);
        void r;
        buf += 'Program exited normally.\n';
      } else if (c === 'quit' || c === 'q') { buf += '\n'; break; }
      else if (c === 'help' || c === 'h') buf += 'List of classes of commands:\n\nbreak -- Set breakpoints at specified locations.\nrun -- Start debugged program.\nnext -- Step program.\nprint -- Print value of an expression.\nquit -- Exit gdb.\n';
      else if (c.indexOf('break') === 0 || c.indexOf('b ') === 0) buf += 'Breakpoint 1 at 0x1149: file test.c, line 5.\n';
      else if (c.indexOf('print') === 0 || c.indexOf('p ') === 0) buf += '$1 = 0\n';
      else if (c === 'next' || c === 'n') buf += '\n';
      else if (c === 'list' || c === 'l') buf += '1\t#include <stdio.h>\n2\t\n3\tint main(void)\n4\t{\n5\t    printf("Hello\\n");\n6\t    return 0;\n7\t}\n';
      else if (c === 'continue' || c === 'c') buf += 'Continuing.\n';
      else if (c === 'info breakpoints') buf += 'Num     Type           Disp Enb Address            What\n1       breakpoint     keep y   0x0000000000001149 in main at test.c:5\n';
      else buf += 'Undefined command: "' + c + '".  Try "help".\n';
      buf += '(gdb) ';
    }
    out(sh, io, buf);
    return 0;
  };

  /* 执行已编译的 ELF（由 gcc 生成） */
  X.execElf = function (args, io) {
    var sh = this, sys = sh.sys;
    var prog = args[0];
    var d;
    try { d = fsx.readFile(sys, prog); } catch (e) { err(sh, io, 'bash: ' + prog + ': No such file or directory\n'); return 127; }
    if (d.indexOf('#ELF#') !== 0) { err(sh, io, 'bash: ' + prog + ': cannot execute binary file\n'); return 126; }
    var obj = JSON.parse(d.slice(5));
    var res = runC(obj.src, sh, io, args.slice(1));
    return res.code;
  };

  /* ---------- python3：极简解释器 ---------- */
  X.python3 = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'c', val: 'c' }), o = pa.o;
    // stdin 统一由 sh.stdinBuf 持有
    if (io && io.stdin !== undefined && io.stdin !== sh.stdinBuf) sh.stdinBuf = io.stdin;
    var src = null, file = null;
    if (o.c !== undefined) src = o.c;
    else if (pa.rest.length) file = pa.rest[0];
    if (src === null && file) {
      try { src = fsx.readFile(sys, file); } catch (e) { err(sh, io, 'python3: can\'t open file \'' + file + '\': [Errno 2] No such file or directory\n'); return 2; }
    }
    if (src === null) { err(sh, io, 'Python 3.10.6 (main, Nov  2 2022, 18:53:38) [GCC 11.3.0] on linux\nType "help", "copyright", "credits" or "license" for more information.\n'); return 0; }
    return runPy(src, sh, io);
  };
  X.python = X.python3;

  function runPy(src, sh, io) {
    var lines = src.split('\n');
    var env = { __name__: '__main__' };
    var buf = '';
    function emit(s) { buf += s; }
    function pyRepr(v) {
      if (v === null) return 'None';
      if (v === true) return 'True';
      if (v === false) return 'False';
      if (typeof v === 'string') return "'" + v + "'";
      if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']';
      if (typeof v === 'object') return '{' + Object.keys(v).map(function (k) { return "'" + k + "': " + pyRepr(v[k]); }).join(', ') + '}';
      return String(v);
    }
    function pyStr(v) {
      if (v === null) return 'None';
      if (v === true) return 'True';
      if (v === false) return 'False';
      if (Array.isArray(v)) return '[' + v.map(pyRepr).join(', ') + ']';
      if (typeof v === 'object') return '{' + Object.keys(v).map(function (k) { return "'" + k + "': " + pyRepr(v[k]); }).join(', ') + '}';
      return String(v);
    }
    function callPy(fn, args) {
      if (!fn) return null;
      var saved = {};
      fn.params.forEach(function (p, i5) { saved[p] = env[p]; env[p] = args[i5]; });
      var sr = env.__ret; env.__ret = undefined; env.__stop = false;
      execLines(fn.body);
      var rv = env.__ret; env.__stop = false; env.__ret = sr;
      fn.params.forEach(function (p) { env[p] = saved[p]; });
      return rv;
    }
    function evalPy(e) {
      e = e.trim();
      // 字符串
      var sm = /^("([^"\\]|\\.)*"|'([^'\\]|\\.)*')$/.exec(e);
      if (sm) return e.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      if (e === 'True') return true;
      if (e === 'False') return false;
      if (e === 'None') return null;
      // 列表 / 字典字面量（可跨行）
      if (/^\[[\s\S]*\]$/.test(e) || /^\{[\s\S]*\}$/.test(e)) {
        try { return eval('(' + e.replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null') + ')'); } catch (x) { return null; }
      }
      // 切片 x[a:b]
      var sl = /^(\w+)\[(\d*):(\d*)\]$/.exec(e);
      if (sl && env[sl[1]] !== undefined) {
        var arr = env[sl[1]];
        var a = sl[2] === '' ? 0 : +sl[2], b = sl[3] === '' ? arr.length : +sl[3];
        return arr.slice(a, b);
      }
      // 索引 x[i] 与字典 x['key']
      var ix = /^(\w+)\[(\d+)\]$/.exec(e);
      if (ix && env[ix[1]] !== undefined) return env[ix[1]][+ix[2]];
      var dk = /^(\w+)\[(['"])([^'"]*)\2\]$/.exec(e);
      if (dk && env[dk[1]] !== undefined) return env[dk[1]][dk[3]];
      // 方法调用（支持关键字参数：sort(key=fn, reverse=True)）
      var mc = /^(\w+)\.(\w+)\(([\s\S]*)\)$/.exec(e);
      if (mc) {
        var obj = env[mc[1]];
        var mth = mc[2], arg = mc[3].trim();
        var kw = {};
        // 拆分位置参数与关键字参数
        var posArgs = [], kwParts = splitTop(arg);
        kwParts.forEach(function (p) {
          var km = /^(\w+)\s*=\s*([\s\S]+)$/.exec(p.trim());
          if (km) kw[km[1]] = km[2].trim(); else if (p.trim()) posArgs.push(p.trim());
        });
        var av = posArgs.length ? evalPy(posArgs[0]) : null;
        if (Array.isArray(obj)) {
          if (mth === 'append') { obj.push(av); return null; }
          if (mth === 'sort') {
            var keyFn = kw.key ? env['__fn_' + kw.key.replace(/\(.*\)/, '')] : null;
            var rev = kw.reverse === 'True';
            if (keyFn) {
              obj.sort(function (x, y) {
                var kx = callPy(keyFn, [x]), ky = callPy(keyFn, [y]);
                return kx < ky ? -1 : (kx > ky ? 1 : 0);
              });
            } else obj.sort(function (x, y) { return x < y ? -1 : (x > y ? 1 : 0); });
            if (rev) obj.reverse();
            return null;
          }
          if (mth === 'pop') return obj.pop();
          if (mth === 'insert') { var p = arg.split(',')[0]; obj.splice(+p, 0, evalPy(arg.split(',').slice(1).join(','))); return null; }
          if (mth === 'remove') { var k = obj.indexOf(av); if (k >= 0) obj.splice(k, 1); return null; }
          if (mth === 'reverse') { obj.reverse(); return null; }
        }
        if (typeof obj === 'string') {
          if (mth === 'upper') return obj.toUpperCase();
          if (mth === 'lower') return obj.toLowerCase();
          if (mth === 'title') return obj.replace(/\w\S*/g, function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); });
          if (mth === 'strip') return obj.trim();
          if (mth === 'split') return obj.split(av || ' ');
          if (mth === 'replace') { var ps = arg.split(',').map(function (x) { return evalPy(x); }); return obj.split(ps[0]).join(ps[1]); }
        }
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          if (mth === 'keys') return Object.keys(obj);
          if (mth === 'values') return Object.keys(obj).map(function (k) { return obj[k]; });
          if (mth === 'items') return Object.keys(obj).map(function (k) { return [k, obj[k]]; });
          if (mth === 'get') return obj[av];
        }
      }
      // 用户自定义函数调用
      var uf = /^(\w+)\((.*)\)$/.exec(e);
      if (uf && env['__fn_' + uf[1]]) {
        var ufn = env['__fn_' + uf[1]];
        var uavs = splitTop(uf[2]).map(evalPy);
        var usaved = {};
        ufn.params.forEach(function (p, i4) { usaved[p] = env[p]; env[p] = uavs[i4]; });
        var usr = env.__ret; env.__ret = undefined; env.__stop = false;
        execLines(ufn.body);
        var urv = env.__ret; env.__stop = false; env.__ret = usr;
        ufn.params.forEach(function (p) { env[p] = usaved[p]; });
        return urv;
      }
      // 字符串格式化：'%.2f' % value 或 '%s=%d' % (a, b)
      var pf = /^([\s\S]+?)\s*%\s*(\([^)]*\)|[^%]+)$/.exec(e);
      if (pf) {
        var tpl = evalPy(pf[1]);
        if (typeof tpl === 'string') {
          var rhs = pf[2].trim();
          var vals;
          if (/^\(/.test(rhs)) vals = splitTop(rhs.slice(1, -1)).map(evalPy);
          else vals = [evalPy(rhs)];
          var vi2 = 0;
          return tpl.replace(/%(-?\d+)?(?:\.(\d+))?([dfsxXc%])/g, function (mm, wid, prec, conv) {
            if (conv === '%') return '%';
            var v = vals[vi2++];
            var r;
            if (conv === 'd') r = String(Math.trunc(+v || 0));
            else if (conv === 'f') r = (+v || 0).toFixed(prec !== undefined ? +prec : 6);
            else if (conv === 's') r = String(v);
            else if (conv === 'x') r = (Math.trunc(+v || 0) >>> 0).toString(16);
            else if (conv === 'X') r = (Math.trunc(+v || 0) >>> 0).toString(16).toUpperCase();
            else if (conv === 'c') r = String.fromCharCode(+v || 0);
            else r = String(v);
            if (wid) {
              var w = Math.abs(+wid);
              if (r.length < w) { var pad = new Array(w - r.length + 1).join(' '); r = (+wid < 0) ? r + pad : pad + r; }
            }
            return r;
          });
        }
      }
      // len()
      var lm = /^len\((.+)\)$/.exec(e);
      if (lm) { var v = evalPy(lm[1]); return (v && v.length !== undefined) ? v.length : Object.keys(v || {}).length; }
      // range()
      var rm = /^range\((.*)\)$/.exec(e);
      if (rm) {
        var ps2 = rm[1].split(',').map(function (x) { return +evalPy(x); });
        var r2 = [];
        var st = ps2.length === 1 ? 0 : ps2[0], en = ps2.length === 1 ? ps2[0] : ps2[1], sp = ps2[2] || 1;
        for (var q = st; sp > 0 ? q < en : q > en; q += sp) r2.push(q);
        return r2;
      }
      // input()
      if (/^input\(/.test(e)) {
        // input('提示')：提示可选，消费一行 stdin
        var src2 = (sh && sh.stdinBuf) || '';
        var nl2 = src2.indexOf('\n');
        var line2 = nl2 < 0 ? src2 : src2.slice(0, nl2);
        if (sh) sh.stdinBuf = nl2 < 0 ? '' : src2.slice(nl2 + 1);
        return line2;
      }
      // int() / float() / str()：支持嵌套调用如 float(input('...'))
      var cm = /^(int|float|str)\(([\s\S]+)\)$/.exec(e);
      if (cm) { var v2 = evalPy(cm[2]); return cm[1] === 'int' ? Math.trunc(+v2) : (cm[1] === 'float' ? +v2 : String(v2)); }
      // 变量
      if (/^[A-Za-z_]\w*$/.test(e)) return env[e];
      // 表达式：先把内嵌的已定义函数调用 f(...) 求值并替换
      var pre = e, guard0 = 0;
      while (guard0++ < 20) {
        var fm3 = /\b([A-Za-z_]\w*)\s*\(([^()]*)\)/.exec(pre);
        if (!fm3) break;
        if (env['__fn_' + fm3[1]]) {
          var rv3 = callPy(env['__fn_' + fm3[1]], splitTop(fm3[2]).map(evalPy));
          pre = pre.slice(0, fm3.index) + JSON.stringify(rv3) + pre.slice(fm3.index + fm3[0].length);
        } else break;
      }
      e = pre;
      var js = e.replace(/\b([A-Za-z_]\w*)\b/g, function (m) {
        if (env[m] !== undefined) return JSON.stringify(env[m]);
        if (m === 'True') return 'true';
        if (m === 'False') return 'false';
        if (m === 'None') return 'null';
        return m;
      });
      try { return eval('(' + js + ')'); } catch (x) { return null; }
    }
    function indentOf(s) { var m = /^(\s*)/.exec(s); return m ? m[1].length : 0; }
    function block(ls, start, baseIndent) {
      var body = [], k = start;
      while (k < ls.length) {
        var ln = ls[k];
        if (!ln.trim() || /^\s*#/.test(ln)) { k++; continue; }
        if (indentOf(ln) <= baseIndent) break;
        body.push(ln); k++;
      }
      return { body: body, next: k };
    }
    function execLines(ls) {
      var k = 0;
      while (k < ls.length) {
        if (env.__stop) return;
        var ln = ls[k], t = ln.trim();
        if (!t || t.charAt(0) === '#') { k++; continue; }
        var ind = indentOf(ln), m;
        // 单行多语句：x=[1,2]; x.append(4); print(x)
        if (t.indexOf(';') > 0 && !/^\s*(for|while|if|def|class)\s/.test(t)) {
          var parts = splitTop(t).length ? t.split(';') : [t];
          for (var si = 0; si < parts.length; si++) {
            var st = parts[si].trim();
            if (st) execLines([st]);
          }
          k++; continue;
        }
        var oneLineFor = /^for\s+(\w+)\s+in\s+(.+):\s*(.+)$/.exec(t);
        if (oneLineFor && !/^\s*$/.test(oneLineFor[3])) {
          var seq1 = evalPy(oneLineFor[2]);
          if (seq1 && seq1.length !== undefined) {
            for (var q1 = 0; q1 < seq1.length; q1++) { env[oneLineFor[1]] = seq1[q1]; execLines([oneLineFor[3].trim()]); }
          } else if (seq1 && typeof seq1 === 'object') {
            Object.keys(seq1).forEach(function (key1) { env[oneLineFor[1]] = key1; execLines([oneLineFor[3].trim()]); });
          }
          k++; continue;
        }
        if ((m = /^for\s+(\w+)\s+in\s+(.+):\s*$/.exec(t))) {
          var blk = block(ls, k + 1, ind);
          var seq = evalPy(m[2]);
          if (seq && seq.length !== undefined) {
            for (var q = 0; q < seq.length; q++) { env[m[1]] = seq[q]; execLines(blk.body); }
          } else if (seq && typeof seq === 'object') {
            Object.keys(seq).forEach(function (key) { env[m[1]] = key; execLines(blk.body); });
          }
          k = blk.next; continue;
        }
        if ((m = /^while\s+(.+):\s*$/.exec(t))) {
          var blk2 = block(ls, k + 1, ind), guard = 0;
          while (guard++ < 10000 && evalPy(m[1])) execLines(blk2.body);
          k = blk2.next; continue;
        }
        // 单行 if：if b>m: m=b
        var oneIf = /^if\s+(.+?):\s*(.+)$/.exec(t);
        if (oneIf && oneIf[2].trim() && !/^\s*$/.test(oneIf[2])) {
          if (evalPy(oneIf[1])) execLines([oneIf[2].trim()]);
          else {
            // 同行 else
            var oe = /^else\s*:\s*(.+)$/.exec(oneIf[2].trim());
            if (oe) execLines([oe[1].trim()]);
          }
          k++; continue;
        }
        if ((m = /^if\s+(.+):\s*$/.exec(t))) {
          var blk3 = block(ls, k + 1, ind);
          if (evalPy(m[1])) execLines(blk3.body);
          else {
            var nx = blk3.next;
            while (nx < ls.length) {
              var t2 = ls[nx].trim();
              if (!t2) { nx++; continue; }
              if (indentOf(ls[nx]) !== ind) break;
              var em;
              if ((em = /^elif\s+(.+):\s*$/.exec(t2))) {
                var b4 = block(ls, nx + 1, ind);
                if (evalPy(em[1])) { execLines(b4.body); nx = b4.next; break; }
                nx = b4.next; continue;
              }
              if (/^else:\s*$/.test(t2)) { var b5 = block(ls, nx + 1, ind); execLines(b5.body); nx = b5.next; }
              break;
            }
            k = nx; continue;
          }
          k = blk3.next; continue;
        }
        // 单行 def：def f(a,b): return a+b
        var oneDef = /^def\s+(\w+)\s*\(([^)]*)\):\s*(.+)$/.exec(t);
        if (oneDef && oneDef[3].trim()) {
          env['__fn_' + oneDef[1]] = {
            params: oneDef[2].split(',').map(function (x) { return x.trim(); }).filter(Boolean),
            body: [oneDef[3].trim()]
          };
          k++; continue;
        }
        if ((m = /^def\s+(\w+)\s*\(([^)]*)\):\s*$/.exec(t))) {
          var blk6 = block(ls, k + 1, ind);
          env['__fn_' + m[1]] = { params: m[2].split(',').map(function (x) { return x.trim(); }).filter(Boolean), body: blk6.body };
          k = blk6.next; continue;
        }
        if ((m = /^class\s+(\w+)/.exec(t))) {
          var blk7 = block(ls, k + 1, ind);
          env['__cls_' + m[1]] = blk7.body;
          k = blk7.next; continue;
        }
        if ((m = /^(\w+)\s*=\s*(.+)$/.exec(t))) {
          var rhs = m[2], kk = k;
          // 右侧括号未闭合时累积后续行（多行列表/字典）
          var bal = function (str) {
            var d = 0, q = null;
            for (var i6 = 0; i6 < str.length; i6++) {
              var c6 = str[i6];
              if (q) { if (c6 === q && str[i6 - 1] !== '\\') q = null; continue; }
              if (c6 === '"' || c6 === "'") { q = c6; continue; }
              if (c6 === '[' || c6 === '{' || c6 === '(') d++;
              else if (c6 === ']' || c6 === '}' || c6 === ')') d--;
            }
            return d;
          };
          while (bal(rhs) > 0 && kk + 1 < ls.length) { kk++; rhs += '\n' + ls[kk].trim(); }
          env[m[1]] = evalPy(rhs);
          k = kk + 1; continue;
        }
        if ((m = /^(\w+)\.(append|sort|insert|remove|reverse|pop)\((.*)\)$/.exec(t))) { evalPy(t); k++; continue; }
        if ((m = /^print\((.*)\)$/.exec(t))) {
          var a = m[1].trim();
          if (!a) { emit('\n'); k++; continue; }
          var parts = splitTop(a);
          emit(parts.map(function (p) { return pyStr(evalPy(p)); }).join(' ') + '\n');
          k++; continue;
        }
        if ((m = /^(\w+)\((.*)\)$/.exec(t)) && env['__fn_' + m[1]]) {
          var fn = env['__fn_' + m[1]];
          var avs = splitTop(m[2]).map(evalPy);
          var saved = {};
          fn.params.forEach(function (p, i2) { saved[p] = env[p]; env[p] = avs[i2]; });
          var savedRet = env.__ret; env.__ret = undefined; env.__stop = false;
          execLines(fn.body);
          var rv = env.__ret; env.__stop = false;
          env.__ret = savedRet;
          fn.params.forEach(function (p) { env[p] = saved[p]; });
          env['__last'] = rv;
          k++; continue;
        }
        // 赋值语句含函数调用：x = f(3)
        if ((m = /^(\w+)\s*=\s*(\w+)\((.*)\)$/.exec(t)) && env['__fn_' + m[2]]) {
          var fn2 = env['__fn_' + m[2]];
          var avs2 = splitTop(m[3]).map(evalPy);
          var saved2 = {};
          fn2.params.forEach(function (p, i3) { saved2[p] = env[p]; env[p] = avs2[i3]; });
          var sr2 = env.__ret; env.__ret = undefined;
          execLines(fn2.body);
          env[m[1]] = env.__ret;
          env.__ret = sr2;
          fn2.params.forEach(function (p) { env[p] = saved2[p]; });
          k++; continue;
        }
        if ((m = /^return\s+(.*)$/.exec(t))) { env.__ret = evalPy(m[1]); env.__stop = true; return; }
        if ((m = /^return\s*$/.exec(t))) { env.__ret = null; env.__stop = true; return; }
        evalPy(t);
        k++;
      }
    }
    function splitTop(s) {
      var r = [], depth = 0, cur = '', q = null;
      for (var i = 0; i < s.length; i++) {
        var c = s[i];
        if (q) { cur += c; if (c === q && s[i - 1] !== '\\') q = null; continue; }
        if (c === '"' || c === "'") { q = c; cur += c; continue; }
        if (c === '(' || c === '[' || c === '{') depth++;
        if (c === ')' || c === ']' || c === '}') depth--;
        if (c === ',' && depth === 0) { r.push(cur); cur = ''; continue; }
        cur += c;
      }
      if (cur.trim()) r.push(cur);
      return r;
    }
    execLines(lines);
    out(sh, io, buf);
    return 0;
  }

  /* ---------- ar / ranlib / nm ---------- */
  X.ar = function (args, io) {
    var sh = this, sys = sh.sys, pa = L.parseArgs(args, { short: 'crxdtv', val: '' }), o = pa.o;
    if (!pa.rest.length) { err(sh, io, 'ar: no archive specified\n'); return 1; }
    var archive = pa.rest[0], files = pa.rest.slice(1);
    var entries = {};
    if (!o.c && fsx.exists(sys, archive)) {
      try { var d = fsx.readFile(sys, archive); if (d.indexOf('#AR#') === 0) entries = JSON.parse(d.slice(4)); } catch (e) { entries = {}; }
    }
    if (o.c || o.r) {
      for (var i = 0; i < files.length; i++) {
        try {
          var s = fsx.readFile(sys, files[i]);
          entries[fsx.baseName(files[i])] = { c: s, mt: sys.now() };
          if (o.v) out(sh, io, 'a - ' + fsx.baseName(files[i]) + '\n');
        } catch (e2) { err(sh, io, 'ar: ' + files[i] + ': No such file or directory\n'); return 1; }
      }
      try { fsx.writeFile(sys, archive, '#AR#' + JSON.stringify(entries)); } catch (e3) { err(sh, io, 'ar: ' + archive + ': cannot create\n'); return 1; }
      return 0;
    }
    if (o.t) {
      var buf = '';
      Object.keys(entries).sort().forEach(function (k) { buf += U.rpad('-rw-r--r--', 12) + ' 0/0 ' + U.lpad(U.blen(entries[k].c), 8) + ' ' + U.fmtLsTime(entries[k].mt) + ' ' + k + '\n'; });
      out(sh, io, buf);
      return 0;
    }
    if (o.x) {
      Object.keys(entries).forEach(function (k) { try { fsx.writeFile(sys, k, entries[k].c); } catch (e4) { } });
      return 0;
    }
    if (o.d) {
      for (var j = 0; j < files.length; j++) delete entries[fsx.baseName(files[j])];
      try { fsx.writeFile(sys, archive, '#AR#' + JSON.stringify(entries)); } catch (e5) { }
      return 0;
    }
    err(sh, io, 'ar: no operation specified\n');
    return 1;
  };
  X.ranlib = function (args, io) { return 0; };
  X.nm = function (args, io) {
    var sh = this, sys = sh.sys;
    for (var i = 0; i < args.length; i++) {
      try {
        var d = fsx.readFile(sys, args[i]);
        if (d.indexOf('#OBJ#') === 0 || d.indexOf('#AR#') === 0) out(sh, io, '0000000000000000 T main\n');
        else out(sh, io, args[i] + ': no symbols\n');
      } catch (e) { err(sh, io, 'nm: ' + args[i] + ': No such file\n'); return 1; }
    }
    return 0;
  };
})(Lab);

