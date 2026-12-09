
/* ===== lab-app.js · 终端前端 ===== */
(function () {
  'use strict';
  var L = window.Lab;
  var TASKS = window.LAB_TASKS;
  var fsx = L.fs, A = L.accounts, U = L.util;
  var LS_KEY = 'linux-lab-state-v1';
  var LS_THEME = 'linux-lab-theme';

  var $ = function (s) { return document.querySelector(s); };
  var termBody = $('#termBody'), taskList = $('#taskList'), taskTabs = $('#taskTabs');
  var taskCard = $('#taskCard'), mobileMask = $('#mobileMask');
  var toastTimer = null;

  /* ---------- 状态 ---------- */
  var state = { done: {}, group: 'p1', history: [], histIdx: -1 };
  function loadState() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (raw) {
        var s = JSON.parse(raw) || {};
        state.done = s.done || {};
        state.group = s.group || 'p1';
        state.history = Array.isArray(s.history) ? s.history.slice(-200) : [];
      }
    } catch (e) { }
  }
  function saveState() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { }
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  /* ---------- ANSI → HTML ---------- */
  var ANSI = { 30: '#5c6f87', 31: '#f87171', 32: '#4ade80', 33: '#fbbf24', 34: '#60a5fa', 35: '#c084fc', 36: '#5eead4', 37: '#e6edf7', 90: '#8fa3bd', 91: '#fca5a5', 92: '#86efac', 93: '#fde68a', 94: '#93c5fd', 95: '#d8b4fe', 96: '#99f6e4', 97: '#fff' };
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
  function ansiToHtml(s) {
    var out = '', open = 0, re = /\x1b\[([0-9;]*)m/g, last = 0, m;
    while ((m = re.exec(s))) {
      out += esc(s.slice(last, m.index));
      last = re.lastIndex;
      var codes = (m[1] || '0').split(';').map(Number);
      for (var i = 0; i < codes.length; i++) {
        var c = codes[i];
        if (c === 0) { while (open > 0) { out += '</span>'; open--; } }
        else if (c === 1) { out += '<span class="t-bold">'; open++; }
        else if (c === 2) { out += '<span class="t-dim">'; open++; }
        else if (ANSI[c]) { out += '<span style="color:' + ANSI[c] + '">'; open++; }
      }
    }
    out += esc(s.slice(last));
    while (open > 0) { out += '</span>'; open--; }
    return out;
  }

  /* ---------- 输出 ---------- */
  function writeLine(html, cls) {
    var div = document.createElement('div');
    div.className = 'term-line' + (cls ? ' ' + cls : '');
    div.innerHTML = html;
    termBody.insertBefore(div, inputRow);
    return div;
  }
  function writeText(text) {
    if (!text) return;
    writeLine(ansiToHtml(text));
  }
  function scrollBottom() { termBody.scrollTop = termBody.scrollHeight; }

  /* ---------- 系统 ---------- */
  var sys = null, sh = null;
  var inputRow = null, promptEl = null, inputEl = null;

  function boot() {
    L.COL.on = true;
    sys = L.boot();
    var io = { write: function (s) { writeText(s); }, err: function (s) { writeText(s); } };
    sh = new L.Shell(sys, io);
    var env = sys.env || {};
    for (var k in env) sh.env.set(k, env[k]);
    // 任务验证钩子：eqtest 脚本运行标记
    var origRunScript = sh.runScript.bind(sh);
    sh.runScript = function (src, args, path) {
      var st = origRunScript(src, args, path);
      if (/EQ/.test(src) && /UNEQ/.test(src)) sys.__eqRan = true;
      return st;
    };
  }

  function prompt() {
    var u = A.uname(sys, sys.uid);
    var home = A.findUser(sys, sys.uid) ? A.findUser(sys, sys.uid).home : '/root';
    var p = sys.cwd === home ? '~' : (sys.cwd.indexOf(home + '/') === 0 ? '~' + sys.cwd.slice(home.length) : sys.cwd);
    var sym = sys.uid === 0 ? '#' : '$';
    var cls = sys.uid === 0 ? 't-red' : 't-green';
    return '<span class="' + cls + ' t-bold">' + esc(u) + '@' + esc(sys.hostname) + '</span>:<span class="t-blue t-bold">' + esc(p) + '</span>' + sym + ' ';
  }

  function refreshPrompt() {
    if (!promptEl) return;
    promptEl.innerHTML = prompt();
    var w = $('#whoamiLabel');
    if (w) w.textContent = A.uname(sys, sys.uid);
  }

  /* ---------- 命令执行 ---------- */
  var busy = false;
  var inited = false;
  function ensureInit() { if (inited) return; init(); }

  function exec(line) {
    ensureInit();
    var cmd = line.trim();
    writeLine(prompt() + '<span class="t-in">' + esc(line) + '</span>');
    if (!cmd) { scrollBottom(); return; }
    state.history.push(cmd);
    if (state.history.length > 200) state.history.shift();
    state.histIdx = state.history.length;
    saveState();

    // 拦截：清屏
    if (/^clear$/.test(cmd)) { clearScreen(); return; }

    busy = true;
    try { sh.run(cmd); }
    catch (e) {
      if (e && e.exit !== undefined) { }
      else writeText('bash: ' + (e && e.message ? e.message : String(e)) + '\n');
    }
    busy = false;
    refreshPrompt();
    autoCheck();
    scrollBottom();
  }

  function clearScreen() {
    var keep = inputRow;
    while (termBody.firstChild && termBody.firstChild !== keep) termBody.removeChild(termBody.firstChild);
    scrollBottom();
  }

  /* ---------- Tab 补全 ---------- */
  function complete(line) {
    var m = /(\S*)$/.exec(line);
    var word = m[1], head = line.slice(0, line.length - word.length);
    var dir = '.', base = word;
    var sl = word.lastIndexOf('/');
    if (sl >= 0) { dir = word.slice(0, sl) || '/'; base = word.slice(sl + 1); }
    var names;
    try { names = fsx.listDir(sys, fsx.resolve(sys, dir).node); } catch (e) { return null; }
    var cands = names.filter(function (n) { return n.indexOf(base) === 0 && (base.charAt(0) === '.' || n.charAt(0) !== '.'); }).sort();
    if (!cands.length) {
      // 命令补全
      var cmds = Object.keys(L.commands).concat(Object.keys(L.builtins)).filter(function (c) { return c.indexOf(word) === 0; }).sort();
      if (cmds.length === 1) return head + cmds[0] + ' ';
      return null;
    }
    if (cands.length === 1) {
      var full = dir === '.' ? cands[0] : (dir === '/' ? '/' + cands[0] : dir + '/' + cands[0]);
      var isDir = false;
      try { isDir = fsx.resolve(sys, full).node.t === 'd'; } catch (e) { }
      return head + full + (isDir ? '/' : ' ');
    }
    // 公共前缀
    var pre = cands[0];
    for (var i = 1; i < cands.length; i++) {
      var k = 0;
      while (k < pre.length && k < cands[i].length && pre[k] === cands[i][k]) k++;
      pre = pre.slice(0, k);
    }
    if (pre.length > base.length) return head + (dir === '.' ? pre : (dir === '/' ? '/' + pre : dir + '/' + pre));
    // 列出候选
    writeLine('<span class="t-dim">' + cands.map(esc).join('  ') + '</span>');
    scrollBottom();
    return null;
  }

  /* ---------- 任务 ---------- */
  function allTasks() {
    var out = [];
    TASKS.groups.forEach(function (g) { g.tasks.forEach(function (t) { out.push({ g: g, t: t }); }); });
    return out;
  }
  function checkTask(t) {
    var fn = TASKS.checks[t.check];
    if (!fn) return false;
    try { return !!fn(sys); } catch (e) { return false; }
  }
  function autoCheck() {
    var changed = false;
    allTasks().forEach(function (x) {
      if (state.done[x.t.id]) return;
      if (checkTask(x.t)) { state.done[x.t.id] = true; changed = true; writeLine('<span class="t-green">✓ 完成：' + esc(x.t.name) + '</span>'); }
    });
    if (changed) { saveState(); renderTasks(); }
  }
  function renderTabs() {
    taskTabs.innerHTML = TASKS.groups.map(function (g) {
      var done = g.tasks.filter(function (t) { return state.done[t.id]; }).length;
      return '<button data-group="' + g.id + '" class="' + (g.id === state.group ? 'on' : '') + '">' + esc(g.label) + '<span class="n">' + done + '/' + g.tasks.length + '</span></button>';
    }).join('');
  }
  function renderTasks() {
    var g = TASKS.groups.filter(function (x) { return x.id === state.group; })[0] || TASKS.groups[0];
    taskList.innerHTML = g.tasks.map(function (t) {
      var done = !!state.done[t.id];
      return '<div class="task' + (done ? ' done' : '') + '" data-id="' + t.id + '">'
        + '<div class="task-top"><div class="task-check">' + (done ? '✓' : '') + '</div><div><div class="task-name">' + esc(t.name) + '</div><div class="task-src">' + esc(t.src) + '</div></div></div>'
        + '<div class="task-desc">' + esc(t.desc) + '</div>'
        + '<div class="task-cmd"><code>' + esc(t.cmd) + '</code><button data-act="fill" data-id="' + t.id + '">填入</button><button data-act="check" data-id="' + t.id + '">检查</button></div>'
        + '</div>';
    }).join('');
    renderTabs();
    // 进度
    var all = allTasks(), d = all.filter(function (x) { return state.done[x.t.id]; }).length;
    $('#taskDone').textContent = d;
    $('#taskTotal').textContent = all.length;
    var pct = all.length ? Math.round(d / all.length * 100) : 0;
    $('#taskPct').textContent = pct + '%';
    $('#taskBar').style.width = pct + '%';
  }

  /* ---------- 事件 ---------- */
  function bind() {
    termBody.addEventListener('click', function () {
      if (window.getSelection && String(window.getSelection())) return;
      inputEl.focus();
    });
    inputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var v = inputEl.value;
        inputEl.value = '';
        exec(v);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        var r = complete(inputEl.value);
        if (r !== null) inputEl.value = r;
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!state.history.length) return;
        if (state.histIdx > 0) state.histIdx--;
        inputEl.value = state.history[state.histIdx] || '';
        setTimeout(function () { inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length); }, 0);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.histIdx < state.history.length - 1) { state.histIdx++; inputEl.value = state.history[state.histIdx] || ''; }
        else { state.histIdx = state.history.length; inputEl.value = ''; }
        return;
      }
      if (e.ctrlKey && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); clearScreen(); return; }
      if (e.ctrlKey && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        writeLine(prompt() + '<span class="t-in">' + esc(inputEl.value) + '</span><span class="t-red">^C</span>');
        inputEl.value = '';
        scrollBottom();
        return;
      }
      if (e.ctrlKey && (e.key === 'u' || e.key === 'U')) { e.preventDefault(); inputEl.value = ''; return; }
    });

    taskTabs.addEventListener('click', function (e) {
      var b = e.target.closest('[data-group]');
      if (!b) return;
      state.group = b.getAttribute('data-group');
      saveState();
      renderTasks();
    });

    taskList.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var id = b.getAttribute('data-id');
      var t = allTasks().filter(function (x) { return x.t.id === id; })[0];
      if (!t) return;
      if (b.getAttribute('data-act') === 'fill') {
        var rawCmd = t.t.cmd;
        // 多行命令（如 heredoc 写脚本/Makefile/Python）：必须整段交给 shell 执行，避免 <input> 剥离换行及误转义 \n
        if (rawCmd.indexOf('\n') >= 0) {
          exec(rawCmd);
        } else {
          inputEl.value = rawCmd;
          inputEl.focus();
          toast('已填入，按 Enter 执行');
        }
      } else {
        var ok = checkTask(t.t);
        if (ok) { state.done[t.t.id] = true; saveState(); renderTasks(); toast('✓ 已完成：' + t.t.name); }
        else { toast('还没完成：' + t.t.name); }
      }
    });

    $('#checkAllBtn').addEventListener('click', function () {
      var n = 0;
      allTasks().forEach(function (x) {
        if (!state.done[x.t.id] && checkTask(x.t)) { state.done[x.t.id] = true; n++; }
      });
      saveState(); renderTasks();
      toast(n ? '新完成 ' + n + ' 项' : '没有新的完成项');
    });

    $('#clearDoneBtn').addEventListener('click', function () {
      if (!confirm('清空任务进度？终端里的文件与用户不会受影响。')) return;
      state.done = {};
      saveState(); renderTasks();
      toast('已清空进度');
    });

    $('#resetBtn').addEventListener('click', function () {
      if (!confirm('重置系统？所有文件、用户、分区都会恢复到初始状态。')) return;
      try { localStorage.removeItem(LS_KEY); } catch (e) { }
      state.done = {}; state.history = []; state.histIdx = 0;
      boot();
      clearScreen();
      banner();
      refreshPrompt();
      renderTasks();
      toast('系统已重置');
    });

    $('#helpBtn').addEventListener('click', openHelp);

    $('#taskToggle').addEventListener('click', function () {
      taskCard.classList.toggle('open');
      mobileMask.classList.toggle('open');
    });
    mobileMask.addEventListener('click', function () {
      taskCard.classList.remove('open');
      mobileMask.classList.remove('open');
    });

    $('#themeLight').addEventListener('click', function () { setTheme('light'); });
    $('#themeDark').addEventListener('click', function () { setTheme('dark'); });
    $('#modalMask').addEventListener('click', function (e) {
      if (e.target.id === 'modalMask' || e.target.closest('[data-act=close]')) closeModal();
    });
  }

  function openHelp() {
    $('#modalMask').innerHTML = '<div class="modal"><h3>快捷键</h3><p class="sub">终端内可用</p><div class="kbd-help">'
      + '<div><kbd>Tab</kbd> 补全路径与命令</div>'
      + '<div><kbd>↑</kbd> <kbd>↓</kbd> 浏览历史命令</div>'
      + '<div><kbd>Ctrl</kbd>+<kbd>L</kbd> 清屏</div>'
      + '<div><kbd>Ctrl</kbd>+<kbd>C</kbd> 中断当前输入</div>'
      + '<div><kbd>Ctrl</kbd>+<kbd>U</kbd> 清空当前行</div>'
      + '<div><kbd>Enter</kbd> 执行</div>'
      + '</div><div class="modal-actions"><button class="btn primary" data-act="close">知道了</button></div></div>';
    $('#modalMask').classList.add('open');
  }
  function closeModal() { var m = $('#modalMask'); m.classList.remove('open'); m.innerHTML = ''; }

  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem(LS_THEME, t); } catch (e) { }
    $('#themeLight').classList.toggle('on', t === 'light');
    $('#themeDark').classList.toggle('on', t === 'dark');
  }

  /* ---------- 启动 ---------- */
  function banner() {
    var motd = '';
    try { motd = fsx.readFile(sys, '/etc/motd'); } catch (e) { motd = ''; }
    writeLine(ansiToHtml(motd));
    writeLine('<span class="t-dim">输入 help 查看可用命令 · 右侧任务清单对应四套真题的操作题</span>');
    writeLine('');
  }

  function applyHashGroup() {
    var h = (location.hash || '').replace(/^#/, '');
    if (h && TASKS.groups.some(function (g) { return g.id === h; })) state.group = h;
  }

  function init() {
    inited = true;
    loadState();
    applyHashGroup();
    boot();
    inputRow = document.createElement('div');
    inputRow.className = 'term-input-row';
    inputRow.innerHTML = '<span class="term-prompt"></span><input class="term-input" id="termInput" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="终端输入">';
    termBody.appendChild(inputRow);
    promptEl = inputRow.querySelector('.term-prompt');
    inputEl = inputRow.querySelector('.term-input');
    banner();
    refreshPrompt();
    renderTasks();
    bind();
    var th = 'dark';
    try { th = localStorage.getItem(LS_THEME) || 'dark'; } catch (e) { }
    setTheme(th === 'light' ? 'light' : 'dark');
    inputEl.focus();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensureInit);
  else ensureInit();

  window.LINUX_LAB = { sys: function () { ensureInit(); return sys; }, sh: function () { ensureInit(); return sh; }, exec: exec, state: state, tasks: function () { return TASKS; } };
})();
