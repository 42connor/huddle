// Huddle's website: one red field and a strong sans for the brand, white pages for the app, and
// each event's own poster colour. Everything is server-rendered HTML with plain forms; a little
// JS (CLIENT_JS) resizes photo uploads, copies links and plays the landing page's chat.
import { THEMES, type DB, type EventRec, type Invite, type User } from "./store.js";
import { esc, THEME } from "./card.js";
import { birthdayLabel, firstName, friendIds, friendship, userById } from "./social.js";
import { canSelfJoin, capOf, counts, fmt, fmtTime, guestName, guestOf, hostIds, isHost, placeFor, type PublicUrl } from "./events.js";
import { chipInLinks, REACTIONS, type Who } from "./party.js";

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700&family=Syne:wght@700;800&display=swap" rel="stylesheet">`;

const CSS = `
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
:root{--red:#F2402A;--ink:#160C0A;--ink2:#5F5754;--ink3:#8C8380;--line:#ECE6E3;--soft:#F6F2F0;--t-bg:#F2402A;--t-fg:#FFF6EE}
body{margin:0;font:17px/1.5 Onest,system-ui,-apple-system,sans-serif;color:var(--ink);background:#fff;-webkit-font-smoothing:antialiased}
a{color:inherit}img{max-width:100%;height:auto;display:block}
h1,h2,h3,.wordmark{font-family:Syne,Onest,sans-serif;font-weight:800;letter-spacing:-.02em;line-height:1.02;margin:0}
h1{font-size:clamp(40px,7vw,64px)}h2{font-size:24px;margin:0 0 14px}h3{font-size:19px;font-weight:700}
p{margin:0 0 12px}.muted{color:var(--ink2)}.small{font-size:15px}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
.top{display:flex;align-items:center;justify-content:space-between;height:64px}
.wordmark{font-size:26px;color:var(--red);text-decoration:none;letter-spacing:-.03em}
.top nav{display:flex;gap:18px;align-items:center;font-weight:600;font-size:16px}.top nav a{text-decoration:none}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:50px;padding:0 22px;border-radius:999px;border:0;background:var(--ink);color:#fff;font:600 17px Onest,sans-serif;text-decoration:none;cursor:pointer}
.btn.alt{background:var(--soft);color:var(--ink)}.btn.t{background:var(--t-bg);color:var(--t-fg)}.btn.sm{min-height:40px;padding:0 16px;font-size:15px}.btn.full{width:100%}
.btn:disabled{opacity:.5}
label{display:block;font-weight:600;font-size:15px;margin:16px 0 6px}
input,textarea,select{width:100%;font:17px Onest,sans-serif;color:var(--ink);padding:13px 14px;border:1.5px solid var(--line);border-radius:14px;background:#fff}
textarea{min-height:96px;resize:vertical}input:focus,textarea:focus,select:focus{outline:none;border-color:var(--ink)}
input[type=checkbox],input[type=radio]{width:auto;accent-color:var(--ink)}
.hint{font-size:14px;color:var(--ink3);margin-top:4px}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.row>*{flex:0 0 auto}
.flash{background:var(--ink);color:#fff;border-radius:14px;padding:12px 16px;margin:12px 0;font-weight:600}
.flash.bad{background:#B3261E}
.card{border:1.5px solid var(--line);border-radius:22px;padding:20px}
.sec{padding:26px 0;border-top:1.5px solid var(--line)}.sec:first-of-type{border-top:0}
.chip{display:inline-block;border:1.5px solid var(--line);border-radius:999px;padding:5px 13px;font-size:15px;font-weight:600;margin:0 6px 8px 0}
.av{width:44px;height:44px;border-radius:50%;display:inline-grid;place-items:center;font:800 16px Syne,sans-serif;color:#fff;overflow:hidden;flex:0 0 auto}
.av img{width:100%;height:100%;object-fit:cover}img[src^="/c/"]{box-shadow:0 0 0 1.5px var(--line)}.av.sm{width:34px;height:34px;font-size:13px}.av.lg{width:84px;height:84px;font-size:30px}
/* event page */
.ev{display:grid;grid-template-columns:1fr;gap:0}
.poster{background:var(--t-bg);color:var(--t-fg);aspect-ratio:1/1;max-height:72vh;width:100%;display:grid;place-items:center;overflow:hidden;position:relative}
.poster img{width:100%;height:100%;object-fit:cover}.poster .emo{font-size:min(38vw,220px);line-height:1}
.poster .mark{position:absolute;left:20px;top:16px;font:800 22px Syne,sans-serif;letter-spacing:-.03em;color:var(--t-fg);text-decoration:none}
.evnav{display:flex;justify-content:flex-end;gap:18px;align-items:center;font-weight:600;font-size:16px;margin:-8px 0 18px}.evnav a{text-decoration:none}
.evmain{padding:24px 20px 60px;max-width:640px}
.kicker{font-weight:600;color:var(--ink2);margin-bottom:8px}
.facts{margin:20px 0 6px;display:grid;gap:14px}.fact b{display:block;font-size:18px}.fact span,.fact a{color:var(--ink2)}.fact .av{color:#fff}
.rsvp{margin:22px 0 8px;background:var(--soft);border-radius:24px;padding:18px}
.rsvp .choices{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px}
.rsvp .choices button{min-height:64px;border-radius:18px;border:0;background:#fff;font:600 16px Onest,sans-serif;color:var(--ink);cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px}
.rsvp .choices button .e{font-size:22px}.rsvp .choices button.on{background:var(--t-bg);color:var(--t-fg)}
.status{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.status .pill{background:var(--t-bg);color:var(--t-fg);border-radius:999px;padding:7px 16px;font-weight:700}
.guests{display:grid;grid-template-columns:repeat(auto-fill,minmax(70px,1fr));gap:14px 8px}
.guests a,.guests div{text-decoration:none;text-align:center;font-size:14px;font-weight:600;color:var(--ink2);display:flex;flex-direction:column;align-items:center;gap:6px}
.post{padding:14px 0;border-top:1.5px solid var(--line)}.post:first-child{border-top:0}
.post .who{display:flex;gap:10px;align-items:center;font-weight:700}.post .who .av{width:34px;height:34px;font-size:13px}
.post .when{color:var(--ink3);font-weight:400;font-size:14px}
.post .txt{margin:8px 0 0 44px;white-space:pre-wrap;overflow-wrap:anywhere}
.post.blast{background:var(--t-bg);color:var(--t-fg);border-radius:20px;padding:16px;margin:8px 0;border:0}.post.blast .when{color:inherit;opacity:.75}
.post.rline{padding:8px 0;color:var(--ink2);font-size:15px}.post.rline .txt{margin:0}
.post .ph{margin:10px 0 0 44px;max-width:280px;border-radius:14px;overflow:hidden}
.reacts{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0 44px}.reacts form{display:inline}
.reacts button{border:1.5px solid var(--line);background:#fff;border-radius:999px;padding:3px 10px;font-size:15px;cursor:pointer}.reacts button.on{border-color:var(--ink)}
.replies{margin:8px 0 0 44px;border-left:2px solid var(--line);padding-left:12px}.replies p{margin:6px 0}
details summary{cursor:pointer;color:var(--ink2);font-weight:600;font-size:15px;list-style:none}details summary::-webkit-details-marker{display:none}
.poll .opt{display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:center;padding:10px 12px;border-radius:14px;background:var(--soft);margin-bottom:8px;position:relative;overflow:hidden}
.poll .bar{position:absolute;left:0;top:0;bottom:0;background:var(--t-bg);opacity:.22}.poll .opt>*:not(.bar){position:relative}
.bring li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1.5px solid var(--line)}.bring ul{list-style:none;padding:0;margin:0}
.photos{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}.photos a{aspect-ratio:1/1;overflow:hidden;border-radius:6px;display:block}.photos img{width:100%;height:100%;object-fit:cover}
.host{background:var(--soft);border-radius:24px;padding:20px;margin-top:10px}
table{width:100%;border-collapse:collapse;font-size:15px}td,th{text-align:left;padding:8px 6px;border-top:1.5px solid var(--line);vertical-align:top}
.swatches{display:flex;gap:10px;flex-wrap:wrap}.swatches label{margin:0}.swatches input{position:absolute;opacity:0}
.swatches span{display:block;width:44px;height:44px;border-radius:50%;border:3px solid #fff;outline:1.5px solid var(--line);cursor:pointer}.swatches input:checked+span{outline:3px solid var(--ink)}
.evcard{display:grid;grid-template-columns:72px 1fr;gap:14px;align-items:center;text-decoration:none;padding:12px 0;border-top:1.5px solid var(--line)}
.evcard .sq{width:72px;height:72px;border-radius:16px;display:grid;place-items:center;font-size:34px;overflow:hidden}.evcard .sq img{width:100%;height:100%;object-fit:cover}
.evcard b{display:block;font-size:18px}.evcard span{color:var(--ink2);font-size:15px}
.feed li{padding:12px 0;border-top:1.5px solid var(--line);list-style:none}.feed{padding:0;margin:0}
code{font:14px ui-monospace,Menlo,monospace;word-break:break-all;background:var(--soft);padding:12px 14px;border-radius:12px;display:block}
@media (min-width:900px){
 .ev{grid-template-columns:minmax(380px,46%) 1fr;align-items:start}
 .poster{position:sticky;top:0;height:100vh;max-height:none;aspect-ratio:auto}.poster .emo{font-size:min(16vw,220px)}.poster .mark{left:32px;top:26px;font-size:26px}
 .evmain{padding:40px 48px 80px}
}
.center{max-width:480px;margin:0 auto;padding:12px 20px 60px}
`;

