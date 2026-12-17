(function(){
"use strict";
var DATA = window.LINUX_DATA || {questions:[],chapters:[],papers:[],meta:{}};
var QS = DATA.questions || [];
var BY_ID = {};
QS.forEach(function(q){ BY_ID[q.id] = q; });
var LS_KEY = "linux-quiz-state-v2";
var DEFAULT_STATE = {version:2, migrated119:true, answers:{}, bookmarks:[], wrong:{}, activity:{}, settings:{instant:true, theme:"light", font:"normal"}, mockHistory:[], lastQuestionId:null};
var state = loadState();
var view = {name:"home"};
var session = null;
var mockTimer = null;
var toastTimer = null;

var ID_MIGRATION_119 = {
  "p3-022":"p3-024", "p3-024":"p3-025", "p3-025":"p3-026",
  "p4-016":"p4-017", "p4-017":"p4-018", "p4-018":"p4-019", "p4-019":"p4-020",
  "p4-020":"p4-021", "p4-021":"p4-022", "p4-022":"p4-023", "p4-023":"p4-024"
};
function migrateState119(out){
  if(out.migrated119) return false;
  var newAns = {};
  Object.keys(out.answers).forEach(function(k){
    var nk = ID_MIGRATION_119[k] || k;
    newAns[nk] = out.answers[k];
  });
  out.answers = newAns;
  var newWrong = {};
  Object.keys(out.wrong).forEach(function(k){
    var nk = ID_MIGRATION_119[k] || k;
    newWrong[nk] = out.wrong[k];
  });
  out.wrong = newWrong;
  var seenBm = {}, newBm = [];
  out.bookmarks.forEach(function(k){
    var nk = ID_MIGRATION_119[k] || k;
    if(!seenBm[nk]){ seenBm[nk] = 1; newBm.push(nk); }
  });
  out.bookmarks = newBm;
  if(out.lastQuestionId && ID_MIGRATION_119[out.lastQuestionId]) out.lastQuestionId = ID_MIGRATION_119[out.lastQuestionId];
  out.migrated119 = true;
  return true;
}

function clone(o){ return JSON.parse(JSON.stringify(o)); }
function loadState(){
  try{
    var raw = localStorage.getItem(LS_KEY);
    if(!raw) return clone(DEFAULT_STATE);
    var s = JSON.parse(raw) || {};
    var out = clone(DEFAULT_STATE);
    out.migrated119 = !!s.migrated119;
    out.answers = s.answers || {};
    out.bookmarks = Array.isArray(s.bookmarks) ? s.bookmarks : [];
    out.wrong = s.wrong || {};
    out.activity = s.activity || {};
    out.settings = Object.assign(out.settings, s.settings || {});
    out.mockHistory = Array.isArray(s.mockHistory) ? s.mockHistory : [];
    out.lastQuestionId = s.lastQuestionId || null;
    if(migrateState119(out)){
      try{ localStorage.setItem(LS_KEY, JSON.stringify(out)); }catch(e2){}
    }
    return out;
  }catch(e){ return clone(DEFAULT_STATE); }
}
function save(){
  try{ localStorage.setItem(LS_KEY, JSON.stringify(state)); }
  catch(e){ toast("当前浏览器未允许本地存储，进度只保存在本页内存中"); }
}
function qsel(sel, root){ return (root||document).querySelector(sel); }
function qselAll(sel, root){ return Array.prototype.slice.call((root||document).querySelectorAll(sel)); }
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function pad2(n){ return n<10?"0"+n:String(n); }
function todayKey(){ var d = new Date(); return d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate()); }
function toast(msg){
  var t = qsel("#toast"); if(!t) return;
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(function(){ t.classList.remove("show"); }, 2200);
}
function applyTheme(t){
  if(t!=="dark" && t!=="light") t = "light";
  document.documentElement.setAttribute("data-theme", t);
  try{ localStorage.setItem("linux-quiz-theme", t); }catch(e){}
  state.settings.theme = t;
  var icon = qsel("#themeIcon");
  if(icon){
    icon.innerHTML = t==="dark"
      ? '<path d="M20.8 13.1A8.2 8.2 0 0 1 10.9 3.2 8.5 8.5 0 1 0 20.8 13.1z"/>'
      : '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>';
  }
}
function applyFont(f){ document.body.classList.toggle("font-large", f==="large"); state.settings.font = f; }
function stopMockTimer(){ if(mockTimer){ clearInterval(mockTimer); mockTimer = null; } }
function closeDrawer(){ document.body.classList.remove("drawer-open"); }
function shuffle(a){ var r = a.slice(); for(var i=r.length-1;i>0;i--){ var j = Math.floor(Math.random()*(i+1)); var t=r[i]; r[i]=r[j]; r[j]=t; } return r; }

function isAnsweredRecord(a){
  if(!a) return false;
  return !!(a.answeredAt || a.correct!==undefined || a.selfScore!==undefined || a.viewed);
}

function computeStats(){
  var answered=0, objAns=0, objCorrect=0, selfAns=0, todayCount=0;
  QS.forEach(function(q){
    var a = state.answers[q.id];
    if(!isAnsweredRecord(a)) return;
    answered++;
    if(q.isObjective && a.correct!==undefined){ objAns++; if(a.correct) objCorrect++; }
    else if(!q.isObjective) selfAns++;
  });
  var today = todayKey();
  todayCount = state.activity[today] || 0;
  var chapters = DATA.chapters.map(function(c){
    var qs = QS.filter(function(q){ return q.part==="chapter" && q.chapter===c.num; });
    var ans=0, objn=0, objc=0;
    qs.forEach(function(q){
      var a = state.answers[q.id];
      if(!isAnsweredRecord(a)) return;
      ans++;
      if(q.isObjective && a.correct!==undefined){ objn++; if(a.correct) objc++; }
    });
    return {num:c.num, name:c.name, total:qs.length, answered:ans, objAns:objn, objCorrect:objc, accuracy: objn?Math.round(objc/objn*100):null};
  });
  var last7 = [];
  for(var i=6;i>=0;i--){
    var d = new Date(Date.now()-i*86400000);
    var k = d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate());
    last7.push({key:k, count:state.activity[k]||0, label:(d.getMonth()+1)+"/"+d.getDate()});
  }
  var streak = 0;
  for(var s=0;s<400;s++){
    var dd = new Date(Date.now()-s*86400000);
    var kk = dd.getFullYear()+"-"+pad2(dd.getMonth()+1)+"-"+pad2(dd.getDate());
    if(state.activity[kk]) streak++;
    else if(s>0) break;
  }
  return {
    answered: answered, progress: QS.length?Math.round(answered/QS.length*100):0,
    objAns: objAns, objCorrect: objCorrect,
    accuracy: objAns?Math.round(objCorrect/objAns*100):null,
    selfAns: selfAns, wrongCount: Object.keys(state.wrong).length,
    todayCount: todayCount, streak: streak, last7: last7, chapters: chapters
  };
}

function renderNav(){
  var st = computeStats();
  var t = qsel("#navTotal"); if(t) t.textContent = QS.length;
  var w = qsel("#navWrong"); if(w) w.textContent = st.wrongCount;
  var f = qsel("#navFav"); if(f) f.textContent = state.bookmarks.length;
  var pt = qsel("#sideProgressText"); if(pt) pt.textContent = st.answered+" / "+QS.length;
  var pb = qsel("#sideProgressBar"); if(pb) pb.style.width = st.progress+"%";
  var sa = qsel("#sideAccuracy"); if(sa) sa.textContent = st.accuracy===null?"—":st.accuracy+"%";
  qselAll(".nav-item").forEach(function(el){
    el.classList.toggle("active", el.getAttribute("data-nav")===view.name);
  });
}

