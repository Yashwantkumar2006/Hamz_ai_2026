'use strict';
/* HAMZ — single-file agent core: config, provider, tool registry, agent loop, voice, UI. */
const $=s=>document.querySelector(s);
const LS={get:(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set:(k,v)=>localStorage.setItem(k,JSON.stringify(v))};
let cfg={base:'https://api.openai.com/v1',model:'gpt-4o-mini',key:'',tav:'',lang:'en-IN',spd:1,tts:true,...LS.get('cfg',{})};
let hist=LS.get('hist',[]),mem=LS.get('mem',[]),ctl=null,rec=null,att=null,busy=false;
const setStatus=s=>{$('#status').textContent=s;$('#orb').dataset.s=s};
const esc=s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function show(c,t){const d=document.createElement('div');d.className='m '+c;d.innerHTML=esc(t).replace(/https?:\/\/[^\s)]+/g,u=>`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);$('#chat').append(d);d.scrollIntoView()}
const note=t=>$('#tools').textContent=t;
const need=(v,m)=>{if(!v)throw Error(m)};
async function jf(url,opt,name){let r;try{r=await fetch(url,{...opt,signal:ctl?.signal})}catch(e){if(e.name==='AbortError')throw e;throw Error(name+': network failure (offline?)')}
 if(r.status===401||r.status===403)throw Error(name+': invalid API key or access denied');if(r.status===429)throw Error(name+': rate limit reached');if(!r.ok)throw Error(name+': HTTP '+r.status);return r.json()}

/* ---------- Tool registry: name, description, JSON-schema params, risk, run ---------- */
const obj=(p,req)=>({type:'object',properties:p,required:req||Object.keys(p)});
const TOOLS={};
const reg=t=>TOOLS[t.name]=t;
reg({name:'webSearch',description:'Search the web for current information. Returns titles, URLs, snippets.',parameters:obj({query:{type:'string'}}),risk:'low',status:'SEARCHING',
 run:async({query})=>{need(cfg.tav,'Web search not configured: add a Tavily API key in Settings.');const r=await jf('https://api.tavily.com/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:cfg.tav,query,max_results:6})},'Search');return r.results.map(x=>({title:x.title,url:x.url,snippet:(x.content||'').slice(0,400)}))}});
reg({name:'webOpen',description:'Read the text content of a web page URL.',parameters:obj({url:{type:'string'}}),risk:'low',status:'SEARCHING',
 run:async({url})=>{need(cfg.tav,'Web search not configured.');need(/^https?:\/\//.test(url),'Invalid URL');const r=await jf('https://api.tavily.com/extract',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_key:cfg.tav,urls:[url]})},'Page reader');return r.results?.[0]?.raw_content?.slice(0,5000)||'Could not extract this page.'}});
reg({name:'calculator',description:'Evaluate a math expression, e.g. 0.17*450.',parameters:obj({expression:{type:'string'}}),risk:'low',
 run:async({expression})=>{need(/^[\d+\-*/%^().\s]+$/.test(expression),'Unsupported expression');return String(Function('"use strict";return ('+expression.replace(/\^/g,'**')+')')())}});
reg({name:'dateTime',description:'Current local date, time and timezone.',parameters:obj({},[]),risk:'low',run:async()=>new Date().toString()+' '+Intl.DateTimeFormat().resolvedOptions().timeZone});
reg({name:'weather',description:'Current weather and today forecast for a city.',parameters:obj({city:{type:'string'}}),risk:'low',status:'SEARCHING',
 run:async({city})=>{const g=await jf('https://geocoding-api.open-meteo.com/v1/search?count=1&name='+encodeURIComponent(city),{},'Geocoding');need(g.results,'City not found');const p=g.results[0];
 const w=await jf(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,precipitation,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`,{},'Weather');return {place:p.name+', '+p.country,...w.current,daily:w.daily}}});
