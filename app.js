
/* =========================================================
   Linux 期末刷题系统 —— 主逻辑
   ========================================================= */
(function(){
'use strict';

/* ---------------- 存储 ---------------- */
const SKEY = 'linux_quiz_v1';
let S = load();
function load(){
  try{
    const d = JSON.parse(localStorage.getItem(SKEY) || '{}');
    return Object.assign({wrong:{}, fav:{}, done:{}, theme:'dark', totalRight:0, totalDone:0, days:{}}, d);
  }catch(e){ return {wrong:{}, fav:{}, done:{}, theme:'dark', totalRight:0, totalDone:0, days:{}}; }
}
function save(){ try{ localStorage.setItem(SKEY, JSON.stringify(S)); }catch(e){} }

/* ---------------- 题目标识 ---------------- */
let ALL = [];   // 全部题目（扁平）
let MAP = {};   // id -> 题目

function buildIndex(){
  ALL = [];
  QB.chapters.forEach(ch=>{
    ch.items.forEach((q,i)=>{
      const id = 'c' + ch.no + '_' + i;
      const item = Object.assign({}, q, {id, chap:ch.no, chapTitle:ch.title, chapLabel:ch.label, src:'chapter'});
      ALL.push(item); MAP[id] = item;
    });
  });
  QB.exams.forEach(ex=>{
    ex.items.forEach((q,i)=>{
      const id = ex.id + '_' + i;
      const item = Object.assign({}, q, {id, chap:0, chapTitle:ex.short, chapLabel:'真题', src:'exam', examId:ex.id, examTitle:ex.title});
      ALL.push(item); MAP[id] = item;
    });
  });
}

/* ---------------- 工具 ---------------- */
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TYPE_NAME = {single:'单选题', multi:'多选题', bool:'判断题', fill:'填空题', short:'简答题'};
const LETTERS = 'ABCDEFGH';

function toast(msg){
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(t._tm); t._tm = setTimeout(()=>t.classList.remove('on'), 1600);
}

/* 归一化文本比对 */
function norm(s){
  return String(s==null?'':s)
    .replace(/[\uFF01-\uFF5E]/g, c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0))
    .replace(/[\s\u3000]+/g,'')
    .replace(/[，,。．.；;：:、""''"'（）()【】\[\]《》<>]/g,'')
    .toLowerCase();
}

/* 判断填空/简答是否答对（返回 0~1 相似比例） */
function similarity(user, answer){
  const cands = Array.isArray(answer) ? answer : [answer];
  const u = norm(user);
  if(!u) return 0;
  let best = 0;
  for(const c of cands){
    const a = norm(c);
    if(!a) continue;
    if(u === a){ return 1; }
    // 关键词覆盖率
    const keys = a.split(/[,，、;；]/).filter(Boolean);
    let hit = 0, tot = 0;
    keys.forEach(k=>{
      const segs = k.split(/[\s\-—~～]+/).filter(Boolean);
      segs.forEach(seg=>{ if(seg.length < 1) return; tot++; if(u.indexOf(seg) >= 0) hit++; });
    });
    const ratio = tot ? hit/tot : 0;
    if(ratio > best) best = ratio;
  }
  return best;
}

/* ---------------- 视图路由 ---------------- */
let curView = 'home';
function go(v){
  curView = v;
  $$('.view').forEach(el=>el.classList.remove('on'));
  const el = $('#v-'+v); if(el) el.classList.add('on');
  $$('#nav button').forEach(b=>b.classList.toggle('on', b.dataset.v===v));
  window.scrollTo({top:0,behavior:'instant'});
  if(v==='home') renderHome();
  if(v==='wrong') renderWrong();
  if(v==='fav') renderFav();
  if(v==='search') renderSearch();
  if(v==='stats') renderStats();
}
$('#nav').addEventListener('click', e=>{
  const b = e.target.closest('button'); if(!b) return;
  if(curView==='exam'){ if(!confirm('当前练习尚未完成，确定要离开吗？')) return; }
  go(b.dataset.v);
});

/* ---------------- 首页 ---------------- */
function chapStats(ch){
  let done=0, right=0;
  ch.items.forEach((q,i)=>{
    const d = S.done['c'+ch.no+'_'+i];
    if(d){ done++; if(d.ok) right++; }
  });
  return {total: ch.items.length, done, right};
}

function renderHome(){
  const totalQ = ALL.length;
  const chTotal = QB.chapters.reduce((a,c)=>a+c.items.length,0);
  const exTotal = QB.exams.reduce((a,e)=>a+e.items.length,0);
  const doneN = Object.keys(S.done).length;
  const rightN = Object.values(S.done).filter(d=>d.ok).length;
  const acc = doneN ? Math.round(rightN/doneN*100) : 0;

  let h = '<div class="hero"><h1>Linux 操作系统 · 期末刷题系统</h1>' +
    '<p>覆盖 Ubuntu 概述、用户与组、文件与目录、磁盘存储、软件包、系统高级管理、Shell 编程、C/C++ 工具与 Python 基础，并收录四套期末综合习题。</p>' +
    '<div class="stats">' +
      '<div><b>'+totalQ+'</b><span>题目总数</span></div>' +
      '<div><b>'+QB.chapters.length+'</b><span>知识章节</span></div>' +
      '<div><b>'+QB.exams.length+'</b><span>综合习题</span></div>' +
      '<div><b>'+doneN+'</b><span>已练习</span></div>' +
      '<div><b>'+acc+'%</b><span>正确率</span></div>' +
    '</div></div>';

  /* 相关资源 */
  h += '<div class="sec-title">相关资源</div><div class="grid" style="margin-bottom:8px;grid-template-columns:repeat(auto-fill,minmax(310px,1fr))">' +
    '<a class="card" href="linux-review-notes.pdf" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">' +
      '<div style="font-size:24px;margin-bottom:8px">📘</div>' +
      '<h3>复习资料 PDF</h3>' +
      '<div class="meta"><span>122 页 · 含四套真题全解</span></div></a>' +
    '<a class="card" href="https://nstyz.github.io/shua-n-ti/" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">' +
      '<div style="font-size:24px;margin-bottom:8px">🧭</div>' +
      '<h3>返回刷N题</h3>' +
      '<div class="meta"><span>更多题库合集</span></div></a>' +
    '</div>';

  /* 功能卡 */
  h += '<div class="grid" style="margin-bottom:8px">' +
    card('⚡','快速练习','每个章节抽取 20 题，随机打乱','quickAll()') +
    card('📝','模拟考试','各章按比例抽 50 题，限时 60 分钟','mockExam()') +
    card('🎯','错题重练','只练做错过的题目 (' + Object.keys(S.wrong).length + ' 题)','go(\'wrong\')') +
    card('📄','真题训练','四套期末综合习题原题','goExamList()') +
    '</div>';

  h += '<div class="sec-title">按章节练习（' + chTotal + ' 题）</div><div class="grid">';
  QB.chapters.forEach(ch=>{
    const st = chapStats(ch);
    const pct = st.total ? Math.round(st.done/st.total*100) : 0;
    h += '<div class="card" onclick="startChapter(' + ch.no + ')">' +
      '<div class="ch">' + esc(ch.label) + '</div>' +
      '<h3>' + esc(ch.title) + '</h3>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="meta"><span>' + st.done + ' / ' + st.total + ' 题</span><span>' + pct + '%</span></div>' +
    '</div>';
  });
  h += '</div>';

  h += '<div class="sec-title">期末综合习题（' + exTotal + ' 题）</div><div class="grid">';
  QB.exams.forEach(ex=>{
    h += '<div class="card" onclick="startExam(\'' + ex.id + '\')">' +
      '<div class="ch">真题</div>' +
      '<h3>' + esc(ex.short) + '</h3>' +
      '<div class="bar"><i style="width:100%;background:var(--warn)"></i></div>' +
      '<div class="meta"><span>' + ex.items.length + ' 题</span><span>查看答案</span></div>' +
    '</div>';
  });
  h += '</div>';
  $('#v-home').innerHTML = h;
}

function card(ic, t, d, fn){
  return '<div class="card" onclick="' + fn + '">' +
    '<div style="font-size:24px;margin-bottom:8px">' + ic + '</div>' +
    '<h3>' + t + '</h3>' +
    '<div class="meta"><span>' + d + '</span></div></div>';
}

/* ---------------- 练习引擎 ---------------- */
let EX = null;  // 当前练习状态

function shuffle(a){ const r=a.slice(); for(let i=r.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [r[i],r[j]]=[r[j],r[i]]; } return r; }

function startChapter(no){
  const ch = QB.chapters.find(c=>c.no===no);
  if(!ch) return;
  const items = ch.items.map((q,i)=>MAP['c'+no+'_'+i]).filter(Boolean);
  runExam({title: ch.label + ' ' + ch.title, items, mode:'practice'});
}

function quickAll(){
  const pool = shuffle(ALL.filter(q=>q.src==='chapter')).slice(0,20);
  runExam({title:'快速练习（随机 20 题）', items:pool, mode:'practice'});
}

function mockExam(){
  const pool = [];
  QB.chapters.forEach(ch=>{
    const arr = ch.items.map((q,i)=>MAP['c'+ch.no+'_'+i]).filter(Boolean);
    const n = Math.max(3, Math.round(arr.length / QB.chapters.reduce((a,c)=>a+c.items.length,0) * 50));
    pool.push(...shuffle(arr).slice(0, n));
  });
  runExam({title:'模拟考试（限时 60 分钟）', items:shuffle(pool).slice(0,50), mode:'exam', limit:3600});
}

function goExamList(){
  const pool = shuffle(ALL.filter(q=>q.src==='exam')).slice(0,30);
  if(!pool.length){ toast('暂无真题'); return; }
  runExam({title:'真题随机训练（30 题）', items:pool, mode:'practice'});
}

function startExam(id){
  const ex = QB.exams.find(e=>e.id===id);
  if(!ex) return;
  const items = ex.items.map((q,i)=>MAP[id+'_'+i]).filter(Boolean);
  runExam({title: ex.title, items, mode:'practice'});
}

function runExam(cfg){
  EX = {
    title: cfg.title,
    items: cfg.items,
    mode: cfg.mode || 'practice',
    idx: 0,
    ans: {},      // id -> 用户答案
    judged: {},   // id -> true
    startAt: Date.now(),
    limit: cfg.limit || 0,
    showAll: cfg.mode === 'review'
  };
  renderExam();
  go('exam');
  if(EX.limit) startTimer();
}

let timerHandle = null;
function startTimer(){
  clearInterval(timerHandle);
  timerHandle = setInterval(()=>{
    if(!EX || !EX.limit) return;
    const left = EX.limit - Math.floor((Date.now()-EX.startAt)/1000);
    const el = $('#timerBox');
    if(left <= 0){ clearInterval(timerHandle); finishExam(); return; }
    if(el){
      const m = Math.floor(left/60), s = left%60;
      el.textContent = (m<10?'0':'')+m + ':' + (s<10?'0':'')+s;
      el.style.color = left < 300 ? 'var(--err)' : 'var(--acc)';
    }
  }, 500);
}

function renderExam(){
  if(!EX) return;
  const q = EX.items[EX.idx];
  const total = EX.items.length;
  const doneN = Object.keys(EX.judged).length;
  const pct = Math.round(doneN/total*100);

  let h = '<div id="examTop">' +
    '<div class="title">' + esc(EX.title) + '</div>' +
    '<div class="prog"><i style="width:' + pct + '%"></i></div>' +
    '<div class="cnt">' + (EX.idx+1) + ' / ' + total + '</div>' +
    (EX.limit ? '<div class="timer" id="timerBox">--:--</div>' : '') +
    '<button class="btn ghost" onclick="finishExam()" style="padding:5px 12px;font-size:13px">交卷</button>' +
  '</div>';

  h += renderQ(q);
  h += '<div class="btnrow">' +
    '<button class="btn ghost" onclick="navQ(-1)" ' + (EX.idx===0?'disabled':'') + '>← 上一题</button>';
  if(!EX.judged[q.id]){
    h += '<button class="btn" onclick="submitQ()">提交答案</button>';
  }else{
    h += '<button class="btn" onclick="navQ(1)">下一题 →</button>';
  }
  h += '<button class="btn ghost" onclick="toggleFav(\'' + q.id + '\')">' + (S.fav[q.id]?'★ 已收藏':'☆ 收藏') + '</button>';
  h += '</div>';

  /* 答题卡 */
  h += '<div class="sec-title">答题卡</div><div style="display:flex;flex-wrap:wrap;gap:7px">';
  EX.items.forEach((it,i)=>{
    let cls = 'background:var(--bg2);border:1px solid var(--line);color:var(--tx2)';
    if(EX.judged[it.id]) cls = S.done[it.id] && S.done[it.id].ok
      ? 'background:rgba(63,185,80,.2);border:1px solid var(--ok);color:var(--ok)'
      : 'background:rgba(248,81,73,.18);border:1px solid var(--err);color:var(--err)';
    else if(EX.ans[it.id] !== undefined) cls = 'background:rgba(78,161,255,.18);border:1px solid var(--acc);color:var(--acc)';
    if(i===EX.idx) cls += ';box-shadow:0 0 0 2px var(--acc)';
    h += '<button onclick="jumpQ(' + i + ')" style="' + cls + ';width:38px;height:34px;border-radius:7px;cursor:pointer;font-family:Consolas,monospace;font-size:12.5px">' + (i+1) + '</button>';
  });
  h += '</div>';

  $('#v-exam').innerHTML = h;
  restoreInput(q);
  if(EX.limit){
    const el = $('#timerBox');
    if(el){ const left = EX.limit - Math.floor((Date.now()-EX.startAt)/1000); const m=Math.floor(left/60), s=left%60; el.textContent=(m<10?'0':'')+m+':'+(s<10?'0':'')+s; }
  }
}

function renderQ(q){
  const judged = EX.judged[q.id];
  const ua = EX.ans[q.id];
  let h = '<div class="q">';
  h += '<div class="qhead"><div class="idx">' + (EX.idx+1) + '</div><div>' +
    '<div class="qt">' + esc(q.q) + '<span class="tag">' + (TYPE_NAME[q.t]||'') + '</span>' +
    (q.chapLabel?'<span class="tag">'+esc(q.chapLabel)+'</span>':'') + '</div></div></div>';

  if(q.t === 'single' || q.t === 'multi'){
    h += '<div class="opts" id="optBox">';
    q.o.forEach((o,i)=>{
      let cls = 'opt';
      if(judged){
        cls += ' lock';
        const correct = q.t==='single' ? (i===q.a) : (q.a.indexOf(i)>=0);
        const picked = q.t==='single' ? (ua===i) : (Array.isArray(ua) && ua.indexOf(i)>=0);
        if(correct) cls += ' right';
        else if(picked) cls += ' wrong';
      } else {
        const picked = q.t==='single' ? (ua===i) : (Array.isArray(ua) && ua.indexOf(i)>=0);
        if(picked) cls += ' sel';
      }
      h += '<div class="' + cls + '" data-i="' + i + '" onclick="pickOpt(' + i + ')">' +
        '<span class="k">' + LETTERS[i] + '</span><span>' + esc(o) + '</span></div>';
    });
    h += '</div>';
    if(q.t === 'multi' && !judged) h += '<div style="font-size:12px;color:var(--tx3);margin-top:8px">多选题：可选择多个选项</div>';
  }
  else if(q.t === 'bool'){
    h += '<div class="opts" id="optBox">';
    [['正确',true],['错误',false]].forEach(([label,val],i)=>{
      let cls = 'opt';
      if(judged){
        cls += ' lock';
        if(q.a === val) cls += ' right';
        else if(ua === val) cls += ' wrong';
      } else if(ua === val) cls += ' sel';
      h += '<div class="' + cls + '" data-i="' + i + '" onclick="pickBool(' + val + ')">' +
        '<span class="k">' + (val?'√':'×') + '</span><span>' + label + '</span></div>';
    });
    h += '</div>';
  }
  else if(q.t === 'fill'){
    h += '<input class="fillbox" id="inp" placeholder="请输入答案（可按参考答案自行核对）" ' + (judged?'disabled':'') + '>';
  }
  else if(q.t === 'short'){
    h += '<textarea class="fillbox shortbox" id="inp" placeholder="请在此作答，提交后可对照参考答案自评" ' + (judged?'disabled':'') + '></textarea>';
  }

  if(judged) h += renderExp(q, ua);
  h += '</div>';
  return h;
}

function renderExp(q, ua){
  const ok = S.done[q.id] ? S.done[q.id].ok : false;
  let h = '<div class="exp ' + (ok?'ok':'bad') + '">';
  h += '<span class="lb">' + (ok?'✔ 回答正确':'✘ 回答错误') + '</span>';
  let ansTxt = '';
  if(q.t==='single') ansTxt = LETTERS[q.a] + '. ' + q.o[q.a];
  else if(q.t==='multi') ansTxt = q.a.map(i=>LETTERS[i]).join('') + '. ' + q.a.map(i=>q.o[i]).join('；');
  else if(q.t==='bool') ansTxt = q.a ? '正确（√）' : '错误（×）';
  else if(q.t==='fill') ansTxt = (Array.isArray(q.a)? q.a[0] : q.a);
  else ansTxt = q.a;
  h += '<div style="margin:6px 0 8px"><b>参考答案：</b>' + esc(ansTxt) + '</div>';
  if(q.e) h += '<div style="color:var(--tx2)"><b>解析：</b>' + esc(q.e) + '</div>';
  if(q.t==='fill' || q.t==='short'){
    h += '<div class="judge" style="margin-top:12px">' +
      '<button class="btn ok" onclick="selfJudge(true)">我答对了 ✓</button>' +
      '<button class="btn ghost" onclick="selfJudge(false)">答错了 ✗</button></div>';
  }
  h += '</div>';
  return h;
}

function restoreInput(q){
  const inp = $('#inp');
  if(inp){
    const v = EX.ans[q.id];
    if(v !== undefined) inp.value = v;
    inp.oninput = function(){ EX.ans[q.id] = this.value; };
  }
  const ob = $('#optBox');
  if(ob && !EX.judged[q.id]){
    const ua = EX.ans[q.id];
    if(ua !== undefined){
      ob.querySelectorAll('.opt').forEach((el,i)=>{ el.classList.toggle('sel', q.t==='multi' ? (Array.isArray(ua)&&ua.indexOf(i)>=0) : ua===i); });
    }
  }
}

function pickOpt(i){
  const q = EX.items[EX.idx];
  if(EX.judged[q.id]) return;
  if(q.t === 'single'){ EX.ans[q.id] = i; }
  else {
    let arr = Array.isArray(EX.ans[q.id]) ? EX.ans[q.id].slice() : [];
    const p = arr.indexOf(i);
    if(p>=0) arr.splice(p,1); else arr.push(i);
    arr.sort((a,b)=>a-b);
    EX.ans[q.id] = arr;
  }
  document.querySelectorAll('#optBox .opt').forEach((el,k)=>{
    const ua = EX.ans[q.id];
    el.classList.toggle('sel', q.t==='multi' ? (Array.isArray(ua)&&ua.indexOf(k)>=0) : ua===k);
  });
}

function pickBool(v){
  const q = EX.items[EX.idx];
  if(EX.judged[q.id]) return;
  EX.ans[q.id] = v;
  document.querySelectorAll('#optBox .opt').forEach((el,k)=>{
    el.classList.toggle('sel', (k===0&&v===true)||(k===1&&v===false));
  });
}

function submitQ(){
  const q = EX.items[EX.idx];
  const ua = EX.ans[q.id];
  if(ua === undefined || (typeof ua === 'string' && !ua.trim()) || (Array.isArray(ua) && !ua.length)){
    toast('请先作答'); return;
  }
  let ok = false;
  if(q.t === 'single') ok = (ua === q.a);
  else if(q.t === 'multi'){
    const A = q.a.slice().sort((a,b)=>a-b), U = ua.slice().sort((a,b)=>a-b);
    ok = A.length===U.length && A.every((v,i)=>v===U[i]);
  }
  else if(q.t === 'bool') ok = (ua === q.a);
  else if(q.t === 'fill') ok = similarity(ua, q.a) >= 0.8;
  else ok = true; // 简答题默认先判对，由用户自评

  EX.judged[q.id] = true;
  recordAnswer(q, ok);
  renderExam();
  if((q.t==='fill') && !ok){
    // 保留作答内容
    const inp = $('#inp'); if(inp) inp.value = ua;
  }
}

function selfJudge(ok){
  const q = EX.items[EX.idx];
  recordAnswer(q, ok, true);
  renderExam();
}

function recordAnswer(q, ok, rejudge){
  const prev = S.done[q.id];
  if(!rejudge){
    if(prev) return; // 已记录过的不重复累计
    if(ok){ S.totalRight = (S.totalRight||0)+1; }
    S.totalDone = (S.totalDone||0)+1;
  }else{
    if(prev && prev.ok !== ok){
      S.totalRight = (S.totalRight||0) + (ok?1:-1);
    }
  }
  S.done[q.id] = {ok: !!ok, t: Date.now()};
  if(!ok) S.wrong[q.id] = {n: ((S.wrong[q.id]||{}).n||0)+1, t: Date.now()};
  else if(S.wrong[q.id]) delete S.wrong[q.id];
  const day = new Date().toISOString().slice(0,10);
  S.days[day] = (S.days[day]||0)+1;
  save();
}

function navQ(d){
  const n = EX.idx + d;
  if(n < 0) return;
  if(n >= EX.items.length){ finishExam(); return; }
  EX.idx = n; renderExam();
}
function jumpQ(i){ EX.idx = i; renderExam(); }

function toggleFav(id){
  if(S.fav[id]) delete S.fav[id]; else S.fav[id] = Date.now();
  save();
  toast(S.fav[id] ? '已加入收藏' : '已取消收藏');
  renderExam();
}

/* ---------------- 交卷 ---------------- */
function finishExam(){
  clearInterval(timerHandle);
  if(!EX) return;
  const total = EX.items.length;
  const doneN = Object.keys(EX.judged).length;
  let right = 0, wrong = 0;
  EX.items.forEach(q=>{ if(EX.judged[q.id]){ if(S.done[q.id] && S.done[q.id].ok) right++; else wrong++; } });
  const used = Math.floor((Date.now()-EX.startAt)/1000);
  const pct = doneN ? Math.round(right/doneN*100) : 0;

  let h = '<div class="scoreCard">' +
    '<div class="big ' + (pct>=80?'pass':'fail') + '">' + pct + '<span style="font-size:24px">分</span></div>' +
    '<div class="sub">' + esc(EX.title) + ' · ' + (pct>=80?'优秀，继续保持！':(pct>=60?'及格，还需巩固':'不及格，请重点复习')) + '</div>' +
    '<div class="bk">' +
      '<div><b style="color:var(--ok)">' + right + '</b><span>答对</span></div>' +
      '<div><b style="color:var(--err)">' + wrong + '</b><span>答错</span></div>' +
      '<div><b>' + doneN + '/' + total + '</b><span>已答</span></div>' +
      '<div><b>' + fmtDur(used) + '</b><span>用时</span></div>' +
    '</div>' +
    '<div class="btnrow" style="justify-content:center">' +
      '<button class="btn" onclick="renderReview()">查看解析</button>' +
      '<button class="btn ghost" onclick="retryExam()">再练一次</button>' +
      '<button class="btn ghost" onclick="go(\'home\')">返回首页</button>' +
    '</div></div>';

  h += '<div id="reviewBox"></div>';
  $('#v-exam').innerHTML = h;
  EX.finished = true;
  window.scrollTo({top:0,behavior:'instant'});
}

function fmtDur(s){ const m=Math.floor(s/60); return m + '分' + (s%60) + '秒'; }

function renderReview(){
  const box = $('#reviewBox');
  if(!box) return;
  let h = '';
  EX.items.forEach((q,i)=>{
    const judged = EX.judged[q.id];
    const ua = EX.ans[q.id];
    h += '<div class="q">';
    h += '<div class="qhead"><div class="idx" style="background:' + (S.done[q.id]&&S.done[q.id].ok?'var(--ok)':(judged?'var(--err)':'var(--tx3)')) + '">' + (i+1) + '</div><div>' +
      '<div class="qt">' + esc(q.q) + '<span class="tag">' + (TYPE_NAME[q.t]||'') + '</span></div></div></div>';
    if(q.t==='single'||q.t==='multi'){
      h += '<div class="opts">';
      q.o.forEach((o,k)=>{
        let cls='opt lock';
        const correct = q.t==='single' ? (k===q.a) : (q.a.indexOf(k)>=0);
        const picked = q.t==='single' ? (ua===k) : (Array.isArray(ua)&&ua.indexOf(k)>=0);
        if(correct) cls+=' right'; else if(picked) cls+=' wrong';
        h += '<div class="'+cls+'"><span class="k">'+LETTERS[k]+'</span><span>'+esc(o)+'</span></div>';
      });
      h += '</div>';
    } else if(q.t==='bool'){
      h += '<div class="exp" style="border-left-color:var(--acc)"><b>正确答案：</b>' + (q.a?'正确（√）':'错误（×）') + '</div>';
    } else {
      h += '<div class="exp" style="border-left-color:var(--acc)"><span class="lb">你的作答</span>' + esc(ua || '（未作答）') + '</div>';
      h += '<div class="exp" style="border-left-color:var(--ok)"><span class="lb">参考答案</span>' + esc(Array.isArray(q.a)?q.a[0]:q.a) + '</div>';
    }
    if(q.e) h += '<div class="exp"><span class="lb">解析</span>' + esc(q.e) + '</div>';
    h += '</div>';
  });
  box.innerHTML = h;
}

function retryExam(){
  if(!EX) return;
  const items = shuffle(EX.items);
  runExam({title: EX.title, items, mode: EX.mode, limit: EX.limit});
}

/* ---------------- 错题本 ---------------- */
function renderWrong(){
  const ids = Object.keys(S.wrong).sort((a,b)=>(S.wrong[b].t||0)-(S.wrong[a].t||0));
  let h = '<div class="sec-title">错题本（' + ids.length + ' 题）</div>';
  if(!ids.length){
    h += '<div class="empty"><div class="ic">🎉</div><div>还没有错题，继续保持！</div></div>';
    $('#v-wrong').innerHTML = h; return;
  }
  h += '<div class="btnrow" style="margin-bottom:16px">' +
    '<button class="btn" onclick="practiceWrong()">开始重练（' + ids.length + ' 题）</button>' +
    '<button class="btn ghost" onclick="clearWrong()">清空错题本</button></div>';
  ids.forEach(id=>{
    const q = MAP[id]; if(!q) return;
    h += '<div class="listItem" onclick="viewQ(\'' + id + '\')">' +
      '<div class="n">错' + (S.wrong[id].n||1) + '次</div>' +
      '<div class="c">' + esc(q.q) + '</div>' +
      '<div class="d">' + esc(q.chapLabel||'') + '</div></div>';
  });
  $('#v-wrong').innerHTML = h;
}
function clearWrong(){ if(confirm('确定清空错题本？')){ S.wrong={}; save(); renderWrong(); toast('已清空'); } }
function practiceWrong(){
  const ids = Object.keys(S.wrong);
  const items = ids.map(id=>MAP[id]).filter(Boolean);
  if(!items.length) return;
  runExam({title:'错题重练', items:shuffle(items), mode:'practice'});
}

/* ---------------- 收藏 ---------------- */
function renderFav(){
  const ids = Object.keys(S.fav).sort((a,b)=>S.fav[b]-S.fav[a]);
  let h = '<div class="sec-title">我的收藏（' + ids.length + ' 题）</div>';
  if(!ids.length){
    h += '<div class="empty"><div class="ic">☆</div><div>还没有收藏题目</div></div>';
    $('#v-fav').innerHTML = h; return;
  }
  h += '<div class="btnrow" style="margin-bottom:16px"><button class="btn" onclick="practiceFav()">练习收藏题</button></div>';
  ids.forEach(id=>{
    const q = MAP[id]; if(!q) return;
    h += '<div class="listItem" onclick="viewQ(\'' + id + '\')">' +
      '<div class="n">★</div>' +
      '<div class="c">' + esc(q.q) + '</div>' +
      '<div class="d">' + esc(q.chapLabel||'') + '</div></div>';
  });
  $('#v-fav').innerHTML = h;
}
function practiceFav(){
  const items = Object.keys(S.fav).map(id=>MAP[id]).filter(Boolean);
  if(!items.length) return;
  runExam({title:'收藏题练习', items:shuffle(items), mode:'practice'});
}

/* ---------------- 单题查看 ---------------- */
function viewQ(id){
  const q = MAP[id]; if(!q) return;
  runExam({title:'题目详情', items:[q], mode:'review'});
  // 自动展示答案
  EX.ans[id] = (q.t==='single'? q.a : (q.t==='multi'? q.a.slice() : (q.t==='bool'? q.a : '（查看参考答案）')));
  EX.judged[id] = true;
  renderExam();
}

/* ---------------- 搜索 ---------------- */
function renderSearch(){
  const h = '<div class="sec-title">题目搜索</div>' +
    '<div class="searchbar"><input id="sInput" placeholder="输入关键词，如 chmod、/etc/passwd、shell、权限…" oninput="doSearch()"></div>' +
    '<div id="sResult"></div>';
  $('#v-search').innerHTML = h;
  setTimeout(()=>{ const el=$('#sInput'); if(el) el.focus(); },50);
}
function doSearch(){
  const kw = ($('#sInput').value||'').trim().toLowerCase();
  const box = $('#sResult');
  if(!kw){ box.innerHTML = '<div class="empty"><div class="ic">🔍</div><div>输入关键词开始搜索</div></div>'; return; }
  const hits = ALL.filter(q=>{
    const txt = [q.q, q.e, Array.isArray(q.a)?q.a.join(' '):q.a, (q.o||[]).join(' ')].join(' ').toLowerCase();
    return txt.indexOf(kw) >= 0;
  }).slice(0, 120);
  if(!hits.length){ box.innerHTML = '<div class="empty"><div class="ic">😶</div><div>没有找到相关题目</div></div>'; return; }
  let h = '<div style="font-size:13px;color:var(--tx3);margin-bottom:12px">找到 ' + hits.length + ' 道题目</div>';
  hits.forEach(q=>{
    h += '<div class="listItem" onclick="viewQ(\'' + q.id + '\')">' +
      '<div class="n">' + (TYPE_NAME[q.t]||'').slice(0,2) + '</div>' +
      '<div class="c">' + esc(q.q) + '</div>' +
      '<div class="d">' + esc(q.chapLabel||'') + '</div></div>';
  });
  box.innerHTML = h;
}

/* ---------------- 统计 ---------------- */
function renderStats(){
  const doneN = Object.keys(S.done).length;
  const rightN = Object.values(S.done).filter(d=>d.ok).length;
  const acc = doneN? Math.round(rightN/doneN*100):0;
  let h = '<div class="sec-title">学习统计</div>';
  h += '<div class="scoreCard"><div class="big ' + (acc>=80?'pass':'') + '">' + acc + '<span style="font-size:24px">%</span></div>' +
    '<div class="sub">总体正确率</div>' +
    '<div class="bk">' +
      '<div><b>' + doneN + '</b><span>已做题数</span></div>' +
      '<div><b style="color:var(--ok)">' + rightN + '</b><span>答对</span></div>' +
      '<div><b style="color:var(--err)">' + (doneN-rightN) + '</b><span>答错</span></div>' +
      '<div><b>' + Object.keys(S.wrong).length + '</b><span>待巩固</span></div>' +
    '</div></div>';

  h += '<div class="sec-title">各章掌握度</div>';
  QB.chapters.forEach(ch=>{
    const st = chapStats(ch);
    const pct = st.done ? Math.round(st.right/st.done*100) : 0;
    const cov = st.total ? Math.round(st.done/st.total*100) : 0;
    h += '<div class="listItem" style="cursor:default">' +
      '<div class="n" style="min-width:52px">' + esc(ch.label) + '</div>' +
      '<div class="c" style="display:block">' +
        '<div style="display:flex;justify-content:space-between;font-size:13.5px;margin-bottom:6px">' +
          '<span>' + esc(ch.title) + '</span>' +
          '<span style="color:var(--tx3);font-family:Consolas,monospace">' + st.done + '/' + st.total + ' · 正确率 ' + pct + '%</span>' +
        '</div>' +
        '<div class="bar"><i style="width:' + cov + '%"></i></div>' +
      '</div></div>';
  });

  h += '<div class="sec-title">最近 14 天练习量</div><div style="display:flex;gap:5px;align-items:flex-end;height:120px;padding:10px 0">';
  const days = [];
  for(let i=13;i>=0;i--){
    const d = new Date(Date.now()-i*86400000).toISOString().slice(0,10);
    days.push({d, n: S.days[d]||0});
  }
  const mx = Math.max(1, ...days.map(x=>x.n));
  days.forEach(x=>{
    const hgt = Math.max(3, Math.round(x.n/mx*90));
    h += '<div style="flex:1;text-align:center">' +
      '<div style="height:' + hgt + 'px;background:' + (x.n?'var(--acc)':'var(--bg3)') + ';border-radius:4px;margin-bottom:4px" title="' + x.d + '：' + x.n + ' 题"></div>' +
      '<div style="font-size:10px;color:var(--tx3)">' + x.d.slice(5) + '</div></div>';
  });
  h += '</div>';

  h += '<div class="btnrow"><button class="btn ghost" onclick="resetAll()">重置全部学习记录</button></div>';
  $('#v-stats').innerHTML = h;
}
function resetAll(){
  if(confirm('确定要清空所有学习记录（含错题、收藏、统计）吗？此操作不可恢复。')){
    S = {wrong:{}, fav:{}, done:{}, theme:S.theme, totalRight:0, totalDone:0, days:{}};
    save(); go('home'); toast('已重置');
  }
}

/* ---------------- 主题 ---------------- */
function applyTheme(){
  document.body.classList.toggle('light', S.theme==='light');
}
$('#themeBtn').addEventListener('click', ()=>{
  S.theme = S.theme==='light' ? 'dark' : 'light';
  applyTheme(); save();
});

/* ---------------- 键盘 ---------------- */
document.addEventListener('keydown', e=>{
  if(curView !== 'exam' || !EX || EX.finished) return;
  if(['INPUT','TEXTAREA'].indexOf(document.activeElement.tagName) >= 0) return;
  const k = e.key.toUpperCase();
  if(k.length===1 && k>='A' && k<='H'){
    const q = EX.items[EX.idx];
    if(q.t==='single'||q.t==='multi'){ const i = k.charCodeAt(0)-65; if(i < q.o.length) pickOpt(i); }
  } else if(e.key==='Enter'){ submitQ(); }
  else if(e.key==='ArrowRight'){ navQ(1); }
  else if(e.key==='ArrowLeft'){ navQ(-1); }
});

/* ---------------- 启动 ---------------- */
buildIndex();
applyTheme();
go('home');

/* 深链接：index.html#c3 直接进入第3章；#exam1 进入真题1 */
(function(){
  const h = (location.hash||'').replace('#','');
  if(!h) return;
  if(/^c\d+$/.test(h)){ const n = parseInt(h.slice(1),10); if(QB.chapters.some(c=>c.no===n)) startChapter(n); }
  else if(/^exam\d+$/.test(h)){ if(QB.exams.some(e=>e.id===h)) startExam(h); }
})();
window.QB = QB;
window.getEX = function(){ return EX; };
window.getS = function(){ return S; };
window.go = go;
window.startChapter = startChapter;
window.quickAll = quickAll;
window.mockExam = mockExam;
window.goExamList = goExamList;
window.startExam = startExam;
window.pickOpt = pickOpt;
window.pickBool = pickBool;
window.submitQ = submitQ;
window.selfJudge = selfJudge;
window.navQ = navQ;
window.jumpQ = jumpQ;
window.finishExam = finishExam;
window.renderReview = renderReview;
window.retryExam = retryExam;
window.toggleFav = toggleFav;
window.practiceWrong = practiceWrong;
window.clearWrong = clearWrong;
window.practiceFav = practiceFav;
window.viewQ = viewQ;
window.doSearch = doSearch;
window.resetAll = resetAll;

})();
