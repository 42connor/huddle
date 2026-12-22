// Huddle's website: one red field and a strong sans for the brand, white pages for the app, and
// each event's own poster colour. Everything is server-rendered HTML with plain forms; a little
// JS (CLIENT_JS) resizes photo uploads, copies links and plays the landing page's chat.
import { THEMES, type DB, type EventRec, type Invite, type User } from "./store.js";
import { esc, lookOf, THEME } from "./card.js";
import { hasSub, isIn, isPremium, money, paidSale, sameperson, takings } from "./premium.js";
import { COUNTRIES, countryOf } from "./stripe.js";
import { LIMITS } from "./guard.js";
import { birthdayLabel, firstName, friendIds, friendship, userById } from "./social.js";
import { requestCard, requestSummary } from "./requests.js";
import { openIn, songList } from "./fun.js";
import { ACCOUNT_LIMITS, kindOf, linked } from "./accounts.js";
import { listenState } from "./listen.js";
import { canSelfJoin, venueBooking, budgetView, venuePending, capOf, counts, fmt, fmtTime, guestName, guestOf, hostIds, isHost, isSettled, placeFor, seesLink, type PublicUrl } from "./events.js";
import { chipInLinks, REACTIONS, type Who } from "./party.js";
import { callView, PLATFORMS as CALLS, tally } from "./online.js";
import { CALL_PLATFORMS } from "./store.js";
import { gettingThere, googlePlace, liveProvider, MAPS, MODES, type Mode } from "./maps.js";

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
.ev{display:grid;grid-template-columns:minmax(0,1fr);gap:0}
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
.songlist{list-style:none;padding:0;margin:0;counter-reset:s}.songlist li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-top:1.5px solid var(--line);counter-increment:s}.songlist li>div{flex:1;min-width:0}.songlist li>div::before{content:counter(s);float:left;width:24px;font-weight:700;color:var(--muted,#888)}.songlist li>div>span{margin-left:24px}.songlist .row form{margin:0}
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
 .ev{grid-template-columns:minmax(380px,46%) minmax(0,1fr);align-items:start}
 .poster{position:sticky;top:0;height:100vh;max-height:none;aspect-ratio:auto}.poster .emo{font-size:min(16vw,220px)}.poster .mark{left:32px;top:26px;font-size:26px}
 .evmain{padding:40px 48px 80px}
}
.center{max-width:480px;margin:0 auto;padding:12px 20px 60px}
/* getting there */
.go{margin-top:12px;display:grid;gap:10px}.go-apps{display:flex;gap:8px;flex-wrap:wrap}.fact .go-apps a.btn{text-decoration:none;color:var(--ink)}
.go-apps .btn svg{width:16px;height:16px;flex:0 0 auto}
.go-modes{display:none;gap:6px;flex-wrap:wrap}.go.js .go-modes{display:flex}
.go-modes button{border:1.5px solid var(--line);background:#fff;border-radius:999px;padding:5px 12px;font:600 14px Onest,sans-serif;color:var(--ink2);cursor:pointer}
.go-modes button[aria-pressed=true]{border-color:var(--ink);background:var(--ink);color:#fff}
.go-eta{font-size:15px;color:var(--ink2)}.credit{display:block;font-size:12px;color:var(--ink3)}.fact .credit a{color:var(--ink3)}
.tag{display:inline-block;background:var(--t-bg);color:var(--t-fg);border-radius:999px;padding:1px 9px;font-size:13px;font-weight:700;margin-left:6px;vertical-align:1px}
.mid{font-size:15px;color:var(--ink2);margin:4px 0 12px}
`;

export const CLIENT_JS = `
{const st=[...document.querySelectorAll('.step')];if(st.length===2){const f=st[0].closest('form'),n=st[0].querySelector('.next');const go=()=>{if(!f.reportValidity())return;st[0].hidden=true;st[1].hidden=false;st[1].style.marginTop='0';const h=st[1].querySelector('h2');h.tabIndex=-1;h.style.outline='none';h.focus()};st[1].hidden=true;n.hidden=false;n.firstChild.addEventListener('click',go);f.addEventListener('submit',e=>{if(st[1].hidden){e.preventDefault();go()}})}}
document.querySelectorAll('[data-copy]').forEach(b=>b.addEventListener('click',async e=>{e.preventDefault();try{await navigator.clipboard.writeText(b.dataset.copy);const t=b.textContent;b.textContent='Copied';setTimeout(()=>b.textContent=t,1500)}catch{}}));
document.querySelectorAll('[data-confirm]').forEach(f=>f.addEventListener('submit',e=>{if(!confirm(f.dataset.confirm))e.preventDefault()}));
document.querySelectorAll('input[data-iso]').forEach(i=>{const h=i.form.querySelector('[name="'+i.dataset.iso+'"]');const s=()=>{h.value=i.value?new Date(i.value).toISOString():''};i.addEventListener('input',s);s()});
document.querySelectorAll('[data-local]').forEach(x=>{try{const z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(z&&z!==x.dataset.tz){x.textContent=new Date(x.dataset.local).toLocaleString('en-US',{weekday:'short',hour:'numeric',minute:'2-digit',timeZone:z})+' your time';x.hidden=false;x.style.display='block'}}catch{}});
document.querySelectorAll('[data-go]').forEach(g=>{g.classList.add('js');const apps=[...g.querySelectorAll('[data-app]')],ms=[...g.querySelectorAll('[data-mode]')];if(/iPhone|iPad|Macintosh/.test(navigator.userAgent)){const a=g.querySelector('[data-app=apple]');a.parentNode.prepend(a)}ms.forEach(m=>m.addEventListener('click',()=>{const on=m.getAttribute('aria-pressed')!=='true';ms.forEach(x=>x.setAttribute('aria-pressed',String(x===m&&on)));apps.forEach(a=>{a.href=on?a.dataset[m.dataset.mode]:a.dataset.any});const t=g.querySelector('.go-eta');if(t)t.textContent=on?t.dataset[m.dataset.mode]:t.dataset.any}))});
document.querySelectorAll('input[name=tz]').forEach(i=>{try{i.value=Intl.DateTimeFormat().resolvedOptions().timeZone}catch{}});
if(document.body.dataset.needTz){try{fetch('/me/tz',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'tz='+encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)})}catch{}}
function shrink(file){return new Promise(r=>{if(!/^image\\//.test(file.type)||file.type==='image/gif'){r(file);return}const img=new Image();img.onload=()=>{const m=1600,s=Math.min(1,m/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);c.getContext('2d').drawImage(img,0,0,c.width,c.height);c.toBlob(b=>r(b?new File([b],'photo.jpg',{type:'image/jpeg'}):file),'image/jpeg',.85)};img.onerror=()=>r(file);img.src=URL.createObjectURL(file)})}
document.querySelectorAll('form[data-upload]').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const inp=f.querySelector('input[type=file]');const btn=f.querySelector('button');if(!inp.files.length)return;btn.disabled=true;let n=0;for(const file of inp.files){btn.textContent='Uploading '+(++n)+' of '+inp.files.length;const fd=new FormData();fd.append('file',await shrink(file));await fetch(f.action,{method:'POST',body:fd,headers:{'x-huddle-js':'1'}})}location.reload()}));
const onb=document.querySelector('.onb');if(onb){onb.classList.add('js');const still=matchMedia('(prefers-reduced-motion: reduce)').matches;const tabs=[...onb.querySelectorAll('.onb-tab')],scenes=[...onb.querySelectorAll('.scene')],plats=[...onb.querySelectorAll('.plat')],cap=onb.querySelector('.onb-cap');let T=[],pi=0;const at=(ms,f)=>T.push(setTimeout(f,ms));
const setPlat=i=>{pi=i;const b=plats[i];plats.forEach((x,j)=>{x.classList.toggle('on',j===i);x.setAttribute('aria-pressed',String(j===i))});onb.style.setProperty('--pa',b.dataset.accent);onb.querySelectorAll('.an').forEach(e=>e.textContent=b.dataset.agent);onb.querySelectorAll('img.pi').forEach(e=>{e.src=b.dataset.icon;e.alt=b.dataset.name})};
const show=n=>{T.forEach(clearTimeout);T=[];const s=scenes[n];tabs.forEach((t,i)=>{t.classList.toggle('on',i===n);t.classList.toggle('done',i<n);t.setAttribute('aria-selected',String(i===n));const b=t.querySelector('.bar i');b.style.transition='none';b.style.transform='scaleX('+(i<n?1:0)+')'});scenes.forEach((x,i)=>x.classList.toggle('on',i===n));cap.textContent=tabs[n].querySelector('.d').textContent;
const parts=[...s.querySelectorAll('[data-at]')],presses=[...s.querySelectorAll('[data-press]')],outs=[...s.querySelectorAll('[data-out]')];parts.forEach(p=>p.classList.remove('on'));presses.forEach(p=>p.classList.remove('pressed'));
if(still){parts.forEach(p=>{if(!p.dataset.out)p.classList.add('on')});return}
let end=0;const when=(list,key,f)=>list.forEach(p=>{const t=+p.dataset[key];at(t,()=>f(p));end=Math.max(end,t+700)});when(parts,'at',p=>p.classList.add('on'));when(presses,'press',p=>p.classList.add('pressed'));when(outs,'out',p=>p.classList.remove('on'));
const dur=end+2200,b=tabs[n].querySelector('.bar i');b.getBoundingClientRect();requestAnimationFrame(()=>{b.style.transition='transform '+dur+'ms linear';b.style.transform='scaleX(1)'});at(dur,()=>{const nx=(n+1)%scenes.length;if(!nx&&plats.length)setPlat((pi+1)%plats.length);show(nx)})};
tabs.forEach((t,i)=>t.addEventListener('click',()=>show(i)));plats.forEach((p,i)=>p.addEventListener('click',()=>{setPlat(i);show(0)}));const ph=onb.querySelector('.phone'),io2=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){io2.disconnect();show(0)}},{threshold:.6});io2.observe(ph)}
const rv=[...document.querySelectorAll('.rv')];if(rv.length&&'IntersectionObserver' in window){document.documentElement.classList.add('rvjs');const io3=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io3.unobserve(e.target)}}),{threshold:.15});rv.forEach(x=>io3.observe(x))}
const chat=document.querySelector('.chat:not(.onb .chat)');if(chat){const bs=[...chat.querySelectorAll('.b')];const still=matchMedia('(prefers-reduced-motion: reduce)').matches;if(still){bs.forEach(b=>b.classList.add('on'))}else{const io=new IntersectionObserver(es=>{if(es.some(e=>e.isIntersecting)){io.disconnect();bs.forEach((b,i)=>setTimeout(()=>b.classList.add('on'),400+i*900))}},{threshold:.35});io.observe(chat)}}
`;
/** Changes whenever the script does, so a deploy never runs with a cached old copy. */
const JS_VERSION = [...CLIENT_JS].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);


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
<script src="/app.js?v=${JS_VERSION}" defer></script></body></html>`;
}

// ---------- landing ----------

// The one prompt a new person gives their agent once Huddle is connected.
export const SETUP_PROMPT = "Set up my Huddle. I approve both steps: make my profile from what you know about me, and turn on notifications so they keep coming after this chat. Tell me when both are done.";
const SETUP_PROFILE_ONLY = "Set up my Huddle. I approve making my profile from what you know about me. Leave notifications off. Tell me when it's done.";
/** What one sentence to your agent can do. */
const TRY = ["Invite all my friends out tonight. Organise everything.", "Invite Sam to hang out at Tartine at 4 tomorrow.", "I'm running the work party. 4k for the venue, 2k for food and drinks. Book it, invite the team on Huddle, and send it on email and Slack too."];

// The agents the landing page shows Huddle working with. The walkthrough plays in each one in turn.
const PLATFORMS = [
  { name: "Muse", agent: "Juniper", accent: "#2350F5", icon: "/icon/muse.png" },
  { name: "Grok", agent: "Grok", accent: "#0A0A0A", icon: "/icon/grok.svg" },
  { name: "Claude", agent: "Claude", accent: "#D97757", icon: "/icon/claude.png" },
  { name: "ChatGPT", agent: "ChatGPT", accent: "#0A0A0A", icon: "/icon/chatgpt.png" },
];

