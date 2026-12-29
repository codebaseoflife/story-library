// Copies one pack onto the phone in small pieces, checks every file in it, and only then lists it.
// A pack is a plain zip under 4 GB. See README.md for what is in it.
importScripts('store.js');
const { PIECE } = Store;
const table = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (data, c) => { for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ (c >>> 8); return c; };
const damaged = () => new Error('This file is damaged or incomplete. Copy it to the phone again.');

/** The list at the end of a zip. */
async function contents(file) {
  const start = Math.max(0, file.size - 65557), tail = new DataView(await file.slice(start).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw damaged();
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('This pack is too large. Make smaller packs.');
  if (at + size > file.size) throw damaged();
  const list = new DataView(await file.slice(at, at + size).arrayBuffer()), names = new TextDecoder(), out = [];
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== 0x02014b50) throw damaged();
    const n = list.getUint16(p + 28, true);
    out.push({
      flags: list.getUint16(p + 8, true), method: list.getUint16(p + 10, true), crc: list.getUint32(p + 16, true),
      stored: list.getUint32(p + 20, true), size: list.getUint32(p + 24, true), header: list.getUint32(p + 42, true),
      name: names.decode(new Uint8Array(list.buffer, p + 46, n)),
    });
    p += 46 + n + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
  }
  return out.filter(e => !e.name.endsWith('/'));
}

async function bring(file, index) {
  const tell = (step, done) => postMessage({ index, step, done });
  const from = { slice: (a, b) => file.slice(a, b).arrayBuffer() };
  const found = await contents(file), byName = new Map(found.map(e => [e.name, e]));
  // Where each file's bytes start. The zip only says this in front of every file.
  const locate = async e => {
    const head = new DataView(await file.slice(e.header, e.header + 30).arrayBuffer());
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw damaged();
    if (e.flags & 1 || (e.method !== 0 && e.method !== 8)) throw new Error('This pack was made in a way that this app can\'t read.');
    e.at = e.header + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    if (e.at + e.stored > file.size) throw damaged();
    return [e.at, e.stored, e.method];
  };
  const json = async name => JSON.parse(new TextDecoder().decode(await Store.bytes(from, await locate(byName.get(name)))));
  if (!byName.has('pack.json')) throw new Error('This isn\'t a picture pack for this app.');
  const about = await json('pack.json');
  if (about.format !== 1) throw new Error('This pack needs a newer version of this app.');
  if (about.restricted) throw new Error('This is the computer\'s own text pack. Use the one made for the phone.');
  const before = await Store.get('packs', about.id);
  if (before && before.made > about.made) return { title: about.title, same: 'A newer copy is already here.' };
  if (before && before.made === about.made && before.size === file.size) return { title: about.title, same: 'Already here.' };

  const room = await navigator.storage.estimate?.().catch(() => null);
  if (room?.quota && room.quota - room.usage < file.size) throw new Error('There isn\'t enough free space on this phone for this pack.');

  const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, out = await Store.writer(name);
  try {
    for (let at = 0; at < file.size; at += PIECE) {
      const piece = new Uint8Array(await from.slice(at, at + PIECE));
      if (piece.length !== Math.min(PIECE, file.size - at)) throw damaged();
      await out.write(piece, at);
      tell('copy', (at + piece.length) / file.size);
    }
    out.close();
    // Read back what was written, so a mistake in the copy is found now and not in the middle of the story.
    const files = {}, kept = await Store.reader({ file: name, inPieces: out.inPieces });
    let read = 0, told = 0;
    for (const e of found) {
      files[e.name] = await locate(e);
      if (e.method === 0) {
        let sum = 0xffffffff;
        for (let at = 0; at < e.stored; at += PIECE) sum = crc(new Uint8Array(await kept.slice(e.at + at, e.at + Math.min(at + PIECE, e.stored))), sum);
        if ((sum ^ 0xffffffff) >>> 0 !== e.crc) throw damaged();
      }
      read += e.stored;
      if (read - told > 8e6) { told = read; tell('check', read / file.size); }
    }
    const pictures = byName.has('pictures.json') ? await json('pictures.json') : null;
    if (byName.has('bible/index.html')) for (const need of ['app.js', 'data.json', 'db.json']) if (!byName.has(`bible/${need}`)) throw damaged();
    await Store.put('packs', { id: about.id, title: about.title, made: about.made, bible: about.bible, size: file.size, file: name, inPieces: out.inPieces, text: byName.has('bible/index.html'), files, pictures });
  } catch (error) {
    try { out.close(); } catch {}
    await Store.tidy().catch(() => {});
    throw error?.name === 'QuotaExceededError' ? new Error('There isn\'t enough free space for this pack.') : error;
  }
  if (before) await Store.tidy().catch(() => {});
  return { title: about.title };
}

onmessage = async ({ data: files }) => {
  await Store.tidy().catch(() => {});
  for (const [index, file] of [...files].entries()) {
    try { postMessage({ index, step: 'done', ...await bring(file, index) }); }
    catch (error) { postMessage({ index, step: 'failed', why: error instanceof SyntaxError ? damaged().message : error.message || String(error) }); }
  }
  postMessage({ step: 'end' });
};
