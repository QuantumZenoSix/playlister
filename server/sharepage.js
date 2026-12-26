/**
 * A playlist as a web page of its own, for sharing with people who don't have Playlister: one HTML
 * file (its style and script inside) that lists the tracks with links to where they are online,
 * and plays them right there, from YouTube, SoundCloud or Spotify (their own embedded players; the
 * next track follows on by itself). A track that's only a file on your computer says so.
 *
 * sharing.js decides what goes in (only links that work, covers it can show) and where it goes.
 * Works without its script too: then it's the list, and the links.
 */
import { icons } from '../src/lib/icons.js';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** JSON inside a <script>: nothing in it can end the script. */
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Icons are defined once in the page (a sprite) and used from there: a big playlist repeats them thousands of times. */
const symbol = (name) => icons[name].replace('<svg ', `<symbol id="i-${name}" `).replace(' aria-hidden="true"', '').replace('</svg>', '</symbol>');
const use = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const SPRITE = ['spotify', 'youtube', 'soundcloud', 'bandcamp', 'play', 'note', 'drive', 'alert'];

export const SOURCES = {
  spotify: { label: 'Spotify', color: '#1ed760' },
  youtube: { label: 'YouTube', color: '#ff4e45' },
  soundcloud: { label: 'SoundCloud', color: '#ff7a1a' },
  bandcamp: { label: 'Bandcamp', color: '#4fc3dc' },
};