function goHome(){ stopMockTimer(); view={name:"home"}; session=null; closeDrawer(); window.scrollTo(0,0); render(); }
function navTo(name){
  if(name==="home"){ goHome(); return; }
  if(name==="chapter"){ stopMockTimer(); view={name:"chapters"}; closeDrawer(); window.scrollTo(0,0); render(); return; }
  if(name==="papers"){ stopMockTimer(); view={name:"papers"}; closeDrawer(); window.scrollTo(0,0); render(); return; }
  if(name==="random"){
    var ids = shuffle(QS).slice(0,20).map(function(q){ return q.id; });
    startSession(ids, {title:"随机练习 · 20 题", mode:"random"}); return;
  }
  if(name==="wrong"){ stopMockTimer(); view={name:"wrong"}; closeDrawer(); window.scrollTo(0,0); render(); return; }
  if(name==="favorites"){ stopMockTimer(); view={name:"favorites"}; closeDrawer(); window.scrollTo(0,0); render(); return; }
  if(name==="mock"){ stopMockTimer(); view={name:"mock-intro"}; closeDrawer(); window.scrollTo(0,0); render(); return; }
  if(name==="stats"){ stopMockTimer(); view={name:"stats"}; closeDrawer(); window.scrollTo(0,0); render(); return; }
  if(name==="settings"){ openSettings(); return; }
  goHome();
}

function startSession(ids, opts){
  opts = opts || {};
  var list = ids.filter(function(id){ return !!BY_ID[id]; });
  if(!list.length){ toast("这里还没有题目"); return; }
  stopMockTimer();
  session = {ids:list, index:0, mode:opts.mode||"practice", title:opts.title||"练习", startedAt:Date.now(),
             locked:{}, selected:{}, revealed:{}, correct:{}, self:{}, drafts:{}, viewed:{}, submitted:false,
             duration:opts.duration||0, selfScores:{}};
  view = {name:"practice"};
  closeDrawer(); window.scrollTo(0,0); render();
}
function currentQ(){ return session ? BY_ID[session.ids[session.index]] : null; }
function gotoQuestion(i){
  if(!session) return;
  if(i<0) i=0; if(i>=session.ids.length) i=session.ids.length-1;
  session.index = i; state.lastQuestionId = session.ids[i]; save();
  window.scrollTo(0,0); render();
}
function bumpActivity(){ var k = todayKey(); state.activity[k] = (state.activity[k]||0)+1; }
function recordObjective(q, selected, correct, viewed){
  var a = state.answers[q.id] || {};
  a.selected = selected; a.correct = correct; a.viewed = !!viewed; a.answeredAt = Date.now(); a.attempts = (a.attempts||0)+1;
  state.answers[q.id] = a;
  if(correct) delete state.wrong[q.id]; else state.wrong[q.id] = true;
  state.lastQuestionId = q.id; bumpActivity(); save();
}
function recordSelf(q, score){
  var a = state.answers[q.id] || {};
  a.selfScore = score; a.answeredAt = Date.now(); a.attempts = (a.attempts||0)+1;
  state.answers[q.id] = a;
  state.lastQuestionId = q.id; bumpActivity(); save();
}
function recordViewed(q){
  var a = state.answers[q.id] || {};
  a.viewed = true; a.answeredAt = Date.now(); a.attempts = (a.attempts||0)+1;
  state.answers[q.id] = a; state.lastQuestionId = q.id; bumpActivity(); save();
}
function toggleBookmark(id){
  var i = state.bookmarks.indexOf(id);
  if(i>=0) state.bookmarks.splice(i,1); else state.bookmarks.push(id);
  save(); toast(i>=0?"已取消收藏":"已加入收藏"); render();
}

/* ---------- 首页 ---------- */
function renderHome(){
  var st = computeStats();
  var pct = st.progress;
  var circ = 2*Math.PI*50;
  var off = circ*(1-pct/100);
  var last = state.lastQuestionId && BY_ID[state.lastQuestionId];
  var chapterCards = DATA.chapters.map(function(c){
    var cs = st.chapters.filter(function(x){ return x.num===c.num; })[0] || {answered:0,total:c.total,accuracy:null};
    var p = cs.total ? Math.round(cs.answered/cs.total*100) : 0;
    return '<button class="chapter-card" data-action="chapter" data-chapter="'+c.num+'">'
      +'<div class="num">'+pad2(c.num)+'</div>'
      +'<h3>'+esc(c.name)+'</h3>'
      +'<div class="en">'+esc(c.en)+'</div>'
      +'<div class="desc">'+esc(c.desc)+'</div>'
      +'<div class="chapter-bar"><span style="width:'+p+'%"></span></div>'
      +'<div class="chapter-foot"><span class="pill">'+cs.total+' 题</span><span>'+(cs.accuracy===null?"未开始":cs.accuracy+"% 正确率")+'</span><span>'+cs.answered+' / '+cs.total+'</span></div>'
      +'</button>';
  }).join("");
  var paperCards = DATA.papers.map(function(p){
    var pqs = QS.filter(function(q){ return q.part==="paper" && q.paperNo===p.no; });
    var pdone = pqs.filter(function(q){ return isAnsweredRecord(state.answers[q.id]); }).length;
    var ppct = pqs.length ? Math.round(pdone/pqs.length*100) : 0;
    return '<button class="paper-card" data-action="paper" data-paper="'+p.no+'">'
      +'<div class="num">'+pad2(p.no)+'</div>'
      +'<h3>'+esc(p.title)+'</h3>'
      +'<div class="en">'+esc(p.en)+' · '+p.total+' 题</div>'
      +'<div class="desc">'+esc(p.desc)+'</div>'
      +'<div class="chapter-bar"><span style="width:'+ppct+'%"></span></div>'
      +'<div class="chapter-foot"><span class="pill">'+pdone+' / '+pqs.length+' 已做</span><span>'+(ppct?ppct+"%":"含标准答案")+'</span></div>'
      +'</button>';
  }).join("");
  var heroStats = '<div class="hero-stats">'
    +'<div class="hero-stat"><b>'+DATA.meta.total+'</b><span>总题量</span></div>'
    +'<div class="hero-stat"><b>'+DATA.chapters.length+'</b><span>章覆盖</span></div>'
    +'<div class="hero-stat"><b>'+DATA.meta.objectiveTotal+'</b><span>客观题</span></div>'
    +'<div class="hero-stat"><b>'+DATA.meta.yuketangTotal+'</b><span>雨课堂原题</span></div>'
    +'<div class="hero-stat"><b>'+DATA.papers.length+'</b><span>综合习题</span></div>'
    +'</div>';
  var html = ''
    +'<section class="hero"><div class="hero-inner"><div>'
    +'<div class="eyebrow">Linux / Ubuntu · Final Review Lab</div>'
    +'<h1>把九章讲义，<br>刷成一张能用的地图。</h1>'
    +'<p>从 Ubuntu 概述、用户与组、文件权限，到磁盘挂载、软件包、systemd 与 Shell 编程。先按章节打底，再拿真题收口，最后用错题本回炉。</p>'
    +'<div class="hero-actions">'
    +'<button class="btn primary" data-action="random">随机 20 题</button>'
    +'<button class="btn ghost" data-action="mock">进入模拟考试</button>'
    +'<a class="btn ghost" href="review.html">复习精讲</a>'
    +(last?'<button class="btn ghost" data-action="resume">继续上次</button>':'')
    +'</div>'+heroStats+'</div>'
    +'<div class="kernel-card"><div class="kernel"><span>rwx</span><span>r-x</span><span>r-x</span><span>755</span><span>$</span><span>#</span><span>drw</span><span>-rw</span><span>lrw</span></div><small>CHMOD · 755</small></div></div></section>'
    +'<section class="dashboard-grid">'
    +'<div class="card card-pad progress-card">'
    +'<div class="ring"><svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="50"></circle><circle class="fg" cx="60" cy="60" r="50" stroke-dasharray="'+circ.toFixed(1)+'" stroke-dashoffset="'+off.toFixed(1)+'"></circle></svg><div class="pct">'+pct+'%</div></div>'
    +'<div class="progress-info"><div class="card-label">Overall Progress</div><h3>总进度 · '+st.answered+' / '+QS.length+'</h3><p>每答一题都会自动记录；换设备可用设置里的导出/导入迁移。</p><div class="mini-legend"><span><i class="dot" style="background:var(--green)"></i>已掌握 '+st.objCorrect+'</span><span><i class="dot" style="background:var(--red)"></i>错题 '+st.wrongCount+'</span><span><i class="dot" style="background:var(--amber-2)"></i>待复习 '+(QS.length-st.answered)+'</span></div></div>'
    +'</div>'
    +'<div class="card card-pad stat-card"><div><div class="card-label">Objective Accuracy</div><div class="stat-big">'+(st.accuracy===null?"—":st.accuracy+"%")+'</div><div class="stat-sub">客观题正确率 · '+st.objCorrect+' / '+st.objAns+' 次作答</div></div><div class="stat-line"><span>主观题自评</span><b>'+st.selfAns+' 题</b></div></div>'
    +'<div class="card card-pad stat-card"><div><div class="card-label">Today</div><div class="stat-big">'+st.todayCount+'</div><div class="stat-sub">今日答题数 · 连续 '+st.streak+' 天</div></div><div class="stat-line"><span>建议</span><b>'+(st.answered===0?"从第 2、3 章开始":(st.accuracy!==null&&st.accuracy<70?"先回炉错题":"保持节奏"))+'</b></div></div>'
    +'</section>'
    +'<div class="section-head"><div><h2>九章地图</h2><p>按章节推进，进度条会随着作答自动填充。</p></div><button class="btn ghost sm" data-nav="chapter">查看全部章节 →</button></div>'
    +'<section class="chapter-grid">'+chapterCards+'</section>'
    +'<div class="section-head"><div><h2>四套真题</h2><p>课件配套期末综合习题原卷，含标准答案与解析。</p></div><button class="btn ghost sm" data-nav="papers">查看全部真题 →</button></div>'
    +'<section class="paper-grid">'+paperCards+'</section>'
    +'<section class="banner-mock"><div class="icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/><path d="M12 2v3"/></svg></div><div><h3>综合模拟卷 · 50 题 / 100 分</h3><p>按章比例抽题 ｜ 单选 + 多选 + 判断即时判分，填空简答对照答案自评 ｜ 限时 60 分钟</p></div><button class="btn primary" data-action="mock">开始模拟</button></section>';
  qsel("#view").innerHTML = html;
}