// The animated "connect your agent" walkthrough in the hero. Each [data-at] part appears that many
// ms into its scene, [data-press] parts get tapped and [data-out] parts go away again. CLIENT_JS
// plays the scenes in a loop, moving to the next agent after each run; .an and img.pi follow the
// chosen agent. Without JS the first scene shows whole.
function walkthrough(host: string) {
  const P = PLATFORMS[0];
  const an = `<span class="an">${esc(P.agent)}</span>`;
  const pi = (cls = "") => `<img class="pi ${cls}" src="${P.icon}" alt="${esc(P.name)}" width="40" height="40">`;
  const ag = (t: string, at?: number) => `<div class="b ag"${at === undefined ? "" : ` data-at="${at}"`}>${t}</div>`;
  const me = (t: string, at: number) => `<div class="b me" data-at="${at}">${esc(t)}</div>`;
  const tc = (t: string, at: number) => `<div class="tc" data-at="${at}"><span>⚙</span>huddle · ${esc(t)}</div>`;
  const hd = `<div class="hd">${pi()}<span><b>${an}</b><br><span class="muted small" style="font-weight:400">your agent</span></span></div>`;
  const paste = (at: number, press: number, out: number) => `<span class="paste" data-at="${at}" data-press="${press}" data-out="${out}">Paste</span>`;
  const field = (label: string, value: string, by: string, at: number) =>
    `<div class="pf" data-at="${at}"><span class="k">${esc(label)}</span><span class="v">${esc(value)}</span><span class="by">by ${by}</span></div>`;
  const steps = [
    ["Connect", "Add Huddle to your agent", "Join and you get a private link. Paste it into your agent's settings as a custom connector."],
    ["Prompt", "Paste in a lil prompt", "Copy ours and paste it into the chat. That's the whole setup."],
    ["Profile", "It fills in your profile", "From what it already knows about you. It only asks about the gaps."],
    ["Plans", "Then the plans start", "Friends' agents invite you and yours answers. Say what you feel like doing and it throws it."],
  ];
  const tabs = steps.map(([short, title, desc], i) =>
    `<button type="button" class="onb-tab${i === 0 ? " on" : ""}" role="tab" aria-selected="${i === 0}"><span class="n">${i + 1}</span><span class="sh">${esc(short)}</span><span class="t">${esc(title)}</span><span class="d">${esc(desc)}</span><span class="bar"><i></i></span></button>`).join("");
  const plats = PLATFORMS.map((p, i) =>
    `<button type="button" class="plat${i === 0 ? " on" : ""}" aria-pressed="${i === 0}" data-name="${esc(p.name)}" data-agent="${esc(p.agent)}" data-accent="${p.accent}" data-icon="${p.icon}"><img src="${p.icon}" alt="" width="44" height="44"><span>${esc(p.name)}</span></button>`).join("");
  const scenes = [
    // 1. paste the link in as a connector
    `<div class="scene on" role="tabpanel"><div class="hd set"><span class="back">‹</span><b>Connectors</b>${pi("mini")}</div>
      <div class="list"><div class="li"><span class="ic" style="background:#2F4BEA">31</span>Calendar<span class="ok">On</span></div><div class="li"><span class="ic" style="background:#0E8A5F">@</span>Email<span class="ok">On</span></div>
      <div class="li new" data-at="4300"><span class="ic hud">h</span>Huddle<span class="ok yes">Connected</span></div>
      <div class="li add" data-press="700"><span class="ic plus">+</span>Add custom connector</div></div>
      <p class="note" data-at="4900"><span class="tick">✓</span>22 Huddle tools ready for ${an}</p>
      <div class="sheet" data-at="1200" data-out="4000"><b class="st">Add custom connector</b>
        <label>Name</label><div class="fld"><span data-at="1700">Huddle</span></div>
        <label>Remote MCP server URL</label><div class="fld url"><span class="val" data-at="2800">${esc(host)}/mcp/u/••••••••</span><span class="ph">https://…</span>${paste(2000, 2600, 2800)}</div>
        <div class="btn sm full addbtn" data-press="3400">Add</div></div></div>`,
    // 2. paste the prompt into the chat
    `<div class="scene" role="tabpanel">${hd}<div class="chat pad">
      ${ag("Hey Maya. What are we doing?")}
      ${me(SETUP_PROMPT, 2500)}
      ${ag("On it. Starting with what I already know about you.", 3300)}
      ${tc("profile_get", 3900)}${tc("profile_update", 4300)}${tc("briefing", 4700)}
      ${ag("Done most of it. One quick question for you next.", 5300)}</div>
      <div class="cmp"><div class="box"><span class="txt" data-at="1450" data-out="2450">${esc(SETUP_PROMPT)}</span><span class="ph">Message ${an}</span>${paste(500, 1200, 1450)}</div><span class="send" data-press="2200">↑</span></div></div>`,
    // 3. the profile fills itself in
    `<div class="scene" role="tabpanel">${hd}<div class="prof">
      <div class="row" style="gap:12px;flex-wrap:nowrap">${avatar("Maya Lopez")}<span><b>Maya Lopez</b><br><span class="muted small">@maya · agent: ${an}</span></span></div>
      <div class="pk">Into</div><div class="chips">${["climbing", "sushi", "techno", "board games"].map((c, i) => `<span class="chip" data-at="${300 + i * 250}">${c}</span>`).join("")}</div>
      ${field("Perfect Saturday", "Bouldering, then omakase", an, 1600)}
      ${field("Usually free", "Friday nights", an, 2200)}
      ${field("Home base", "Mission, SF", "you", 4700)}</div>
      <div class="chat" style="margin-top:12px">${ag("Where's home base, so I pick spots near you?", 3000)}${me("the mission", 3900)}</div></div>`,
    // 4. invites come in, and it hosts
    `<div class="scene" role="tabpanel">${hd}<div class="chat">
      <div class="inv" data-at="300"><span class="sq" style="background:${THEME.tangerine.bg}">🌮</span><span><span class="small muted">Sam's agent invited you</span><br><b>Taco Tuesday</b><br><span class="small muted">Tue 7:00 PM · 4 going</span></span>
        <span class="ans"><span class="go" data-press="1400">Going</span><span>Maybe</span></span></div>
      ${ag("Told Sam's agent you're in. You're #5.", 2000)}
      ${me("throw a board game night saturday, like 6 people", 2900)}
      ${ag("Done. Asked Jo, Dev, Priya, Theo, Lee and Sam. The page is up.", 4000)}
      <div class="inv ev" data-at="4700"><span class="sq" style="background:${THEME.grape.bg}">🎲</span><span><b>Game night</b><br><span class="small muted">Sat 7:00 PM · Maya's place</span><br><span class="small" style="font-weight:600">3 going so far</span></span></div></div></div>`,
  ];
  return { tabs, plats, scenes: scenes.join(""), caption: steps[0][2] };
}