/** 245 → "4:05" */
export function clock(sec) {
  const s = Math.round(Number(sec) || 0);
  if (s <= 0) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** 5520 → "1 h 32 min" */
export function length(sec) {
  const m = Math.round((Number(sec) || 0) / 60);
  if (m < 1) return '';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** What the page says about a track with nothing to open online. */
export const NOTES = {
  local: { short: 'Not online', long: 'Only on the computer it was shared from: there’s no online link for it' },
  broken: { short: 'No working link', long: 'Its links stopped working' },
  none: { short: 'No link', long: 'There’s no link for it' },
};

/**
 * @param {object} p
 * @param {string} p.name
 * @param {string} [p.description]
 * @param {{ title: string, artist: string, album: string, duration: number, cover: string | null,
 *   links: { source: string, url: string }[], play: ({ source: 'youtube' | 'spotify', id: string } | { source: 'soundcloud', url: string })[],
 *   note: '' | 'local' | 'broken' | 'none' }[]} p.tracks in order; `play`: what the page can play it from
 * @param {string[]} p.mosaic up to 4 covers for the top of the page
 * @param {string} p.updatedAt ISO time
 * @param {string | null} [p.image] an absolute address of a cover, for link previews
 * @param {string | null} [p.url] the page's own address
 * → the page
 */
export function renderSharePage({ name, description = '', tracks, mosaic = [], updatedAt, image = null, url = null }) {
  const total = tracks.reduce((s, t) => s + (Number(t.duration) || 0), 0);
  const playable = tracks.filter((t) => t.play.length).length;
  const summary = [plural(tracks.length, 'track'), length(total)].filter(Boolean).join(' · ');
  const title = name || 'Playlist';

  const art = mosaic.length >= 4 ? mosaic.slice(0, 4) : mosaic.slice(0, 1);
  const artHtml = art.length
    ? `<div class="art${art.length === 4 ? ' four' : ''}">${art.map((c) => `<img src="${esc(c)}" alt="" referrerpolicy="no-referrer">`).join('')}</div>`
    : `<div class="art none">${use('note')}</div>`;

  const rows = tracks
    .map((t, i) => {
      const sub = [t.artist, t.album].filter(Boolean).map(esc).join(' <span class="dot">·</span> ');
      const cover = t.cover
        ? `<img class="cover" src="${esc(t.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" width="40" height="40">`
        : `<span class="cover blank">${use('note')}</span>`;
      // (Opened in a tab of their own: <base target>. Their names: the title, as the icon is all they show.)
      const links = t.links.map((l) => `<a class="src ${l.source}" href="${esc(l.url)}" rel="noreferrer" title="Open on ${SOURCES[l.source].label}">${use(l.source)}</a>`).join('');
      const note = t.note && !t.links.length ? `<span class="note" title="${esc(NOTES[t.note].long)}">${use(t.note === 'local' ? 'drive' : 'alert')}<span>${NOTES[t.note].short}</span></span>` : '';
      return `<li class="row${t.play.length ? ' can' : ''}${t.links.length ? '' : ' offline'}"><span class="num"><span class="n">${i + 1}</span></span>${cover}<span class="names"><span class="title">${esc(t.title)}</span><span class="sub">${sub}</span></span><span class="len">${clock(t.duration)}</span><span class="links">${links}${note}</span></li>`;
    })
    .join('\n');

  // What the player needs that the list doesn't show: what each track plays from (its name and cover are read from the list).
  const data = { play: tracks.map((t) => t.play.map((p) => (p.source === 'soundcloud' ? { s: p.source, u: p.url } : { s: p.source, id: p.id }))) };
  const offline = tracks.filter((t) => !t.links.length).length;
  // (One width for every row's links, so the lengths line up: the most links a track has, or the note.)
  const most = Math.max(0, ...tracks.map((t) => t.links.length));
  const linksWidth = Math.max(most ? most * 36 - 6 : 0, offline ? 104 : 30);
  const ogDescription = [summary, description].filter(Boolean).join(' · ');

  return `<!doctype html>
<html lang="en" class="nojs">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="dark light">
<title>${esc(title)}</title>
<meta name="description" content="${esc(ogDescription)}">
<meta property="og:type" content="music.playlist">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(ogDescription)}">
${image ? `<meta property="og:image" content="${esc(image)}">\n` : ''}${url ? `<meta property="og:url" content="${esc(url)}">\n` : ''}<meta name="twitter:card" content="summary">
<base target="_blank">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icons.note.replace('stroke="currentColor"', 'stroke="#8b7bff"'))}">
<style>${STYLE}</style>
</head>
<body>
<svg class="sprite" aria-hidden="true">${SPRITE.map(symbol).join('')}</svg>
<header class="hero">
${artHtml}
<div class="about">
<p class="kind">Playlist</p>
<h1>${esc(title)}</h1>
${description ? `<p class="desc">${esc(description)}</p>\n` : ''}<p class="meta">${esc(summary)}${offline ? ` <span class="dot">·</span> ${plural(offline, 'track')} not online` : ''}</p>
${playable ? `<div class="actions"><button class="play-all" type="button">${icons.play}<span>Play</span></button><span class="hint">Plays here, from YouTube, SoundCloud or Spotify</span></div>\n` : ''}</div>
</header>
<main>
<ol class="tracks" style="--links:${linksWidth}px">
${rows}
</ol>
</main>
<footer>Made with Playlister <span class="dot">·</span> updated <time datetime="${esc(updatedAt)}">${esc(DAY.format(new Date(updatedAt)))}</time></footer>
<section class="dock" aria-label="Player" hidden>
<div class="screen"></div>
<div class="side">
<div class="now"><img class="cover" alt="" referrerpolicy="no-referrer" width="44" height="44"><span class="names"><span class="title"></span><span class="sub"></span></span></div>
<div class="ctl">
<button class="prev" type="button" aria-label="Previous track" title="Previous">${icons.prev}</button>
<button class="next" type="button" aria-label="Next track" title="Next">${icons.next}</button>
<button class="close" type="button" aria-label="Close the player" title="Close">${icons.x}</button>
</div>
<div class="from" role="group" aria-label="Play from"></div>
<p class="tip" aria-live="polite"></p>
</div>
</section>
<script type="application/json" id="data">${scriptJson(data)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

const STYLE = `
:root{--bg:#0a0a0c;--panel:#141418;--panel-2:#1b1b21;--hover:rgb(255 255 255/.05);--border:rgb(255 255 255/.08);--text:#ededf0;--text-2:#a1a1ab;--text-3:#858590;--accent:#8b7bff;--accent-text:#b4a9ff;--on-accent:#0a0a0c;--warn:#f5b544;--shadow:0 12px 40px rgb(0 0 0/.55)}
@media (prefers-color-scheme:light){:root{--bg:#f7f7f9;--panel:#fff;--panel-2:#eeeef2;--hover:rgb(0 0 0/.04);--border:rgb(0 0 0/.09);--text:#16161a;--text-2:#55555f;--text-3:#6b6b75;--accent:#6a57f5;--accent-text:#5a46e6;--on-accent:#fff;--warn:#a86a00;--shadow:0 12px 40px rgb(0 0 0/.18)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
body.playing{padding-bottom:var(--dock-h,240px)}
svg{width:1em;height:1em;display:block;flex:none}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
button{font:inherit;color:inherit;cursor:pointer}
.hero{display:flex;gap:28px;align-items:flex-end;max-width:1040px;margin:0 auto;padding:48px 24px 28px}
.art{width:200px;height:200px;flex:none;border-radius:10px;overflow:hidden;background:var(--panel-2);box-shadow:var(--shadow)}
.art img{width:100%;height:100%;object-fit:cover;display:block}
.art.four{display:grid;grid-template-columns:1fr 1fr}
.art.none{display:grid;place-items:center;color:var(--text-3);font-size:64px}
.about{min-width:0}
.kind{margin:0 0 6px;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--text-2)}
h1{margin:0;font-size:clamp(28px,5vw,48px);line-height:1.08;letter-spacing:-.02em;overflow-wrap:anywhere}
.desc{margin:12px 0 0;color:var(--text-2);white-space:pre-line;max-width:62ch}
.meta{margin:10px 0 0;color:var(--text-2);font-size:14px}
.dot{color:var(--text-3)}
.actions{display:flex;align-items:center;gap:14px;margin-top:20px;flex-wrap:wrap}
.play-all{display:inline-flex;align-items:center;gap:8px;border:0;border-radius:999px;background:var(--accent);color:var(--on-accent);padding:10px 22px 10px 18px;font-weight:600;font-size:15px}
.play-all svg{font-size:18px}
.play-all:hover{filter:brightness(1.08)}
.hint{color:var(--text-3);font-size:13px}
.nojs .play-all,.nojs .hint{display:none}
main{max-width:1040px;margin:0 auto;padding:0 12px 24px}
.tracks{list-style:none;margin:0;padding:0}
.row{display:grid;grid-template-columns:36px 40px minmax(0,1fr) 52px var(--links,auto);align-items:center;gap:14px;padding:7px 12px;border-radius:8px;min-height:56px}
@media (hover:hover){.row:hover{background:var(--hover)}}
.js .row.can{cursor:pointer}
.row.on{background:var(--panel-2)}
.row.on .title{color:var(--accent-text)}
.row.offline .title{color:var(--text-2)}
.num{position:relative;display:grid;place-items:center;color:var(--text-3);font-size:14px;font-variant-numeric:tabular-nums}
.go{position:absolute;inset:-6px;display:grid;place-items:center;border:0;border-radius:6px;background:none;color:var(--text);font-size:16px;opacity:0}
.js .row.can:hover .n,.js .row.can:focus-within .n{opacity:0}
.js .row.can:hover .go,.go:focus-visible{opacity:1}
.cover{width:40px;height:40px;border-radius:5px;object-fit:cover;background:var(--panel-2);display:block}
.cover.blank{display:grid;place-items:center;color:var(--text-3);font-size:18px}
.names{display:flex;flex-direction:column;min-width:0}
.title,.sub{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.title{font-weight:500}
.sub{color:var(--text-2);font-size:13.5px}
.len{color:var(--text-3);font-size:13.5px;text-align:right;font-variant-numeric:tabular-nums}
.links{display:flex;gap:6px;justify-content:flex-end;min-width:30px}
.src{display:grid;place-items:center;width:30px;height:30px;border-radius:7px;font-size:16px}
.src.spotify{color:#1ed760}.src.youtube{color:#ff4e45}.src.soundcloud{color:#ff7a1a}.src.bandcamp{color:#4fc3dc}
.src:hover{background:var(--hover)}
.note{display:inline-flex;align-items:center;gap:6px;color:var(--text-3);font-size:12.5px;white-space:nowrap;padding:0 4px;cursor:help}
.note svg{font-size:14px}
.row.cant .title::after{content:" · couldn’t play here";color:var(--warn);font-weight:400;font-size:13px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
footer{max-width:1040px;margin:0 auto;padding:12px 24px 40px;color:var(--text-3);font-size:13px}
.dock{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:min(960px,calc(100% - 24px));display:flex;gap:16px;align-items:stretch;padding:12px;border-radius:14px;background:var(--panel);border:1px solid var(--border);box-shadow:var(--shadow);z-index:10}
.dock[hidden]{display:none}
.screen{width:356px;height:200px;flex:none;border-radius:8px;overflow:hidden;background:#000}
.dock[data-kind=spotify] .screen{height:152px;background:none}
.dock[data-kind=soundcloud] .screen{height:166px;background:none}
.screen iframe,.screen>div{width:100%;height:100%;border:0;display:block}
.side{display:flex;flex-direction:column;gap:10px;min-width:0;flex:1;justify-content:center}
.now{display:flex;gap:12px;align-items:center;min-width:0}
.now .title{font-size:16px}
.now .cover[hidden]{display:none}
.ctl{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ctl>button{display:grid;place-items:center;width:38px;height:38px;border:0;border-radius:999px;background:var(--panel-2);font-size:16px}
.ctl>button:hover{filter:brightness(1.25)}
.ctl .close{margin-left:auto;background:none;color:var(--text-2)}
.from{display:flex;gap:6px;flex-wrap:wrap}
.from button{border:1px solid var(--border);background:none;border-radius:999px;padding:5px 12px 5px 10px;font-size:13px;display:inline-flex;gap:6px;align-items:center;color:var(--text-2)}
.from button svg{color:var(--c);font-size:14px}
.from button[aria-pressed=true]{border-color:var(--c);color:var(--text)}
.tip{margin:0;color:var(--text-3);font-size:12.5px}
.tip:empty{display:none}
@media (max-width:640px){
.hero{flex-direction:column;align-items:flex-start;gap:18px;padding:28px 16px 20px}
.art{width:150px;height:150px}
main{padding:0 4px 16px}
.row{grid-template-columns:28px 40px minmax(0,1fr) auto;gap:10px;padding:6px 8px}
.len{display:none}
.src{width:28px;height:28px;font-size:15px}
.links{gap:2px}
footer{padding:12px 16px 32px}
.dock{flex-direction:column;bottom:0;width:100%;border-radius:14px 14px 0 0;gap:10px;padding:10px 10px calc(10px + env(safe-area-inset-bottom))}
.screen{width:100%;height:auto;aspect-ratio:16/9;min-height:200px}
.dock[data-kind=spotify] .screen{aspect-ratio:auto;min-height:0}
.dock[data-kind=soundcloud] .screen{aspect-ratio:auto;min-height:0}
.side{flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px 10px}
.now{flex:1 1 0}
.now .cover{display:none}
.ctl{flex:none}
.ctl>button{width:36px;height:36px}
.ctl .close{margin-left:0}
.from,.tip{flex-basis:100%}
}
`;

// The player: what plays (the next track follows when YouTube, SoundCloud or Spotify says the one
// playing ended), from where (each track from the first of YouTube, SoundCloud, Spotify it has, or
// the one you pick: remembered in this browser), and what to do when one won't play here.
const SCRIPT = `(()=>{
"use strict";
const D=JSON.parse(document.getElementById("data").textContent),rows=[...document.querySelectorAll(".row")];
const T=D.play.map((p,i)=>{const r=rows[i],img=r.querySelector("img.cover");return{p,t:r.querySelector(".title").textContent,a:r.querySelector(".sub").textContent,c:img?img.currentSrc||img.src:""}});
document.documentElement.classList.replace("nojs","js");
const ORDER=["youtube","soundcloud","spotify"],LABEL={youtube:"YouTube",soundcloud:"SoundCloud",spotify:"Spotify"},COLOR={youtube:"#ff4e45",soundcloud:"#ff7a1a",spotify:"#1ed760"};
const ICON={youtube:${JSON.stringify(icons.youtube)},soundcloud:${JSON.stringify(icons.soundcloud)},spotify:${JSON.stringify(icons.spotify)}};
let prefer=ORDER.slice();
try{const p=JSON.parse(localStorage.getItem("playlister-share:from")||"null");if(Array.isArray(p))prefer=[...p.filter(s=>ORDER.includes(s)),...ORDER.filter(s=>!p.includes(s))]}catch{}
const $=s=>document.querySelector(s);
const dock=$(".dock"),screen=$(".screen"),from=$(".from"),tip=$(".tip");
let cur=-1,src="",gen=0,yt=null,sc=null,sp=null,spAt=null;
const failed=new Set();
const choices=i=>T[i].p.filter(x=>!failed.has(i+"|"+x.s)).sort((a,b)=>prefer.indexOf(a.s)-prefer.indexOf(b.s));
const time=document.querySelector("footer time");
try{time.textContent=new Date(time.dateTime).toLocaleDateString(undefined,{day:"numeric",month:"long",year:"numeric"})}catch{}

const apis={};
function load(name,url,ready){
  return apis[name]||(apis[name]=new Promise((res,rej)=>{
    ready(res);
    const s=document.createElement("script");s.src=url;s.async=true;
    s.onerror=()=>{delete apis[name];rej(new Error(LABEL[name]+"’s player didn’t load"))};
    document.head.append(s);
  }));
}
const api={
  youtube:()=>load("youtube","https://www.youtube.com/iframe_api",res=>{window.onYouTubeIframeAPIReady=()=>res(window.YT)}),
  soundcloud:()=>load("soundcloud","https://w.soundcloud.com/player/api.js",res=>{const t=setInterval(()=>{if(window.SC&&window.SC.Widget){clearInterval(t);res(window.SC)}},50)}),
  spotify:()=>load("spotify","https://open.spotify.com/embed/iframe-api/v1",res=>{window.onSpotifyIframeApiReady=a=>res(a)})
};

function clear(){
  try{yt&&yt.destroy()}catch{}try{sp&&sp.destroy()}catch{}
  yt=sc=sp=null;screen.textContent="";
}
function frame(url,allow){const f=document.createElement("iframe");f.src=url;f.allow=allow;f.setAttribute("allowfullscreen","");f.title="Player";return f}

function show(i){
  const t=T[i];
  rows.forEach((r,j)=>{r.classList.toggle("on",j===i);if(j===i)r.setAttribute("aria-current","true");else r.removeAttribute("aria-current")});
  const now=dock.querySelector(".now");
  now.querySelector(".title").textContent=t.t;now.querySelector(".sub").textContent=t.a;
  const img=now.querySelector(".cover");if(t.c){img.src=t.c;img.hidden=false}else img.hidden=true;
  from.textContent="";
  for(const p of T[i].p){
    const b=document.createElement("button");b.type="button";b.style.setProperty("--c",COLOR[p.s]);
    b.innerHTML=ICON[p.s]+"<span>"+LABEL[p.s]+"</span>";b.setAttribute("aria-pressed",String(p.s===src));
    b.disabled=failed.has(i+"|"+p.s);b.title=b.disabled?"Didn’t play here":"Play it from "+LABEL[p.s];
    b.onclick=()=>{prefer=[p.s,...prefer.filter(s=>s!==p.s)];try{localStorage.setItem("playlister-share:from",JSON.stringify(prefer))}catch{};play(i,p.s)};
    from.append(b);
  }
  dock.dataset.kind=src;dock.hidden=false;document.body.classList.add("playing");
  requestAnimationFrame(()=>document.body.style.setProperty("--dock-h",dock.offsetHeight+28+"px"));
  const r=rows[i].getBoundingClientRect();
  if(r.top<0||r.bottom>innerHeight-dock.offsetHeight-16)rows[i].scrollIntoView({block:"center",behavior:"smooth"});
}

function play(i,want,note){
  const c=choices(i);if(!c.length)return;
  const p=(want&&c.find(x=>x.s===want))||c[0];
  const g=++gen;
  if(p.s!==src)clear();
  cur=i;src=p.s;tip.textContent=note||"";
  show(i);
  ({youtube:playYouTube,soundcloud:playSoundCloud,spotify:playSpotify})[p.s](p,g).catch(e=>{if(g===gen)fail(e.message)});
}

async function playYouTube(p,g){
  const YT=await api.youtube();if(g!==gen)return;
  if(yt){yt.loadVideoById(p.id);return}
  const el=document.createElement("div");screen.append(el);
  yt=new YT.Player(el,{videoId:p.id,host:"https://www.youtube-nocookie.com",width:"100%",height:"100%",
    playerVars:{autoplay:1,playsinline:1,rel:0},
    events:{onStateChange:e=>{if(e.data===0&&src==="youtube")next()},onError:()=>{if(src==="youtube")fail("YouTube won’t play this one here")}}});
}

async function playSoundCloud(p,g){
  const SC=await api.soundcloud();if(g!==gen)return;
  const opts="&auto_play=true&hide_related=true&show_comments=false&show_reposts=false&show_teaser=false&visual=false&color=%238b7bff";
  if(sc){sc.load(p.u,{auto_play:true,hide_related:true,show_comments:false,show_reposts:false,visual:false,color:"#8b7bff"});return}
  const f=frame("https://w.soundcloud.com/player/?url="+encodeURIComponent(p.u)+opts,"autoplay; encrypted-media");
  screen.append(f);
  sc=SC.Widget(f);
  sc.bind(SC.Widget.Events.FINISH,()=>{if(src==="soundcloud")next()});
  sc.bind(SC.Widget.Events.ERROR,()=>{if(src==="soundcloud")fail("SoundCloud won’t play this one here")});
}

async function playSpotify(p,g){
  const API=await api.spotify();if(g!==gen)return;
  const uri="spotify:track:"+p.id;
  spAt={started:false,last:0};
  tip.textContent=(tip.textContent?tip.textContent+" ":"")+"Without signing in to Spotify in this browser, its player plays 30 seconds of each track.";
  if(sp){sp.loadUri(uri);sp.play();return}
  const el=document.createElement("div");screen.append(el);
  API.createController(el,{uri,width:"100%",height:152},c=>{
    if(g!==gen||src!=="spotify"){try{c.destroy()}catch{}return}
    sp=c;
    c.addListener("ready",()=>{try{c.play()}catch{}});
    c.addListener("playback_update",e=>{
      const d=e.data||{},at=spAt;if(!at||src!=="spotify")return;
      if(!d.isPaused&&d.position>0)at.started=true;
      const ended=at.started&&d.duration>0&&(d.position>=d.duration-600||(d.isPaused&&d.position===0&&at.last>=d.duration-2500));
      at.last=d.position||0;
      if(ended){at.started=false;next()}
    });
  });
}

function fail(why){
  failed.add(cur+"|"+src);
  if(choices(cur).length){play(cur,null,why+": playing it from "+LABEL[choices(cur)[0].s]+" instead.");return}
  rows[cur].classList.add("cant");show(cur);
  tip.textContent=why+".";
  const g=gen;setTimeout(()=>{if(g===gen)next()},1500);
}

function next(step=1){
  for(let j=cur+step;j>=0&&j<T.length;j+=step)if(choices(j).length)return play(j);
  if(step>0)tip.textContent="That’s the end of the playlist.";
}
function stop(){gen++;clear();cur=-1;src="";dock.hidden=true;document.body.classList.remove("playing");rows.forEach(r=>{r.classList.remove("on");r.removeAttribute("aria-current")})}

rows.forEach((r,i)=>{
  // (Its play button: only with this script, so it's made here.)
  if(T[i].p.length){const go=document.createElement("button");go.type="button";go.className="go";go.setAttribute("aria-label","Play “"+T[i].t+"”");go.innerHTML='<svg aria-hidden="true"><use href="#i-play"/></svg>';r.querySelector(".num").append(go)}
  r.addEventListener("click",e=>{if(e.target.closest("a")||!T[i].p.length)return;play(i)});
});
const all=$(".play-all");if(all)all.onclick=()=>{cur=-1;next()};
$(".prev").onclick=()=>next(-1);$(".next").onclick=()=>next(1);$(".close").onclick=stop;
})();`;