/* ---------- 章节总览 ---------- */
function renderChapters(){
  var st = computeStats();
  var rows = DATA.chapters.map(function(c){
    var cs = st.chapters.filter(function(x){ return x.num===c.num; })[0] || {answered:0,total:c.total,accuracy:null};
    var p = cs.total ? Math.round(cs.answered/cs.total*100) : 0;
    return '<div class="card card-pad" style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin-bottom:10px">'
      +'<div style="font-family:Georgia,serif;font-size:30px;color:var(--teal);width:52px;flex:none;text-align:center">'+pad2(c.num)+'</div>'
      +'<div style="flex:1;min-width:180px"><h3 style="margin:0;font-size:16px">'+esc(c.name)+'</h3><div style="font-size:11px;color:var(--muted);margin-top:2px">'+esc(c.desc)+'</div><div class="chapter-bar" style="max-width:520px"><span style="width:'+p+'%"></span></div></div>'
      +'<div style="display:flex;gap:14px;font-size:11px;color:var(--muted);flex-wrap:wrap;align-items:center">'
      +'<span class="pill" style="background:var(--bg-2);padding:3px 9px;border-radius:20px">'+cs.total+' 题</span>'
      +'<span>'+(cs.accuracy===null?"未开始":cs.accuracy+"%")+'</span>'
      +'<span>'+cs.answered+' / '+cs.total+'</span>'
      +'<button class="btn primary sm" data-action="chapter" data-chapter="'+c.num+'">开始</button>'
      +'</div></div>';
  }).join("");
  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>章节练习</h1><p>九章共 '+DATA.meta.chapterTotal+' 题；每章独立进度，答错自动进错题本。</p></div></div>'
    +rows;
}

/* ---------- 真题总览 ---------- */
function renderPapers(){
  var cards = DATA.papers.map(function(p){
    var qs = QS.filter(function(q){ return q.part==="paper" && q.paperNo===p.no; });
    var done = qs.filter(function(q){ return isAnsweredRecord(state.answers[q.id]); }).length;
    var pct = qs.length ? Math.round(done/qs.length*100) : 0;
    return '<div class="paper-card" data-action="paper" data-paper="'+p.no+'">'
      +'<div class="num">'+pad2(p.no)+'</div>'
      +'<h3>'+esc(p.title)+'</h3>'
      +'<div class="en">'+esc(p.en)+' · '+qs.length+' 题</div>'
      +'<div class="desc">'+esc(p.desc)+'</div>'
      +'<div class="chapter-bar"><span style="width:'+pct+'%"></span></div>'
      +'<div class="chapter-foot"><span class="pill">'+done+' / '+qs.length+' 已做</span><span>'+(pct?pct+"%":"未开始")+'</span></div>'
      +'</div>';
  }).join("");
  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>期末综合习题</h1><p>四套课程原卷，共 '+DATA.meta.paperTotal+' 题，全部含标准答案与解析。</p></div></div>'
    +'<section class="paper-grid">'+cards+'</section>';
}

function normFill(s){
  return String(s==null?"":s).trim().toLowerCase()
    .replace(/（/g,"(").replace(/）/g,")").replace(/，/g,",").replace(/\s+/g," ");
}
function matchFillBlank(q, idx, val){
  var u = normFill(val);
  if(!u) return false;
  var cands = [];
  if(q.origin==="yuketang" && Array.isArray(q.blanks) && q.blanks[idx] && Array.isArray(q.blanks[idx].answers)){
    // 雨课堂官方 Blanks[].Answers：同一空的全部可接受答案
    cands = cands.concat(q.blanks[idx].answers);
  } else {
    var expected = (q.answerLabel||"").split(/[,，]/).map(function(x){ return x.trim(); });
    if(expected[idx]) cands.push(expected[idx]);
    if(q.accept && Array.isArray(q.accept[idx])) cands = cands.concat(q.accept[idx]);
  }
  for(var i=0;i<cands.length;i++){
    if(normFill(cands[i]) === u) return true;
  }
  return false;
}