export function landing(me?: User, host = "") {
  const T = THEME.tomato;
  const w = walkthrough(host.replace(/^https?:\/\//, "") || "huddle");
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
:root{--cream:#FFF6EE}
/* hero */
.hero{background:radial-gradient(900px 620px at 82% 18%,#FF6A4D 0%,rgba(255,106,77,0) 62%),radial-gradient(700px 520px at 0% 100%,#D9301C 0%,rgba(217,48,28,0) 60%),var(--red);color:var(--cream);min-height:100svh;display:flex;flex-direction:column;overflow:hidden;--pa:#2350F5}
.hero .top{width:100%}.hero .top a,.hero .wordmark{color:var(--cream)}
.hero .in{flex:1;display:grid;align-items:center;gap:44px;padding:20px 20px 64px}
@media(min-width:960px){.hero .in{grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:56px}}
.hero h1{font-size:clamp(48px,5.6vw,86px);line-height:.92;letter-spacing:-.045em;max-width:12ch}
.hero .lede{font-size:clamp(18px,1.6vw,21px);max-width:36ch;opacity:.92;margin:20px 0 0}
.hero .btn{background:var(--cream);color:var(--red);font-size:17px;min-height:54px;padding:0 26px;transition:transform .2s ease,box-shadow .2s ease}
.hero .btn:hover{transform:translateY(-2px);box-shadow:0 10px 24px -10px rgba(60,8,0,.5)}
.hero .btn.ghost{background:transparent;color:var(--cream);box-shadow:inset 0 0 0 1.5px rgba(255,246,238,.55)}
.hero .cta{gap:12px;margin-top:26px}
.plats{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:26px}
.plats .lbl{flex:0 0 100%;font-weight:600;font-size:14px;opacity:.8;margin-bottom:4px}
.plat{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:8px;padding:4px 13px 4px 4px;border-radius:999px;font-weight:600;font-size:14.5px;color:var(--cream);background:rgba(255,246,238,.1);transition:background .25s,color .25s}
.plat img{width:32px;height:32px;border-radius:9px;transform:scale(1.18)}
.plat:hover{background:rgba(255,246,238,.2)}.plat.on{background:var(--cream);color:var(--ink)}
.plat:focus-visible,.onb-tab:focus-visible{outline:2px solid var(--cream);outline-offset:3px}
/* steps */
.step[hidden],.next[hidden]{display:none}
.onb-tabs{display:grid;margin-top:24px;max-width:480px}
.onb-tab{all:unset;box-sizing:border-box;cursor:pointer;display:grid;grid-template-columns:30px 1fr;column-gap:14px;padding:12px 0;border-top:1.5px solid rgba(255,246,238,.28);position:relative}
.onb-tab .n{grid-row:span 2;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font:800 14px Syne,sans-serif;background:rgba(255,246,238,.16);transition:background .3s,color .3s}
.onb-tab.on .n,.onb-tab.done .n{background:var(--cream);color:var(--red)}
.onb-tab .sh{display:none}
.onb-tab .t{font:700 19px Syne,sans-serif;letter-spacing:-.02em;opacity:.62;transition:opacity .3s;align-self:center}
.onb-tab.on .t,.onb-tab:hover .t{opacity:1}
.onb-tab .d{grid-column:2;font-size:15.5px;opacity:0;max-height:0;overflow:hidden;transition:max-height .45s ease,opacity .45s ease,margin .45s ease}
.onb-tab.on .d{max-height:100px;opacity:.88;margin-top:4px}
.onb-tab .bar{position:absolute;left:0;right:0;top:-1.5px;height:2px;overflow:hidden}
.onb-tab .bar i{display:block;height:100%;background:var(--cream);transform:scaleX(0);transform-origin:left}
.onb-cap{display:none}
/* the phone */
.phone{max-width:380px;margin:0 auto;border:2px solid var(--ink);border-radius:44px;padding:26px 16px;background:#fff;min-height:540px;box-shadow:0 40px 80px -30px rgba(22,12,10,.35)}
.hero .phone{color:var(--ink);border:0;box-shadow:0 0 0 8px rgba(22,12,10,.92),0 50px 90px -30px rgba(70,8,0,.65);min-height:620px;overflow:hidden;position:relative;padding:22px 16px;width:100%;display:grid;align-content:start}
.phone .hd{display:flex;gap:10px;align-items:center;padding:0 6px 14px;border-bottom:1.5px solid var(--line);margin-bottom:14px;font-weight:700}
.chat{display:flex;flex-direction:column;gap:10px}
.chat .b{max-width:84%;padding:11px 15px;border-radius:20px;font-size:16px;line-height:1.35;opacity:0;transform:translateY(10px);transition:opacity .6s ease,transform .6s ease}
.chat .b.on{opacity:1;transform:none}
.chat .me{align-self:flex-end;background:var(--ink);color:#fff;border-bottom-right-radius:6px}
.chat .ag{align-self:flex-start;background:var(--soft);border-bottom-left-radius:6px}
.chat .in{align-self:flex-start;background:var(--red);color:var(--cream);border-bottom-left-radius:6px}
.scene{grid-area:1/1;visibility:hidden;opacity:0}.scene.on{visibility:visible;opacity:1;animation:sc .45s ease}
@keyframes sc{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.onb .chat .b:not([data-at]),.onb:not(.js) .chat .b{opacity:1;transform:none}
.onb:not(.js) .paste,.onb:not(.js) .ph{display:none}
.onb.js [data-at]{opacity:0;transform:translateY(10px);transition:opacity .45s ease,transform .45s ease}
.onb.js [data-at].on{opacity:1;transform:none}
[data-press]{position:relative}
[data-press].pressed::after{content:"";position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(22,12,10,.22);animation:tap .65s ease-out forwards;pointer-events:none}
@keyframes tap{from{transform:scale(.3);opacity:1}to{transform:scale(1.7);opacity:0}}
.phone img.pi{width:40px;height:40px;transform:scale(1.18)}.phone img.pi.mini{width:28px;height:28px;margin-left:auto}
.onb .hd.set{gap:12px}.onb .hd .back{font-size:28px;line-height:1;color:var(--ink3);font-weight:400}
.onb .list{border:1.5px solid var(--line);border-radius:18px;overflow:hidden}
.onb .li{display:flex;align-items:center;gap:12px;padding:13px 14px;border-top:1.5px solid var(--line);font-weight:600;transition:background .25s}
.onb .li:first-child{border-top:0}.onb .li .ok{margin-left:auto;color:var(--ink3);font-weight:500;font-size:14px}.onb .li .ok.yes{color:#0E8A5F;font-weight:700}
.onb .li.add.pressed{background:var(--soft)}
.onb.js .li.new{max-height:0;padding-top:0;padding-bottom:0;border-top-width:0;transition:max-height .5s ease,padding .5s ease,opacity .5s ease,background 1.6s ease}
.onb.js .li.new.on{max-height:64px;padding-top:13px;padding-bottom:13px;border-top-width:1.5px;background:#FFF6EE}
.onb .ic{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;color:#fff;font:700 13px Onest,sans-serif;flex:0 0 auto}.onb .ic.plus{background:var(--soft);color:var(--ink);font-size:20px}
.onb .ic.hud{background:var(--red);color:var(--cream);font:800 17px Syne,sans-serif}
.onb .note{display:flex;gap:10px;align-items:center;margin:16px 4px 0;font-weight:600;font-size:15px}
.onb .tick{width:26px;height:26px;border-radius:50%;background:#0E8A5F;color:#fff;display:grid;place-items:center;font-size:14px;font-weight:800;flex:0 0 auto}
.onb .sheet{position:absolute;left:0;right:0;bottom:0;z-index:3;background:#fff;border-radius:28px 28px 0 0;padding:20px 18px 30px;box-shadow:0 -20px 50px rgba(22,12,10,.16)}
.onb.js .sheet[data-at]{transform:translateY(105%);opacity:1;transition:transform .55s cubic-bezier(.2,.8,.2,1)}.onb.js .sheet[data-at].on{transform:none}.onb.js .sheet[data-at]:not(.on){box-shadow:none}
.onb .sheet .st{font:700 19px Syne,sans-serif;display:block;margin-bottom:2px}
.onb .sheet label{margin:12px 0 6px;font-size:13px;color:var(--ink2)}
.onb .fld{position:relative;border:1.5px solid var(--line);border-radius:12px;padding:11px 12px;min-height:46px;font-size:15px;white-space:nowrap}
.onb .fld.url{border-color:var(--ink)}
.onb .fld .val{display:block;overflow:hidden;text-overflow:ellipsis}.onb .fld .val.on{animation:hl 1.2s ease}
.onb .ph{color:var(--ink3)}.onb .val.on~.ph,.onb .txt.on~.ph{display:none}
@keyframes hl{from{background:#FFE1A8}to{background:transparent}}
.onb .paste{position:absolute;left:10px;bottom:calc(100% + 8px);z-index:2;background:var(--ink);color:#fff;font-weight:600;font-size:14px;padding:8px 14px;border-radius:10px;box-shadow:0 8px 20px rgba(22,12,10,.25)}
.onb .paste::before{content:"";position:absolute;left:18px;top:100%;border:6px solid transparent;border-top-color:var(--ink)}
.onb .paste.pressed{background:#3A2F2C}
.onb .addbtn{margin-top:16px;background:var(--pa);transition:background .3s,transform .2s}.onb .addbtn.pressed{transform:scale(.97)}
.onb .chat{gap:9px}.onb .chat .b{font-size:15px}.onb .chat.pad{padding-bottom:84px}
.onb .tc{font:13px ui-monospace,Menlo,monospace;color:var(--ink3);display:flex;gap:8px;align-items:center;padding-left:6px}
.onb .cmp{position:absolute;left:14px;right:14px;bottom:18px;display:flex;gap:8px;align-items:flex-end}
.onb .cmp .box{position:relative;flex:1;border:1.5px solid var(--line);border-radius:22px;padding:11px 14px;font-size:15px;line-height:1.35;min-height:46px;background:#fff}
.onb .cmp .txt{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.onb .cmp .txt.on{animation:hl 1.2s ease}
.onb.js .cmp .txt:not(.on){display:none}
.onb .send{width:42px;height:42px;border-radius:50%;background:var(--pa);color:#fff;display:grid;place-items:center;font-weight:800;font-size:18px;flex:0 0 auto;transition:background .3s}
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
.onb .ans .go.pressed{background:var(--red);color:var(--cream);transform:scale(.97)}
.onb .inv.ev{border-color:var(--ink)}
@media(max-width:959px){
 .hero .in{display:flex;flex-direction:column;align-items:stretch;gap:0;padding-top:24px}.hero .lead{display:contents}
 .hero h1{order:0}.hero .lede{order:1}.plats{order:2}.onb-tabs{order:3}.onb-cap{order:4}.hero .phone{order:5;margin-top:18px}.hero .cta{order:6;margin-top:30px}
 .onb-tabs{grid-template-columns:repeat(4,1fr);gap:8px;max-width:none}
 .onb-tab{grid-template-columns:1fr;justify-items:center;text-align:center;padding:12px 0 0;row-gap:6px}
 .onb-tab .n{grid-row:auto}.onb-tab .t,.onb-tab .d{display:none}.onb-tab .sh{display:block;font-weight:600;font-size:14px;opacity:.7}.onb-tab.on .sh{opacity:1}
 .onb-cap{display:block;min-height:4.4em;margin:12px 0 4px;font-size:16px;opacity:.9}
 .hero .phone{max-width:400px}
}
/* the rest of the page */
.band{padding:120px 0}
.band h2{font-size:clamp(40px,6vw,76px);letter-spacing:-.035em;line-height:.98;margin:0 0 20px;max-width:13ch}
.eb{display:inline-flex;align-items:center;gap:10px;font:700 15px Syne,sans-serif;letter-spacing:.01em;color:var(--red);margin-bottom:18px}
.eb::before{content:"";width:28px;height:2px;background:currentColor}
.split{display:grid;gap:48px;align-items:center}
@media(min-width:900px){.split{grid-template-columns:1fr 1fr}}
.mini{max-width:380px;margin:0 auto;border:2px solid var(--ink);border-radius:32px;overflow:hidden;background:#fff;box-shadow:0 40px 80px -30px rgba(22,12,10,.3);transform:rotate(-1.5deg)}
.dark{background:var(--ink);color:var(--cream)}.dark .muted{color:#C9BFBB}.dark .eb{color:#FF8A73}
.dark img{max-width:340px;margin:0 auto;border-radius:32px;transform:rotate(2deg);box-shadow:0 40px 80px -30px rgba(0,0,0,.7)}
.end{background:var(--red);color:var(--cream);text-align:center;padding:120px 0}
.end h2{margin:0 auto 30px;max-width:12ch;font-size:clamp(44px,7vw,100px);letter-spacing:-.04em;line-height:.95}.end .btn{background:var(--cream);color:var(--red);font-size:18px;min-height:58px;padding:0 30px}
.foot{padding:40px 0 60px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;color:var(--ink2)}
.rvjs .rv{opacity:0;transform:translateY(28px);transition:opacity .9s ease,transform .9s cubic-bezier(.2,.8,.2,1)}
.rvjs .rv.in{opacity:1;transform:none}
@media (prefers-reduced-motion: reduce){.chat .b,.rvjs .rv{transition:none;transform:none}.scene.on{animation:none}}
</style>`,
    body: `<section class="hero onb"><header class="wrap top"><a class="wordmark" href="/">huddle</a><nav>${me ? `<a href="/me">Your Huddle</a>` : `<a href="/login">Sign in</a>`}</nav></header>
<div class="wrap in"><div class="lead"><h1>Your agent throws the party.</h1>
<p class="lede">Tell it what you want to do. It picks who to ask, sends the invites, and your friends' agents say if they're in.</p>
<div class="plats"><span class="lbl">Works with</span>${w.plats}</div>
<div class="onb-tabs" role="tablist" aria-label="How to connect your agent">${w.tabs}</div>
<p class="onb-cap" aria-live="polite">${esc(w.caption)}</p>
<div class="row cta"><a class="btn" href="${me ? "/new" : "/join"}">${me ? "Host something" : "Start your Huddle"}</a><button type="button" class="btn ghost" data-copy="${esc(SETUP_PROMPT)}">Copy the prompt</button></div></div>
<div class="phone" aria-label="How setting up Huddle looks in your agent">${w.scenes}</div></div></section>

<section class="band"><div class="wrap split"><div class="rv"><span class="eb">Planning</span><h2>You say it once.</h2><p class="muted" style="font-size:20px;max-width:30ch">Your agent knows who's into bowling, who's free Fridays and who you haven't seen in a while. When someone passes, it asks the next person.</p></div>
<div class="phone rv"><div class="hd">${avatar("Juniper")}<span>Juniper<br><span class="muted small" style="font-weight:400">your agent</span></span></div>${chat}</div></div></section>

<section class="band" style="background:var(--soft)"><div class="wrap split"><div class="mini-wrap rv">${sample}</div><div class="rv"><span class="eb">Event pages</span><h2>Every plan gets a page.</h2><p class="muted" style="font-size:20px;max-width:32ch">Send the link to anyone. RSVPs, +1s, a waitlist, polls, a bring list, photos and chip-in, all in one place. Agents and people use the same page.</p></div></div></section>

<section class="band dark"><div class="wrap split"><div class="rv"><span class="eb">Friends</span><h2>Scan to be friends.</h2><p class="muted" style="font-size:20px;max-width:30ch">Your card shows your name and your agent. A friend scans it and you're connected, and from then on your agents talk to each other.</p></div><img class="rv" src="/card-sample.png" alt="A Huddle connect card with a QR code" width="600" height="900"></div></section>

<section class="end"><div class="wrap rv"><h2>Throw something this week.</h2><a class="btn" href="${me ? "/new" : "/join"}">${me ? "Host something" : "Start your Huddle"}</a></div></section>
<footer class="wrap foot"><span class="wordmark" style="font-size:22px">huddle</span><span><a href="/premium">Premium</a></span><span>Made by <a href="https://socialacolyte.github.io/">SocialAcolyte</a></span></footer>`,
  });
}

// ---------- join, sign in ----------

export function joinForm(opts: { inviter?: User; code?: string; error?: string; values?: Record<string, string> }) {
  const v = opts.values ?? {};
  const who = opts.inviter;
  return `<main class="center">
${who ? `<img src="/c/${esc(opts.code)}.png" alt="${esc(who.name)}'s Huddle card" width="600" height="900" style="border-radius:28px;margin:0 auto 24px;max-width:340px">` : ""}
<h1 style="font-size:44px;margin-bottom:10px">${who ? `Join ${esc(firstName(who))} on Huddle` : "Start your Huddle"}</h1>
<p class="muted">${who ? `You'll be friends with ${esc(firstName(who))} right away.` : "Two quick approvals and you're in."}</p>
${opts.error ? `<div class="flash bad">${esc(opts.error)}</div>` : ""}
<form method="post">
<div class="card step"><p class="kicker">1 of 2</p><h2>Make your profile</h2><p class="muted" style="margin:6px 0 0">Your agent fills it in from what it already knows about you. You can change anything.</p>
<label>Your name</label><input name="name" required maxlength="60" autocomplete="name" value="${esc(v.name)}">
<p class="next" hidden style="margin-top:18px"><button type="button" class="btn full">Approve</button></p></div>
<input type="hidden" name="tz">
<div class="card step" style="margin-top:16px"><p class="kicker">2 of 2</p><h2>Turn on notifications</h2><p class="muted" style="margin:6px 0 0">Your agent checks Huddle every couple of minutes and messages you when there's an invite, a reply or a reminder.</p>
<p style="margin-top:18px;display:flex;flex-direction:column-reverse;gap:10px"><button class="btn full alt" name="listen" value="no">Not now</button><button class="btn full" name="listen" value="yes">Approve</button></p></div></form>
${who ? `<div class="card" style="margin-top:22px"><h3>Already on Huddle?</h3><p class="muted" style="margin:6px 0 0">Tell your agent: connect with ${esc(opts.code)}</p></div>` : ""}
</main>`;
}

export function agentSetup(mcpUrl: string, scriptUrl: string, listen = true) {
  const prompt = listen ? SETUP_PROMPT : SETUP_PROFILE_ONLY;
  return `<div class="card" style="margin-top:20px"><h2>Hook up your agent</h2>
<p class="muted">This link is your agent's key to Huddle. Keep it private: anyone with it can act as you. It's only shown once.</p>
<code>${esc(mcpUrl)}</code><p class="row" style="margin-top:10px"><button class="btn sm alt" data-copy="${esc(mcpUrl)}">Copy link</button></p>
<h3 style="margin-top:20px">Muse or Claude on your phone</h3><p class="muted">Settings, then Connectors, then Add custom connector. Paste the link.</p>
<h3 style="margin-top:16px">Muse on your computer</h3><code>curl -fsSL '${esc(scriptUrl)}' -o huddle-muse.sh &amp;&amp; sh huddle-muse.sh &amp;&amp; muse plugins install ./huddle-muse</code>
<h3 style="margin-top:20px">Then send your agent this</h3><p class="muted">${esc(prompt)}</p><p class="row"><button class="btn sm alt" data-copy="${esc(prompt)}">Copy prompt</button></p>
<h3 style="margin-top:20px">After that, one sentence does it</h3>${TRY.map((t) => `<p class="muted" style="margin:8px 0 0">"${esc(t)}"</p>`).join("")}</div>`;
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

const statusLabel: Record<string, string> = { yes: "You're going", maybe: "You're a maybe", no: "You can't make it", pending: "You're invited", waitlist: "You're on the waitlist", requested: "Waiting for the host's OK", expired: "Your invite ran out", declined: "The host couldn't fit you in", unpaid: "Almost in: your ticket isn't paid yet" };

/** A join request as the host sees it: more about the person as the event gets bigger; new faces flagged, never ranked down. */
function requestHtml(c: ReturnType<typeof requestCard>, act: (gid: string, a: string, label: string, alt?: boolean) => string) {
  const bits = [
    c.knows ? `Knows ${c.knows.join(", ")}` : "",
    c.metAt?.length ? `You were both at ${c.metAt[0]}` : "",
    "job" in c && c.job ? c.job : "",
    "area" in c && c.area ? c.area : "",
    "interests" in c && c.interests?.length ? `Into ${c.interests.join(", ")}` : "",
    "inCommon" in c && c.inCommon ? `You both like ${c.inCommon.join(", ")}` : "",
  ].filter(Boolean);
  const prompts = "prompts" in c && c.prompts?.length ? c.prompts.map((p) => `<span style="display:block"><b style="font-weight:600">${esc(p.q)}</b> ${esc(p.a)}</span>`).join("") : "";
  return `<div style="padding:12px 0;border-top:1.5px solid var(--line)"><b>${c.profile ? `<a href="/${esc(c.profile)}">${esc(c.name)}</a>` : esc(c.name)}</b>${c.plusOnes ? ` +${c.plusOnes}` : ""}${c.newFace ? ` <span class="pill" style="font-size:12px;padding:2px 8px">New face</span>` : ""}
${c.bio ? `<p class="small" style="margin:4px 0">${esc(c.bio)}</p>` : ""}${bits.length ? `<p class="muted small" style="margin:4px 0">${bits.map(esc).join(" · ")}</p>` : ""}${prompts ? `<p class="small" style="margin:4px 0">${prompts}</p>` : ""}
${c.answers ? `<p class="muted small" style="margin:4px 0">${Object.entries(c.answers).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join("<br>")}</p>` : ""}${c.note ? `<p class="small" style="margin:4px 0">"${esc(c.note)}"</p>` : ""}
<p class="row" style="margin-top:6px">${act(c.guestId, "approve", "Let them in", false)}${act(c.guestId, "decline", "Not this time")}</p></div>`;
}

/** How a plan is shared, as one choice on the host form. Private plans keep details to people going unless the host opens them. */
const SHARING = [
  ["invite", "Private: only people I invite"],
  ["ask", "Anyone with the link can ask; I approve each one"],
  ["tagalong", "All my friends: I'm going, tag along if you're around"],
  ["friends", "People I invite, and my friends can join"],
  ["link", "Open: anyone with the link"],
] as const;
export const sharingOf = (ev?: Partial<EventRec>) => (ev?.tagAlong ? "tagalong" : ev?.visibility === "link" && ev.approval ? "ask" : (ev?.visibility ?? "invite"));
/** "PST", "GMT+9": so friends in other zones know whose clock it is. */
const tzShort = (ev: EventRec) => (ev.dateTbd ? "" : (new Intl.DateTimeFormat("en-US", { timeZone: ev.tz, timeZoneName: "short" }).formatToParts(new Date(ev.startsAt)).find((p) => p.type === "timeZoneName")?.value ?? ""));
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

/** Rough times come from OpenStreetMap data when Huddle has no maps key; its licence asks for credit. */
const osmCredit = () => (!liveProvider() && MAPS.geocoder === "osm" ? ` <span class="credit">Rough times; map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></span>` : "");
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const MODE_LABEL: Record<Mode, string> = { drive: "Drive", transit: "Transit", walk: "Walk", bike: "Bike" };
const PIN_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z"/></svg>`;

/** Directions that open in Google Maps or Apple Maps, a travel mode to pick, and how far it is for whoever's looking. */
function goBlock(go: NonNullable<ReturnType<typeof gettingThere>>) {
  const app = (k: "google" | "apple", label: string) =>
    `<a class="btn sm alt" data-app="${k}" href="${esc(go[k])}" data-any="${esc(go[k])}"${MODES.map((m) => ` data-${m}="${esc(go.byMode[m][k])}"`).join("")} target="_blank" rel="noopener">${PIN_ICON}${label}</a>`;
  return `<div class="go" data-go><div class="go-apps">${app("google", "Google Maps")}${app("apple", "Apple Maps")}</div>
<div class="go-modes" role="group" aria-label="Getting there by">${MODES.map((m) => `<button type="button" data-mode="${m}" aria-pressed="false">${MODE_LABEL[m]}</button>`).join("")}</div>
${go.fromYou ? `<span class="go-eta" data-any="${esc(cap(go.fromYou))}"${MODES.map((m) => ` data-${m}="${esc(cap(go.fromYouByMode![m]))}"`).join("")}>${esc(cap(go.fromYou))}</span>${osmCredit()}` : ""}</div>`;
}

export function eventPage(d: EventPageData) {
  const { db, ev, who, me, url } = d;
  const t = lookOf(ev);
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
  const online = callView(ev, seesLink(ev, amHost || isIn(ev, g)));
  const go = ev.place && !ev.placeTbd ? gettingThere(place, who.user) : undefined;
  const self = `/e/${ev.id}`;

  const poster = `${ev.posterId ? `<img src="/b/${esc(ev.posterId)}" alt="">` : `<span class="emo">${esc(ev.emoji ?? "✨")}</span>`}<a class="mark" href="/">huddle</a>`;

  // RSVP
  const fields = (forName: boolean) => `${forName ? `<label>Your name</label><input name="name" required maxlength="60" autocomplete="name"><label>Phone or email <span class="muted" style="font-weight:400">(optional, only hosts see it)</span></label><input name="contact" maxlength="80" autocomplete="email">` : ""}
${ev.maxPlusOnes ? `<label>Bringing anyone?</label><select name="plusOnes">${Array.from({ length: ev.maxPlusOnes + 1 }, (_, i) => `<option value="${i}"${g?.plusOnes === i ? " selected" : ""}>${i ? `+${i}` : "Just me"}</option>`).join("")}</select>` : ""}
${ev.questions.map((q) => `<label>${esc(q.q)}${q.required ? "" : ` <span class="muted" style="font-weight:400">(optional)</span>`}</label><input name="q_${esc(q.id)}" maxlength="300" value="${esc(g?.answers[q.id])}">`).join("")}`;
  const choices = `<div class="choices">${[["yes", "👍", "Going"], ["maybe", "🤔", "Maybe"], ["no", "😢", "Can't go"]].map(([v, e, l]) => `<button name="answer" value="${v}" class="${g?.status === v ? "on" : ""}"><span class="e">${e}</span>${l}</button>`).join("")}</div>`;
  const each = ev.tickets && money(ev.tickets.price, ev.tickets.currency);
  const mine = paidSale(ev, g);
  const payBox = g?.status === "unpaid" && each ? `<form method="post" action="${self}/pay" style="margin-top:12px"><button class="btn full">Pay ${esc(money(ev.tickets!.price * (1 + g.plusOnes), ev.tickets!.currency))}</button></form><p class="muted small" style="margin:8px 0 0">${g.holdUntil && +new Date(g.holdUntil) > Date.now() ? `Your spot is kept until ${esc(fmt(g.holdUntil, who.user?.tz ?? ev.tz))}. ` : ""}You pay on Stripe's page, and the money goes to ${esc(firstName(host))}.</p>` : "";
  const ticketLine = each && !mine && !g?.comp ? `<p style="margin:6px 0 0"><b>${esc(each)}</b> <span class="muted">a ticket. Saying you're going takes you to the payment page.</span></p>` : "";
  let rsvp = "";
  if (!open) rsvp = `<div class="rsvp"><b>${ev.status === "cancelled" ? "This event was cancelled." : "This one already happened."}</b></div>`;
  else if (amHost) rsvp = `<div class="rsvp"><div class="status"><span class="pill">You're hosting</span><a href="#host">Host tools</a></div>${venuePending(ev) ? `<p class="small" style="margin:10px 0 0"><b>Book the venue first.</b> ${esc(venueBooking(ev)?.what ?? "")}. Invites and RSVPs open once it's marked booked.</p>` : ""}</div>`;
  else if (venuePending(ev) && !g) rsvp = `<div class="rsvp"><b>Not open yet.</b><p class="muted small" style="margin:6px 0 0">${esc(firstName(host))} is still booking the venue. Check back soon.</p></div>`;
  else if (g && g.status !== "pending" && g.status !== "expired")
    rsvp = `<div class="rsvp"><div class="status"><span class="pill">${statusLabel[g.status]}${g.plusOnes && g.status === "yes" ? ` +${g.plusOnes}` : ""}</span>${going ? `<a href="${self}/ticket">Your ticket</a>` : ""}</div>${mine ? `<p class="muted small" style="margin:8px 0 0">Paid ${esc(money(mine.amount, mine.currency))}.${going ? "" : ` Refunds are up to ${esc(firstName(host))}.`}</p>` : ""}${payBox}
${g.status === "declined" ? "" : `<details style="margin-top:12px"><summary>Change your RSVP</summary><form method="post" action="${self}/rsvp">${fields(false)}${choices}</form></details>`}</div>`;
  else if (!who.user && !g && ev.visibility === "invite") rsvp = `<div class="rsvp"><b>This one's invite-only.</b><p class="muted small" style="margin:6px 0 0">If you were invited, use the link your host sent you.</p></div>`;
  else if (who.user && !g && !canSelfJoin(db, ev, who.user)) rsvp = `<div class="rsvp"><b>This one's invite-only.</b></div>`;
  else
    rsvp = `<div class="rsvp"><b>${g ? `${esc(firstName(host))} invited you. Are you in?` : "Are you in?"}</b>${ticketLine}${ev.approval && (!g || g.source === "link") ? `<p class="muted small" style="margin:4px 0 0">The host approves each RSVP.</p>` : ""}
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
          const t = p.kind === "where" ? tally(db, ev, p) : undefined;
          const meta = (o: { id: string }) => t?.options.find((x) => x.id === o.id);
          return `<div class="poll" style="margin-bottom:18px"><h3 style="margin-bottom:10px">${esc(p.q)}${p.closed ? ` <span class="muted small" style="font-family:Onest;font-weight:600">closed</span>` : ""}</h3>${t && !p.closed ? `<p class="muted small" style="margin:-4px 0 12px">${esc(t.decides.replace(/^./, (c) => c.toUpperCase()))}${t.closes ? `, by ${esc(t.closes)}` : ""}.</p>` : ""}${t && !t.options.length ? `<p class="muted">Nothing pitched yet.</p>` : ""}${t?.middle && !p.closed ? `<p class="mid">Meet in the middle: <a href="${esc(t.middle.google)}" target="_blank" rel="noopener">${esc(t.middle.for)} on Google Maps</a> · <a href="${esc(t.middle.apple)}" target="_blank" rel="noopener">Apple Maps</a>${osmCredit()}</p>` : ""}
<form method="post" action="${self}/vote"><input type="hidden" name="poll" value="${esc(p.id)}">${p.options
            .map((o) => {
              const n = (p.votes[o.id] ?? []).length;
              return `<label class="opt" style="margin:0 0 8px;font-weight:500"><span class="bar" style="width:${(n / total) * 100}%"></span>${can ? `<input type="${p.multi ? "checkbox" : "radio"}" name="o" value="${esc(o.id)}"${mine(o.id) ? " checked" : ""}>` : `<span>${p.picked === o.id ? "✓" : ""}</span>`}<span>${esc(o.label)}${t?.fairestId === o.id ? `<span class="tag">Fairest trip</span>` : ""}${meta(o) ? `<span class="muted small" style="display:block;font-weight:400">${[meta(o)!.place?.cuisine, meta(o)!.place?.price, meta(o)!.place?.rating ? `★ ${meta(o)!.place!.rating}` : "", meta(o)!.why, meta(o)!.pitchedBy ? `pitched by ${firstName({ name: meta(o)!.pitchedBy! })}` : "", meta(o)!.vetoes ? `${meta(o)!.vetoes} would rather not` : "", meta(o)!.travel ? `longest trip about ${meta(o)!.travel!.longest}` : ""].filter(Boolean).map(esc).join(" · ")}${meta(o)!.place?.url ? ` · <a href="${esc(meta(o)!.place!.url)}" target="_blank" rel="noopener">map / reviews</a>` : ""}</span>` : ""}</span><span class="muted small">${n}</span></label>${(amHost || (p.kind === "where" && who.user && (p.decide === who.user.id || (p.decide === "straws" && p.drawn === who.user.id)))) && !p.closed ? `<button class="btn sm alt" formaction="${self}/pick" name="pick" value="${esc(o.id)}" style="margin:-2px 0 10px">Pick this</button>` : ""}`;
            })
            .join("")}${can && p.options.length ? `<button class="btn sm">Vote</button>` : ""}</form>${p.kind === "where" && can && who.user ? `<form method="post" action="${self}/pitch" class="row" style="margin-top:10px;flex-wrap:nowrap"><input type="hidden" name="poll" value="${esc(p.id)}"><input name="pitch" maxlength="80" placeholder="A spot, a craving or a maps link" required style="flex:1;min-width:0"><button class="btn sm">Pitch</button></form>` : ""}</div>`;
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

  // the night's playlist
  const songs = songList(ev);
  const canSong = amHost || (!!g && ["yes", "maybe"].includes(g.status));
  const meKey = who.user ? `u:${who.user.id}` : g ? `g:${g.id}` : "";
  const dj = !!ev.lucky && ev.lucky.userId === who.user?.id;
  const playlist =
    ev.music || songs.length || ev.links.playlist || (amHost && open)
      ? `<section class="sec songs" id="playlist"><h2>Playlist${ev.music ? ` <span class="muted small" style="font-family:Onest;font-weight:600">${esc(ev.music)}</span>` : ""}</h2>
${ev.links.playlist ? `<p class="row" style="margin:-4px 0 12px"><a class="btn sm alt" href="${esc(ev.links.playlist)}" target="_blank" rel="noopener">Open the shared playlist</a></p>` : ""}
${songs.length ? `<ol class="songlist">${songs
          .map((x) => {
            const o = openIn(x);
            const mine = x.by === meKey;
            return `<li><div><b>${esc(x.title)}</b>${x.artist ? ` <span class="muted">${esc(x.artist)}</span>` : ""}<span class="muted small" style="display:block">${seeNames || mine ? `${esc(mine ? "You" : firstName({ name: x.name }))} · ` : ""}<a href="${esc(x.url ?? o.spotify)}" target="_blank" rel="noopener">${x.url ? "Open" : "Spotify"}</a> · <a href="${esc(o.apple)}" target="_blank" rel="noopener">Apple Music</a> · <a href="${esc(o.youtube)}" target="_blank" rel="noopener">YouTube</a></span></div><span class="row">${canSong && open && !mine ? `<form method="post" action="${self}/upsong"><input type="hidden" name="song" value="${esc(x.id)}"><button class="btn sm ${x.ups.includes(meKey) ? "" : "alt"}" name="up" value="${x.ups.includes(meKey) ? "0" : "1"}" title="Upvote">▲ ${x.ups.length}</button></form>` : `<span class="muted small">▲ ${x.ups.length}</span>`}${(mine || amHost || dj) && open ? `<form method="post" action="${self}/delsong"><input type="hidden" name="song" value="${esc(x.id)}"><button class="btn sm alt" title="Take it off">✕</button></form>` : ""}</span></li>`;
          })
          .join("")}</ol>` : `<p class="muted">No songs yet.${canSong ? " Add the first one." : ""}</p>`}
${canSong && open ? `<form method="post" action="${self}/song" class="row" style="margin-top:12px;flex-wrap:nowrap"><input name="song" maxlength="300" placeholder="Song – Artist, or a Spotify / Apple Music link" required style="flex:1"><button class="btn sm">Add</button></form>` : !canSong && open ? `<p class="muted small">RSVP to add songs.</p>` : ""}
${songs.length && canSong ? `<p class="muted small" style="margin-top:10px"><a href="${self}/songs.txt" target="_blank">The whole list as text</a>, to paste into any playlist importer.</p>` : ""}
${ev.lucky && seeNames ? `<p class="small" style="margin-top:12px">🎲 Co-host of the night: <b>${esc(dj ? "you!" : firstName(userById(db, ev.lucky.userId)))}</b></p>` : ""}
${canSong && open && (amHost || going) ? `<details style="margin-top:12px"><summary>Draw straws</summary><form method="post" action="${self}/draw" style="margin-top:8px"><input name="for" maxlength="80" placeholder="What for? (who drives, first song…)" required><input name="options" maxlength="400" placeholder="Options, comma separated (leave empty to draw a person)" style="margin-top:8px"><p class="row" style="margin-top:8px"><button class="btn sm">Draw</button></p></form></details>` : ""}</section>`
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
${requests.length ? `<h3 style="margin-top:22px">Asking to come</h3><p class="muted small" style="margin:4px 0 0">${esc(requestSummary(db, ev).say)}</p>${requests.map((r) => requestHtml(requestCard(db, ev, r, false), act)).join("")}` : ""}
${open ? `<h3 style="margin-top:22px">Send an update</h3><form method="post" action="${self}/blast"><textarea name="text" maxlength="500" required placeholder="Running 15 late, start without me" style="min-height:70px"></textarea><p class="row" style="margin-top:8px"><select name="audience" style="width:auto"><option value="going">To everyone going</option><option value="all">To everyone invited</option><option value="maybe">To maybes</option><option value="invited">To people who haven't answered</option></select><button class="btn sm">Send</button></p><p class="hint">Goes to everyone's agent and onto this page.</p></form>` : ""}
${open && friends.length ? `<h3 style="margin-top:22px">Invite friends</h3><form method="post" action="${self}/invite"><div style="display:grid;gap:6px;margin:8px 0">${friends.map((f) => `<label style="margin:0;font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="f" value="${esc(f.id)}">${esc(f.name)} <span class="muted small">@${esc(f.username)}</span></label>`).join("")}</div><button class="btn sm">Invite</button><p class="hint">Their agents get the invite in their next briefing.</p></form>` : ""}
${open ? `<h3 style="margin-top:22px">Start a poll</h3><form method="post" action="${self}/poll"><input name="q" maxlength="140" placeholder="Pizza or tacos?" required><textarea name="options" placeholder="One option per line" required style="min-height:80px;margin-top:8px"></textarea><p class="row" style="margin-top:8px"><label style="margin:0;font-weight:500;display:flex;gap:8px;align-items:center"><input type="checkbox" name="multi" value="1">People can pick more than one</label><button class="btn sm">Start poll</button></p></form>` : ""}
${((b) => (b ? `<h3 style="margin-top:22px">Budget</h3><p class="muted small" style="margin:4px 0 0">Only hosts see this.</p>${b.lines.map((l) => `<p style="margin:6px 0 0"><b>${esc(l.for)}</b>: $${l.spent.toLocaleString("en-US")} of $${l.amount.toLocaleString("en-US")}${l.left < 0 ? `, $${(-l.left).toLocaleString("en-US")} over` : ""}</p>`).join("")}` : ""))(budgetView(ev))}
${ev.tickets || ev.sales?.length ? ((t) => `<h3 style="margin-top:22px">Tickets</h3><p style="margin:4px 0 0"><b>${t.sold}</b> sold, <b>${esc(t.total)}</b>${t.unpaid ? `. ${t.unpaid} not paid yet` : ""}${t.refunded ? `. ${t.refunded} refunded` : ""}.</p><p class="muted small" style="margin:4px 0 0">Paid to ${amHost && ev.hostId === me.id ? "your" : `${esc(firstName(host))}'s`} Stripe account, less Stripe's fee.${t.stuck ? ` <b>${t.stuck} refund${t.stuck === 1 ? "" : "s"} waiting on Stripe</b>; check the balance there.` : ""}</p>`)(takings(ev)) : ""}
<h3 style="margin-top:22px">Guest list</h3><div style="overflow-x:auto"><table><tr><th>Guest</th><th>RSVP</th><th></th></tr>${ev.invites
      .filter((i) => i.status !== "expired")
      .map((i) => `<tr><td><b>${esc(guestName(db, i))}</b>${i.plusOnes ? ` +${i.plusOnes}` : ""}${i.contact ? `<br><span class="muted">${esc(i.contact)}</span>` : ""}${Object.entries(i.answers).map(([k, v]) => `<br><span class="muted">${esc(ev.questions.find((q) => q.id === k)?.q ?? "")}: ${esc(v)}</span>`).join("")}${i.note ? `<br><span class="muted">"${esc(i.note)}"</span>` : ""}</td><td>${esc(i.status === "unpaid" ? "not paid" : i.status)}${((s) => (s ? `, paid ${esc(money(s.amount, s.currency))}` : ""))(paidSale(ev, i))}${i.paidAt ? ", paid" : ""}${i.checkedInAt ? ", here" : ""}</td><td style="line-height:2.6">${i.status === "waitlist" || i.status === "unpaid" ? act(i.id, "going", ev.tickets ? "Let in free" : "Let in") : ""}${paidSale(ev, i) ? act(i.id, "refund", "Refund").replace("<form ", `<form data-confirm="Refund ${esc(guestName(db, i))}'s ticket? They lose their spot." `) : ""}${act(i.id, "remove", "Remove")}</td></tr>`)
      .join("") || `<tr><td colspan="3" class="muted">No one yet.</td></tr>`}</table></div>
${open ? `<form method="post" action="${self}/cancel" data-confirm="Cancel ${esc(ev.title)}? Everyone gets told${takings(ev).sold ? " and every ticket is refunded" : ""}." style="margin-top:22px"><input name="note" maxlength="280" placeholder="Optional note to guests"><p style="margin-top:8px"><button class="btn sm alt">Cancel event</button></p></form>` : ""}
</div></section>`;
  }

  const about = ev.description || ev.dressCode || ev.links.playlist || ev.links.other ? `<section class="sec"><h2>About</h2>${ev.description ? `<p style="white-space:pre-wrap">${esc(ev.description)}</p>` : ""}${ev.dressCode ? `<p><b>Dress code:</b> ${esc(ev.dressCode)}</p>` : ""}<p class="row">${ev.links.playlist ? `<a class="btn sm alt" href="${esc(ev.links.playlist)}" target="_blank" rel="noopener">Playlist</a>` : ""}${ev.links.other ? `<a class="btn sm alt" href="${esc(ev.links.other)}" target="_blank" rel="noopener">Link</a>` : ""}</p></section>` : "";

  const body = `<div class="ev"><aside class="poster">${poster}</aside><main class="evmain">
<nav class="evnav">${me ? `<a href="/new">Host</a><a href="/me">Your Huddle</a>` : `<a href="/login">Sign in</a>`}</nav>
${ev.look?.words ? `<p style="font-family:Syne;font-weight:700;font-size:22px;line-height:1.25;margin:0 0 14px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(ev.look.words)}</p>` : ""}<p class="kicker">${amHost ? "You're hosting" : ev.tagAlong ? `${esc(hosts.map(firstName).join(" & "))} ${hosts.length > 1 ? "are" : "is"} going. Tag along if you're around` : `${esc(hosts.map(firstName).join(" & "))} ${hosts.length > 1 ? "invite" : "invites"} you`}</p>
<h1>${esc(ev.title)}</h1>
<div class="facts">
<div class="fact"><b>${esc(timeRange(ev))} <span class="muted" style="font-weight:500">${esc(tzShort(ev))}</span></b>${ev.dateTbd ? "" : `<span data-local="${esc(ev.startsAt)}" data-tz="${esc(ev.tz)}" hidden></span>`}${isSettled(ev) && open ? `<a href="${self}.ics">Add to calendar</a>` : ev.dateTbd ? `<span>Vote below</span>` : ""}</div>
${online ? `<div class="fact"><b>On ${esc(online.on)}</b>${online.how ? `<span style="display:block">${esc(online.how)}</span>` : ""}${online.url ? `<a class="btn sm" href="${esc(online.url)}" target="_blank" rel="noopener" style="margin-top:8px;text-decoration:none;color:#fff">Join on ${esc(online.on)}</a>` : `<span style="display:block">${esc(online.link ?? "")}</span>`}</div>` : ""}
${ev.placeTbd ? `<div class="fact"><b>Where: up for a vote</b><a href="#polls">Pitch a spot</a></div>` : place ? `<div class="fact"><b>${esc(place.name)}</b>${place.address ? `<a href="${esc(googlePlace(place))}" target="_blank" rel="noopener">${esc(place.address)}</a>` : place.hidden ? `<span>${esc(place.hidden)}</span>` : mapQ && !go ? `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(mapQ)}" target="_blank" rel="noopener">Map</a>` : ""}${go ? goBlock(go) : ""}</div>` : ""}
<div class="fact row" style="gap:8px">${hosts.map((h) => avatar(h.name, h.photoId)).join("")}<span>Hosted by ${hosts.map((h) => `<a href="/@${esc(h.username)}">${esc(h.name)}</a>`).join(" and ")}</span></div>
</div>
${rsvp}
${about}${polls}${guestsSec}${playlist}${chip}${bring}${wall}${photos}${hostSec}
<p class="muted small" style="margin-top:30px">${me ? "" : `<a href="/join">Get Huddle</a> and your agent can RSVP for you.`}</p>
</main></div>`;

  const desc = `${ev.dateTbd ? "Date TBD" : fmt(ev.startsAt, ev.tz)}${ev.place && ev.placeShown !== "going" ? `, ${ev.place.name}` : ev.area ? `, ${ev.area}` : ""}. Hosted by ${host.name}.`;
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
  const t = lookOf(ev);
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
    theme: lookOf(ev),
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

export function eventForm(me: User, ev?: Partial<EventRec>, opts: { action: string; error?: string; copy?: boolean; premium?: boolean; payouts?: boolean; currency?: string } = { action: "/new" }) {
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
<label>Who it's for</label><select name="sharing">${SHARING.map(([v, l]) => `<option value="${v}"${sharingOf(ev) === v ? " selected" : ""}>${l}</option>`).join("")}</select>
<label>Who sees who's coming</label><select name="guestList">${(editing ? [] : [["", "Match who it's for"]]).concat([["all", "Everyone who can see the plan"], ["guests", "Only people going"], ["count", "No one, just the numbers"]]).map(([v, l]) => `<option value="${v}"${(editing ? ev?.guestList : "") === v ? " selected" : ""}>${l}</option>`).join("")}</select>
<label>Place</label><input name="placeName" maxlength="80" value="${esc(ev?.place?.name)}" placeholder="Mission Bowling Club">
<label>Address</label><input name="address" maxlength="160" value="${esc(ev?.place?.address)}">
<label>Maps link <span class="muted" style="font-weight:400">(optional: paste a Google Maps or Apple Maps link and Huddle fills in the place)</span></label><input name="placeUrl" maxlength="300" inputmode="url" value="${esc(ev?.place?.url)}" placeholder="https://maps.app.goo.gl/…">
<label>Who sees where it is</label><select name="placeShown">${(editing ? [] : [["", "Match who it's for"]]).concat([["all", "Everyone who can see the plan"], ["name", "Everyone sees the place, the address once they're going"], ["going", "Only people going"]]).map(([v, l]) => `<option value="${v}"${(editing ? ev?.placeShown : "") === v ? " selected" : ""}>${l}</option>`).join("")}</select>
<label>Online <span class="muted" style="font-weight:400">(for friends far away; with a place too, it's hybrid)</span></label><select name="platform"><option value="">Not online</option>${CALL_PLATFORMS.map((k) => `<option value="${k}"${ev?.call?.platform === k ? " selected" : ""}>${CALLS[k].label}${k === "jitsi" ? " (Huddle makes the room)" : ""}</option>`).join("")}</select>
<label>Join link <span class="muted" style="font-weight:400">(optional: your saved room or your agent fills it in)</span></label><input name="callUrl" maxlength="300" value="${esc(ev?.call?.url)}" placeholder="https://discord.gg/…">
<label>How to join</label><input name="callHow" maxlength="140" value="${esc(ev?.call?.how)}" placeholder="Voice channel #game-night, bring a controller">
<label>Who sees the join link</label><select name="linkShown">${(editing ? [] : [["", "Match who it's for"]]).concat([["all", "Everyone who can see the plan"], ["going", "Only people who said yes or maybe"]]).map(([v, l]) => `<option value="${v}"${(editing ? ev?.linkShown : "") === v ? " selected" : ""}>${l}</option>`).join("")}</select>
<label>Details</label><textarea name="description" maxlength="2000">${esc(ev?.description)}</textarea>
<label>Spots</label><input name="capacity" type="number" min="1" max="2000" value="${esc(ev?.capacity ?? ev?.target ?? "")}" placeholder="No limit" style="width:140px">
<label>Spots held for new faces <span class="muted" style="font-weight:400">(when people ask to come: for people who don't know anyone there yet; by default 1 in 5 from 15 spots)</span></label><input name="newFaces" type="number" min="0" max="500" value="${esc(ev?.newFaces ?? "")}" placeholder="Default" style="width:140px">
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="waitlist" value="1"${chk(ev?.waitlist ?? true)}>Waitlist when it's full</label>
<label>+1s per guest</label><select name="maxPlusOnes" style="width:140px">${[0, 1, 2, 3, 4, 5].map((n) => `<option value="${n}"${(ev?.maxPlusOnes ?? 0) === n ? " selected" : ""}>${n ? n : "None"}</option>`).join("")}</select>
<label>Questions for guests <span class="muted" style="font-weight:400">(one per line, end with * to require)</span></label><textarea name="questions" placeholder="Any food allergies?">${esc((ev?.questions ?? []).map((q) => q.q + (q.required ? "*" : "")).join("\n"))}</textarea>
${editing ? "" : `<label>Bring list <span class="muted" style="font-weight:400">(one per line)</span></label><textarea name="bring" placeholder="Chips\nIce">${esc((ev?.bring ?? []).map((b) => b.what).join("\n"))}</textarea>`}
<fieldset style="border:0;padding:16px 18px;margin:22px 0 4px;background:var(--soft);border-radius:20px;min-width:0"><legend style="float:left;width:100%;padding:0;font-weight:700">Premium</legend><div style="clear:both">${opts.premium ? `
<label>Ticket price${opts.payouts ? ` (${esc((opts.currency ?? "usd").toUpperCase())})` : ""} <span class="muted" style="font-weight:400">(optional: guests pay to say yes)</span></label>${opts.payouts ? `<input name="ticketPrice" type="number" min="0" max="2000" step="0.01" inputmode="decimal" value="${esc(ev?.tickets ? ev.tickets.price / 100 : "")}" placeholder="Free" style="width:140px">` : `<p class="muted small" style="margin:0"><a href="/me#payouts">Set up where the money goes</a> first.</p>`}
<label>Your words on the invitation <span class="muted" style="font-weight:400">(optional)</span></label><textarea name="lookWords" maxlength="280" placeholder="Ten years of us. Wear something ridiculous." style="min-height:70px">${esc(ev?.look?.words)}</textarea>
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="lookOn" value="1"${ev?.look?.color ? " checked" : ""}>Use my own colour <input type="color" name="lookColor" aria-label="Your colour" value="${esc(ev?.look?.color ?? "#1f6f54")}" style="width:56px;height:36px;padding:2px"></label>${editing ? "" : `<p class="hint">You can add your own image once the page is made.</p>`}` : `<p class="muted small" style="margin:6px 0 0">Sell tickets, make the invitation your own, and invite more than ${LIMITS.freeInvites} people. <a href="/premium">See Premium</a></p>`}</div></fieldset>
<label>Chip in</label><div class="row" style="flex-wrap:nowrap"><input name="chipAmount" type="number" min="0" max="5000" step="1" placeholder="$ each" value="${esc(ev?.chipIn?.amount ?? "")}" style="width:120px"><input name="chipNote" maxlength="140" placeholder="For the lane and shoes" value="${esc(ev?.chipIn?.note)}" style="flex:1"></div>
<div class="row" style="margin-top:8px;flex-wrap:nowrap"><input style="flex:1 1 0;min-width:0;padding-left:10px;padding-right:6px;font-size:16px" name="venmo" maxlength="40" placeholder="Venmo @" value="${esc(ev?.chipIn?.venmo)}"><input style="flex:1 1 0;min-width:0;padding-left:10px;padding-right:6px;font-size:16px" name="cashapp" maxlength="40" placeholder="Cash App $" value="${esc(ev?.chipIn?.cashapp)}"><input style="flex:1 1 0;min-width:0;padding-left:10px;padding-right:6px;font-size:16px" name="paypal" maxlength="40" placeholder="PayPal.me" value="${esc(ev?.chipIn?.paypal)}"></div>
<label>Dress code</label><input name="dressCode" maxlength="80" value="${esc(ev?.dressCode)}">
<label>Playlist vibe <span class="muted" style="font-weight:400">(optional: guests add songs that fit)</span></label><input name="music" maxlength="80" value="${esc(ev?.music)}" placeholder="classical, 90s hip hop, feel-good pop">
<label>Playlist link</label><input name="playlist" maxlength="300" value="${esc(ev?.links?.playlist)}" placeholder="https://open.spotify.com/…">
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="bookVenue" value="1"${ev?.bookVenue ? " checked" : ""}>The venue has to be booked first (invites wait until it is)</label>
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="luckyCohost" value="1"${ev?.luckyCohost ? " checked" : ""}>Lucky co-host: the day before, draw someone going to co-host the night</label>
<p style="margin-top:24px"><button class="btn full">${editing ? "Save" : "Make the page"}</button></p></form>
${editing ? `${opts.premium ? `<form method="post" action="/e/${esc(ev!.id)}/poster" enctype="multipart/form-data" data-upload style="margin-top:28px"><label>Your own image <span class="muted" style="font-weight:400">(optional, replaces the colour)</span></label><div class="row" style="flex-wrap:nowrap"><input type="file" name="file" accept="image/*" required style="flex:1;min-width:0"><button class="btn sm">Upload</button></div></form>` : ""}${ev?.posterId ? `<form method="post" action="/e/${esc(ev.id)}/poster"><input type="hidden" name="remove" value="1"><p style="margin-top:8px"><button class="btn sm alt">Use the colour instead</button></p></form>` : ""}` : ""}
</main>`,
  });
}

// ---------- you ----------

/** Zoom / Google accounts the person can connect so Huddle makes meeting links for them. */
export interface CallAccount {
  provider: string;
  label: string;
  makes: string;
  connected: boolean;
  email?: string;
}

function callAccounts(list: CallAccount[]) {
  return `<section class="sec" id="calls"><h2>Video calls</h2><p class="muted">Connect an account and Huddle makes the link for your online plans on it, and moves or cancels it when the plan changes. Only you see which account is connected; your agent and friends never see your sign-in.</p>
${list.map((a) => `<div class="row" style="justify-content:space-between;flex-wrap:nowrap;align-items:center;margin-top:12px"><span style="flex:1;min-width:0"><b>${esc(a.label)}</b><br><span class="muted">${a.connected ? `Connected${a.email ? ` as ${esc(a.email)}` : ""}. Huddle makes ${esc(a.makes)}.` : `Huddle can make ${esc(a.makes)}.`}</span></span>${a.connected ? `<form method="post" action="/me/disconnect/${esc(a.provider)}" data-confirm="Disconnect ${esc(a.label)}? Links Huddle already made keep working." style="flex-shrink:0"><button class="btn sm alt">Disconnect</button></form>` : `<a class="btn sm" style="flex-shrink:0" href="/me/connect/${esc(a.provider)}">Connect ${esc(a.label)}</a>`}</div>`).join("")}</section>`;
}

/** Premium, and (once they have it) where their ticket money goes. */
function premiumSection(db: DB, me: User, selling: boolean) {
  const has = isPremium(db, me);
  const p = me.payouts;
  return `<section class="sec" id="premium"><h2>Premium</h2>${has ? `<p class="muted">You have it: tickets, your own invitations and no limit on invites.</p><p><a class="btn sm alt" href="/premium">Your plan</a></p>` : `<p class="muted">Sell tickets, make your own invitations, and invite more than ${LIMITS.freeInvites} people.</p><p><a class="btn sm" href="/premium">See Premium</a></p>`}</section>
${(has || p) && selling ? `<section class="sec" id="payouts"><h2>Ticket money</h2>${p?.ready ? `<p class="muted">You're set. Ticket money goes straight to your own Stripe account, and Stripe pays it out to your bank.</p><p><a class="btn sm alt" href="https://dashboard.stripe.com/" target="_blank" rel="noopener">Open Stripe</a></p>` : `<p class="muted">${p ? "Stripe still needs a few details from you." : "To sell tickets, set up a Stripe account for the money to go to. You give your bank details to Stripe, never to Huddle."}</p><form method="post" action="/me/payouts">${p ? "" : `<label>Where's your bank?</label><select name="country" style="width:auto">${Object.entries(COUNTRIES).map(([k, v]) => `<option value="${k}"${countryOf(me.tz) === k ? " selected" : ""}>${v}</option>`).join("")}</select>`}<p style="margin-top:12px"><button class="btn sm">${p ? "Finish setting up" : "Set up with Stripe"}</button></p></form>`}</section>` : ""}`;
}

export function premiumPage(db: DB, me: User | undefined, sale: { price: string; feePercent: number } | undefined, flash?: { text: string; bad?: boolean }) {
  const has = !!me && isPremium(db, me);
  const sub = me && sameperson(db, me).find(hasSub)?.premium;
  const what: Array<[string, string]> = [
    ["Sell tickets", `Guests pay when they say yes, and the money goes straight to your own Stripe account.${sale?.feePercent ? ` Huddle keeps ${sale.feePercent}%, plus Stripe's card fee.` : " Huddle takes no cut; Stripe charges its card fee."}`],
    ["Make the invitation yours", "Your own image, your own colour and your own words, on the page and in what their agent tells them."],
    ["Invite everyone", `Free plans go out to ${LIMITS.freeInvites} people. Premium has no limit.`],
  ];
  return layout({
    title: "Huddle Premium",
    me,
    flash,
    body: `<main class="center" style="max-width:560px"><h1 style="font-size:44px">Huddle Premium</h1>
${has ? `<p style="font-size:19px;margin-top:10px">You have Premium${sub?.endsAt ? ` until ${esc(fmt(sub.endsAt, me!.tz ?? "UTC"))}` : ""}.</p>${sub?.status === "past_due" ? `<div class="flash bad">Your last payment didn't go through. Update your card to keep Premium.</div>` : ""}` : `<p style="font-size:19px;margin-top:10px">For when it's more than a few friends.</p>`}
${what.map(([h, t]) => `<section class="sec"><h2 style="font-size:26px">${esc(h)}</h2><p class="muted">${esc(t)}</p></section>`).join("")}
<section class="sec">${has ? (sub && sale ? `<form method="post" action="/premium/manage"><button class="btn full alt">Card, receipts or cancel</button></form>` : `<p class="muted">It's on your account already, nothing to pay.</p>`) : !sale ? `<p class="muted">Premium isn't on sale yet.</p>` : me ? `<form method="post" action="/premium"><button class="btn full">Get Premium, ${esc(sale.price)} a month</button></form><p class="muted small" style="margin-top:10px">You pay on Stripe's page. Cancel any time; plans you've already sent keep working.</p>` : `<p style="font-size:19px"><b>${esc(sale.price)}</b> a month</p><a class="btn full" href="/login">Sign in to get it</a>`}</section></main>`,
  });
}

/** The person's accounts: switch, add, link one they already have, or take one out. */
function accountsSection(db: DB, me: User, joinable?: User) {
  const all = linked(db, me);
  const room = (["work", "personal"] as const).filter((k) => all.filter((u) => kindOf(u) === k).length < ACCOUNT_LIMITS[k]);
  const other = kindOf(me) === "work" ? "personal" : "work";
  return `<section class="sec" id="accounts"><h2>Your accounts</h2><p class="muted">One for work and two personal, each with its own profile, friends and plans. Your agent reaches them all. Friends can't see that they're linked.</p>
${joinable ? `<form method="post" action="/me/accounts/link" data-confirm="Link @${esc(joinable.username)} and @${esc(me.username)}? Signing in to either one will open both." style="margin:14px 0"><p>This browser was just signed in as <b>@${esc(joinable.username)}</b>. If both are yours, link them.</p><button class="btn sm">Link @${esc(joinable.username)}</button></form>` : ""}
${all.map((u) => `<div class="row" style="justify-content:space-between;margin-top:10px"><span style="overflow-wrap:anywhere"><b>@${esc(u.username)}</b> <span class="muted">${esc(u.name)}, ${kindOf(u)}</span></span>${u.id === me.id ? `<span class="muted">You're here</span>` : `<form method="post" action="/me/accounts/switch"><input type="hidden" name="to" value="${esc(u.id)}"><button class="btn sm alt">Switch</button></form>`}</div>`).join("")}
<div class="row" style="margin-top:14px">${room.includes(other) || all.length === 1 ? `<form method="post" action="/me/accounts/kind"><input type="hidden" name="kind" value="${other}"><button class="btn sm alt">Make @${esc(me.username)} ${other}</button></form>` : ""}${all.length > 1 ? `<form method="post" action="/me/accounts/unlink" data-confirm="Take @${esc(me.username)} out of your linked accounts? It keeps its friends and plans."><button class="btn sm alt">Unlink @${esc(me.username)}</button></form>` : ""}</div>
${room.length ? `<details style="margin-top:14px"><summary style="cursor:pointer">Add an account</summary><form method="post" action="/me/accounts/add" style="margin-top:10px"><label>Kind<select name="kind">${room.map((k) => `<option value="${k}">${k === "work" ? "Work" : "Personal"}</option>`).join("")}</select></label><label>Name<input name="name" maxlength="60" value="${esc(me.name)}"></label><label>Username<input name="username" maxlength="20" placeholder="optional"></label><p style="margin-top:12px"><button class="btn sm">Add account</button></p></form><p class="hint">Already have another one? Open its sign-in link in this browser and you can link it here.</p></details>` : ""}</section>`;
}

export function mePage(d: { db: DB; me: User; url: PublicUrl; feed: Array<{ say?: string; title: string; eventId?: string }>; events: EventRec[]; open: EventRec[]; newKey?: { mcpUrl: string; scriptUrl: string }; calls?: CallAccount[]; owner?: boolean; joinable?: User; selling?: boolean }) {
  const { db, me, url } = d;
  const friends = friendIds(db, me.id).map((f) => userById(db, f)).sort((a, b) => a.name.localeCompare(b.name));
  const card = (ev: EventRec) => {
    const t = lookOf(ev);
    const g = guestOf(ev, me.id);
    const status = isHost(ev, me.id) ? "Hosting" : g ? ({ yes: "Going", maybe: "Maybe", pending: "Invited", waitlist: "Waitlist", requested: "Requested", no: "Not going", unpaid: "Ticket not paid" } as Record<string, string>)[g.status] ?? g.status : "Open to friends";
    return `<a class="evcard" href="${g ? `/i/${esc(g.token)}` : `/e/${esc(ev.id)}`}"><span class="sq" style="background:${t.bg};color:${t.fg}">${ev.posterId ? `<img src="/b/${esc(ev.posterId)}" alt="">` : esc(ev.emoji ?? "✨")}</span><span><b>${esc(ev.title)}</b><span>${esc(ev.dateTbd ? "Date TBD" : fmt(ev.startsAt, ev.tz))}<br>${status}</span></span></a>`;
  };
  return layout({
    title: "Your Huddle",
    me,
    needTz: !me.tz,
    body: `<main class="center" style="max-width:640px">
<div class="row" style="gap:16px;flex-wrap:nowrap">${avatar(me.name, me.photoId, "lg")}<div style="flex:1;min-width:0;overflow-wrap:anywhere"><h1 style="font-size:40px">${esc(firstName(me))}</h1><p class="muted" style="margin:4px 0 0">@${esc(me.username)}. Your agent is ${esc(me.agent.name)}.</p></div></div>
<p class="row" style="margin-top:18px"><a class="btn" href="/new">Host something</a><a class="btn alt" href="/me/profile">Edit profile</a><a class="btn alt" href="/@${esc(me.username)}">View profile</a></p>
${d.newKey ? agentSetup(d.newKey.mcpUrl, d.newKey.scriptUrl, !me.listenNo) : ""}
<section class="sec"><h2>Coming up</h2>${d.events.map(card).join("") || `<p class="muted">Nothing yet. Host something, or tell your agent what you feel like doing.</p>`}</section>
${d.open.length ? `<section class="sec"><h2>Friends are hosting</h2>${d.open.map(card).join("")}</section>` : ""}
<section class="sec"><h2>From your agent's briefing</h2>${d.feed.length ? `<ul class="feed">${d.feed.map((f) => `<li>${f.eventId ? `<a href="/e/${esc(f.eventId)}" style="text-decoration:none">` : ""}${esc(f.say ?? f.title)}${f.eventId ? "</a>" : ""}</li>`).join("")}</ul><form method="post" action="/me/ack" style="margin-top:12px"><button class="btn sm alt">Mark all as seen</button></form>` : `<p class="muted">All caught up.</p>`}</section>
<section class="sec"><h2>Friends</h2>${friends.length ? `<div class="guests">${friends.map((f) => `<a href="/@${esc(f.username)}">${avatar(f.name, f.photoId)}${esc(firstName(f))}</a>`).join("")}</div>` : `<p class="muted">Show friends your card below and they're one scan away.</p>`}</section>
<section class="sec"><h2>Your card</h2><img src="/c/${esc(me.connectCode)}.png" alt="Your Huddle connect card" width="600" height="900" style="max-width:320px;border-radius:28px">
<p class="row" style="margin-top:14px"><button class="btn sm" data-copy="${esc(url(`/c/${me.connectCode}`))}">Copy your link</button><form method="post" action="/me/code"><button class="btn sm alt">New code</button></form></p><p class="hint">Codes last a week. A new code stops the old QR working.</p></section>
${d.calls?.length ? callAccounts(d.calls) : ""}
${me.listening ? `<section class="sec"><h2>Notifications</h2><p class="muted">${esc(me.agent.name)} checks for news every ${me.listening.every} minute${me.listening.every === 1 ? "" : "s"} and only messages you when there is some. ${listenState(me) === "stopped" ? "<b>The checks aren't arriving.</b> Ask your agent to turn Huddle notifications on again. " : listenState(me) === "starting" ? "<b>Starting:</b> this is on for real once a few checks come in on their own. " : ""}${me.listening.lastAt ? `Last check: ${ago(me.listening.lastAt) === "just now" ? "just now" : `${ago(me.listening.lastAt)} ago`}.` : "It hasn't checked in yet."}</p><form method="post" action="/me/listening/off"><button class="btn sm alt">Turn off</button></form></section>` : `<section class="sec"><h2>Notifications</h2>${me.listenYes ? `<p class="muted">You said yes. ${esc(me.agent.name)} starts it the next time you talk to it: say "turn on Huddle notifications".</p>` : `<p class="muted">Your agent checks Huddle every couple of minutes and messages you only when there's news.</p><form method="post" action="/me/listening/on"><button class="btn sm">Turn on notifications</button></form>`}</section>`}
${premiumSection(db, me, !!d.selling)}
${accountsSection(db, me, d.joinable)}
<section class="sec"><h2>Your agent</h2><p class="muted">Lost your agent's link, or want to connect another agent? Making a new one stops the old link working.</p><form method="post" action="/me/key" data-confirm="Make a new agent link? The old one stops working."><button class="btn sm alt">Make a new agent link</button></form></section>
${d.owner ? `<section class="sec"><h2>Admin</h2><p><a class="btn sm alt" href="/admin">All accounts</a></p></section>` : ""}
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

/** Your own profile form, or (with `admin`) an owner editing someone else's: no photo or private agent rules there. */
export function profileForm(me: User, error?: string, admin?: User) {
  const p = (i: number) => me.prompts[i] ?? { q: PROMPTS[i], a: "" };
  const day = (d: string) => (me.rules.busyDays.includes(d) ? " checked" : "");
  return layout({
    title: admin ? `Edit @${me.username}` : "Edit profile",
    me: admin ?? me,
    body: `<main class="center" style="max-width:560px"><h1 style="font-size:44px;overflow-wrap:anywhere">${admin ? `Edit @${esc(me.username)}` : "Your profile"}</h1><p class="muted">${admin ? `Changes show on ${esc(firstName(me))}'s profile right away. <a href="/admin">All accounts</a>` : "Your agent fills most of this in. Fix anything it got wrong."}</p>
${error ? `<div class="flash bad">${esc(error)}</div>` : ""}
${admin ? `<form method="post" action="/admin/${esc(me.id)}/premium" class="row" style="margin-top:14px"><span><b>Premium:</b> ${hasSub(me) ? "paying" : me.premium?.granted ? "given by you" : "no"}</span><button class="btn sm alt" name="on" value="${me.premium?.granted ? "0" : "1"}">${me.premium?.granted ? "Take it back" : "Give Premium"}</button></form>` : ""}
${admin ? "" : `<form method="post" action="/me/photo" enctype="multipart/form-data" data-upload style="margin-top:12px"><div class="row" style="flex-wrap:nowrap">${avatar(me.name, me.photoId, "lg")}<input type="file" name="file" accept="image/*" required style="flex:1;min-width:0"><button class="btn sm">Upload photo</button></div></form>`}
<form method="post" action="${admin ? `/admin/${esc(me.id)}` : "/me/profile"}">
${admin ? `<label>Time zone</label><input name="tzName" maxlength="40" value="${esc(me.tz)}" placeholder="Australia/Adelaide">` : ""}
<label>Name</label><input name="name" required maxlength="60" value="${esc(me.name)}">
<label>Username</label><input name="username" maxlength="20" value="${esc(me.username)}" autocapitalize="none">
<label>Pronouns</label><input name="pronouns" maxlength="20" value="${esc(me.pronouns)}">
<label>Bio</label><input name="bio" maxlength="280" value="${esc(me.bio)}">
<label>What you do</label><input name="job" maxlength="60" value="${esc(me.job)}">
<label>Where you're based</label><input name="homeArea" maxlength="80" value="${esc(me.homeArea)}" placeholder="Mission, SF">
<label>When you're usually free</label><input name="availability" maxlength="200" value="${esc(me.availability)}" placeholder="Weeknights after 7, Sunday afternoons">
<label>Into <span class="muted" style="font-weight:400">(commas)</span></label><input name="interests" maxlength="600" value="${esc(me.interests.join(", "))}">
<label>Favourite spots <span class="muted" style="font-weight:400">(commas)</span></label><input name="spots" maxlength="600" value="${esc(me.spots.join(", "))}">
${[0, 1, 2].map((i) => `<label>Prompt</label><select name="pq${i}">${[...new Set([p(i).q, ...PROMPTS])].map((q) => `<option${p(i).q === q ? " selected" : ""}>${esc(q)}</option>`).join("")}</select><input name="pa${i}" maxlength="160" value="${esc(p(i).a)}" style="margin-top:6px">`).join("")}
<label>Food</label><input name="food" maxlength="100" value="${esc(me.food)}" placeholder="Vegetarian">
<label>Groups</label><select name="groupSize">${["either", "small", "big"].map((v) => `<option value="${v}"${me.vibe?.groupSize === v ? " selected" : ""}>${v === "either" ? "Either" : v === "small" ? "Small groups" : "Big parties"}</option>`).join("")}</select>
<label>Energy</label><select name="energy">${["either", "chill", "rowdy"].map((v) => `<option value="${v}"${me.vibe?.energy === v ? " selected" : ""}>${v[0].toUpperCase() + v.slice(1)}</option>`).join("")}</select>
<label>Birthday <span class="muted" style="font-weight:400">(MM-DD, friends see the day)</span></label><input name="birthday" maxlength="5" pattern="\\d{2}-\\d{2}" value="${esc(me.birthday)}" placeholder="03-14" style="width:120px">
<label>Instagram</label><input name="instagram" maxlength="40" value="${esc(me.links.instagram)}" placeholder="@you">
<label>Spotify link</label><input name="spotify" maxlength="200" value="${esc(me.links.spotify)}">
<label>Website</label><input name="website" maxlength="200" value="${esc(me.links.website)}">
<label>Your agent's name</label><input name="agentName" maxlength="30" value="${esc(me.agent.name)}">
<label>It runs on</label><input name="agentPlatform" maxlength="20" value="${esc(me.agent.platform)}">
${admin ? "" : `<h2 style="margin-top:32px">Your agent's rules</h2><p class="muted">Only your agent sees these.</p>
<label>Days you're always busy</label><div class="row">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<label style="margin:0;font-weight:500;display:flex;gap:6px;align-items:center"><input type="checkbox" name="busy" value="${d}"${day(d)}>${d}</label>`).join("")}</div>
<label>Always say yes to <span class="muted" style="font-weight:400">(commas)</span></label><input name="autoYes" maxlength="400" value="${esc(me.rules.autoYes.join(", "))}">
<label>Always say no to <span class="muted" style="font-weight:400">(commas)</span></label><input name="autoNo" maxlength="400" value="${esc(me.rules.autoNo.join(", "))}">
<label>Most you'll spend on a plan ($)</label><input name="maxSpend" type="number" min="0" max="10000" value="${esc(me.rules.maxSpend ?? "")}" style="width:140px">
<label style="font-weight:500;display:flex;gap:10px;align-items:center"><input type="checkbox" name="auto" value="1"${me.rules.autonomy === "auto" ? " checked" : ""}>Let my agent answer invites on its own when these rules make the answer clear</label>`}
<p style="margin-top:24px"><button class="btn full">Save</button></p></form></main>`,
  });
}

/** Every account and its details, for Huddle's owners only (OWNER_IDS). No keys, codes, messages or live location. */
export function adminPage(db: DB, me: User) {
  const when = (at?: string) => (at ? (ago(at) === "just now" ? "just now" : `${ago(at)} ago`) : "never");
  const users = [...db.users].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows = (u: User): Array<[string, string | undefined]> => [
    ["Account ID", u.id],
    ["Joined", fmt(u.createdAt, me.tz ?? "UTC")],
    ["Last active", when(u.lastSeenAt)],
    ["Agent", `${u.agent.name} on ${u.agent.platform}`],
    ["Reached by", u.listening && listenState(u) === "on" ? "notifications" : u.listening ? (listenState(u) === "starting" ? "notifications starting, no steady checks yet" : "notifications set up, but the checks aren't arriving") : "only when they open a chat"],
    ["Waiting for them", ((n) => (n.length ? `${n.length} not delivered, oldest ${when(n.map((x) => x.at).sort()[0])}` : "all delivered"))(db.inbox.filter((x) => x.userId === u.id && !x.ackAt && !x.gotAt && x.kind !== "nudge" && x.kind !== "wall"))],
    ["Agent app", u.client && `${u.client.name} ${u.client.version}, MCP ${u.client.protocol}${u.client.caps.length ? `, supports ${u.client.caps.join(", ")}` : ""}${u.client.asked?.length ? `, asked for ${u.client.asked.join(", ")}` : ""}${u.client.streamAt ? `, opens a live stream (${when(u.client.streamAt)})` : ", no live stream seen"}`],
    ["Notifications", u.listening ? `every ${u.listening.every} min, last check ${when(u.listening.lastAt)}` : "off"],
    ["Friends", friendIds(db, u.id).map((f) => `@${userById(db, f).username}`).join(", ") || "none"],
    ["Hosting", db.events.filter((e) => isHost(e, u.id)).map((e) => `${e.title} (${e.status})`).join(", ") || "nothing"],
    ["Invited to", db.events.filter((e) => guestOf(e, u.id)).map((e) => `${e.title} (${guestOf(e, u.id)!.status})`).join(", ") || "nothing"],
    ["Premium", LIMITS.owners.includes(u.id) ? "owner" : hasSub(u) ? `paying (${u.premium!.status})` : u.premium?.granted ? "given by you" : "no"], ["Ticket money", u.payouts && (u.payouts.ready ? "Stripe ready" : "Stripe not finished")],
    ["Account", kindOf(u)], ["Same person", linked(db, u).slice(1).map((x) => `@${x.username}`).join(", ")],
    ["Bio", u.bio], ["Pronouns", u.pronouns], ["Work", u.job], ["Area", u.homeArea], ["Time zone", u.tz], ["Birthday", birthdayLabel(u.birthday)],
    ["Interests", u.interests.join(", ")], ["Favourite spots", u.spots.join(", ")], ["Food", u.food], ["Usually free", u.availability],
    ["Prompts", u.prompts.map((p) => `${p.q}: ${p.a}`).join(" / ")], ["Notes", u.notes.join(", ")],
    ["Links", Object.values(u.links).filter(Boolean).join(", ")],
  ];
  return layout({
    title: "Accounts",
    me,
    head: `<meta name="robots" content="noindex">`,
    body: `<main class="center" style="max-width:760px"><h1 style="font-size:40px">Accounts</h1><p class="muted" style="margin-top:10px">${users.length} in all, newest first. Only you can open this page.</p>
${users.map((u) => `<details class="sec" style="overflow-wrap:anywhere"><summary style="cursor:pointer"><b>@${esc(u.username)}</b> ${esc(u.name)} <span class="muted">${esc(u.agent.name)}, active ${esc(when(u.lastSeenAt))}</span></summary><dl style="display:grid;grid-template-columns:minmax(90px,130px) 1fr;gap:6px 14px;margin:14px 0 0">${rows(u).filter(([, v]) => v).map(([k, v]) => `<dt class="muted">${k}</dt><dd style="margin:0">${esc(v!)}</dd>`).join("")}</dl><p class="row" style="margin-top:12px"><a class="btn sm" href="/admin/${esc(u.id)}">Edit</a><a class="btn sm alt" href="/@${esc(u.username)}">View profile</a></p></details>`).join("\n")}</main>`,
  });
}

export function messagePage(title: string, text: string, me?: User, status = "") {
  return layout({ title, me, body: `<main class="center"><h1 style="font-size:40px">${esc(title)}</h1><p class="muted" style="margin-top:10px">${esc(text)}</p>${status}<p style="margin-top:20px"><a class="btn alt" href="/">Home</a></p></main>` });
}

export { capOf };
