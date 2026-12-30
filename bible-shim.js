// The story bible's page was made for claude.ai. This gives it the same few services from the phone:
// its database, picture uploads and saving a file. Edits stay apart from the text pack, so a newer pack keeps them. Anything else it asks for (such as Claude) isn't here,
// and the page already copes with that.
(() => {
  const copy = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  let data, queue = Promise.resolve();
  const loaded = Promise.all([fetch('db.json').then(r => { if (!r.ok) throw new Error('The story bible could not be read.'); return r.json(); }), Store.entries('edits')]).then(([all, edits]) => {
    for (const [where, value] of Object.entries(edits)) {
      const cut = where.lastIndexOf('/'), name = where.slice(0, cut), id = where.slice(cut + 1);
      if (value === null) delete all[name]?.[id]; else (all[name] ||= {})[id] = value;
    }
    data = all;
  });
  const listeners = {};
  const snapshot = name => ({
    docs: Object.entries(data[name] || {}).map(([id, value]) => ({ id, exists: true, data: () => copy(value) })),
    metadata: { fromCache: false, hasPendingWrites: false },
  });
  const tell = name => (listeners[name] || []).forEach(f => f(snapshot(name)));

  /** Writes one after the other. The page sees a change only once it is saved. */
  const change = (name, id, make) => {
    const step = queue.then(async () => {
      await loaded;
      const value = make(data[name]?.[id]);
      await Store.put('edits', value, `${name}/${id}`);
      data[name] ||= {};
      if (value === null) delete data[name][id]; else data[name][id] = value;
      tell(name);
    });
    queue = step.catch(() => {});
    return step;
  };

  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), b => b.toString(36).padStart(2, '0')).join('');
  const doc = path => {
    const cut = path.lastIndexOf('/'), name = path.slice(0, cut), id = path.slice(cut + 1);
    return {
      id, path,
      get: async () => { await loaded; const value = data[name]?.[id]; return { id, exists: value !== undefined, data: () => copy(value), metadata: { fromCache: false } }; },
      set: value => change(name, id, () => copy(value)),
      update: value => change(name, id, old => {
        if (!old) throw Object.assign(new Error('That document is gone.'), { code: 'not_found' });
        return { ...old, ...copy(value) };
      }),
      delete: () => change(name, id, () => null),
    };
  };
  const collection = name => ({
    doc: (id = newId()) => doc(`${name}/${id}`),
    get: async () => { await loaded; return snapshot(name); },
    onSnapshot: (next, failed) => {
      (listeners[name] ||= []).push(next);
      loaded.then(() => listeners[name].includes(next) && next(snapshot(name)), error => failed?.(error));
      return () => { listeners[name] = listeners[name].filter(f => f !== next); };
    },
  });

  const services = {
    db: { doc, collection },
    assets: {
      upload: async blob => {
        const bytes = await blob.arrayBuffer();
        const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
        await Store.put('own', { type: blob.type || 'image/jpeg', data: bytes }, id);
        return { id };
      },
    },
    downloads: {
      save: async ({ filename, data: content }) => {
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([content])), download: filename });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      },
    },
  };
  window.claude = { use: async name => services[name] ?? null };

  // There is no address bar in a Home Screen app, so the page needs its own way back to the packs.
  // It stands where the page's Back button is, while that has nowhere to go: the header has no room for both.
  addEventListener('DOMContentLoaded', () => {
    const back = Object.assign(document.createElement('a'), { id: 'to-packs', href: '../', textContent: 'Packs' });
    back.setAttribute('aria-label', 'Back to the packs on this phone');
    const style = document.createElement('style');
    style.textContent = `
      #to-packs{display:none;flex:none;align-items:center;min-height:44px;min-width:44px;color:inherit;text-decoration:none}
      header:has(#goback[disabled]) #to-packs{display:inline-flex}
      #goback[disabled]{display:none}
      /* The page fills the screen, so it keeps clear of the notch, the rounded corners and the home bar itself. */
      body{box-sizing:border-box;padding:env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left)}
      #big,#looks{box-sizing:border-box;padding-top:env(safe-area-inset-top)!important;padding-bottom:env(safe-area-inset-bottom)!important}
      #big,#wiki{padding-left:env(safe-area-inset-left)!important;padding-right:env(safe-area-inset-right)!important}
      #wiki{box-sizing:border-box;padding-top:env(safe-area-inset-top)!important}
      @media(max-width:860px){
        header{z-index:7!important} /* the search results lie over an open page, not under it */
        nav{padding-left:max(6px,env(safe-area-inset-left))!important;padding-right:max(6px,env(safe-area-inset-right))!important}
        main{margin-bottom:calc(49px + max(4px,env(safe-area-inset-bottom)))!important}
        #toast{bottom:calc(132px + env(safe-area-inset-bottom))!important}
      }`;
    document.head.append(style);
    document.querySelector('header')?.prepend(back);
  });

  // ---- Painted or Anime ----
  // The button stands beside "Aa" on a wide screen and in the "Aa" window everywhere. It is there once a pack brings anime
  // pictures. A picture without an anime version stays painted. The page keeps its place when it loads again.
  const KEY = 'avalor.pictures';
  const art = () => localStorage.getItem(KEY) === 'painted' ? 'painted' : 'anime';
  // The service worker answers for the pictures, so it has to know before the page loads again.
  const use = value => new Promise(done => {
    const line = new MessageChannel();
    line.port1.onmessage = done; setTimeout(done, 2000);
    navigator.serviceWorker.controller?.postMessage({ pictures: value }, [line.port2]);
  });
  addEventListener('DOMContentLoaded', async () => {
    const { count } = await fetch('anime.json').then(r => r.json()).catch(() => ({}));
    if (!count) return;
    const style = document.createElement('style');
    style.textContent = `
      .pics{display:inline-flex;gap:0;border:1px solid currentColor;border-radius:8px;overflow:hidden;flex:none}
      .pics button{min-height:36px;padding:0 12px;margin:0;border:0!important;border-radius:0!important;background:none;color:inherit;font:inherit;cursor:pointer;opacity:.75}
      .pics button[aria-pressed=true]{background:color-mix(in srgb,currentColor 18%,transparent);opacity:1;font-weight:700}
      header .pics{font-size:14px} #looks .pics{margin:4px 0 2px} #looks .pics button{min-height:44px;padding:0 20px}
      @media(max-width:1100px){header .pics{display:none}}`;
    document.head.append(style);
    const pair = () => {
      const box = Object.assign(document.createElement('div'), { className: 'pics' });
      box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Pictures');
      for (const [value, label] of [['anime', 'Anime'], ['painted', 'Painted']]) {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
        b.setAttribute('aria-pressed', String(art() === value));
        b.onclick = async e => { e.stopPropagation(); if (art() === value) return; localStorage.setItem(KEY, value); await use(value); location.reload(); };
        box.append(b);
      }
      return box;
    };
    document.querySelector('#look')?.before(pair());
    const looks = document.querySelector('#looks');
    const fill = () => {
      if (!looks.firstChild || looks.querySelector('.picset')) return;
      const part = Object.assign(document.createElement('section'), { className: 'picset' });
      const title = Object.assign(document.createElement('h3'), { textContent: 'Pictures' });
      const note = Object.assign(document.createElement('p'), { className: 'meta', textContent: `${count} pictures have an anime version so far. The others stay painted.` });
      part.append(title, pair(), note);
      (looks.querySelector('.lh') || looks.firstChild).after(part);
    };
    if (looks) { new MutationObserver(fill).observe(looks, { childList: true }); fill(); }
  });
})();