/* ---------- 练习页 ---------- */
function renderPractice(){
  if(!session){ goHome(); return; }
  var q = currentQ(); if(!q){ goHome(); return; }
  var total = session.ids.length;
  var isMock = session.mode === "mock";
  var locked = !isMock && !!session.locked[q.id];
  var revealed = !isMock && !!session.revealed[q.id];
  var selected = session.selected[q.id];
  var isMulti = q.type === "multi";

  var qmeta = '<div class="q-meta">'
    +'<span class="badge chapter">'+(q.part==="paper" ? esc(q.chapterName) : ("第 "+q.chapter+" 章 · "+esc(q.chapterName)))+'</span>'
    +'<span class="badge type">'+esc(q.typeLabel)+'</span>'
    +(q.origin==='yuketang' ? '<span class="badge yt">雨课堂原题</span>' : '<span class="badge extra">站内拓展</span>')
    +(q.points ? '<span class="badge">'+q.points+' 分</span>' : '')
    +'<span class="badge">第 '+(session.index+1)+' / '+total+' 题</span>'
    +(q.stars?'<span class="stars">'+'★'.repeat(q.stars)+'</span>':'')
    +'</div>';

  var body = "";
  if(q.type === "single" || q.type === "multi"){
    var opts = q.options.map(function(o){
      var cls = "option";
      var sel = isMulti ? (Array.isArray(selected) && selected.indexOf(o.key)>=0) : (selected === o.key);
      if(sel) cls += " selected";
      if(locked){
        var isRight = q.answerLabel.indexOf(o.key) >= 0;
        if(isRight) cls += " correct";
        if(sel && !isRight) cls += " wrong";
      }
      return '<button class="'+cls+'" data-action="option" data-key="'+o.key+'" '+(locked?"disabled":"")+'><span class="letter">'+o.key+'</span><span class="opt-text">'+(o.html || esc(o.text))+'</span></button>';
    }).join("");
    body = '<div class="options">'+opts+'</div>';
    if(isMulti && !locked) body += '<div style="font-size:12px;color:var(--muted);margin-top:8px">'+(isMock?"多选题：可选中多个选项，交卷后统一判分":"多选题：可选中多个选项，选完点「提交答案」")+'</div>';
  } else if(q.type === "bool"){
    var f1 = selected==="√" ? " selected" : "", f2 = selected==="×" ? " selected" : "";
    if(locked){
      if(q.answerLabel==="√") f1 += " correct";
      if(q.answerLabel==="×") f2 += " correct";
      if(selected==="√" && q.answerLabel!=="√") f1 += " wrong";
      if(selected==="×" && q.answerLabel!=="×") f2 += " wrong";
    }
    body = '<div class="tf-options"><button class="tf-btn'+f1+'" data-action="tf" data-key="√" '+(locked?"disabled":"")+'>√<small>正确</small></button><button class="tf-btn'+f2+'" data-action="tf" data-key="×" '+(locked?"disabled":"")+'>×<small>错误</small></button></div>';
  } else if(q.type === "fill"){
    var n = Math.max(q.blankCount||0, 1);
    var inputs = "";
    for(var i=0;i<n;i++){
      var val = (session.drafts[q.id] && session.drafts[q.id][i]) || "";
      var badge = "";
      if(revealed){
        badge = matchFillBlank(q, i, val)
          ? '<span class="fill-status ok">✓ 匹配</span>'
          : '<span class="fill-status check">需核对</span>';
      }
      inputs += '<div class="fill-row"><label>空 '+(i+1)+'</label><input data-fill="'+i+'" value="'+esc(val)+'" placeholder="输入你的答案" '+(revealed?"disabled":"")+'>'+badge+'</div>';
    }
    body = '<div class="fill-fields">'+inputs+'</div>';
  } else {
    var draft = (session.drafts[q.id] && session.drafts[q.id].text) || "";
    body = '<textarea data-draft="text" rows="6" placeholder="先自己写要点，再对照参考答案。" style="width:100%;border:1px solid var(--line);border-radius:11px;padding:12px 13px;background:var(--panel);resize:vertical;outline:none;line-height:1.8" '+(revealed?"disabled":"")+'>'+esc(draft)+'</textarea>';
  }

  var actions = '<div class="q-actions">'
    +'<button class="btn ghost sm bookmark-btn '+(state.bookmarks.indexOf(q.id)>=0?"active":"")+'" data-action="bookmark" data-id="'+q.id+'">'
    +'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/></svg> 收藏</button>'
    +'<button class="btn ghost sm" data-action="prev" '+(session.index===0?"disabled":"")+'>← 上一题</button>'
    +'<span class="spacer"></span>';
  if(!isMock){
    if((q.type==="single"||q.type==="multi") && !locked && !state.settings.instant){
      actions += '<button class="btn primary" data-action="submit">提交答案</button>';
    } else if(q.type==="multi" && !locked){
      actions += '<button class="btn primary" data-action="submit">提交答案</button>';
    } else if(q.type==="bool" && !locked && !state.settings.instant){
      actions += '<button class="btn primary" data-action="submit">提交答案</button>';
    } else if((q.type==="fill"||!q.isObjective) && !revealed){
      actions += '<button class="btn primary" data-action="reveal">提交并对照答案</button>';
    } else if(q.isObjective && !locked){
      actions += '<button class="btn ghost" data-action="reveal">不会，看答案</button>';
    }
  }
  actions += '<button class="btn primary" data-action="next" '+(session.index>=total-1?"disabled":"")+'>下一题 →</button></div>';

  var panel = isMock ? "" : renderAnswerPanel(q);
  var map = session.ids.map(function(id, idx){
    var qq = BY_ID[id]; if(!qq) return "";
    var cls = "";
    if(idx===session.index) cls += " current";
    if(isMock){
      if(isMockAnswered(qq)) cls += " viewed";
    } else {
      var a = state.answers[id] || {};
      if(session.correct[id]===true || (a.correct===true && !session.correct.hasOwnProperty(id))) cls += " correct";
      if(session.correct[id]===false || (a.correct===false && !session.correct.hasOwnProperty(id))) cls += " wrong";
      if(session.revealed[id] || a.viewed) cls += " viewed";
    }
    if(state.bookmarks.indexOf(id)>=0) cls += " bookmarked";
    return '<button class="'+cls+'" data-action="goto" data-index="'+idx+'" title="第 '+(idx+1)+' 题">'+(idx+1)+'</button>';
  }).join("");

  var examHead = "";
  if(isMock){
    var left = Math.max(0, session.duration - Math.round((Date.now()-session.startedAt)/1000));
    var doneN = session.ids.filter(function(id){ return BY_ID[id] && isMockAnswered(BY_ID[id]); }).length;
    examHead = '<div class="exam-head"><div class="timer'+(left<300?" warn":"")+'" id="mockTimer">'+fmtClock(left)+'</div>'
      +'<div class="exam-progress">已答 '+doneN+' / '+total+' 题<div class="bar"><span style="width:'+Math.round(doneN/total*100)+'%"></span></div></div>'
      +'<button class="btn primary sm" data-action="mock-submit">交卷</button></div>';
  }
  var title = session.title || "练习";
  var modeLabel = {wrong:"错题重练", favorites:"收藏回看", random:"随机练习", chapter:"章节练习", paper:"真题练习", mock:"模拟考试", type:"题型专项"}[session.mode] || "练习";

  var mediaHtml = q.stemHtml ? '<div class="q-media">'+q.stemHtml+'</div>' : '';

  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>'+esc(title)+'</h1><p>第 '+(session.index+1)+' / '+total+' 题 · '+modeLabel+'</p></div><div class="head-actions"><button class="btn ghost sm" data-action="exit">退出练习</button></div></div>'
    +examHead+'<div class="practice-layout"><section class="card question-card">'+qmeta+'<div class="q-title">'+esc(q.stem)+'</div>'+mediaHtml+body+panel+actions+'</section>'
    +'<aside class="card side-card"><h4>答题卡 · '+total+' 题</h4><div class="qmap">'+map+'</div><div class="map-legend"><span><i class="dot" style="background:var(--navy)"></i>当前</span><span><i class="dot" style="background:var(--green)"></i>正确</span><span><i class="dot" style="background:var(--red)"></i>错误</span><span><i class="dot" style="background:var(--amber-2)"></i>'+(isMock?'已作答':'看过')+'</span></div><div style="margin-top:14px;font-size:11px;color:var(--muted);line-height:1.8">快捷键：<b>A–H</b> 选项；<b>← →</b> 切题；<b>Enter</b> 提交；<b>B</b> 收藏；<b>?</b> 帮助</div></aside></div>';
}

function renderAnswerPanel(q){
  if(!(session.locked[q.id] || session.revealed[q.id])) return "";
  var ok = session.correct[q.id] === true;
  var viewed = !!session.viewed[q.id] && q.isObjective;
  var banner = q.isObjective
    ? (ok ? '<div class="answer-banner ok">✓ 回答正确</div>' : viewed ? '<div class="answer-banner neutral">已查看答案</div>' : '<div class="answer-banner no">× 回答错误</div>')
    : '<div class="answer-banner neutral">参考答案与解析</div>';
  var label = "";
  if(q.answerLabel) label = '<span class="answer-label">'+esc(q.answerLabel)+'</span>';
  var body = q.answerHtml || "<p>暂无额外解析。</p>";
  if(q.labGroup){
    body += '<div><a class="lab-jump" href="lab.html#'+esc(q.labGroup)+'">去 Ubuntu 终端实操演练 ↗</a></div>';
  }
  var self = "";
  if(!q.isObjective){
    var cur = session.self[q.id];
    if(cur===undefined){ var ar = state.answers[q.id]; if(ar && ar.selfScore!==undefined) cur = ar.selfScore; }
    var labels = ["不会","有印象","基本掌握","熟练"];
    var buttons = labels.map(function(t,i){ return '<button class="self-btn '+(cur===i?"on":"")+'" data-action="self" data-score="'+i+'">'+t+'</button>'; }).join("");
    self = '<div class="self-assess"><b>这题掌握得怎么样？</b>'+buttons+'</div>';
  }
  return '<div class="answer-panel">'+banner+'<div class="answer-content">'+label+body+'</div>'+self+'</div>';
}

