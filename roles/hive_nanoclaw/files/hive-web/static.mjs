// The page: one HTML file, one script, one stylesheet, served as is. No inline script (the CSP forbids it); every value from the host is
// written with textContent, never as HTML.
export const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hive</title><link rel="stylesheet" href="/app.css"></head>
<body>
<main id="login" hidden>
  <h1>Hive <span class="who" id="who1"></span></h1>
  <form id="loginform"><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password" autofocus required>
  <button type="submit">Sign in</button><p id="loginmsg" role="alert"></p></form>
</main>
<main id="app" hidden>
  <header><h1>Hive <span class="who" id="who2"></span></h1><span id="stamp"></span><button id="logout" type="button">Sign out</button></header>
  <section id="problems" hidden><h2>Needs attention</h2><ul id="problemlist"></ul></section>
  <section><h2>Agents</h2><div id="agents"></div></section>
  <section><h2>Host</h2><dl id="host"></dl></section>
  <section id="keybox" hidden><h2>Keys for model providers</h2>
    <p class="muted">A key you add here goes straight into this tenant's own safe box. It is never shown again, never sent to an assistant, never written to a log.</p>
    <div id="keylist"></div>
    <form id="keyform"><label for="kname">Name</label><input id="kname" autocomplete="off" maxlength="60" placeholder="for example: my-provider" required>
      <label for="khost">Provider's host name</label><input id="khost" autocomplete="off" maxlength="120" placeholder="for example: llm.example.com" required>
      <label for="kpreset">How the provider wants the key</label><select id="kpreset"></select>
      <label for="kvalue">The key</label><input id="kvalue" type="password" autocomplete="off" spellcheck="false" maxlength="4000" required>
      <button type="submit" id="kgo">Save key</button><p id="kmsg" role="alert"></p></form></section>
  <section id="chatbox"><h2 id="chattitle">Chat</h2><div id="log" aria-live="polite"></div>
    <form id="chatform"><input id="msg" autocomplete="off" maxlength="4000" placeholder="Say something"><button type="submit">Send</button></form></section>
