// Answers everything the pages ask for, from the phone itself. Nothing in here goes to the network, except for
// this app's own few files when the phone is online and a newer version is out.
importScripts('store.js');
const BASE = new URL('./', location).pathname; // the app can sit in a folder of its address
const SHELL = 'shell-10';
const CHOICES = 'choices';
const FILES = ['', 'store.js', 'importer.js', 'library.js', 'library.css', 'bible-shim.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'novel/', 'novel/style.css', 'novel/phone.css', 'novel/js/player.js'].map(f => BASE + f);
// The bible's page may use only what is on the phone, whatever it asks for.
const ONLY_HERE = "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'";
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', woff2: 'font/woff2' };

addEventListener('install', e => e.waitUntil((async () => {
  await (await caches.open(SHELL)).addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
  await skipWaiting();
})()));
addEventListener('activate', e => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== SHELL && name !== CHOICES) await caches.delete(name);
  await clients.claim();
})()));

// ---- where everything is. Read again after the packs change ----
let library;
// Painted or anime, chosen on the bible's page. Kept outside the packs, so it stays when they change.
let pictures;
const chosen = () => pictures ||= caches.open(CHOICES).then(c => c.match(BASE + 'pictures')).then(r => r ? r.text() : 'anime').catch(() => 'anime');
addEventListener('message', e => {
  if (e.data === 'packs changed') library = null;
  if (e.data?.pictures) e.waitUntil((async () => {
    pictures = Promise.resolve(e.data.pictures);
    try { await (await caches.open(CHOICES)).put(BASE + 'pictures', new Response(e.data.pictures)); } finally { e.ports[0]?.postMessage('done'); }
  })());
});
const load = () => library ||= (async () => {
  const packs = (await Store.all('packs')).sort((a, b) => a.made < b.made ? -1 : 1);
  const l = { ids: {}, keys: {}, anime: {}, small: new Set(), full: new Map(), thumb: new Map(), text: null, open: new Map(), stories: new Map(), media: new Map(), fonts: new Map() };
  const names = p => { if (p) { Object.assign(l.ids, p.ids); Object.assign(l.keys, p.keys); Object.assign(l.anime, p.anime); (p.small || []).forEach(i => l.small.add(i)); } };
  for (const pack of packs) {
    names(pack.pictures);
    if (pack.text) l.text = pack;
    for (const name in pack.files) {
      const [, where, id] = /^(pictures|small)\/([^/.]+)\.\w+$/.exec(name) || [];
      if (id) { l[where === 'small' ? 'thumb' : 'full'].set(id, [pack, name]); continue; }
      const [, story, file] = /^starter\/([^/]+)\/(?:story\.json|media\/([^/]+))$/.exec(name) || [];
      if (story) { if (file) l.media.set(`${story}/${file}`, [pack, name]); else l.stories.set(story, [pack, name]); } // the newest story counts, media add up
      if (name.startsWith('novel/fonts/')) l.fonts.set(name.slice(12), [pack, name]);
    }
  }
  // The newest text knows best what each picture is called.
  if (l.text?.files['bible/pictures.json']) names(JSON.parse(new TextDecoder().decode(await read(l, l.text, 'bible/pictures.json'))));
  return l;
})().catch(error => { library = null; throw error; });