/* ---------- 作答 ---------- */
function submitObjective(key){
  var q = currentQ(); if(!q) return;
  var correct = key === q.answerLabel;
  session.selected[q.id] = key; session.locked[q.id] = true; session.correct[q.id] = correct;
  recordObjective(q, key, correct, false);
  render();
}
function chooseOption(key){
  var q = currentQ(); if(!q) return;
  var isMock = session.mode === "mock";
  if(!isMock && session.locked[q.id]) return;
  if(q.type === "multi"){
    var arr = Array.isArray(session.selected[q.id]) ? session.selected[q.id].slice() : [];
    var i = arr.indexOf(key);
    if(i>=0) arr.splice(i,1); else arr.push(key);
    arr.sort();
    session.selected[q.id] = arr;
    render(); return;
  }
  if(!isMock && state.settings.instant){ submitObjective(key); return; }
  session.selected[q.id] = key; render();
}
function submitMulti(){
  var q = currentQ(); if(!q || q.type!=="multi") return;
  var sel = session.selected[q.id];
  if(!Array.isArray(sel) || !sel.length){ toast("先选至少一个选项"); return; }
  var correct = sel.slice().sort().join("") === q.answerLabel.split("").sort().join("");
  session.locked[q.id] = true; session.correct[q.id] = correct;
  recordObjective(q, sel.join(""), correct, false);
  render();
}
function chooseTF(key){
  var q = currentQ(); if(!q || q.type!=="bool") return;
  var isMock = session.mode === "mock";
  if(!isMock && session.locked[q.id]) return;
  if(!isMock && state.settings.instant){ submitObjective(key); return; }
  session.selected[q.id] = key; render();
}
function revealAnswer(){
  var q = currentQ(); if(!q) return;
  session.revealed[q.id] = true;
  if(q.isObjective){
    session.locked[q.id] = true;
    session.correct[q.id] = false;
    session.viewed[q.id] = true;
    recordObjective(q, session.selected[q.id], false, true);
  }
  else { recordViewed(q); }
  render();
}
function setSelfScore(score){
  var q = currentQ(); if(!q) return;
  session.self[q.id] = score;
  session.revealed[q.id] = true;
  recordSelf(q, score);
  render();
}

/* ---------- 模拟考试 ---------- */
var MOCK_SIZE = 50, MOCK_MINUTES = 60;
function startMock(){
  var pool = [];
  DATA.chapters.forEach(function(c){
    var arr = shuffle(QS.filter(function(q){ return q.part==="chapter" && q.chapter===c.num; }));
    pool.push.apply(pool, arr.slice(0, Math.max(3, Math.round(arr.length/QS.length*MOCK_SIZE))));
  });
  var ids = shuffle(pool).slice(0, MOCK_SIZE).map(function(q){ return q.id; });
  if(ids.length < MOCK_SIZE){
    var have = {}; ids.forEach(function(id){ have[id] = 1; });
    var rest = shuffle(QS.filter(function(q){ return !have[q.id]; }));
    ids = ids.concat(rest.slice(0, MOCK_SIZE - ids.length).map(function(q){ return q.id; }));
  }
  startSession(ids, {title:"综合模拟卷 · "+ids.length+" 题", mode:"mock", duration: MOCK_MINUTES*60});
  startMockTimer();
}
function startMockTimer(){
  stopMockTimer();
  mockTimer = setInterval(function(){
    if(!session || session.mode!=="mock"){ stopMockTimer(); return; }
    var el = qsel("#mockTimer");
    if(!el) return;
    var left = session.duration - Math.round((Date.now()-session.startedAt)/1000);
    if(left <= 0){ stopMockTimer(); submitMock(true); return; }
    el.textContent = fmtClock(left);
    el.classList.toggle("warn", left < 300);
  }, 500);
}
function fmtClock(s){ s = Math.max(0, s); var m = Math.floor(s/60), sec = s%60; return pad2(m)+":"+pad2(sec); }
function renderMockIntro(){
  var hist = state.mockHistory.slice(-5).reverse();
  var histHtml = hist.length ? hist.map(function(h){
    return '<div class="score-line"><span>'+h.date+' · '+h.done+'/'+h.total+' 题</span><b>'+h.score+' 分</b></div>';
  }).join("") : '<div class="score-line"><span>还没有模拟记录</span><b>—</b></div>';
  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>模拟考试</h1><p>按章比例从九章题库抽题，限时 '+MOCK_MINUTES+' 分钟，交卷后自动判分。</p></div></div>'
    +'<div class="mock-hero"><div class="mock-rule"><h2>综合模拟卷</h2><p>从九章题库按比例抽取 '+MOCK_SIZE+' 道题，覆盖单选、多选、判断、填空与简答。四套真题原卷只有单选、填空、简答三种题型。</p>'
    +'<ul><li>客观题（单选/多选/判断）交卷后自动判分</li><li>填空与简答对照参考答案自评</li><li>限时 '+MOCK_MINUTES+' 分钟，最后 5 分钟计时变红</li></ul>'
    +'<div class="meta-grid"><div><b>'+MOCK_SIZE+'</b><span>题量</span></div><div><b>100</b><span>总分</span></div><div><b>'+MOCK_MINUTES+'</b><span>分钟</span></div></div></div>'
    +'<div class="card mock-side"><div class="card-label">Recent</div><h3 style="margin:8px 0 6px">最近模拟记录</h3>'+histHtml+'<button class="btn primary" data-action="start-mock" style="margin-top:16px">开始模拟考试</button></div></div>';
}
function renderMockExam(){ renderPractice(); }
function isMockAnswered(q){
  if(!session || !q) return false;
  if(q.isObjective){
    var sel = session.selected[q.id];
    return q.type==="multi" ? (Array.isArray(sel) && sel.length>0) : (sel!==undefined);
  }
  var d = session.drafts[q.id];
  if(!d) return false;
  if(q.type==="fill") return Array.isArray(d) && d.some(function(v){ return String(v||"").trim().length>0; });
  return !!(d.text && String(d.text).trim().length>0);
}
function gradeMockObjective(q){
  var sel = session.selected[q.id];
  if(q.type==="multi"){
    if(!Array.isArray(sel) || !sel.length) return null;
    return sel.slice().sort().join("") === q.answerLabel.split("").sort().join("");
  }
  if(sel===undefined) return null;
  return sel === q.answerLabel;
}
function mockScoreNow(){
  var right=0, wrong=0, unanswered=0, objCount=0, selfSum=0, selfMax=0;
  session.ids.forEach(function(id){
    var q = BY_ID[id]; if(!q) return;
    if(q.isObjective){
      objCount++;
      if(session.correct[id]===true) right++;
      else if(session.correct[id]===false) wrong++;
      else unanswered++;
    } else {
      selfMax++;
      if(session.self[id]!==undefined) selfSum += session.self[id];
    }
  });
  var objScore = objCount ? Math.round(right/objCount*70) : 0;
  var selfScore = selfMax ? Math.round(selfSum/(selfMax*3)*30) : 0;
  return {right:right, wrong:wrong, unanswered:unanswered, objCount:objCount, selfSum:selfSum, selfMax:selfMax,
          objScore:objScore, selfScore:selfScore, score:objScore+selfScore};
}
function updateMockHistory(){
  if(!state.mockHistory.length) return;
  var sc = mockScoreNow();
  var h = state.mockHistory[state.mockHistory.length-1];
  h.score = sc.score; h.done = sc.right + sc.wrong;
  save();
}
function submitMock(auto){
  if(auto) toast("时间到，已自动交卷");
  if(!session) return;
  stopMockTimer();
  var total = session.ids.length;
  var right = 0, wrong = 0, unanswered = 0, objCount = 0;
  session.ids.forEach(function(id){
    var q = BY_ID[id];
    if(!q || !q.isObjective) return;
    objCount++;
    var g = gradeMockObjective(q);
    var sel = session.selected[id];
    if(g === null){
      unanswered++;
      session.correct[id] = undefined;
    } else {
      session.correct[id] = g;
      if(g) right++; else wrong++;
      recordObjective(q, Array.isArray(sel) ? sel.join("") : sel, g, false);
    }
    session.locked[id] = true;
  });
  var selfSum = 0, selfMax = 0;
  session.ids.forEach(function(id){
    var q = BY_ID[id];
    if(!q || q.isObjective) return;
    selfMax++;
    var sc = session.self[id];
    if(sc!==undefined) selfSum += sc;
  });
  var objScore = objCount ? Math.round(right/objCount*70) : 0;
  var selfScore = selfMax ? Math.round(selfSum/(selfMax*3)*30) : 0;
  var score = objScore + selfScore;
  var rec = {date: new Date().toISOString().slice(0,10), score: score, done: right+wrong, total: total};
  state.mockHistory.push(rec); if(state.mockHistory.length>50) state.mockHistory.shift();
  save();
  session.submitted = true;
  view = {name:"mock-result"};
  render();
}
function renderMockResult(){
  if(!session || session.mode!=="mock" || !session.submitted){ view={name:"mock-intro"}; render(); return; }
  var scNow = mockScoreNow();
  var right = scNow.right, wrong = scNow.wrong, objCount = scNow.objCount, selfMax = scNow.selfMax, selfSum = scNow.selfSum;
  var objScore = scNow.objScore, selfScore = scNow.selfScore, score = scNow.score;
  var used = Math.round((Date.now()-session.startedAt)/1000);

  var subjRows = session.ids.filter(function(id){ return BY_ID[id] && !BY_ID[id].isObjective; }).map(function(id){
    var q = BY_ID[id]; var cur = session.self[id] || 0;
    return '<div style="padding:11px 0;border-bottom:1px solid var(--line-2)"><div style="display:flex;justify-content:space-between;gap:12px;font-size:12.5px"><b>'+q.num+'. '+esc(q.typeLabel)+'</b><span style="color:var(--muted)">自评 '+cur+' / 3</span></div><div style="display:flex;gap:6px;margin-top:7px">'
      +[0,1,2,3].map(function(v){ return '<button class="self-btn '+(cur===v?"on":"")+'" data-action="mock-self" data-id="'+id+'" data-score="'+v+'">'+["不会","有印象","基本掌握","熟练"][v]+'</button>'; }).join("")
      +'</div></div>';
  }).join("");

  var detail = session.ids.map(function(id){
    var q = BY_ID[id]; if(!q) return "";
    var sel = session.selected[id];
    var selStr = Array.isArray(sel) ? sel.join("") : sel;
    var stat;
    if(q.isObjective){
      if(!selStr) stat = '<span class="mark self">未答</span>';
      else stat = session.correct[id]===true ? '<span class="mark ok">正确 ('+esc(selStr)+')</span>' : '<span class="mark no">错误 (选 '+esc(selStr)+')</span>';
    } else {
      stat = '<span class="mark self">自评 '+(session.self[id]||0)+'/3</span>';
    }
    var ans = q.answerLabel ? '<p>正确答案：<b>'+esc(q.answerLabel)+'</b></p>' : '';
    var media = q.stemHtml ? '<div class="q-media">'+q.stemHtml+'</div>' : '';
    return '<details class="review-q"><summary><span class="no">'+q.num+'</span><span class="q">'+esc(q.stem).slice(0,80)+'</span>'+stat+'</summary><div class="review-body">'+media+ans+(q.answerHtml||"")+'</div></details>';
  }).join("");

  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>模拟卷结果</h1><p>客观题已自动判分；主观题请按参考答案自评，分数会实时更新。</p></div><div class="head-actions"><button class="btn ghost" data-action="mock-again">再考一次</button></div></div>'
    +'<section class="result-hero"><div class="result-score">'+score+'<small> / 100</small></div><div><h2>'+(score>=85?"状态很好，继续保稳":score>=60?"基础不错，回炉错题":"先把基础分拿稳")+'</h2><p>客观题 '+objScore+' / 70 ｜ 主观题自评 '+selfScore+' / 30 ｜ 用时 '+fmtClock(used)+'</p></div></section>'
    +'<div class="result-grid"><div class="result-box"><div class="k">客观题</div><div class="v">'+right+' / '+objCount+'</div></div><div class="result-box"><div class="k">答错</div><div class="v">'+wrong+'</div></div><div class="result-box"><div class="k">主观题自评</div><div class="v">'+selfSum+' / '+(selfMax*3)+'</div></div></div>'
    +(subjRows?'<div class="card card-pad" style="margin-bottom:16px"><div class="card-label">主观题自评</div>'+subjRows+'</div>':'')
    +'<div class="card card-pad"><div class="card-label">逐题对照</div><div style="margin-top:8px">'+detail+'</div></div>';
}