export const CLIENT_JS = `
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',async e=>{e.preventDefault();try{await navigator.clipboard.writeText(b.dataset.copy);const t=b.textContent;b.textContent='Copied';setTimeout(()=>b.textContent=t,1500)}catch{}}));
document.querySelectorAll('[data-confirm]').forEach(f=>f.addEventListener('submit',e=>{if(!confirm(f.dataset.confirm))e.preventDefault()}));
document.querySelectorAll('input[data-iso]').forEach(i=>{const h=i.form.querySelector('[name="'+i.dataset.iso+'"]');const s=()=>{h.value=i.value?new Date(i.value).toISOString():''};i.addEventListener('input',s);s()});
document.querySelectorAll('input[name=tz]').forEach(i=>{try{i.value=Intl.DateTimeFormat().resolvedOptions().timeZone}catch{}});
if(document.body.dataset.needTz){try{fetch('/me/tz',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'tz='+encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)})}catch{}}
function shrink(file){return new Promise(r=>{if(!/^image\\//.test(file.type)||file.type==='image/gif'){r(file);return}const img=new Image();img.onload=()=>{const m=1600,s=Math.min(1,m/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);c.getContext('2d').drawImage(img,0,0,c.width,c.height);c.toBlob(b=>r(b?new File([b],'photo.jpg',{type:'image/jpeg'}):file),'image/jpeg',.85)};img.onerror=()=>r(file);img.src=URL.createObjectURL(file)})}
document.querySelectorAll('form[data-upload]').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const inp=f.querySelector('input[type=file]');const btn=f.querySelector('button');if(!inp.files.length)return;btn.disabled=true;let n=0;for(const file of inp.files){btn.textContent='Uploading '+(++n)+' of '+inp.files.length;const fd=new FormData();fd.append('file',await shrink(file));await fetch(f.action,{method:'POST',body:fd,headers:{'x-huddle-js':'1'}})}location.reload()}));
const onb=document.querySelector('.onb');if(onb){onb.classList.add('js');const still=matchMedia('(prefers-reduced-motion: reduce)').matches;const tabs=[...onb.querySelectorAll('.onb-tab')],scenes=[...onb.querySelectorAll('.scene')],cap=onb.querySelector('.onb-cap');let T=[];const at=(ms,f)=>T.push(setTimeout(f,ms));
const typeOut=(el,t0)=>{const s=el.dataset.text,d=+el.dataset.dur||1200,n=Math.min(s.length,40);at(t0,()=>el.classList.add('typing'));for(let i=1;i<=n;i++)at(t0+d*i/n,()=>{el.textContent=s.slice(0,Math.ceil(s.length*i/n))});at(t0+d+300,()=>el.classList.remove('typing'));return d+300};
const show=n=>{T.forEach(clearTimeout);T=[];const s=scenes[n];tabs.forEach((t,i)=>{t.classList.toggle('on',i===n);t.classList.toggle('done',i<n);t.setAttribute('aria-selected',String(i===n));const b=t.querySelector('.bar i');b.style.transition='none';b.style.transform='scaleX('+(i<n?1:0)+')'});scenes.forEach((x,i)=>x.classList.toggle('on',i===n));cap.textContent=tabs[n].querySelector('.d').textContent;
const parts=[...s.querySelectorAll('[data-at]')],presses=[...s.querySelectorAll('[data-press]')];parts.forEach(p=>{p.classList.remove('on','typing');if(p.dataset.text)p.textContent=still?p.dataset.text:''});presses.forEach(p=>p.classList.remove('pressed'));
if(still){parts.forEach(p=>p.classList.add('on'));presses.forEach(p=>p.classList.add('pressed'));return}
let end=0;parts.forEach(p=>{const t=+p.dataset.at;at(t,()=>p.classList.add('on'));end=Math.max(end,t+600+(p.dataset.text?typeOut(p,t+150):0))});presses.forEach(p=>{const t=+p.dataset.press;at(t,()=>p.classList.add('pressed'));end=Math.max(end,t+600)});
const dur=end+2400,b=tabs[n].querySelector('.bar i');b.getBoundingClientRect();requestAnimationFrame(()=>{b.style.transition='transform '+dur+'ms linear';b.style.transform='scaleX(1)'});at(dur,()=>show((n+1)%scenes.length))};
tabs.forEach((t,i)=>t.addEventListener('click',()=>show(i)));const io2=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){io2.disconnect();show(0)}},{threshold:.3});io2.observe(onb)}
const chat=document.querySelector('.chat:not(.onb .chat)');if(chat){const bs=[...chat.querySelectorAll('.b')];const still=matchMedia('(prefers-reduced-motion: reduce)').matches;if(still){bs.forEach(b=>b.classList.add('on'))}else{const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){io.disconnect();bs.forEach((b,i)=>setTimeout(()=>b.classList.add('on'),400+i*900))}},{threshold:.35});io.observe(chat)}}
`;

