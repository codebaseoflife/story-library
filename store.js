// What the page, the service worker and the import worker share: a small database, and the files of the packs.
// Packs are kept whole, as files that belong to this web app. The database only says where each picture is in them.
// Where the browser can't write such files, a pack is kept in the database instead, cut into pieces.
self.Store = (() => {
  const PIECE = 4 << 20;
  let opening;
  const open = () => opening ||= new Promise((resolve, reject) => {
    const ask = indexedDB.open('story-library', 1);
    ask.onupgradeneeded = () => {
      ask.result.createObjectStore('packs', { keyPath: 'id' });
      ask.result.createObjectStore('edits');   // "collection/document" -> its value, or null when it was removed
      ask.result.createObjectStore('pieces');  // [file, number] -> 4 MB of it
      ask.result.createObjectStore('own');     // pictures added on the phone: id -> { type, data }
    };
    ask.onsuccess = () => { ask.result.onclose = () => { opening = null; }; resolve(ask.result); };
    ask.onerror = () => { opening = null; reject(ask.error); };
  });
  /** One transaction. `work` gets the object store and returns a request, or nothing. */
  const run = async (name, mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(name, mode), request = work(t.objectStore(name));
      t.oncomplete = () => resolve(request?.result);
      t.onerror = t.onabort = () => reject(t.error || new Error('The phone could not save that.'));
    });
  };
  const get = (name, key) => run(name, 'readonly', s => s.get(key));
  const all = name => run(name, 'readonly', s => s.getAll());
  const put = (name, value, key) => run(name, 'readwrite', s => { s.put(value, key); });
  const remove = (name, key) => run(name, 'readwrite', s => { s.delete(key); });
  const entries = async name => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(name), out = {};
      t.objectStore(name).openCursor().onsuccess = e => { const c = e.target.result; if (c) { out[c.key] = c.value; c.continue(); } };
      t.oncomplete = () => resolve(out); t.onerror = () => reject(t.error);
    });
  };

  const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('packs', { create: true });

  /** A place to write a new pack, one piece of PIECE bytes after the other. */
  const writer = async name => {
    let out;
    try { out = await (await (await folder()).getFileHandle(name, { create: true })).createSyncAccessHandle(); } catch { return { inPieces: true, write: (piece, at) => put('pieces', piece.buffer, [name, at / PIECE]), close() {} }; }
    return {
      inPieces: false,
      write: (piece, at) => { if (out.write(piece, { at }) !== piece.length) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); },
      close: () => { out.flush(); out.close(); },
    };
  };
  /** A stored pack, to read from any position: slice(from, to) gives an ArrayBuffer. */
  const reader = async ({ file, inPieces }) => {
    if (!inPieces) { const stored = await (await (await folder()).getFileHandle(file)).getFile(); return { slice: (from, to) => stored.slice(from, to).arrayBuffer() }; }
    return {
      slice: async (from, to) => {
        const out = new Uint8Array(to - from);
        for (let n = Math.floor(from / PIECE); n * PIECE < to; n++) {
          const piece = await get('pieces', [file, n]), start = Math.max(from, n * PIECE);
          if (!piece) throw new Error('part of a pack is missing');
          out.set(new Uint8Array(piece, start - n * PIECE, Math.min(to, (n + 1) * PIECE) - start), start - from);
        }
        return out.buffer;
      },
    };
  };
  /** The bytes of one entry, whether it was compressed or not. */
  const bytes = async (from, [offset, stored, method]) => {
    const part = await from.slice(offset, offset + stored);
    return method === 0 ? part : new Response(new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  };

  /** Removes what no pack uses: imports that stopped halfway, and replaced packs. */
  const tidy = async () => {
    const used = new Set((await all('packs')).map(p => p.file)), dir = await folder(), old = [];
    for await (const name of dir.keys()) if (!used.has(name)) old.push(name);
    for (const name of old) await dir.removeEntry(name).catch(() => {});
    const keys = await run('pieces', 'readonly', s => s.getAllKeys()), lost = keys.filter(k => !used.has(k[0]));
    if (lost.length) await run('pieces', 'readwrite', s => { lost.forEach(k => s.delete(k)); });
  };
  return { PIECE, get, all, put, remove, entries, writer, reader, bytes, tidy };
})();