/* ---------- 错题 / 收藏 ---------- */
function collectionIds(kind){
  if(kind==="wrong") return Object.keys(state.wrong).filter(function(id){ return !!BY_ID[id]; });
  if(kind==="favorites") return state.bookmarks.filter(function(id){ return !!BY_ID[id]; });
  return [];
}
function renderCollection(kind){
  var ids = collectionIds(kind);
  var title = kind==="wrong" ? "错题本" : "收藏夹";
  var desc = kind==="wrong" ? "答错或查看答案的题会自动进入这里；答对后自动移出。" : "你手动收藏的题目会集中在这里，适合考前回看。";
  var rows = ids.map(function(id){
    var q = BY_ID[id]; var rec = state.answers[id] || {};
    var status = rec.correct===true ? "已答对" : rec.correct===false ? "待回炉" : (rec.selfScore!==undefined?"已自评":"未作答");
    return '<div class="card card-pad" style="margin-bottom:9px"><div style="display:flex;gap:12px;align-items:flex-start"><div style="flex:1;min-width:0">'
      +'<div class="q-meta" style="margin-bottom:7px"><span class="badge chapter">'+(q.part==="paper"?esc(q.chapterName):("第"+q.chapter+"章"))+'</span><span class="badge type">'+esc(q.typeLabel)+'</span><span style="font-size:11px;color:var(--muted)">'+status+'</span></div>'
      +'<div style="font-size:13px;line-height:1.6;color:var(--ink-2);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">'+esc(q.stem)+'</div>'
      +'</div><button class="btn ghost sm" data-action="open-question" data-id="'+q.id+'">打开</button></div></div>';
  }).join("");
  var empty = '<div class="empty"><div class="big">◇</div><h3>'+title+'还是空的</h3><p>'+desc+'</p><button class="btn primary" data-action="random">先刷 20 道随机题</button></div>';
  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>'+title+' <span style="font-size:14px;color:var(--muted);font-family:inherit">'+ids.length+' 题</span></h1><p>'+desc+'</p></div>'
    +(ids.length?'<div class="head-actions"><button class="btn primary" data-action="practice-collection" data-kind="'+kind+'">开始重练</button></div>':'')
    +'</div>'+(ids.length?rows:empty);
}