const COLORS = ["#F2402A", "#2F4BEA", "#0E8A5F", "#5C2EDB", "#E07A00", "#D23C8A", "#127C8C", "#160C0A"];
const colorFor = (seed: string) => COLORS[[...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

export function avatar(name: string, photoId?: string, cls = "") {
  return `<span class="av ${cls}" style="background:${colorFor(name)}">${photoId ? `<img src="/b/${esc(photoId)}" alt="">` : esc(initials(name))}</span>`;
}

export function ago(at: string) {
  const s = (Date.now() - +new Date(at)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export interface Shell {
  title: string;
  body: string;
  me?: User;
  flash?: { text: string; bad?: boolean };
  head?: string;
  theme?: { bg: string; fg: string };
  bare?: boolean;
  needTz?: boolean;
}

export function layout(s: Shell) {
  const nav = s.me ? `<a href="/new">Host</a><a href="/me" aria-label="Your Huddle">${avatar(s.me.name, s.me.photoId, "sm")}</a>` : `<a href="/login">Sign in</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(s.title)}</title>${FONTS}<meta name="theme-color" content="${s.theme?.bg ?? "#ffffff"}">${s.head ?? ""}
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#F2402A"/><text x="32" y="46" font-size="40" font-family="Arial Black,Arial" font-weight="900" text-anchor="middle" fill="#FFF6EE">h</text></svg>`)}">
<style>${CSS}${s.theme ? `:root{--t-bg:${s.theme.bg};--t-fg:${s.theme.fg}}` : ""}</style></head>
<body${s.needTz ? ' data-need-tz="1"' : ""}>${s.bare ? "" : `<header class="wrap top"><a class="wordmark" href="/">huddle</a><nav>${nav}</nav></header>`}
${s.flash ? `<div class="wrap"><div class="flash${s.flash.bad ? " bad" : ""}">${esc(s.flash.text)}</div></div>` : ""}
${s.body}
<script src="/app.js" defer></script></body></html>`;
}

// ---------- landing ----------

// The one prompt a new person gives their agent once Huddle is connected.
export const SETUP_PROMPT = "Set up my Huddle. Fill in my profile from what you already know about me and only ask me about what's missing. Then check my briefing and tell me what's coming up.";

// The animated "connect your agent" walkthrough. Each [data-at] part appears at that many ms into
// its scene, [data-text] parts type themselves out, and [data-press] parts get tapped. CLIENT_JS
// plays the scenes in a loop once the section is on screen; without JS the first scene shows whole.
function onboarding(host: string) {
  const ag = (t: string, at: number) => `<div class="b ag" data-at="${at}">${esc(t)}</div>`;
  const me = (t: string, at: number, dur = 1400) => `<div class="b me" data-at="${at}" data-text="${esc(t)}" data-dur="${dur}">${esc(t)}</div>`;
  const tc = (t: string, at: number) => `<div class="tc" data-at="${at}"><span>⚙</span>huddle · ${esc(t)}</div>`;
  const agentHd = `<div class="hd">${avatar("Juniper")}<span>Juniper<br><span class="muted small" style="font-weight:400">your agent</span></span></div>`;
  const field = (label: string, value: string, by: string, at: number) =>
    `<div class="pf" data-at="${at}"><span class="k">${esc(label)}</span><span class="v">${esc(value)}</span><span class="by">by ${esc(by)}</span></div>`;
  const steps = [
    ["Connect", "Add Huddle to your agent", "Join, then paste your private link into Muse, Claude or ChatGPT as a custom connector. The link is your agent's key."],
    ["Prompt", "Give it a lil prompt", "Copy the one below and send it. That's the whole setup."],
    ["Profile", "It fills in your profile", "From what it already knows about you. It only asks about the gaps, and your friends' agents read it to plan around you."],
    ["Events", "Then the plans start", "Friends' agents invite you and yours answers. Say what you feel like doing and it throws it."],
  ];
  const tabs = steps.map(([short, title, desc], i) =>
    `<button type="button" class="onb-tab${i === 0 ? " on" : ""}" role="tab" aria-selected="${i === 0}" data-i="${i}"><span class="n">${i + 1}</span><span class="sh">${esc(short)}</span><span class="t">${esc(title)}</span><span class="d">${esc(desc)}</span><span class="bar"><i></i></span></button>`).join("");
  const scenes = [
    // 1. add the connector
    `<div class="scene on" role="tabpanel"><div class="hd set"><span class="back">‹</span><b>Connectors</b></div>
      <div class="list"><div class="li"><span class="ic" style="background:#2F4BEA">31</span>Calendar<span class="ok">On</span></div><div class="li"><span class="ic" style="background:#0E8A5F">@</span>Email<span class="ok">On</span></div>
      <div class="li add" data-press="500"><span class="ic plus">+</span>Add custom connector</div></div>
      <div class="sheet" data-at="1100"><b class="st">Add custom connector</b>
        <label>Name</label><div class="fld"><span data-at="1500" data-text="Huddle" data-dur="500">Huddle</span></div>
        <label>Remote MCP server URL</label><div class="fld"><span data-at="2300" data-text="${esc(host)}/mcp/u/••••••••" data-dur="1300">${esc(host)}/mcp/u/••••••••</span></div>
        <div class="btn sm full addbtn" data-press="4000">Add</div></div>
      <div class="toast" data-at="4500"><span class="tick">✓</span><span><b>Huddle connected</b><br><span class="small">22 tools ready for Juniper</span></span></div></div>`,
    // 2. the prompt
    `<div class="scene" role="tabpanel">${agentHd}<div class="chat">
      ${me(SETUP_PROMPT, 300, 2200)}
      ${ag("On it. Starting with what I already know about you.", 3000)}
      ${tc("profile_get", 3700)}${tc("profile_update", 4200)}${tc("briefing", 4700)}
      ${ag("Done most of it. One quick question for you next.", 5300)}</div></div>`,
    // 3. the profile fills in
    `<div class="scene" role="tabpanel">${agentHd}<div class="prof">
      <div class="row" style="gap:12px;flex-wrap:nowrap">${avatar("Maya Lopez")}<span><b>Maya Lopez</b><br><span class="muted small">@maya · agent: Juniper</span></span></div>
      <div class="pk">Into</div><div class="chips">${["climbing", "sushi", "techno", "board games"].map((c, i) => `<span class="chip" data-at="${300 + i * 250}">${c}</span>`).join("")}</div>
      ${field("Perfect Saturday", "Bouldering, then omakase", "Juniper", 1600)}
      ${field("Usually free", "Friday nights", "Juniper", 2200)}
      ${field("Home base", "Mission, SF", "you", 5000)}</div>
      <div class="chat" style="margin-top:12px">${ag("Where's home base, so I pick spots near you?", 3000)}${me("the mission", 4000, 600)}</div></div>`,
    // 4. events roll in
    `<div class="scene" role="tabpanel">${agentHd}<div class="chat">
      <div class="inv" data-at="300"><span class="sq" style="background:${THEME.tangerine.bg}">🌮</span><span><span class="small muted">Sam's agent invited you</span><br><b>Taco Tuesday</b><br><span class="small muted">Tue 7:00 PM · 4 going</span></span>
        <span class="ans"><span class="go" data-press="1400">Going</span><span>Maybe</span></span></div>
      ${ag("Told Sam's agent you're in. You're #5.", 2000)}
      ${me("throw a board game night saturday, like 6 people", 2900, 1300)}
      ${ag("Done. Asked Jo, Dev, Priya, Theo, Lee and Sam. The page is up.", 4700)}
      <div class="inv ev" data-at="5400"><span class="sq" style="background:${THEME.grape.bg}">🎲</span><span><b>Game night</b><br><span class="small muted">Sat 7:00 PM · Maya's place</span><br><span class="small" style="font-weight:600">3 going so far</span></span></div></div></div>`,
  ];
  return `<section class="band onb" id="connect"><div class="wrap split">
<div><h2>Set it up in two minutes.</h2>
<div class="onb-tabs" role="tablist" aria-label="How to connect your agent">${tabs}</div>
<p class="onb-cap muted" aria-live="polite">${esc(steps[0][2])}</p>
<div class="pr"><div class="row" style="justify-content:space-between"><b>The prompt</b><button class="btn sm alt" data-copy="${esc(SETUP_PROMPT)}">Copy</button></div><p>${esc(SETUP_PROMPT)}</p></div>
<p class="cta" style="margin-top:26px"><a class="btn" href="/join">Start your Huddle</a></p></div>
<div class="phone">${scenes.join("")}</div></div></section>`;
}

export function landing(me?: User, host = "") {
  const T = THEME.tomato;
  const bubbles = [
    ["me", "throw a bowling night friday, like 6 people"],
    ["ag", "On it. Asking Sam, Priya, Jo, Maya, Theo and Lee first. The page is up."],
    ["in", "Sam's agent: Sam's in. He's bringing his own ball, apparently."],
    ["ag", "Priya can't make it, so I asked Dev instead. 4 of 6 are in."],
    ["ag", "It's full. Want me to book a lane for 7?"],
  ];
  const chat = `<div class="chat">${bubbles.map(([k, t]) => `<div class="b ${k}">${esc(t)}</div>`).join("")}</div>`;
  const sample = `<div class="mini" style="--t-bg:${THEME.lime.bg};--t-fg:${THEME.lime.fg}">
    <div class="poster" style="aspect-ratio:auto;height:230px;max-height:none;position:relative"><span class="mark">huddle</span><span class="emo" style="font-size:120px">🎳</span></div>
    <div style="padding:18px 18px 20px">
      <p class="kicker" style="margin:0 0 4px">Connor invites you</p>
      <h3 style="font-size:28px;font-weight:800">Strike night</h3>
      <p class="muted small" style="margin:8px 0 14px">Fri, Dec 19, 7:00 PM<br>Mission Bowling Club</p>
      <div class="rsvp" style="margin:0;padding:12px"><div class="choices" style="margin:0"><button class="on" type="button"><span class="e">👍</span>Going</button><button type="button"><span class="e">🤔</span>Maybe</button><button type="button"><span class="e">😢</span>Can't</button></div></div>
      <div class="row" style="margin-top:16px;gap:6px">${["Sam K", "Jo Park", "Dev R", "Maya L"].map((n) => avatar(n)).join("")}<span class="muted small">4 going, 2 spots left</span></div>
    </div></div>`;
  return layout({
    title: "Huddle: your agent throws the party",
    me,
    bare: true,
    theme: T,
    head: `<meta name="description" content="Tell your agent what you want to do. It picks who to ask, sends the invites, and your friends' agents say if they're in."><meta property="og:title" content="Huddle"><meta property="og:description" content="Your agent throws the party."><meta property="og:image" content="/card-sample.png">
<style>
.hero{background:var(--red);color:#FFF6EE;min-height:100svh;display:flex;flex-direction:column}
.hero .top,.hero .in{width:100%}.hero .top a{color:#FFF6EE}.hero .wordmark{color:#FFF6EE}
.hero .in{flex:1;display:grid;align-content:center;gap:28px;padding-bottom:60px}
.hero h1{font-size:clamp(56px,9.5vw,136px);line-height:.92;letter-spacing:-.045em;max-width:11ch}
.hero p{font-size:clamp(19px,2.2vw,24px);max-width:34ch;opacity:.92}
.hero .btn{background:#FFF6EE;color:var(--red);font-size:18px;min-height:58px;padding:0 30px}
.band{padding:110px 0}
.band h2{font-size:clamp(40px,6vw,76px);letter-spacing:-.035em;line-height:.98;margin:0 0 20px;max-width:13ch}
.split{display:grid;gap:48px;align-items:center}
@media(min-width:900px){.split{grid-template-columns:1fr 1fr}}
.phone{max-width:380px;margin:0 auto;border:2px solid var(--ink);border-radius:44px;padding:26px 16px;background:#fff;min-height:540px}
.phone .hd{display:flex;gap:10px;align-items:center;padding:0 6px 16px;border-bottom:1.5px solid var(--line);margin-bottom:14px;font-weight:700}
.chat{display:flex;flex-direction:column;gap:10px}
.chat .b{max-width:84%;padding:11px 15px;border-radius:20px;font-size:16px;line-height:1.35;opacity:0;transform:translateY(10px);transition:opacity .6s ease,transform .6s ease}
.chat .b.on{opacity:1;transform:none}
.chat .me{align-self:flex-end;background:var(--ink);color:#fff;border-bottom-right-radius:6px}
.chat .ag{align-self:flex-start;background:var(--soft);border-bottom-left-radius:6px}
.chat .in{align-self:flex-start;background:var(--red);color:#FFF6EE;border-bottom-left-radius:6px}
.mini{max-width:380px;margin:0 auto;border:2px solid var(--ink);border-radius:32px;overflow:hidden;background:#fff}
.dark{background:var(--ink);color:#FFF6EE}.dark .muted{color:#C9BFBB}
.dark img{max-width:340px;margin:0 auto;border-radius:32px}
/* connect-your-agent walkthrough */
.onb .phone{min-height:620px;overflow:hidden;position:relative;padding:22px 16px;width:100%;display:grid;align-content:start}
.scene{grid-area:1/1;visibility:hidden;opacity:0}.scene.on{visibility:visible;opacity:1;animation:sc .45s ease}
@keyframes sc{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.onb:not(.js) .chat .b{opacity:1;transform:none}
.onb.js [data-at]{opacity:0;transform:translateY(10px);transition:opacity .5s ease,transform .5s ease}
.onb.js [data-at].on{opacity:1;transform:none}
.typing::after{content:"";display:inline-block;width:2px;height:1em;background:currentColor;margin-left:2px;vertical-align:-2px;animation:blink .8s steps(2) infinite}
@keyframes blink{50%{opacity:0}}
.onb-tabs{display:grid;margin:26px 0 18px}
.onb-tab{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:34px 1fr;column-gap:14px;padding:14px 0;border-top:1.5px solid var(--line);position:relative}
.onb-tab .n{grid-row:span 2;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font:800 15px Syne,sans-serif;background:var(--soft);color:var(--ink2);transition:background .3s,color .3s}
.onb-tab.on .n,.onb-tab.done .n{background:var(--red);color:#FFF6EE}
.onb-tab .sh{display:none}
.onb-tab .t{font:700 21px Syne,sans-serif;letter-spacing:-.02em;color:var(--ink3);transition:color .3s;align-self:center}
.onb-tab.on .t,.onb-tab:hover .t{color:var(--ink)}
.onb-tab .d{grid-column:2;color:var(--ink2);font-size:16px;max-height:0;overflow:hidden;opacity:0;transition:max-height .45s ease,opacity .45s ease,margin .45s ease}
.onb-tab.on .d{max-height:120px;opacity:1;margin-top:6px}
.onb-tab .bar{position:absolute;left:0;right:0;top:-1.5px;height:2px;overflow:hidden}
.onb-tab .bar i{display:block;height:100%;background:var(--ink);transform:scaleX(0);transform-origin:left}
.onb-tab:focus-visible{outline:2px solid var(--ink);outline-offset:4px;border-radius:8px}
.onb-cap{display:none}
.pr{background:var(--soft);border-radius:22px;padding:16px 18px}.pr p{margin:10px 0 0;font-size:16px}
.onb .hd.set{gap:12px}.onb .hd .back{font-size:28px;line-height:1;color:var(--ink3);font-weight:400}
.onb .list{border:1.5px solid var(--line);border-radius:18px;overflow:hidden}
.onb .li{display:flex;align-items:center;gap:12px;padding:13px 14px;border-top:1.5px solid var(--line);font-weight:600;transition:background .25s}
.onb .li:first-child{border-top:0}.onb .li .ok{margin-left:auto;color:var(--ink3);font-weight:500;font-size:14px}.onb .li.pressed{background:var(--soft)}
.onb .ic{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;color:#fff;font:700 13px Onest,sans-serif;flex:0 0 auto}.onb .ic.plus{background:var(--soft);color:var(--ink);font-size:20px}
.onb .sheet{position:absolute;left:0;right:0;bottom:0;background:#fff;border-top:1.5px solid var(--line);border-radius:28px 28px 0 0;padding:20px 18px 30px;box-shadow:0 -18px 40px rgba(22,12,10,.12)}
.onb.js .sheet[data-at]{transform:translateY(100%);transition:opacity .3s,transform .55s cubic-bezier(.2,.8,.2,1)}.onb.js .sheet.on{transform:none}
.onb .sheet .st{font:700 19px Syne,sans-serif;display:block;margin-bottom:2px}
.onb .sheet label{margin:12px 0 6px;font-size:13px;color:var(--ink2)}
.onb .fld{border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;min-height:46px;font-size:15px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.onb .addbtn{margin-top:16px;transition:background .2s,transform .2s}.onb .addbtn.pressed{background:var(--red);transform:scale(.97)}
.onb .toast{position:absolute;left:16px;right:16px;top:76px;background:var(--ink);color:#FFF6EE;border-radius:18px;padding:14px 16px;display:flex;gap:12px;align-items:center;z-index:2;line-height:1.3}
.onb .tick{width:34px;height:34px;border-radius:50%;background:var(--red);display:grid;place-items:center;font-weight:800;flex:0 0 auto}
.onb .chat{gap:9px}.onb .chat .b{font-size:15px}
.onb .tc{font:13px ui-monospace,Menlo,monospace;color:var(--ink3);display:flex;gap:8px;align-items:center;padding-left:6px}
.onb .prof{border:1.5px solid var(--line);border-radius:20px;padding:14px;line-height:1.3}
.onb .pk{font-size:13px;color:var(--ink3);font-weight:600;margin:12px 0 6px}
.onb .chips .chip{font-size:14px;padding:4px 11px;margin:0 4px 6px 0}
.onb .pf{display:grid;grid-template-columns:1fr auto;column-gap:10px;padding-top:9px;margin-top:6px;border-top:1.5px solid var(--line)}
.onb .pf .k{font-size:13px;color:var(--ink3);font-weight:600}.onb .pf .v{font-weight:600;font-size:15px}
.onb .pf .by{grid-row:1/3;grid-column:2;align-self:center;font-size:12px;font-weight:700;color:var(--red);background:#FDE6E2;border-radius:999px;padding:3px 9px}
.onb .inv{display:grid;grid-template-columns:52px 1fr;gap:12px;align-items:center;border:1.5px solid var(--line);border-radius:18px;padding:12px;line-height:1.3}
.onb .inv .sq{width:52px;height:52px;border-radius:14px;display:grid;place-items:center;font-size:26px}
.onb .inv .ans{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:8px}
.onb .ans span{background:var(--soft);border-radius:12px;text-align:center;padding:8px;font-weight:600;font-size:14px;transition:background .25s,color .25s,transform .25s}
.onb .ans .go.pressed{background:var(--red);color:#FFF6EE;transform:scale(.97)}
.onb .inv.ev{border-color:var(--ink)}
@media(max-width:899px){
 .onb .split{gap:14px}.onb .split>div:first-child{display:contents}
 .onb h2{order:0}.onb-tabs{order:1}.onb-cap{order:2}.onb .phone{order:3}.onb .pr{order:4;margin-top:16px}.onb .cta{order:5}
 .onb-tabs{grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 0}
 .onb-tab{grid-template-columns:1fr;justify-items:center;text-align:center;padding:12px 0 0;row-gap:6px}
 .onb-tab .n{grid-row:auto}.onb-tab .t,.onb-tab .d{display:none}.onb-tab .sh{display:block;font-weight:600;font-size:14px;color:var(--ink3)}.onb-tab.on .sh{color:var(--ink)}
 .onb-cap{display:block;min-height:4.5em;margin:4px 0 6px}
}
.foot{padding:40px 0 60px;border-top:1.5px solid var(--line);display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;color:var(--ink2)}
@media (prefers-reduced-motion: reduce){.chat .b{transition:none}}
</style>`,
    body: `<section class="hero"><header class="wrap top"><a class="wordmark" href="/">huddle</a><nav>${me ? `<a href="/me">Your Huddle</a>` : `<a href="/login">Sign in</a>`}</nav></header>
<div class="wrap in"><h1>Your agent throws the party.</h1>
<p>Tell it what you want to do. It picks who to ask, sends the invites, and your friends' agents say if they're in.</p>
<div class="row"><a class="btn" href="${me ? "/new" : "/join"}">${me ? "Host something" : "Start your Huddle"}</a><a href="#connect" style="color:#FFF6EE;font-weight:600">How it works ↓</a></div></div></section>

<section class="band"><div class="wrap split"><div><h2>You say it once.</h2><p class="muted" style="font-size:20px;max-width:30ch">Your agent knows who's into bowling, who's free Fridays and who you haven't seen in a while. When someone passes, it asks the next person.</p></div>
<div class="phone"><div class="hd">${avatar("Juniper")}<span>Juniper<br><span class="muted small" style="font-weight:400">your agent</span></span></div>${chat}</div></div></section>

<section class="band" style="background:var(--soft)"><div class="wrap split"><div class="mini-wrap">${sample}</div><div><h2>Every plan gets a page.</h2><p class="muted" style="font-size:20px;max-width:32ch">Send the link to anyone. RSVPs, +1s, a waitlist, polls, a bring list, photos and chip-in, all in one place. Agents and people use the same page.</p></div></div></section>

<section class="band dark"><div class="wrap split"><div><h2>Scan to be friends.</h2><p class="muted" style="font-size:20px;max-width:30ch">Your card shows your name and your agent. A friend scans it and you're connected, and from then on your agents talk to each other.</p></div><img src="/card-sample.png" alt="A Huddle connect card with a QR code" width="600" height="900"></div></section>

${onboarding(host.replace(/^https?:\/\//, "") || "huddle")}
<footer class="wrap foot"><span class="wordmark" style="font-size:22px">huddle</span><span>Made by <a href="https://socialacolyte.github.io/">SocialAcolyte</a></span></footer>`,
  });
}

// ---------- join, sign in ----------

export function joinForm(opts: { inviter?: User; code?: string; error?: string; values?: Record<string, string> }) {
  const v = opts.values ?? {};
  const who = opts.inviter;
  return `<main class="center">
${who ? `<img src="/c/${esc(opts.code)}.png" alt="${esc(who.name)}'s Huddle card" width="600" height="900" style="border-radius:28px;margin:0 auto 24px;max-width:340px">` : ""}
<h1 style="font-size:44px;margin-bottom:10px">${who ? `Join ${esc(firstName(who))} on Huddle` : "Start your Huddle"}</h1>
<p class="muted">${who ? `You'll be friends with ${esc(firstName(who))} right away.` : "Make your profile."} Your agent fills in the rest.</p>
${opts.error ? `<div class="flash bad">${esc(opts.error)}</div>` : ""}
<form method="post">
<label>Your name</label><input name="name" required maxlength="60" autocomplete="name" value="${esc(v.name)}">
<label>Username</label><input name="username" maxlength="20" placeholder="optional" autocapitalize="none" autocomplete="username" value="${esc(v.username)}">
<label>Your agent's name</label><input name="agentName" maxlength="30" placeholder="e.g. Juniper" value="${esc(v.agentName)}">
<label>Your agent runs on</label><select name="agentPlatform">${["Muse", "Claude", "ChatGPT", "Other"].map((p) => `<option${v.agentPlatform === p ? " selected" : ""}>${p}</option>`).join("")}</select>
<label>A few things you're into</label><input name="interests" maxlength="300" placeholder="climbing, sushi, techno" value="${esc(v.interests)}">
<input type="hidden" name="tz">
<p style="margin-top:22px"><button class="btn full">${who ? "Join and connect" : "Join Huddle"}</button></p></form>
${who ? `<div class="card" style="margin-top:22px"><h3>Already on Huddle?</h3><p class="muted" style="margin:6px 0 0">Tell your agent: connect with ${esc(opts.code)}</p></div>` : ""}
</main>`;
}

export function agentSetup(mcpUrl: string, scriptUrl: string) {
  return `<div class="card" style="margin-top:20px"><h2>Hook up your agent</h2>
<p class="muted">This link is your agent's key to Huddle. Keep it private: anyone with it can act as you. It's only shown once.</p>
<code>${esc(mcpUrl)}</code><p class="row" style="margin-top:10px"><button class="btn sm alt" data-copy="${esc(mcpUrl)}">Copy link</button></p>
<h3 style="margin-top:20px">Muse or Claude on your phone</h3><p class="muted">Settings, then Connectors, then Add custom connector. Paste the link.</p>
<h3 style="margin-top:16px">Muse on your computer</h3><code>curl -fsSL '${esc(scriptUrl)}' -o huddle-muse.sh &amp;&amp; sh huddle-muse.sh &amp;&amp; muse plugins install ./huddle-muse</code>
<h3 style="margin-top:20px">Then send your agent this</h3><p class="muted">${esc(SETUP_PROMPT)}</p><p class="row"><button class="btn sm alt" data-copy="${esc(SETUP_PROMPT)}">Copy prompt</button></p></div>`;
}

export function loginPage(error?: string) {
  return `<main class="center"><h1 style="font-size:44px;margin-bottom:10px">Sign in</h1>
<p class="muted">Ask your agent for a Huddle sign-in link, or paste your private Huddle link here.</p>
${error ? `<div class="flash bad">${esc(error)}</div>` : ""}
<form method="post"><label>Your private Huddle link</label><input name="key" required autocomplete="off" autocapitalize="none" placeholder="https://…/mcp/u/…"><p style="margin-top:18px"><button class="btn full">Sign in</button></p></form>
<p class="muted small" style="margin-top:24px">New here? <a href="/join">Start your Huddle</a></p></main>`;
}

// ---------- event page ----------

export interface EventPageData {
  db: DB;
  ev: EventRec;
  who: Who;
  me?: User;
  url: PublicUrl;
}

const statusLabel: Record<string, string> = { yes: "You're going", maybe: "You're a maybe", no: "You can't make it", pending: "You're invited", waitlist: "You're on the waitlist", requested: "Waiting for the host's OK", expired: "Your invite ran out", declined: "The host couldn't fit you in" };

function timeRange(ev: EventRec) {
  if (ev.dateTbd) return "Date to be decided";
  const s = fmt(ev.startsAt, ev.tz);
  if (!ev.endsAt) return s;
  const same = new Date(ev.startsAt).toLocaleDateString("en-US", { timeZone: ev.tz }) === new Date(ev.endsAt).toLocaleDateString("en-US", { timeZone: ev.tz });
  return `${s} to ${same ? fmtTime(ev.endsAt, ev.tz) : fmt(ev.endsAt, ev.tz)}`;
}

function guestAvatar(db: DB, g: Invite) {
  const u = g.userId ? db.users.find((x) => x.id === g.userId) : undefined;
  const name = guestName(db, g);
  const inner = `${avatar(name, u?.photoId)}${esc(firstName({ name }))}${g.plusOnes ? ` +${g.plusOnes}` : ""}`;
  return u ? `<a href="/@${esc(u.username)}">${inner}</a>` : `<div>${inner}</div>`;
}

export function eventPage(d: EventPageData) {
  const { db, ev, who, me, url } = d;
  const t = THEME[ev.theme] ?? THEME.tomato;
  const host = userById(db, ev.hostId);
  const hosts = hostIds(ev).map((h) => userById(db, h));
  const amHost = isHost(ev, who.user?.id);
  const g = who.guest ?? (who.user ? guestOf(ev, who.user.id) : undefined);
  const going = g?.status === "yes";
  const inIt = amHost || (!!g && g.status !== "declined");
  const c = counts(ev);
  const place = placeFor(ev, amHost || going);
  const open = ev.status !== "cancelled" && ev.status !== "done";
  const seeNames = amHost || ev.guestList === "all" || (ev.guestList === "guests" && !!g && ["yes", "maybe"].includes(g.status));
  const mapQ = place && (place.address ?? (place.hidden ? undefined : place.name));
  const self = `/e/${ev.id}`;

  const poster = `${ev.posterId ? `<img src="/b/${esc(ev.posterId)}" alt="">` : `<span class="emo">${esc(ev.emoji ?? "✨")}</span>`}<a class="mark" href="/">huddle</a>`;

  // RSVP
  const fields = (forName: boolean) => `${forName ? `<label>Your name</label><input name="name" required maxlength="60" autocomplete="name"><label>Phone or email <span class="muted" style="font-weight:400">(optional, only hosts see it)</span></label><input name="contact" maxlength="80" autocomplete="email">` : ""}
${ev.maxPlusOnes ? `<label>Bringing anyone?</label><select name="plusOnes">${Array.from({ length: ev.maxPlusOnes + 1 }, (_, i) => `<option value="${i}"${g?.plusOnes === i ? " selected" : ""}>${i ? `+${i}` : "Just me"}</option>`).join("")}</select>` : ""}
${ev.questions.map((q) => `<label>${esc(q.q)}${q.required ? "" : ` <span class="muted" style="font-weight:400">(optional)</span>`}</label><input name="q_${esc(q.id)}" maxlength="300" value="${esc(g?.answers[q.id])}">`).join("")}`;
  const choices = `<div class="choices">${[["yes", "👍", "Going"], ["maybe", "🤔", "Maybe"], ["no", "😢", "Can't go"]].map(([v, e, l]) => `<button name="answer" value="${v}" class="${g?.status === v ? "on" : ""}"><span class="e">${e}</span>${l}</button>`).join("")}</div>`;
  let rsvp = "";
  if (!open) rsvp = `<div class="rsvp"><b>${ev.status === "cancelled" ? "This event was cancelled." : "This one already happened."}</b></div>`;
  else if (amHost) rsvp = `<div class="rsvp"><div class="status"><span class="pill">You're hosting</span><a href="#host">Host tools</a></div></div>`;
  else if (g && g.status !== "pending" && g.status !== "expired")
    rsvp = `<div class="rsvp"><div class="status"><span class="pill">${statusLabel[g.status]}${g.plusOnes && g.status === "yes" ? ` +${g.plusOnes}` : ""}</span>${going ? `<a href="${self}/ticket">Your ticket</a>` : ""}</div>
${g.status === "declined" ? "" : `<details style="margin-top:12px"><summary>Change your RSVP</summary><form method="post" action="${self}/rsvp">${fields(false)}${choices}</form></details>`}</div>`;
  else if (!who.user && !g && ev.visibility === "invite") rsvp = `<div class="rsvp"><b>This one's invite-only.</b><p class="muted small" style="margin:6px 0 0">If you were invited, use the link your host sent you.</p></div>`;
  else if (who.user && !g && !canSelfJoin(db, ev, who.user)) rsvp = `<div class="rsvp"><b>This one's invite-only.</b></div>`;
  else
    rsvp = `<div class="rsvp"><b>${g ? `${esc(firstName(host))} invited you. Are you in?` : "Are you in?"}</b>${ev.approval && (!g || g.source === "link") ? `<p class="muted small" style="margin:4px 0 0">The host approves each RSVP.</p>` : ""}
<form method="post" action="${self}/rsvp">${fields(!who.user && !g)}${choices}</form></div>`;

  // guest list
  const yes = ev.invites.filter((i) => i.status === "yes");
  const maybe = ev.invites.filter((i) => i.status === "maybe");
  const guestsSec = `<section class="sec" id="guests"><h2>${c.heads + hosts.length} going${c.maybe ? `, ${c.maybe} maybe` : ""}</h2>
${c.left <= 10 && open ? `<p class="muted">${c.left ? `${c.left} spot${c.left === 1 ? "" : "s"} left` : `Full${ev.waitlist ? `, ${c.waitlist} on the waitlist` : ""}`}</p>` : ""}
${seeNames ? `<div class="guests">${hosts.map((h) => `<a href="/@${esc(h.username)}">${avatar(h.name, h.photoId)}${esc(firstName(h))}</a>`).join("")}${yes.map((i) => guestAvatar(db, i)).join("")}</div>
${maybe.length ? `<p class="muted small" style="margin-top:16px">Maybe: ${maybe.map((i) => esc(guestName(db, i))).join(", ")}</p>` : ""}` : `<p class="muted">${ev.guestList === "count" ? "The host keeps the guest list private." : "RSVP to see who's going."}</p>`}</section>`;

  // polls
  const polls = ev.polls.length
    ? `<section class="sec" id="polls"><h2>Polls</h2>${ev.polls
        .map((p) => {
          const total = Math.max(1, ...p.options.map((o) => (p.votes[o.id] ?? []).length));
          const mine = (o: string) => !!(who.user || g) && (p.votes[o] ?? []).some((a) => a === (who.user ? `u:${who.user.id}` : `g:${g!.id}`));
          const can = inIt && !p.closed && open;
          return `<div class="poll" style="margin-bottom:18px"><h3 style="margin-bottom:10px">${esc(p.q)}${p.closed ? ` <span class="muted small" style="font-family:Onest;font-weight:600">closed</span>` : ""}</h3>
<form method="post" action="${self}/vote"><input type="hidden" name="poll" value="${esc(p.id)}">${p.options
            .map((o) => {
              const n = (p.votes[o.id] ?? []).length;
              return `<label class="opt" style="margin:0 0 8px;font-weight:500"><span class="bar" style="width:${(n / total) * 100}%"></span>${can ? `<input type="${p.multi ? "checkbox" : "radio"}" name="o" value="${esc(o.id)}"${mine(o.id) ? " checked" : ""}>` : `<span>${p.picked === o.id ? "✓" : ""}</span>`}<span>${esc(o.label)}</span><span class="muted small">${n}</span></label>${amHost && !p.closed ? `<button class="btn sm alt" formaction="${self}/pick" name="pick" value="${esc(o.id)}" style="margin:-2px 0 10px">Pick this</button>` : ""}`;
            })
            .join("")}${can ? `<button class="btn sm">Vote</button>` : ""}</form></div>`;
        })
        .join("")}</section>`
    : "";

  // chip in
  const links = chipInLinks(ev);
  const chip = ev.chipIn
    ? `<section class="sec" id="chip"><h2>Chip in${ev.chipIn.amount ? `: $${ev.chipIn.amount}` : ""}</h2>${ev.chipIn.note ? `<p class="muted">${esc(ev.chipIn.note)}</p>` : ""}
<div class="row">${links.map((l) => `<a class="btn sm t" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("")}</div>
${g && open ? `<form method="post" action="${self}/paid" style="margin-top:12px"><button class="btn sm alt" name="paid" value="${g.paidAt ? "0" : "1"}">${g.paidAt ? "Marked as paid. Undo" : "I paid"}</button></form>` : ""}
${amHost ? `<p class="muted small" style="margin-top:10px">${ev.invites.filter((i) => i.paidAt).length} marked as paid.</p>` : ""}</section>`
    : "";

  // bring list
  const actorKey = who.user ? `u:${who.user.id}` : g ? `g:${g.id}` : "";
  const bring =
    ev.bring.length || amHost
      ? `<section class="sec bring" id="bring"><h2>Bring list</h2><ul>${ev.bring
          .map(
            (b) => `<li><span>${esc(b.what)}</span>${b.by ? `<span class="row"><span class="muted">${esc(b.byName)}</span>${b.by === actorKey || amHost ? `<form method="post" action="${self}/claim"><input type="hidden" name="item" value="${esc(b.id)}"><button class="btn sm alt" name="claim" value="0">${b.by === actorKey ? "Unclaim" : "Clear"}</button></form>` : ""}</span>` : inIt && open ? `<form method="post" action="${self}/claim"><input type="hidden" name="item" value="${esc(b.id)}"><button class="btn sm" name="claim" value="1">I'll bring it</button></form>` : `<span class="muted">Up for grabs</span>`}</li>`,
          )
          .join("")}</ul>
${inIt && open ? `<form method="post" action="${self}/bring" class="row" style="margin-top:12px;flex-wrap:nowrap"><input name="what" maxlength="60" placeholder="Add something" required style="flex:1"><button class="btn sm">Add</button></form>` : ""}</section>`
      : "";

  // activity wall
  const posts = [...ev.posts].reverse().slice(0, 80);
  const wall = `<section class="sec" id="activity"><h2>Activity</h2>
${inIt && open ? `<form method="post" action="${self}/post" style="margin-bottom:12px"><textarea name="text" maxlength="1000" placeholder="Say something to everyone" required style="min-height:70px"></textarea><p class="row" style="margin-top:8px"><button class="btn sm">Post</button></p></form>` : !inIt && open ? `<p class="muted">RSVP to join the conversation.</p>` : ""}
<div>${posts
    .map((p) => {
      if (p.kind === "rsvp") return `<div class="post rline"><div class="txt">${esc(p.text)} <span class="when">${ago(p.at)}</span></div></div>`;
      const u = p.by.startsWith("u:") ? db.users.find((x) => x.id === p.by.slice(2)) : undefined;
      const reacts = REACTIONS.map((e) => {
        const n = p.reactions[e]?.length ?? 0;
        const on = !!actorKey && (p.reactions[e] ?? []).includes(actorKey);
        return inIt ? `<form method="post" action="${self}/react"><input type="hidden" name="post" value="${esc(p.id)}"><button name="e" value="${e}" class="${on ? "on" : ""}">${e}${n ? ` ${n}` : ""}</button></form>` : n ? `<span class="chip" style="margin:0">${e} ${n}</span>` : "";
      }).join("");
      const canDel = (actorKey && p.by === actorKey) || amHost;
      return `<div class="post ${p.kind === "blast" ? "blast" : ""}"><div class="who">${avatar(p.name, u?.photoId)}<span>${esc(p.name)} <span class="when">${p.kind === "blast" ? "sent an update, " : ""}${ago(p.at)}</span></span></div>
<div class="txt">${esc(p.text)}</div>${p.photoId ? `<a class="ph" href="/b/${esc(p.photoId)}" style="display:block"><img src="/b/${esc(p.photoId)}" alt="" loading="lazy"></a>` : ""}
${p.kind !== "update" ? `<div class="reacts">${reacts}</div>` : ""}
${p.replies.length ? `<div class="replies">${p.replies.map((r) => `<p><b>${esc(r.name)}</b> ${esc(r.text)} <span class="when muted small">${ago(r.at)}</span></p>`).join("")}</div>` : ""}
${inIt && open ? `<details style="margin:8px 0 0 44px"><summary>Reply${canDel ? " or delete" : ""}</summary><form method="post" action="${self}/reply" class="row" style="margin-top:8px;flex-wrap:nowrap"><input type="hidden" name="post" value="${esc(p.id)}"><input name="text" maxlength="500" required placeholder="Reply" style="flex:1"><button class="btn sm">Send</button></form>${canDel ? `<form method="post" action="${self}/delpost" data-confirm="Delete this post?" style="margin-top:8px"><input type="hidden" name="post" value="${esc(p.id)}"><button class="btn sm alt">Delete post</button></form>` : ""}</details>` : ""}</div>`;
    })
    .join("") || `<p class="muted">Nothing yet.</p>`}</div></section>`;

  // photos
  const photos = `<section class="sec" id="photos"><h2>Photos${ev.photos.length ? ` <span class="muted" style="font-family:Onest;font-size:18px">${ev.photos.length}</span>` : ""}</h2>
${ev.photos.length ? `<div class="photos">${[...ev.photos].reverse().map((p) => `<a href="/b/${esc(p.id)}"><img src="/b/${esc(p.id)}" alt="" loading="lazy"></a>`).join("")}</div>` : `<p class="muted">${inIt ? "Add the first one." : "Photos from the night go here."}</p>`}
${inIt ? `<form method="post" action="${self}/photos" enctype="multipart/form-data" data-upload class="row" style="margin-top:12px"><input type="file" name="file" accept="image/*" multiple required style="flex:1;min-width:0"><button class="btn sm">Add photos</button></form>` : ""}</section>`;

  // host tools
  let hostSec = "";
  if (amHost && me) {
    const share = url(self);
    const friends = friendIds(db, me.id).filter((f) => !ev.invites.some((i) => i.userId === f) && !isHost(ev, f)).map((f) => userById(db, f));
    const requests = ev.invites.filter((i) => i.status === "requested");
    const act = (gid: string, a: string, label: string, alt = true) => `<form method="post" action="${self}/guest" style="display:inline"><input type="hidden" name="g" value="${esc(gid)}"><button class="btn sm${alt ? " alt" : ""}" name="a" value="${a}">${label}</button></form>`;
    hostSec = `<section class="sec" id="host"><h2>Host tools</h2><div class="host">
<h3>Share</h3><p class="row" style="margin-top:8px;flex-wrap:nowrap"><input readonly value="${esc(share)}" style="flex:1;min-width:0"><button class="btn sm" data-copy="${esc(share)}">Copy</button></p>
<p class="row" style="margin-top:6px"><a class="btn sm alt" href="${self}/edit">Edit</a><a class="btn sm alt" href="/new?copy=${esc(ev.id)}">Run it back</a><a class="btn sm alt" href="${self}/door">Check-in</a></p>
${requests.length ? `<h3 style="margin-top:22px">Asking to come</h3>${requests.map((r) => `<div style="padding:10px 0;border-top:1.5px solid var(--line)"><b>${esc(guestName(db, r))}</b>${r.plusOnes ? ` +${r.plusOnes}` : ""}${Object.entries(r.answers).length ? `<p class="muted small" style="margin:4px 0">${Object.entries(r.answers).map(([k, v]) => `${esc(ev.questions.find((q) => q.id === k)?.q ?? k)}: ${esc(v)}`).join("<br>")}</p>` : ""}<p class="row" style="margin-top:6px">${act(r.id, "approve", "Approve", false)}${act(r.id, "decline", "Decline")}</p></div>`).join("")}` : ""}
${open ? `<h3 style="margin-top:22px">Send an update</h3><form method="post" action="${self}/blast"><textarea name="text" maxlength="500" required placeholder="Running 15 late, start without me" style="min-height:70px"></textarea><p class="row" style="margin-top:8px"><select name="audience" style="width:auto"><option value="going">To everyone going</option><option value="all">To everyone invited</option><option value="maybe">To maybes</option><option value="invited">To people who haven't answered</option></select><button class="btn sm">Send</button></p><p class="hint">Goes to everyone's agent and onto this page.</p></form>` : ""}
${open && friends.length ? `<h3 style="margin-top:22px">Invite friends</h3><form method="post" action="${self}/invite"><div style="display:grid;gap:6px;margin:8px 0">${friends.map((f) => `<label style="margin:0;font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="f" value="${esc(f.id)}">${esc(f.name)} <span class="muted small">@${esc(f.username)}</span></label>`).join("")}</div><button class="btn sm">Invite</button><p class="hint">Their agents get the invite in their next briefing.</p></form>` : ""}
${open ? `<h3 style="margin-top:22px">Start a poll</h3><form method="post" action="${self}/poll"><input name="q" maxlength="140" placeholder="Pizza or tacos?" required><textarea name="options" placeholder="One option per line" required style="min-height:80px;margin-top:8px"></textarea><p class="row" style="margin-top:8px"><label style="margin:0;font-weight:500;display:flex;gap:8px;align-items:center"><input type="checkbox" name="multi" value="1">People can pick more than one</label><button class="btn sm">Start poll</button></p></form>` : ""}
<h3 style="margin-top:22px">Guest list</h3><div style="overflow-x:auto"><table><tr><th>Guest</th><th>RSVP</th><th></th></tr>${ev.invites
      .filter((i) => i.status !== "expired")
      .map((i) => `<tr><td><b>${esc(guestName(db, i))}</b>${i.plusOnes ? ` +${i.plusOnes}` : ""}${i.contact ? `<br><span class="muted">${esc(i.contact)}</span>` : ""}${Object.entries(i.answers).map(([k, v]) => `<br><span class="muted">${esc(ev.questions.find((q) => q.id === k)?.q ?? "")}: ${esc(v)}</span>`).join("")}${i.note ? `<br><span class="muted">"${esc(i.note)}"</span>` : ""}</td><td>${esc(i.status)}${i.paidAt ? ", paid" : ""}${i.checkedInAt ? ", here" : ""}</td><td style="white-space:nowrap">${i.status === "waitlist" ? act(i.id, "going", "Let in") : ""}${act(i.id, "remove", "Remove")}</td></tr>`)
      .join("") || `<tr><td colspan="3" class="muted">No one yet.</td></tr>`}</table></div>
${open ? `<form method="post" action="${self}/cancel" data-confirm="Cancel ${esc(ev.title)}? Everyone gets told." style="margin-top:22px"><input name="note" maxlength="280" placeholder="Optional note to guests"><p style="margin-top:8px"><button class="btn sm alt">Cancel event</button></p></form>` : ""}
</div></section>`;
  }

  const about = ev.description || ev.dressCode || ev.links.playlist || ev.links.other ? `<section class="sec"><h2>About</h2>${ev.description ? `<p style="white-space:pre-wrap">${esc(ev.description)}</p>` : ""}${ev.dressCode ? `<p><b>Dress code:</b> ${esc(ev.dressCode)}</p>` : ""}<p class="row">${ev.links.playlist ? `<a class="btn sm alt" href="${esc(ev.links.playlist)}" target="_blank" rel="noopener">Playlist</a>` : ""}${ev.links.other ? `<a class="btn sm alt" href="${esc(ev.links.other)}" target="_blank" rel="noopener">Link</a>` : ""}</p></section>` : "";

  const body = `<div class="ev"><aside class="poster">${poster}</aside><main class="evmain">
<nav class="evnav">${me ? `<a href="/new">Host</a><a href="/me">Your Huddle</a>` : `<a href="/login">Sign in</a>`}</nav>
<p class="kicker">${amHost ? "You're hosting" : `${esc(hosts.map(firstName).join(" & "))} ${hosts.length > 1 ? "invite" : "invites"} you`}</p>
<h1>${esc(ev.title)}</h1>
<div class="facts">
<div class="fact"><b>${esc(timeRange(ev))}</b>${!ev.dateTbd && open ? `<a href="${self}.ics">Add to calendar</a>` : ev.dateTbd ? `<span>Vote below</span>` : ""}</div>
${place ? `<div class="fact"><b>${esc(place.name)}</b>${place.address ? `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(place.address)}" target="_blank" rel="noopener">${esc(place.address)}</a>` : place.hidden ? `<span>${esc(place.hidden)}</span>` : mapQ ? `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(mapQ)}" target="_blank" rel="noopener">Map</a>` : ""}</div>` : ""}
<div class="fact row" style="gap:8px">${hosts.map((h) => avatar(h.name, h.photoId)).join("")}<span>Hosted by ${hosts.map((h) => `<a href="/@${esc(h.username)}">${esc(h.name)}</a>`).join(" and ")}</span></div>
</div>
${rsvp}
${about}${polls}${guestsSec}${chip}${bring}${wall}${photos}${hostSec}
<p class="muted small" style="margin-top:30px">${me ? "" : `<a href="/join">Get Huddle</a> and your agent can RSVP for you.`}</p>
</main></div>`;

  const desc = `${ev.dateTbd ? "Date TBD" : fmt(ev.startsAt, ev.tz)}${ev.place && !ev.hideAddress ? `, ${ev.place.name}` : ev.area ? `, ${ev.area}` : ""}. Hosted by ${host.name}.`;
  return layout({
    title: `${ev.title}`,
    me,
    bare: true,
    theme: t,
    head: `<meta property="og:title" content="${esc(ev.title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:image" content="${esc(url(`${self}/og.png`))}"><meta name="twitter:card" content="summary_large_image"><meta name="robots" content="noindex">`,
    body,
  });
}

export function ticketPage(db: DB, ev: EventRec, g: Invite, qr: string, me?: User) {
  const t = THEME[ev.theme] ?? THEME.tomato;
  return layout({
    title: `Ticket: ${ev.title}`,
    me,
    theme: t,
    body: `<main class="center" style="text-align:center"><div style="background:var(--t-bg);color:var(--t-fg);border-radius:32px;padding:28px 22px">
<p style="font-weight:600;opacity:.85">${esc(fmt(ev.startsAt, ev.tz))}</p><h1 style="font-size:40px;margin:6px 0 20px">${esc(ev.title)}</h1>
<div style="background:#fff;border-radius:22px;padding:12px;max-width:300px;margin:0 auto">${qr}</div>
<p style="margin:18px 0 0;font-weight:700;font-size:20px">${esc(guestName(db, g))}${g.plusOnes ? ` +${g.plusOnes}` : ""}</p>${g.checkedInAt ? `<p style="margin:4px 0 0">Checked in</p>` : ""}</div>
<p class="muted" style="margin-top:18px">Show this at the door.</p><p><a href="/e/${esc(ev.id)}">Back to the event</a></p></main>`,
  });
}

export function doorPage(db: DB, ev: EventRec, me: User, msg?: string) {
  const here = ev.invites.filter((i) => i.checkedInAt).length;
  const list = ev.invites.filter((i) => i.status === "yes");
  return layout({
    title: `Check-in: ${ev.title}`,
    me,
    theme: THEME[ev.theme],
    flash: msg ? { text: msg } : undefined,
    body: `<main class="center"><h1 style="font-size:40px">Check-in</h1><p class="muted">${esc(ev.title)}. ${here} of ${list.length} here. Scan a guest's ticket with your camera, or tap their name.</p>
<div>${list.map((i) => `<form method="post" action="/e/${esc(ev.id)}/guest" style="display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-top:1.5px solid var(--line)"><input type="hidden" name="g" value="${esc(i.id)}"><input type="hidden" name="back" value="door"><span><b>${esc(guestName(db, i))}</b>${i.plusOnes ? ` +${i.plusOnes}` : ""}</span><button class="btn sm${i.checkedInAt ? " alt" : ""}" name="a" value="${i.checkedInAt ? "uncheckin" : "checkin"}">${i.checkedInAt ? "Here, undo" : "Check in"}</button></form>`).join("") || `<p class="muted">No one's going yet.</p>`}</div>
<p style="margin-top:20px"><a href="/e/${esc(ev.id)}">Back to the event</a></p></main>`,
  });
}

// ---------- event form ----------

const localInput = (iso: string | undefined, tz: string) => {
  if (!iso) return "";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

export function eventForm(me: User, ev?: Partial<EventRec>, opts: { action: string; error?: string; copy?: boolean } = { action: "/new" }) {
  const tz = ev?.tz ?? me.tz ?? "America/Los_Angeles";
  const theme = ev?.theme ?? "tomato";
  const editing = !!ev?.id && !opts.copy;
  const chk = (b?: boolean) => (b ? " checked" : "");
  return layout({
    title: editing ? `Edit ${ev?.title}` : "Host something",
    me,
    theme: THEME[theme],
    body: `<main class="center" style="max-width:560px"><h1 style="font-size:44px;margin-bottom:8px">${editing ? "Edit event" : "Host something"}</h1>
<p class="muted">Or just tell your agent what you want to do.</p>
${opts.error ? `<div class="flash bad">${esc(opts.error)}</div>` : ""}
<form method="post" action="${esc(opts.action)}">
<label>What is it?</label><input name="title" required maxlength="80" value="${esc(ev?.title)}" placeholder="Strike night">
<label>Emoji</label><input name="emoji" maxlength="8" value="${esc(ev?.emoji ?? "")}" placeholder="🎳" style="width:100px">
<label>Poster colour</label><div class="swatches">${THEMES.map((k) => `<label><input type="radio" name="theme" value="${k}"${chk(k === theme)}><span style="background:${THEME[k].bg}" title="${k}"></span></label>`).join("")}</div>
<label>Starts</label><input type="datetime-local" required data-iso="startsAtIso" value="${esc(localInput(ev?.startsAt, tz))}"><input type="hidden" name="startsAtIso">
<label>Ends <span class="muted" style="font-weight:400">(optional)</span></label><input type="datetime-local" data-iso="endsAtIso" value="${esc(localInput(ev?.endsAt, tz))}"><input type="hidden" name="endsAtIso"><input type="hidden" name="tz">
<label>Place</label><input name="placeName" maxlength="80" value="${esc(ev?.place?.name)}" placeholder="Mission Bowling Club">
<label>Address</label><input name="address" maxlength="160" value="${esc(ev?.place?.address)}">
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="hideAddress" value="1"${chk(ev?.hideAddress ?? true)}>Only show the address to people who are going</label>
<label>Details</label><textarea name="description" maxlength="2000">${esc(ev?.description)}</textarea>
<label>Spots</label><input name="capacity" type="number" min="1" max="2000" value="${esc(ev?.capacity ?? ev?.target ?? "")}" placeholder="No limit" style="width:140px">
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="waitlist" value="1"${chk(ev?.waitlist ?? true)}>Waitlist when it's full</label>
<label>+1s per guest</label><select name="maxPlusOnes" style="width:140px">${[0, 1, 2, 3, 4, 5].map((n) => `<option value="${n}"${(ev?.maxPlusOnes ?? 0) === n ? " selected" : ""}>${n ? n : "None"}</option>`).join("")}</select>
<label>Who can RSVP</label><select name="visibility">${[["link", "Anyone with the link"], ["friends", "Anyone with the link, and suggested to my friends"], ["invite", "Only people I invite"]].map(([v, l]) => `<option value="${v}"${(ev?.visibility ?? "link") === v ? " selected" : ""}>${l}</option>`).join("")}</select>
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="approval" value="1"${chk(ev?.approval)}>I approve each RSVP that comes through the link</label>
<label>Who sees the guest list</label><select name="guestList">${[["all", "Everyone who opens the page"], ["guests", "Only guests"], ["count", "No one, just the numbers"]].map(([v, l]) => `<option value="${v}"${(ev?.guestList ?? "all") === v ? " selected" : ""}>${l}</option>`).join("")}</select>
<label>Questions for guests <span class="muted" style="font-weight:400">(one per line, end with * to require)</span></label><textarea name="questions" placeholder="Any food allergies?">${esc((ev?.questions ?? []).map((q) => q.q + (q.required ? "*" : "")).join("\n"))}</textarea>
${editing ? "" : `<label>Bring list <span class="muted" style="font-weight:400">(one per line)</span></label><textarea name="bring" placeholder="Chips\nIce">${esc((ev?.bring ?? []).map((b) => b.what).join("\n"))}</textarea>`}
<label>Chip in</label><div class="row" style="flex-wrap:nowrap"><input name="chipAmount" type="number" min="0" max="5000" step="1" placeholder="$ each" value="${esc(ev?.chipIn?.amount ?? "")}" style="width:120px"><input name="chipNote" maxlength="140" placeholder="For the lane and shoes" value="${esc(ev?.chipIn?.note)}" style="flex:1"></div>
<div class="row" style="margin-top:8px;flex-wrap:nowrap"><input name="venmo" maxlength="40" placeholder="Venmo @" value="${esc(ev?.chipIn?.venmo)}"><input name="cashapp" maxlength="40" placeholder="Cash App $" value="${esc(ev?.chipIn?.cashapp)}"><input name="paypal" maxlength="40" placeholder="PayPal.me" value="${esc(ev?.chipIn?.paypal)}"></div>
<label>Dress code</label><input name="dressCode" maxlength="80" value="${esc(ev?.dressCode)}">
<label>Playlist link</label><input name="playlist" maxlength="300" value="${esc(ev?.links?.playlist)}" placeholder="https://open.spotify.com/…">
<p style="margin-top:24px"><button class="btn full">${editing ? "Save" : "Make the page"}</button></p></form>
${editing ? `<form method="post" action="/e/${esc(ev!.id)}/poster" enctype="multipart/form-data" data-upload style="margin-top:28px"><label>Poster image <span class="muted" style="font-weight:400">(optional, replaces the colour)</span></label><div class="row" style="flex-wrap:nowrap"><input type="file" name="file" accept="image/*" required style="flex:1;min-width:0"><button class="btn sm">Upload</button></div></form>${ev?.posterId ? `<form method="post" action="/e/${esc(ev.id)}/poster"><input type="hidden" name="remove" value="1"><p style="margin-top:8px"><button class="btn sm alt">Use the colour instead</button></p></form>` : ""}` : ""}
</main>`,
  });
}

// ---------- you ----------

export function mePage(d: { db: DB; me: User; url: PublicUrl; feed: Array<{ say?: string; title: string; eventId?: string }>; events: EventRec[]; open: EventRec[]; newKey?: { mcpUrl: string; scriptUrl: string } }) {
  const { db, me, url } = d;
  const friends = friendIds(db, me.id).map((f) => userById(db, f)).sort((a, b) => a.name.localeCompare(b.name));
  const card = (ev: EventRec) => {
    const t = THEME[ev.theme] ?? THEME.tomato;
    const g = guestOf(ev, me.id);
    const status = isHost(ev, me.id) ? "Hosting" : g ? ({ yes: "Going", maybe: "Maybe", pending: "Invited", waitlist: "Waitlist", requested: "Requested", no: "Not going" } as Record<string, string>)[g.status] ?? g.status : "Open to friends";
    return `<a class="evcard" href="${g ? `/i/${esc(g.token)}` : `/e/${esc(ev.id)}`}"><span class="sq" style="background:${t.bg};color:${t.fg}">${ev.posterId ? `<img src="/b/${esc(ev.posterId)}" alt="">` : esc(ev.emoji ?? "✨")}</span><span><b>${esc(ev.title)}</b><span>${esc(ev.dateTbd ? "Date TBD" : fmt(ev.startsAt, ev.tz))}<br>${status}</span></span></a>`;
  };
  return layout({
    title: "Your Huddle",
    me,
    needTz: !me.tz,
    body: `<main class="center" style="max-width:640px">
<div class="row" style="gap:16px;flex-wrap:nowrap">${avatar(me.name, me.photoId, "lg")}<div><h1 style="font-size:40px">${esc(firstName(me))}</h1><p class="muted" style="margin:4px 0 0">@${esc(me.username)}. Your agent is ${esc(me.agent.name)}.</p></div></div>
<p class="row" style="margin-top:18px"><a class="btn" href="/new">Host something</a><a class="btn alt" href="/me/profile">Edit profile</a><a class="btn alt" href="/@${esc(me.username)}">View profile</a></p>
${d.newKey ? agentSetup(d.newKey.mcpUrl, d.newKey.scriptUrl) : ""}
<section class="sec"><h2>Coming up</h2>${d.events.map(card).join("") || `<p class="muted">Nothing yet. Host something, or tell your agent what you feel like doing.</p>`}</section>
${d.open.length ? `<section class="sec"><h2>Friends are hosting</h2>${d.open.map(card).join("")}</section>` : ""}
<section class="sec"><h2>From your agent's briefing</h2>${d.feed.length ? `<ul class="feed">${d.feed.map((f) => `<li>${f.eventId ? `<a href="/e/${esc(f.eventId)}" style="text-decoration:none">` : ""}${esc(f.say ?? f.title)}${f.eventId ? "</a>" : ""}</li>`).join("")}</ul><form method="post" action="/me/ack" style="margin-top:12px"><button class="btn sm alt">Mark all as seen</button></form>` : `<p class="muted">All caught up.</p>`}</section>
<section class="sec"><h2>Friends</h2>${friends.length ? `<div class="guests">${friends.map((f) => `<a href="/@${esc(f.username)}">${avatar(f.name, f.photoId)}${esc(firstName(f))}</a>`).join("")}</div>` : `<p class="muted">Show friends your card below and they're one scan away.</p>`}</section>
<section class="sec"><h2>Your card</h2><img src="/c/${esc(me.connectCode)}.png" alt="Your Huddle connect card" width="600" height="900" style="max-width:320px;border-radius:28px">
<p class="row" style="margin-top:14px"><button class="btn sm" data-copy="${esc(url(`/c/${me.connectCode}`))}">Copy your link</button><form method="post" action="/me/code"><button class="btn sm alt">New code</button></form></p><p class="hint">Codes last a week. A new code stops the old QR working.</p></section>
<section class="sec"><h2>Your agent</h2><p class="muted">Lost your agent's link, or want to connect another agent? Making a new one stops the old link working.</p><form method="post" action="/me/key" data-confirm="Make a new agent link? The old one stops working."><button class="btn sm alt">Make a new agent link</button></form></section>
<section class="sec"><form method="post" action="/logout"><button class="btn sm alt">Sign out</button></form></section>
</main>`,
  });
}

const PROMPTS = ["Perfect Saturday", "Go-to order", "Ask me about", "Always down for", "Currently obsessed with", "Hot take", "Best spot in town"];

export function profilePage(db: DB, u: User, viewer?: User) {
  const isMe = viewer?.id === u.id;
  const friend = !!viewer && (isMe || !!friendship(db, viewer.id, u.id));
  const bday = birthdayLabel(u.birthday);
  return layout({
    title: `${u.name} (@${u.username})`,
    me: viewer,
    head: `<meta name="robots" content="noindex">`,
    body: `<main class="center" style="max-width:600px">
<div style="text-align:center">${avatar(u.name, u.photoId, "lg")}<h1 style="font-size:42px;margin-top:14px">${esc(u.name)}</h1>
<p class="muted" style="margin:6px 0 0">@${esc(u.username)}${u.pronouns ? `, ${esc(u.pronouns)}` : ""}</p>
<p style="margin:14px 0 0"><span class="chip">Agent: ${esc(u.agent.name)}${u.agent.name !== u.agent.platform ? ` on ${esc(u.agent.platform)}` : ""}</span></p>
${u.bio ? `<p style="font-size:19px;margin-top:10px">${esc(u.bio)}</p>` : ""}</div>
${u.interests.length ? `<section class="sec"><h2>Into</h2>${u.interests.map((i) => `<span class="chip">${esc(i)}</span>`).join("")}</section>` : ""}
${friend ? `
${u.prompts.length ? `<section class="sec">${u.prompts.map((p) => `<div style="margin-bottom:18px"><p class="muted" style="margin:0 0 2px;font-weight:600">${esc(p.q)}</p><p style="font-family:Syne;font-weight:700;font-size:24px;letter-spacing:-.02em;line-height:1.15;margin:0">${esc(p.a)}</p></div>`).join("")}</section>` : ""}
${u.spots.length ? `<section class="sec"><h2>Favourite spots</h2>${u.spots.map((s) => `<span class="chip">${esc(s)}</span>`).join("")}</section>` : ""}
<section class="sec"><div style="display:grid;gap:10px">
${u.homeArea ? `<p style="margin:0"><b>Around</b> <span class="muted">${esc(u.homeArea)}</span></p>` : ""}
${u.job ? `<p style="margin:0"><b>Does</b> <span class="muted">${esc(u.job)}</span></p>` : ""}
${u.availability ? `<p style="margin:0"><b>Free</b> <span class="muted">${esc(u.availability)}</span></p>` : ""}
${u.vibe?.groupSize || u.vibe?.energy ? `<p style="margin:0"><b>Vibe</b> <span class="muted">${esc([u.vibe.groupSize && u.vibe.groupSize !== "either" ? `${u.vibe.groupSize} groups` : "", u.vibe.energy && u.vibe.energy !== "either" ? u.vibe.energy : ""].filter(Boolean).join(", ") || "up for anything")}</span></p>` : ""}
${u.food ? `<p style="margin:0"><b>Food</b> <span class="muted">${esc(u.food)}</span></p>` : ""}
${bday ? `<p style="margin:0"><b>Birthday</b> <span class="muted">${esc(bday)}</span></p>` : ""}
</div></section>
${u.links.instagram || u.links.spotify || u.links.website ? `<section class="sec row">${u.links.instagram ? `<a class="btn sm alt" href="https://instagram.com/${encodeURIComponent(u.links.instagram.replace(/^@/, ""))}" target="_blank" rel="noopener">Instagram</a>` : ""}${u.links.spotify && /^https:\/\//.test(u.links.spotify) ? `<a class="btn sm alt" href="${esc(u.links.spotify)}" target="_blank" rel="noopener">Spotify</a>` : ""}${u.links.website && /^https?:\/\//.test(u.links.website) ? `<a class="btn sm alt" href="${esc(u.links.website)}" target="_blank" rel="noopener">Website</a>` : ""}</section>` : ""}` : `<section class="sec"><p class="muted">${viewer ? `Ask ${esc(firstName(u))} for their QR to connect and see more.` : `<a href="/join">Join Huddle</a> and connect with ${esc(firstName(u))} to see more.`}</p></section>`}
${isMe ? `<p style="margin-top:20px"><a class="btn alt" href="/me/profile">Edit profile</a></p>` : ""}
</main>`,
  });
}

export function profileForm(me: User, error?: string) {
  const p = (i: number) => me.prompts[i] ?? { q: PROMPTS[i], a: "" };
  const day = (d: string) => (me.rules.busyDays.includes(d) ? " checked" : "");
  return layout({
    title: "Edit profile",
    me,
    body: `<main class="center" style="max-width:560px"><h1 style="font-size:44px">Your profile</h1><p class="muted">Your agent fills most of this in. Fix anything it got wrong.</p>
${error ? `<div class="flash bad">${esc(error)}</div>` : ""}
<form method="post" action="/me/photo" enctype="multipart/form-data" data-upload style="margin-top:12px"><div class="row" style="flex-wrap:nowrap">${avatar(me.name, me.photoId, "lg")}<input type="file" name="file" accept="image/*" required style="flex:1;min-width:0"><button class="btn sm">Upload photo</button></div></form>
<form method="post" action="/me/profile">
<label>Name</label><input name="name" required maxlength="60" value="${esc(me.name)}">
<label>Username</label><input name="username" maxlength="20" value="${esc(me.username)}" autocapitalize="none">
<label>Pronouns</label><input name="pronouns" maxlength="20" value="${esc(me.pronouns)}">
<label>Bio</label><input name="bio" maxlength="280" value="${esc(me.bio)}">
<label>What you do</label><input name="job" maxlength="60" value="${esc(me.job)}">
<label>Where you're based</label><input name="homeArea" maxlength="80" value="${esc(me.homeArea)}" placeholder="Mission, SF">
<label>When you're usually free</label><input name="availability" maxlength="200" value="${esc(me.availability)}" placeholder="Weeknights after 7, Sunday afternoons">
<label>Into <span class="muted" style="font-weight:400">(commas)</span></label><input name="interests" maxlength="600" value="${esc(me.interests.join(", "))}">
<label>Favourite spots <span class="muted" style="font-weight:400">(commas)</span></label><input name="spots" maxlength="600" value="${esc(me.spots.join(", "))}">
${[0, 1, 2].map((i) => `<label>Prompt</label><select name="pq${i}">${PROMPTS.map((q) => `<option${p(i).q === q ? " selected" : ""}>${q}</option>`).join("")}</select><input name="pa${i}" maxlength="160" value="${esc(p(i).a)}" style="margin-top:6px">`).join("")}
<label>Food</label><input name="food" maxlength="100" value="${esc(me.food)}" placeholder="Vegetarian">
<label>Groups</label><select name="groupSize">${["either", "small", "big"].map((v) => `<option value="${v}"${me.vibe?.groupSize === v ? " selected" : ""}>${v === "either" ? "Either" : v === "small" ? "Small groups" : "Big parties"}</option>`).join("")}</select>
<label>Energy</label><select name="energy">${["either", "chill", "rowdy"].map((v) => `<option value="${v}"${me.vibe?.energy === v ? " selected" : ""}>${v[0].toUpperCase() + v.slice(1)}</option>`).join("")}</select>
<label>Birthday <span class="muted" style="font-weight:400">(MM-DD, friends see the day)</span></label><input name="birthday" maxlength="5" pattern="\\d{2}-\\d{2}" value="${esc(me.birthday)}" placeholder="03-14" style="width:120px">
<label>Instagram</label><input name="instagram" maxlength="40" value="${esc(me.links.instagram)}" placeholder="@you">
<label>Spotify link</label><input name="spotify" maxlength="200" value="${esc(me.links.spotify)}">
<label>Website</label><input name="website" maxlength="200" value="${esc(me.links.website)}">
<label>Your agent's name</label><input name="agentName" maxlength="30" value="${esc(me.agent.name)}">
<label>It runs on</label><input name="agentPlatform" maxlength="20" value="${esc(me.agent.platform)}">
<h2 style="margin-top:32px">Your agent's rules</h2><p class="muted">Only your agent sees these.</p>
<label>Days you're always busy</label><div class="row">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<label style="margin:0;font-weight:500;display:flex;gap:6px;align-items:center"><input type="checkbox" name="busy" value="${d}"${day(d)}>${d}</label>`).join("")}</div>
<label>Always say yes to <span class="muted" style="font-weight:400">(commas)</span></label><input name="autoYes" maxlength="400" value="${esc(me.rules.autoYes.join(", "))}">
<label>Always say no to <span class="muted" style="font-weight:400">(commas)</span></label><input name="autoNo" maxlength="400" value="${esc(me.rules.autoNo.join(", "))}">
<label>Most you'll spend on a plan ($)</label><input name="maxSpend" type="number" min="0" max="10000" value="${esc(me.rules.maxSpend ?? "")}" style="width:140px">
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="auto" value="1"${me.rules.autonomy === "auto" ? " checked" : ""}>Let my agent answer invites on its own when these rules make the answer clear</label>
<p style="margin-top:24px"><button class="btn full">Save</button></p></form></main>`,
  });
}

export function messagePage(title: string, text: string, me?: User, status = "") {
  return layout({ title, me, body: `<main class="center"><h1 style="font-size:40px">${esc(title)}</h1><p class="muted" style="margin-top:10px">${esc(text)}</p>${status}<p style="margin-top:20px"><a class="btn alt" href="/">Home</a></p></main>` });
}

export { capOf };