async function read(l, pack, name) {
  if (!l.open.has(pack.file)) l.open.set(pack.file, Store.reader(pack));
  try { return await Store.bytes(await l.open.get(pack.file), pack.files[name]); }
  catch (error) { l.open.delete(pack.file); throw error; }
}
const reply = (body, name) => new Response(body, { headers: { 'Content-Type': TYPES[name.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-store', ...(name.endsWith('html') && { 'Content-Security-Policy': ONLY_HERE }) } });
const missing = request => request.destination === 'image'
  ? reply('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><rect width="320" height="220" fill="#23424f"/><text x="160" y="106" fill="#cfe3e2" font-family="sans-serif" font-size="17" text-anchor="middle">This picture\'s pack</text><text x="160" y="130" fill="#cfe3e2" font-family="sans-serif" font-size="17" text-anchor="middle">isn\'t on this phone yet</text></svg>', 'x.svg')
  : new Response('Not here', { status: 404 });

/** The anime version of a picture, when anime is chosen and a pack here has one. */
const inAnime = async (l, id) => { const other = l.anime[l.ids[id] || id]; return other && l.full.has(other) && await chosen() === 'anime' ? other : null; };

async function picture(l, id, small, request) {
  const own = /^[0-9a-f]{32}$/.test(id || '') && !l.ids[id] && await Store.get('own', id);
  if (own) return new Response(own.data, { headers: { 'Content-Type': own.type, 'X-Content-Type-Options': 'nosniff' } });
  const best = await inAnime(l, id) || l.ids[id] || id, wantSmall = small || l.small.has(id);
  const [pack, name] = (wantSmall && l.thumb.get(best)) || l.full.get(best) || l.thumb.get(best) || [];
  return pack ? reply(await read(l, pack, name), name) : missing(request);
}

/** What the page would ask Google Fonts for, from the fonts in the text pack. */
function fonts(l, url) {
  let out = '';
  for (const family of url.searchParams.getAll('family')) {
    const [name, spec = ''] = family.split(':'), where = `fonts/${name.toLowerCase().replaceAll(' ', '-')}`;
    for (const weight of spec.match(/\d00/g) || ['400'])
      for (const [part, range] of [['latin-ext', 'U+0100-02FF,U+1E00-1EFF,U+20A0-20CF'], ['latin', 'U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+2122,U+2190-2193,U+2212']])
        if (l.text.files[`${where}/${part}-${weight}.woff2`]) out += `@font-face{font-family:${JSON.stringify(name)};font-weight:${weight};font-display:swap;src:url("${BASE}bible/${where}/${part}-${weight}.woff2") format("woff2");unicode-range:${range}}\n`;
  }
  return reply(out, 'x.css');
}

// ---- the novel ----

/** A picture, clip or sound of the novel. Safari asks for films in parts, so a part is all that is read then. */
async function media(l, [pack, name], request) {
  const [offset, size, method] = pack.files[name], part = method === 0 && /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  const headers = { 'Content-Type': TYPES[name.split('.').pop()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'max-age=31536000' }; // a name never gets another content
  if (!part || (!part[1] && !part[2])) { const whole = await read(l, pack, name); return new Response(whole, { headers: { ...headers, 'Content-Length': String(whole.byteLength) } }); }
  const from = part[1] ? Number(part[1]) : Math.max(0, size - Number(part[2])), to = part[1] && part[2] ? Math.min(size, Number(part[2]) + 1) : size;
  if (from >= to) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  if (!l.open.has(pack.file)) l.open.set(pack.file, Store.reader(pack));
  try { return new Response(await (await l.open.get(pack.file)).slice(offset + from, offset + to), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${from}-${to - 1}/${size}` } }); }
  catch (error) { l.open.delete(pack.file); throw error; }
}
const story = async (l, id) => JSON.parse(new TextDecoder().decode(await read(l, ...l.stories.get(id))));

async function novel(name, request) {
  const l = await load(), [where, ...rest] = name.split('/'), file = rest.join('/');
  if (where === 'media' && l.media.has(file)) return media(l, l.media.get(file), request);
  if (where === 'fonts' && l.fonts.has(file)) return media(l, l.fonts.get(file), request);
  if (name === 'data/stories.json') return reply(JSON.stringify(await Promise.all([...l.stories.keys()].map(async id => ({ id, title: (await story(l, id)).title })))), name);
  if (name === 'data/missing.json') { // how many files the stories name that no pack here has
    let missing = 0;
    for (const id of l.stories.keys()) {
      const named = new Set(), walk = o => { if (o && typeof o === 'object') { if (typeof o.file === 'string') named.add(o.file); Object.values(o).forEach(walk); } };
      walk(await story(l, id));
      for (const f of named) if (!l.media.has(`${id}/${f}`)) missing++;
    }
    return reply(JSON.stringify({ stories: l.stories.size, missing }), name);
  }
  if (where === 'data' && l.stories.has(file.replace(/\.json$/, ''))) return reply(await read(l, ...l.stories.get(file.replace(/\.json$/, ''))), name);
  return new Response('Not here', { status: 404 });
}

async function bible(name, url, request) {
  const l = await load();
  if (!l.text) return Response.redirect(BASE, 302);
  const text = async file => new TextDecoder().decode(await read(l, l.text, file));
  if (name === '' || name === 'index.html') {
    const page = (await text('bible/index.html')).replaceAll('https://fonts.googleapis.com/css2?', `${BASE}bible/fonts.css?`)
      .replace('content="width=device-width,initial-scale=1"', 'content="width=device-width,initial-scale=1,viewport-fit=cover"')
      .replace('<script src="d3.min.js">', '<script src="../store.js"></script><script src="../bible-shim.js"></script><script src="d3.min.js">');
    return reply(page, 'x.html');
  }
  if (name === 'app.js') return reply((await text('bible/app.js')).replaceAll('href="/_blob/', `href="${BASE}_blob/`).replaceAll('https://fonts.googleapis.com/css2?', `${BASE}bible/fonts.css?`), name);
  if (name === 'fonts.css') return fonts(l, url);
  if (name === 'anime.json') return reply(JSON.stringify({ count: Object.values(l.anime).filter(id => l.full.has(id)).length }), name);
  const [, thumb, key] = /^img\/(t\/)?(.+)\.\w+$/.exec(name) || [];
  if (key && await inAnime(l, l.keys[key])) return picture(l, l.keys[key], !!thumb, request);
  const file = name.startsWith('fonts/') ? name : `bible/${name}`;
  if (l.text.files[file]) return reply(await read(l, l.text, file), name);
  return key ? picture(l, l.keys[key], !!thumb, request) : new Response('Not here', { status: 404 });
}

addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  // The page asks for "/_blob/..." from the root, wherever the app is.
  const whole = decodeURIComponent(url.pathname), path = whole.startsWith(BASE) ? whole.slice(BASE.length - 1) : whole;
  const fail = error => new Response(`This couldn't be read from the phone: ${error.message}`, { status: 500 });
  if (path === '/bible') return e.respondWith(Response.redirect(`${BASE}bible/`, 302));
  if (path.startsWith('/bible/')) return e.respondWith(bible(path.slice(7), url, e.request).catch(fail));
  if (path === '/novel' || path === '/novel/index.html') return e.respondWith(Response.redirect(`${BASE}novel/`, 302));
  if (/^\/novel\/(data|media|fonts)\//.test(path)) return e.respondWith(novel(path.slice(7), e.request).catch(fail));
  if (path.startsWith('/_blob/')) return e.respondWith(load().then(l => picture(l, path.slice(7), url.searchParams.has('small'), e.request)).catch(fail));
  e.respondWith((async () => (await caches.match(BASE + (path === '/index.html' ? '' : path.slice(1)), { cacheName: SHELL })) || fetch(e.request))());
});