/* ---------- 统计 ---------- */
function renderStats(){
  var st = computeStats();
  var maxAct = Math.max.apply(null, st.last7.map(function(x){ return x.count; }).concat([1]));
  var bars = st.last7.map(function(x){ var h = x.count ? Math.max(6, Math.round(x.count/maxAct*100)) : 2; return '<div class="day"><div class="bar" style="height:'+h+'%"></div><div class="d">'+x.label+'</div></div>'; }).join("");
  var rows = st.chapters.map(function(c){
    var p = c.total ? Math.round(c.answered/c.total*100) : 0;
    return '<tr><td><b>'+c.num+'</b>　'+esc(c.name)+'</td><td>'+c.answered+' / '+c.total+'</td><td class="bar-cell"><div class="table-bar"><span style="width:'+p+'%"></span></div></td><td>'+(c.accuracy===null?"—":c.accuracy+"%")+'</td></tr>';
  }).join("");
  var weak = st.chapters.filter(function(c){ return c.objAns>=3; }).sort(function(a,b){ return (a.accuracy||0)-(b.accuracy||0); }).slice(0,3);
  var weakHtml = weak.length ? weak.map(function(c){ return '<div class="score-line"><span>第 '+c.num+' 章 · '+esc(c.name)+'</span><b>'+(c.accuracy===null?"—":c.accuracy+"%")+'</b></div>'; }).join("") : '<div class="score-line"><span>再做几题后生成薄弱章节</span><b>—</b></div>';
  qsel("#view").innerHTML = ''
    +'<div class="page-head"><button class="icon-btn back" data-nav="home" aria-label="返回首页">←</button><div><h1>学习统计</h1><p>数据来自本机作答记录；导出后可在另一台设备导入。</p></div><div class="head-actions"><button class="btn ghost sm" data-action="export">导出进度</button></div></div>'
    +'<div class="stats-grid"><div class="card card-pad big-stat"><div class="card-label">Answered</div><div class="v">'+st.answered+'</div><div class="l">已作答 / '+QS.length+' 题</div><div class="sub">总进度 '+st.progress+'%</div></div><div class="card card-pad big-stat"><div class="card-label">Accuracy</div><div class="v">'+(st.accuracy===null?"—":st.accuracy+"%")+'</div><div class="l">客观题正确率</div><div class="sub">'+st.objCorrect+' / '+st.objAns+' 次作答</div></div><div class="card card-pad big-stat"><div class="card-label">Wrong Book</div><div class="v">'+st.wrongCount+'</div><div class="l">待回炉错题</div><div class="sub">答对后自动移出</div></div><div class="card card-pad big-stat"><div class="card-label">Streak</div><div class="v">'+st.streak+'</div><div class="l">连续学习天数</div><div class="sub">今日 '+st.todayCount+' 题</div></div></div>'
    +'<div style="display:grid;grid-template-columns:1.3fr .7fr;gap:16px;margin-bottom:16px"><div class="card card-pad"><div class="card-label">Last 7 Days</div><div class="activity">'+bars+'</div></div><div class="card card-pad"><div class="card-label">Weak Chapters</div><div style="margin-top:8px">'+weakHtml+'</div></div></div>'
    +'<div class="card card-pad"><div class="card-label">Chapter Breakdown</div><table class="chapter-table" style="margin-top:10px"><thead><tr><th>章节</th><th>进度</th><th>覆盖</th><th>正确率</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
}

/* ---------- 设置 / 帮助 ---------- */
function openModal(html){
  var m = qsel("#modalMask");
  m.innerHTML = '<div class="modal">'+html+'</div>';
  m.classList.add("open");
}
function closeModal(){ var m = qsel("#modalMask"); m.classList.remove("open"); m.innerHTML = ""; }
function openSettings(){
  var s = state.settings;
  openModal('<h3>偏好设置</h3><p class="sub">设置会保存在本机浏览器</p>'
    +'<div class="setting"><div><b>立即判题</b><span>选中选项后立即显示对错；关闭后需点「提交答案」</span></div>'
    +'<button class="switch '+(s.instant?"on":"")+'" data-action="toggle-instant" aria-label="立即判题"></button></div>'
    +'<div class="setting"><div><b>主题</b><span>浅色或深色</span></div><div class="seg">'
    +'<button class="'+(s.theme==="light"?"on":"")+'" data-action="set-theme" data-value="light">浅色</button>'
    +'<button class="'+(s.theme==="dark"?"on":"")+'" data-action="set-theme" data-value="dark">深色</button></div></div>'
    +'<div class="setting"><div><b>字号</b><span>题目正文的字号</span></div><div class="seg">'
    +'<button class="'+(s.font!=="large"?"on":"")+'" data-action="set-font" data-value="normal">标准</button>'
    +'<button class="'+(s.font==="large"?"on":"")+'" data-action="set-font" data-value="large">大</button></div></div>'
    +'<div class="setting"><div><b>导出进度</b><span>保存为 JSON 文件</span></div><button class="btn ghost sm" data-action="export">导出</button></div>'
    +'<div class="setting"><div><b>导入进度</b><span>从 JSON 文件恢复</span></div><button class="btn ghost sm" data-action="import">导入</button></div>'
    +'<div class="setting"><div><b>重置全部记录</b><span>清空作答、错题、收藏与统计</span></div><button class="btn ghost sm" data-action="reset" style="color:var(--red)">重置</button></div>'
    +'<div class="modal-actions"><button class="btn primary" data-action="close-modal">完成</button></div>');
}
function openHelp(){
  openModal('<h3>快捷键</h3><p class="sub">练习页可用</p><div class="kbd-help">'
    +'<div><kbd>A</kbd> ~ <kbd>H</kbd>　选择选项</div>'
    +'<div><kbd>1</kbd> <kbd>2</kbd>　判断题：1 = 正确，2 = 错误</div>'
    +'<div><kbd>←</kbd> <kbd>→</kbd>　上一题 / 下一题</div>'
    +'<div><kbd>Enter</kbd>　提交答案 / 填空跳下一空</div>'
    +'<div><kbd>B</kbd>　收藏当前题</div>'
    +'<div><kbd>/</kbd>　聚焦搜索框</div>'
    +'<div><kbd>Esc</kbd>　关闭弹窗或搜索</div>'
    +'<div><kbd>?</kbd>　打开本帮助</div>'
    +'</div><div class="modal-actions"><button class="btn primary" data-action="close-modal">知道了</button></div>');
}
function exportProgress(){
  var blob = new Blob([JSON.stringify(state, null, 2)], {type:"application/json"});
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "linux-quiz-progress-"+todayKey()+".json";
  a.click(); URL.revokeObjectURL(a.href);
  toast("已导出进度文件");
}
function importFile(file){
  var reader = new FileReader();
  reader.onload = function(){
    try{
      var s = JSON.parse(reader.result);
      if(!s || typeof s!=="object") throw new Error("bad");
      state = Object.assign(clone(DEFAULT_STATE), s);
      save(); closeModal(); applyTheme(state.settings.theme); applyFont(state.settings.font); toast("导入成功"); go({name:"home"});
    }catch(e){ toast("文件格式不正确"); }
  };
  reader.readAsText(file);
}

/* ---------- 搜索 ---------- */
function renderSearch(v){
  var pop = qsel("#searchPop"); if(!pop) return;
  var query = String(v||"").trim();
  if(!query){ pop.classList.remove("open"); pop.innerHTML = ""; return; }
  var terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  var res = [];
  for(var i=0;i<QS.length && res.length<14;i++){
    var q = QS[i];
    var hay = (q.stem+" "+(q.options||[]).map(function(o){return o.text;}).join(" ")+" "+(q.answerLabel||"")+" "+(q.chapterName||"")).toLowerCase();
    var okAll = true;
    for(var t=0;t<terms.length;t++){ if(hay.indexOf(terms[t])<0){ okAll=false; break; } }
    if(okAll) res.push(q);
  }
  if(!res.length){ pop.innerHTML = '<div class="search-empty">没有找到相关题目</div>'; pop.classList.add("open"); return; }
  pop.innerHTML = res.map(function(q){
    return '<button class="search-result" data-action="search-result" data-id="'+q.id+'"><div class="sr-title">'+esc(q.stem).slice(0,70)+'</div><div class="sr-meta">'+(q.part==="paper"?esc(q.chapterName):("第"+q.chapter+"章 · "+esc(q.chapterName)))+' · '+esc(q.typeLabel)+'</div></button>';
  }).join("");
  pop.classList.add("open");
}
function closeSearch(){ var p = qsel("#searchPop"); if(p){ p.classList.remove("open"); p.innerHTML=""; } }
function openQuestion(id){
  var q = BY_ID[id]; if(!q) return;
  startSession([id], {title:"单题回看", mode:"search"});
}

/* ---------- 路由 ---------- */
function go(v){ view = v; closeDrawer(); window.scrollTo(0,0); render(); }
function render(){
  renderNav();
  if(view.name==="home") renderHome();
  else if(view.name==="chapters") renderChapters();
  else if(view.name==="papers") renderPapers();
  else if(view.name==="practice") renderPractice();
  else if(view.name==="wrong") renderCollection("wrong");
  else if(view.name==="favorites") renderCollection("favorites");
  else if(view.name==="mock-intro") renderMockIntro();
  else if(view.name==="mock-result") renderMockResult();
  else if(view.name==="stats") renderStats();
  else renderHome();
}

