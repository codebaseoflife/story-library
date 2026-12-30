const $ = s => document.querySelector(s);
const size = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
const line = (name, note) => { const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('span'); b.textContent = name; s.textContent = note; li.append(b, s); return li; };
const changed = async () => (await navigator.serviceWorker.ready).active.postMessage('packs changed');
const problem = error => { $('#problem').textContent = error ? error.message || String(error) : ''; };

async function show() {
  const packs = (await Store.all('packs')).sort((a, b) => b.text - a.text || a.title.localeCompare(b.title, undefined, { numeric: true }));
  const text = packs.some(p => p.text);
  const novel = packs.some(p => Object.keys(p.files).some(f => /^starter\/[^/]+\/story\.json$/.test(f)));
  $('#open').hidden = !text; $('#read').hidden = !novel; $('#lacks').hidden = true; $('#empty').hidden = packs.length > 0; $('#have').hidden = !packs.length;
  if (packs.length && !text && !novel) { $('#empty').hidden = false; $('#empty').textContent = 'The pictures are here. Add the text pack to open the story bible.'; }
  $('#packs').replaceChildren(...packs.map(p => {
    const pictures = Object.keys(p.files).filter(f => f.startsWith('pictures/')).length;
    const media = Object.keys(p.files).filter(f => /^starter\/[^/]+\/media\//.test(f)).length;
    const li = document.createElement('li'), about = document.createElement('div'), drop = document.createElement('button');
    about.append(...line(p.title, [p.text && 'Text', pictures && `${pictures.toLocaleString()} pictures`, media && `${media.toLocaleString()} pictures, clips and sounds of the novel`, size(p.size)].filter(Boolean).join(', ')).childNodes);
    drop.className = 'quiet'; drop.textContent = 'Remove'; drop.setAttribute('aria-label', `Remove ${p.title}`);
    // Two taps, because a pack can take minutes to copy again.
    drop.onclick = async () => {
      if (drop.textContent === 'Remove') { drop.textContent = 'Remove now?'; setTimeout(() => { drop.textContent = 'Remove'; }, 4000); return; }
      try { await Store.remove('packs', p.id); await changed(); await Store.tidy(); await show(); } catch (e) { problem(e); }
    };
    li.append(about, drop); return li;
  }));
  if (novel) fetch('novel/data/missing.json').then(r => r.json()).then(({ missing }) => {
    $('#lacks').hidden = !missing; $('#lacks').textContent = `${missing.toLocaleString()} pictures, clips and sounds of the novel are in packs that aren’t on this phone yet.`;
  }).catch(() => {});
  const [room, kept] = await Promise.all([navigator.storage.estimate?.().catch(() => null), navigator.storage.persisted?.().catch(() => false)]);
  $('#room').textContent = `${size(packs.reduce((n, p) => n + p.size, 0))} of packs.` + (room?.quota ? ` The phone allows this app up to ${size(room.quota)}.` : '') + (kept ? ' iOS has marked these files to be kept.' : '');
  const edits = Object.keys(await Store.entries('edits')).length, own = Object.keys(await Store.entries('own')).length;
  $('#mine').hidden = !edits && !own;
  $('#count').textContent = `${edits} changed ${edits === 1 ? 'entry' : 'entries'} and ${own} added ${own === 1 ? 'picture' : 'pictures'}. They are only on this phone, and stay when you add a newer text pack.`;
}

let lock;
const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
$('#add input').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  if (!files.length) return;
  problem();
  $('#add').classList.add('busy');
  await navigator.storage.persist?.().catch(() => {});
  await awake();
  const again = () => document.visibilityState === 'visible' && awake();
  document.addEventListener('visibilitychange', again);
  const rows = files.map(f => { const li = line(f.name, 'Waiting'), bar = document.createElement('progress'); bar.value = 0; li.append(bar); return li; });
  $('#progress').replaceChildren(...rows);
  const worker = new Worker('importer.js');
  const end = async () => {
    worker.terminate(); lock?.release(); lock = null; document.removeEventListener('visibilitychange', again);
    $('#add').classList.remove('busy');
    await show().catch(problem);
  };
  worker.onerror = e => { problem(new Error(e.message || 'The import stopped. Add the packs again.')); end(); };
  worker.onmessage = async ({ data: m }) => {
    if (m.step === 'end') return end();
    const row = rows[m.index], note = row.querySelector('span'), bar = row.querySelector('progress');
    if (m.step === 'copy') { note.textContent = `Copying, ${Math.round(m.done * 100)}%. Keep this open.`; bar.value = m.done * .8; }
    if (m.step === 'check') { note.textContent = 'Checking'; bar.value = .8 + m.done * .2; }
    if (m.step === 'done') { bar.remove(); row.querySelector('b').textContent = m.title; note.textContent = m.same || 'Added'; await changed(); }
    if (m.step === 'failed') { bar.remove(); row.className = 'bad'; note.textContent = m.why; }
  };
  worker.postMessage(files);
};

$('#save').onclick = async () => {
  try {
    const pictures = {};
    for (const [id, p] of Object.entries(await Store.entries('own'))) pictures[id] = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(new Blob([p.data], { type: p.type })); });
    const file = new File([JSON.stringify({ changes: await Store.entries('edits'), pictures })], 'story bible changes.json', { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
  } catch (e) { if (e.name !== 'AbortError') problem(e); }
};

(async () => {
  if (!navigator.serviceWorker || !navigator.storage?.getDirectory) throw new Error('This needs iOS 17 or later, opened in Safari or from the Home Screen.');
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('#install').hidden = installed; $('#app').hidden = !installed;
  $('#here').onclick = () => { $('#install').hidden = true; $('#app').hidden = false; };
  const registered = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
  await navigator.serviceWorker.ready;
  registered.update().catch(() => {}); // a newer version of this app, when the phone is online
  await show();
})().catch(problem);