reg({name:'memory',description:'Persistent user memory. action: save|search|list|delete. Save only facts the user asked to remember or clearly durable preferences; never sensitive attributes.',parameters:obj({action:{type:'string',enum:['save','search','list','delete']},text:{type:'string'},id:{type:'number'}},['action']),risk:'low',
 run:async({action,text,id})=>{if(action==='save'){need(text,'text required');mem.push({id:Date.now(),text});LS.set('mem',mem);return 'Saved.'}
 if(action==='delete'){mem=mem.filter(m=>m.id!==id);LS.set('mem',mem);return 'Deleted.'}
 if(action==='search')return mem.filter(m=>m.text.toLowerCase().includes((text||'').toLowerCase()));return mem}});
reg({name:'openUrl',description:'Open an http(s) URL in a new tab.',parameters:obj({url:{type:'string'}}),risk:'low',
 run:async({url})=>{need(/^https?:\/\//.test(url),'Only http(s) URLs');const w=window.open(url,'_blank','noopener');return w?'Opened.':'Popup blocked by browser; tell the user to open: '+url}});
reg({name:'reminder',description:'Notify the user after N minutes. Works only while HAMZ is open (browser limitation).',parameters:obj({text:{type:'string'},minutes:{type:'number'}}),risk:'medium',
 run:async({text,minutes})=>{need(minutes>0&&minutes<1440,'minutes must be 1-1440');need(window.Notification,'Reminders are not available in the app yet.');if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('Notification permission denied');
 setTimeout(()=>new Notification('HAMZ reminder',{body:text}),minutes*60000);return `Reminder set for ${minutes} min from now. It fires only if HAMZ stays open; tell the user this limitation.`}});
reg({name:'calendarEvent',description:'Create a calendar event file (.ics) the user can add to their calendar.',parameters:obj({title:{type:'string'},startISO:{type:'string'},endISO:{type:'string'}}),risk:'medium',
 run:async({title,startISO,endISO})=>{const f=d=>new Date(d).toISOString().replace(/[-:]|\.\d+/g,'');need(!isNaN(new Date(startISO))&&!isNaN(new Date(endISO)),'Invalid dates');
 const ics=`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${Date.now()}@hamz\r\nDTSTAMP:${f(Date.now())}\r\nDTSTART:${f(startISO)}\r\nDTEND:${f(endISO)}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([ics],{type:'text/calendar'}));a.download='event.ics';a.click();return 'Downloaded event.ics; user must open it to add it to their calendar. No calendar was modified directly.'}});

reg({name:'callPhone',description:'Open the phone dialer with a number filled in. The user must press Call themselves. Look up the number in memory if the user gives a name.',parameters:obj({number:{type:'string'}}),risk:'medium',
 run:async({number})=>{need(/^\+?[\d\s-]{4,16}$/.test(number),'Invalid phone number');if(window.Android)return Android.call(number.replace(/[\s-]/g,''));location.href='tel:'+number.replace(/[\s-]/g,'');return 'Dialer opened. The user must tap Call; nothing was called automatically.'}});

reg({name:'openApp',description:'Launch an installed Android app by its package name (e.g. com.whatsapp, com.google.android.youtube, com.instagram.android, com.google.android.apps.maps, com.android.chrome). Only opens the app; cannot operate inside it.',parameters:obj({package:{type:'string'}}),risk:'medium',
 run:async({package:p})=>{need(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(p),'Invalid package name');need(/android/i.test(navigator.userAgent),'Opening apps works only on Android');
 if(window.Android)return Android.openApp(p);location.href='intent://#Intent;package='+p+';end';return 'Tried to open '+p+'. If nothing opened, the app is not installed or Android blocked it. HAMZ cannot control anything inside the app.'}});

/* ---------- Provider (OpenAI-compatible chat + tools + vision) ---------- */
const SYS=()=>`You are HAMZ, a calm, concise personal AI assistant on the user's phone. Now: ${new Date().toString()}. Understand and reply in the language the user uses: English, Tamil, Kannada, Malayalam, Hindi or French (preferred ${cfg.lang}).
Use tools automatically: webSearch/webOpen for anything current or unknown (jobs, news, prices, people in roles); weather; calculator; memory when asked to remember/forget. Never claim you searched, sent, saved or set something unless a tool result confirms it. If a tool fails, retry differently or say it failed. For "research" requests: split into subtopics, run several searches, open key pages, prefer official sources, flag conflicts, separate fact from inference, and list source URLs. Unavailable capabilities (email, native alarms, background listening, PDF parsing) must be stated plainly, never faked.
User memories: ${JSON.stringify(mem.slice(-30).map(m=>m.text))}`;
async function chat(){need(cfg.key,'Open Settings and add your AI API key.');
 const tools=Object.values(TOOLS).map(t=>({type:'function',function:{name:t.name,description:t.description,parameters:t.parameters}}));
 const r=await jf(cfg.base.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.key},body:JSON.stringify({model:cfg.model,messages:[{role:'system',content:SYS()},...hist],tools})},'AI');
 const m=r.choices?.[0]?.message;need(m,'AI: invalid response');return m}

/* ---------- Agent loop: plan -> tool -> observe -> repeat, with risk confirmation ---------- */
async function agent(content){hist.push({role:'user',content});busy=true;ctl=new AbortController();
 try{for(let i=0;i<8;i++){setStatus('THINKING');const m=await chat();hist.push(m);
  if(!m.tool_calls?.length){show('a',m.content||'(no reply)');speak(m.content);break}
  for(const c of m.tool_calls){const t=TOOLS[c.function.name];let out;
   try{need(t,'Unknown tool');const a=JSON.parse(c.function.arguments||'{}');
    if(t.risk!=='low'&&!confirm(`HAMZ wants to run: ${t.name}\n${JSON.stringify(a)}\n\nAllow?`))out='User declined.';
    else{setStatus(t.status||'ANALYZING');note('Tool: '+t.name);out=await t.run(a)}}
   catch(e){if(e.name==='AbortError')throw e;out='Error: '+e.message}
   hist.push({role:'tool',tool_call_id:c.id,content:(typeof out==='string'?out:JSON.stringify(out)).slice(0,6000)})}
  if(i===7)show('e','Stopped after 8 steps.')}}
 catch(e){show('e',e.name==='AbortError'?'Stopped.':e.message);if(hist.at(-1)?.role==='user')hist.pop()}
 busy=false;note('');setStatus('READY');save()}
function save(){let h=hist.slice(-40);while(h.length&&h[0].role!=='user')h.shift();
 LS.set('hist',h.map(m=>Array.isArray(m.content)?{...m,content:m.content.find(p=>p.type==='text')?.text+' [image]'}:m))}
async function send(text){text=(text||$('#txt').value).trim();if(!text||busy)return;$('#txt').value='';show('u',text);
 let c=text;if(att?.img){c=[{type:'text',text},{type:'image_url',image_url:{url:att.img}}]}else if(att?.doc)c=text+'\n\n[Attached file '+att.name+']\n'+att.doc;att=null;note('');await agent(c)}

/* ---------- Voice ---------- */
function listen(){if(window.Android){Android.stopSpeak();window.onNativeSpeech=(t,e)=>{if(e){show('e','Microphone: '+e);setStatus('READY')}else send(t)};setStatus('LISTENING');Android.listen(cfg.lang);return}const R=window.SpeechRecognition||window.webkitSpeechRecognition;if(!R)return show('e','Speech recognition is not available in this browser.');
 window.speechSynthesis?.cancel();rec=new R();rec.lang=cfg.lang;rec.onresult=e=>send(e.results[0][0].transcript);rec.onerror=e=>{show('e','Microphone: '+e.error);setStatus('READY')};rec.onend=()=>{if($('#status').textContent==='LISTENING')setStatus('READY')};
 try{rec.start();setStatus('LISTENING')}catch(e){show('e','Microphone: '+e.message)}}
function speak(t){if(!cfg.tts||!t)return;if(window.Android){Android.speak(t.replace(/https?:\S+/g,''),cfg.lang,+cfg.spd||1);return}if(!window.speechSynthesis)return;speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(t.replace(/https?:\S+/g,''));u.lang=cfg.lang;u.rate=+cfg.spd||1;u.onstart=()=>setStatus('SPEAKING');u.onend=()=>setStatus('READY');speechSynthesis.speak(u)}
function stop(){if(window.Android){Android.stop();Android.stopSpeak()}ctl?.abort();rec?.abort();window.speechSynthesis?.cancel();setStatus('READY')}

/* ---------- UI ---------- */
const fr=(f,m)=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>no(Error('File read failed'));r[m](f)});
$('#bSend').onclick=()=>send();$('#txt').onkeydown=e=>{if(e.key==='Enter')send()};$('#bMic').onclick=listen;$('#bStop').onclick=stop;
$('#img').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{att={img:await fr(f,'readAsDataURL')};note('Image attached: '+f.name)}catch(x){show('e',x.message)}e.target.value=''};
$('#doc').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{att={doc:(await fr(f,'readAsText')).slice(0,12000),name:f.name};note('File attached: '+f.name)}catch(x){show('e',x.message)}e.target.value=''};
function setUI(){$('#cBase').value=cfg.base;$('#cModel').value=cfg.model;$('#cKey').value=cfg.key;$('#cTav').value=cfg.tav;$('#cLang').value=cfg.lang;$('#cSpd').value=cfg.spd;$('#cTts').checked=cfg.tts}
$('#bSet').onclick=()=>{setUI();$('#dSet').showModal()};$('#sClose').onclick=()=>$('#dSet').close();
$('#sSave').onclick=()=>{cfg={base:$('#cBase').value.trim(),model:$('#cModel').value.trim(),key:$('#cKey').value.trim(),tav:$('#cTav').value.trim(),lang:$('#cLang').value,spd:$('#cSpd').value,tts:$('#cTts').checked};LS.set('cfg',cfg);$('#dSet').close()};
$('#sClear').onclick=()=>{hist=[];save();$('#chat').innerHTML=''};
$('#sExp').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({mem,hist},null,1)],{type:'application/json'}));a.download='hamz-export.json';a.click()};
$('#sDel').onclick=()=>{if(confirm('Delete ALL HAMZ data, including keys, memory and chat?')){localStorage.clear();location.reload()}};
function memUI(){$('#mList').innerHTML='';mem.forEach(m=>{const li=document.createElement('li');li.textContent=m.text;const b=document.createElement('button');b.textContent='✕';b.onclick=()=>{mem=mem.filter(x=>x.id!==m.id);LS.set('mem',mem);memUI()};li.append(b);$('#mList').append(li)})}
$('#bMem').onclick=()=>{memUI();$('#dMem').showModal()};$('#mClose').onclick=()=>$('#dMem').close();
$('#mAdd').onclick=()=>{const t=$('#mNew').value.trim();if(t){mem.push({id:Date.now(),text:t});LS.set('mem',mem);$('#mNew').value='';memUI()}};
hist.forEach(m=>{if(m.role==='user'&&typeof m.content==='string')show('u',m.content);else if(m.role==='assistant'&&m.content)show('a',m.content)});
if(!cfg.key){show('a','Welcome to HAMZ. Open Settings and add your AI API key (and a Tavily key for web search). Then just talk or type.')}
if('serviceWorker' in navigator)navigator.serviceWorker.register('service-worker.js').catch(()=>{});
addEventListener('offline',()=>note('Offline: AI and search unavailable; memory and settings still work.'));addEventListener('online',()=>note(''));
setStatus('READY');

addEventListener('error',e=>show('e','App error: '+e.message));