/* ---------- 事件 ---------- */
document.addEventListener("click", function(e){
  if(e.target.id==="modalMask"){ closeModal(); return; }
  if(!e.target.closest(".search-wrap")) closeSearch();
  var nav = e.target.closest("[data-nav]");
  if(nav){ e.preventDefault(); navTo(nav.getAttribute("data-nav")); return; }
  var el = e.target.closest("[data-action]");
  if(!el) return;
  var action = el.getAttribute("data-action");
  if(action==="random"){ navTo("random"); return; }
  if(action==="resume"){ if(state.lastQuestionId && BY_ID[state.lastQuestionId]) openQuestion(state.lastQuestionId); else navTo("random"); return; }
  if(action==="mock"){ navTo("mock"); return; }
  if(action==="start-mock"){ startMock(); return; }
  if(action==="mock-again"){ startMock(); return; }
  if(action==="chapter"){ startChapter(+el.getAttribute("data-chapter")); return; }
  if(action==="paper"){ startPaper(+el.getAttribute("data-paper")); return; }
  if(action==="practice-collection"){ var kind = el.getAttribute("data-kind"); var ids = collectionIds(kind); startSession(ids, {title: kind==="wrong"?"错题重练":"收藏回看", mode: kind==="wrong"?"wrong":"favorites"}); return; }
  if(action==="open-question"){ openQuestion(el.getAttribute("data-id")); return; }
  if(action==="option"){ chooseOption(el.getAttribute("data-key")); return; }
  if(action==="tf"){ chooseTF(el.getAttribute("data-key")); return; }
  if(action==="submit"){ var qq = currentQ(); if(qq && qq.type==="multi"){ submitMulti(); } else if(qq && session.selected[qq.id]!==undefined){ submitObjective(session.selected[qq.id]); } else { toast("先选一个选项"); } return; }
  if(action==="reveal"){ revealAnswer(); return; }
  if(action==="self"){ setSelfScore(+el.getAttribute("data-score")); return; }
  if(action==="bookmark"){ toggleBookmark(el.getAttribute("data-id")); return; }
  if(action==="prev"){ if(session) gotoQuestion(session.index-1); return; }
  if(action==="next"){ if(session) gotoQuestion(session.index+1); return; }
  if(action==="goto"){ gotoQuestion(+el.getAttribute("data-index")); return; }
  if(action==="exit"){
    if(session && session.mode==="mock" && !session.submitted){ if(!confirm("退出后本次模拟作答不会交卷，确定退出吗？")) return; }
    stopMockTimer(); goHome(); return;
  }
  if(action==="mock-submit"){ if(confirm("确定交卷吗？交卷后客观题自动判分，主观题可继续自评。")) submitMock(false); return; }
  if(action==="mock-self"){ var id = el.getAttribute("data-id"); var sc = +el.getAttribute("data-score"); var mq = BY_ID[id]; session.self[id] = sc; if(mq){ recordSelf(mq, sc); updateMockHistory(); } renderMockResult(); return; }
  if(action==="search-result"){ var sid = el.getAttribute("data-id"); closeSearch(); openQuestion(sid); return; }
  if(action==="close-modal"){ closeModal(); return; }
  if(action==="toggle-instant"){ state.settings.instant = !state.settings.instant; save(); openSettings(); return; }
  if(action==="set-theme"){ applyTheme(el.getAttribute("data-value")); save(); openSettings(); return; }
  if(action==="set-font"){ applyFont(el.getAttribute("data-value")); save(); openSettings(); return; }
  if(action==="export"){ exportProgress(); return; }
  if(action==="import"){ var inp = document.createElement("input"); inp.type="file"; inp.accept=".json"; inp.onchange=function(){ if(inp.files[0]) importFile(inp.files[0]); }; inp.click(); return; }
  if(action==="reset"){ if(confirm("确定要清空所有学习记录（含错题、收藏、统计）吗？此操作不可恢复。")){ state = clone(DEFAULT_STATE); save(); closeModal(); applyTheme("light"); goHome(); toast("已重置"); } return; }
});

document.addEventListener("input", function(e){
  if(e.target.id==="searchInput"){ renderSearch(e.target.value); return; }
  if(e.target.hasAttribute("data-fill")){
    var q = currentQ(); if(!q) return;
    var i = +e.target.getAttribute("data-fill");
    if(!session.drafts[q.id]) session.drafts[q.id] = [];
    session.drafts[q.id][i] = e.target.value;
    return;
  }
  if(e.target.hasAttribute("data-draft")){
    var q2 = currentQ(); if(!q2) return;
    if(!session.drafts[q2.id]) session.drafts[q2.id] = {};
    session.drafts[q2.id].text = e.target.value;
    return;
  }
});

document.addEventListener("keydown", function(e){
  if(e.key==="Escape"){ closeModal(); closeSearch(); return; }
  var tag = (e.target.tagName||"").toUpperCase();
  if(tag==="INPUT" && e.target.hasAttribute("data-fill") && e.key==="Enter"){
    e.preventDefault();
    var idx = +e.target.getAttribute("data-fill");
    var nextInp = qsel('input[data-fill="'+(idx+1)+'"]');
    if(nextInp){ nextInp.focus(); }
    else if(session && session.mode!=="mock"){ revealAnswer(); }
    return;
  }
  if(tag==="INPUT" || tag==="TEXTAREA") return;
  if(e.key==="/"){ var si = qsel("#searchInput"); if(si){ e.preventDefault(); si.focus(); } return; }
  if(e.key==="?"){ openHelp(); return; }
  if(!session || view.name!=="practice") return;
  var q = currentQ(); if(!q) return;
  if(/^[a-hA-H]$/.test(e.key)){
    var i = e.key.toUpperCase().charCodeAt(0)-65;
    if((q.type==="single"||q.type==="multi") && i < q.options.length){ chooseOption(q.options[i].key); }
  }
  else if(q.type==="bool" && (e.key==="1"||e.key==="2")){ chooseTF(e.key==="1"?"√":"×"); }
  else if(e.key==="ArrowLeft"){ gotoQuestion(session.index-1); }
  else if(e.key==="ArrowRight"){ gotoQuestion(session.index+1); }
  else if(e.key==="Enter"){ if(q.type==="multi") submitMulti(); else if(session.selected[q.id]!==undefined && !session.locked[q.id]) submitObjective(session.selected[q.id]); }
  else if(e.key==="b" || e.key==="B"){ toggleBookmark(q.id); }
});

function startChapter(num){
  var c = DATA.chapters.filter(function(x){ return x.num===num; })[0];
  var ids = QS.filter(function(q){ return q.part==="chapter" && q.chapter===num; }).map(function(q){ return q.id; });
  startSession(ids, {title: c ? ("第 "+c.num+" 章 · "+c.name) : "章节练习", mode:"chapter"});
}
function startPaper(no){
  var p = DATA.papers.filter(function(x){ return x.no===no; })[0];
  var ids = QS.filter(function(q){ return q.part==="paper" && q.paperNo===no; }).map(function(q){ return q.id; });
  startSession(ids, {title: p ? p.title : ("综合习题（"+no+"）"), mode:"paper"});
}

/* ---------- 启动 ---------- */
qsel("#menuBtn").onclick = function(){ document.body.classList.toggle("drawer-open"); };
qsel("#mobileMask").onclick = function(){ closeDrawer(); };
qsel("#themeBtn").onclick = function(){ applyTheme(state.settings.theme==="dark"?"light":"dark"); save(); };
qsel("#helpBtn").onclick = openHelp;
qsel("#settingsBtn").onclick = openSettings;
applyTheme(state.settings.theme);
applyFont(state.settings.font);
render();

window.LINUX_APP = {state:function(){return state;}, session:function(){return session;}, render:render, startChapter:startChapter, startPaper:startPaper, go:go};
})();