</main>
<script src="/app.js"></script></body></html>`;

export const CSS = `
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;background:Canvas;color:CanvasText}
main{max-width:46rem;margin:0 auto;padding:1rem}
header{display:flex;gap:1rem;align-items:baseline}header h1{margin-right:auto}
h1{font-size:1.4rem}.who{font-weight:400;opacity:.75}h2{font-size:1rem;margin:1.2rem 0 .4rem;text-transform:uppercase;letter-spacing:.05em;opacity:.7}
.card{border:1px solid color-mix(in srgb,CanvasText 25%,transparent);border-radius:.5rem;padding:.6rem .8rem;margin:.4rem 0}
.card b{font-size:1.05rem}.muted{opacity:.7}.bad{color:#b00020}.good{color:#1b7f3b}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem}dt{opacity:.7}dd{margin:0}
input{padding:.5rem;font-size:1rem;min-width:0}button{padding:.5rem .9rem;font-size:1rem}
#loginform{display:grid;gap:.6rem;max-width:20rem}
#log{border:1px solid color-mix(in srgb,CanvasText 25%,transparent);border-radius:.5rem;min-height:8rem;max-height:24rem;overflow:auto;padding:.5rem}
.m{margin:.3rem 0;white-space:pre-wrap}.m.you{text-align:right;opacity:.8}.m.note{opacity:.6;font-style:italic}
#keyform{display:grid;gap:.4rem;max-width:26rem}#keyform label{opacity:.7;margin-top:.3rem}select{padding:.5rem;font-size:1rem}
#chatform{display:flex;gap:.5rem;margin-top:.5rem}#chatform input{flex:1}
`;

export const JS = `
(function(){
var $=function(i){return document.getElementById(i)};
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function api(path,opt){return fetch(path,Object.assign({credentials:'same-origin'},opt||{}))}
function show(which){$('login').hidden=which!=='login';$('app').hidden=which!=='app'}
function ago(iso){if(!iso)return 'never';var s=(Date.now()-Date.parse(iso))/1000;if(s<90)return 'just now';if(s<5400)return Math.round(s/60)+' minutes ago';if(s<172800)return Math.round(s/3600)+' hours ago';return Math.round(s/86400)+' days ago'}
var polling=false,after=0;
function setWho(t,o){if(!t)return;document.title='Hive · '+t;$('who1').textContent='· '+t;$('who2').textContent='· '+t+(o?' (for '+o+')':'')}
api('/api/who').then(function(r){return r.json()}).then(function(d){setWho(d.tenant,'')}).catch(function(){});
function render(d){
  setWho(d.tenant,d.owner);
  $('stamp').textContent='updated '+new Date(d.at).toLocaleTimeString();
  var p=$('problemlist');p.textContent='';
  d.problems.forEach(function(x){p.appendChild(el('li','bad',x))});
  $('problems').hidden=!d.problems.length;
  var a=$('agents');a.textContent='';
  if(d.agents){a.appendChild(el('p','muted',d.agents.length+' of '+d.cap+' agents'));
    d.agents.forEach(function(g){var c=el('div','card');c.appendChild(el('b','',g.name));
      c.appendChild(el('div','muted','model '+g.model+' \\u00b7 chats: '+(g.chats.length?g.chats.join(', '):'none')+' \\u00b7 created '+g.created));
      if(g.shims.length)c.appendChild(el('div','muted','tools: '+g.shims.join(', ')));
      if(g.shimProblems)c.appendChild(el('div','bad',g.shimProblems+' tool(s) not working'));
      a.appendChild(c)});
    var cli=d.agents.filter(function(g){return g.onCli})[0];
    $('chattitle').textContent=cli?'Chat with '+cli.name:'Chat (no agent is wired to this page)';
    $('chatform').hidden=!cli}
  var h=$('host');h.textContent='';
  function row(k,v,cls){h.appendChild(el('dt','',k));h.appendChild(el('dd',cls||'',v))}
  if(d.host){row('Running since',new Date(d.host.startedAt).toLocaleString());
    d.host.channels.forEach(function(c){row('Chat: '+c.name,c.connected?'connected':'NOT connected',c.connected?'good':'bad')})}
  row('Last local backup',ago(d.backup.lastLocal));
  if(d.briefing){var b=d.briefing;
    row('Memory briefings, last 24 h',b.n?(b.ok+' ok, '+b.failed+' failed; typical '+Math.round(b.p50Ms/1000)+' s, slowest '+Math.round(b.maxMs/1000)+' s'+(b.resubmitted?'; '+b.resubmitted+' needed a second try':'')):'none yet',b.failed&&b.n&&b.failed/b.n>=0.3?'bad':'good')}
  if(d.digest)row('Memory digest, last 24 h',d.digest.last24h?d.digest.last24h+' failure(s)':'no failures',d.digest.last24h?'bad':'good')}
function refresh(){return api('/api/status').then(function(r){if(r.status===401){show('login');return}return r.json().then(function(d){show('app');render(d)})})}
function note(t,cls){var m=el('div','m '+cls,t);var l=$('log');l.appendChild(m);l.scrollTop=l.scrollHeight}
function poll(){if(polling)return;polling=true;(function loop(){api('/api/chat?after='+after).then(function(r){
  if(r.status===401){polling=false;show('login');return}
  return r.json().then(function(j){after=j.next;j.messages.forEach(function(m){note(m.text,m.failure?'note':'agent')});setTimeout(loop,200)})}).catch(function(){setTimeout(loop,3000)})})()}
$('loginform').addEventListener('submit',function(e){e.preventDefault();
  api('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:$('pw').value})}).then(function(r){
    return r.json().then(function(j){if(r.ok){$('pw').value='';$('loginmsg').textContent='';refresh();poll();loadKeys()}else $('loginmsg').textContent=j.error||'Could not sign in'})})});
var keys=[];
function loadKeys(){return api('/api/secrets').then(function(r){if(r.status===503){$('keybox').hidden=true;return}if(r.status===401){show('login');return}
  return r.json().then(function(j){if(!r.ok){$('keybox').hidden=false;$('keylist').textContent=j.error||'The key store is not reachable.';return}
    $('keybox').hidden=false;keys=j.secrets;var l=$('keylist');l.textContent='';
    if(!keys.length)l.appendChild(el('p','muted','No keys yet.'));
    keys.forEach(function(k){var c=el('div','card');c.appendChild(el('b','',k.name));c.appendChild(el('div','muted',k.host+' \u00b7 sent as '+k.how));l.appendChild(c)});
    var sel=$('kpreset');if(!sel.options.length)Object.keys(j.presets).forEach(function(p){var o=document.createElement('option');o.value=p;o.textContent=j.presets[p];sel.appendChild(o)})})}).catch(function(){})}
$('keyform').addEventListener('submit',function(e){e.preventDefault();var name=$('kname').value.trim();
  var have=keys.filter(function(k){return k.name.toLowerCase()===name.toLowerCase()})[0];
  if(have&&!window.confirm('A key called '+have.name+' already exists. Replace its key?'))return;
  var body=have?{id:have.id,value:$('kvalue').value}:{name:name,host:$('khost').value,preset:$('kpreset').value,value:$('kvalue').value};
  $('kgo').disabled=true;
  api(have?'/api/secrets/replace':'/api/secrets',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){
    $('kvalue').value='';$('kgo').disabled=false;
    if(r.ok){$('kmsg').className='good';$('kmsg').textContent='Saved. It is not shown again. Ask the administrator to test it (hive-inference-check).';$('kname').value='';$('khost').value='';loadKeys()}
    else{$('kmsg').className='bad';$('kmsg').textContent=j.error||'Not saved'}})}).catch(function(){$('kgo').disabled=false;$('kmsg').className='bad';$('kmsg').textContent='Not saved: the page could not be reached.'})});
$('logout').addEventListener('click',function(){api('/api/logout',{method:'POST'}).then(function(){show('login')})});
$('chatform').addEventListener('submit',function(e){e.preventDefault();var t=$('msg').value.trim();if(!t)return;$('msg').value='';note(t,'you');
  api('/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:t})}).then(function(r){if(!r.ok)r.json().then(function(j){note(j.error||'Not sent','note')})})});
refresh().then(function(){if(!$('app').hidden){poll();loadKeys()}});setInterval(function(){if(!$('app').hidden)refresh()},30000);
})();
`;
