import { initStage, newScene } from './stage.js';
import { loadCatalog, loadBlenderModels, loadLdrawIndex, prepareParts, thumbnail, modelThumbnail, partDef } from './bricks.js';
import { allSets, inventoryOf, pieceCount, getProgress, saveProgress, resetProgress, saveImportedSet, deleteImportedSet, loadImportedSets } from './sets.js';
import { startSort, PILE_SIZES, pileSize, setPileSize } from './sort.js';
import { startBuild, PLATE_SIZES, resizePlate } from './build.js';
import * as imp from './importer.js';
import { initManual, toggleManual, closeManual, saveManual, deleteManual } from './manual.js';

const $ = s => document.querySelector(s);
const home = $('#home'), top = $('#top'), bottom = $('#bottom'), callout = $('#callout'), toastEl = $('#toast');
const dlg = $('#dlg'), dlgBody = $('#dlgBody');
let cleanup = null, current = null;

// ---------- small UI helpers ----------
let toastTimer;
function toast(msg) {
  toastEl.textContent = msg; toastEl.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.hidden = true, 1600);
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- home ----------
function progressOf(set) {
  const p = getProgress(set.id);
  if (!p) return 0;
  const n = pieceCount(set);
  if (p.phase === 'sort') return 0.5 * (p.sorted?.length || 0) / n;
  if (p.phase === 'done') return 1;
  if (!set.steps) return 0.5 + 0.5 * Math.min(1, (p.free?.length || 0) / n);
  return 0.5 + 0.5 * (p.step || 0) / set.steps.length;
}
function renderHome() {
  delete document.body.dataset.open;
  closeManual();
  cleanup?.(); cleanup = null; current = null;
  top.hidden = bottom.hidden = callout.hidden = true;
  home.hidden = false;
  newScene(0x1d2733);
  const list = $('#setlist');
  list.innerHTML = '';
  for (const set of allSets()) {
    const inv = inventoryOf(set);
    const big = [...inv].sort((a, b) => {
      const pa = partDef(a.p), pb = partDef(b.p);
      return pb.w * pb.d * pb.h - pa.w * pa.d * pa.h;
    })[0];
    const pr = progressOf(set), phase = getProgress(set.id)?.phase;
    const label = !getProgress(set.id) ? 'Start' : pr >= 1 ? 'View' : phase === 'sort' ? 'Sort' : 'Build';
    const card = document.createElement('div');
    card.className = 'card';
    const pic = set.steps ? modelThumbnail(set.id, set.steps.flat()) : big ? thumbnail(big.p, big.c) : '';
    card.innerHTML = `<img src="${pic}" alt="">
      <div class="meta"><div class="nm">${esc(set.name)}</div>
      <div class="bl">${esc(set.blurb || '')} · ${pieceCount(set)} pcs${set.steps ? ' · step-by-step' : ' · free build'}</div>
      <div class="bar"><i style="width:${Math.round(pr * 100)}%"></i></div></div>
      <button>${label}</button>`;
    card.querySelector('button').onclick = () => openSet(set);
    list.appendChild(card);
  }
}

// ---------- play ----------
async function openSet(set) {
  cleanup?.(); cleanup = null; delete document.body.dataset.open;
  current = set;
  // exact LDraw shapes for this set's pieces, before any appear
  const ids = inventoryOf(set).map(i => i.p);
  let shown = false;
  const slow = setTimeout(() => { shown = true; toast('Loading the pieces…'); }, 400);
  await prepareParts(ids, (n, of) => { if (shown && n % 20 === 0) toast(`Loading the pieces… ${n} of ${of}`); });
  clearTimeout(slow);
  if (current !== set) return;
  home.hidden = true; top.hidden = bottom.hidden = false;
  $('#title').textContent = set.name;
  const prog = getProgress(set.id) || { phase: 'sort', sorted: [] };
  const ui = {
    bottom, toast,
    status: s => $('#status').textContent = s,
    callout: html => { callout.hidden = !html; callout.innerHTML = html || ''; },
    save: () => saveProgress(set.id, prog),
    reopen: () => openSet(set),
    ask,
  };
  ui.save();
  if (prog.phase === 'sort') {
    cleanup = startSort({ set, prog, ui, onDone: () => {
      prog.phase = 'build'; ui.save();
      toast('All sorted! Time to build');
      setTimeout(() => openSet(set), 900);
    } });
  } else {
    cleanup = startBuild({ set, prog, ui, onExit: renderHome });
  }
  document.body.dataset.open = set.id;   // for tests: this set's screen is up
}

$('#back').onclick = renderHome;
$('#manualBtn').onclick = () => current && toggleManual(current.id);
$('#menu').onclick = () => {
  if (!current) return;
  const set = current, prog = getProgress(set.id) || {};
  dialog(`<h3>${esc(set.name)}</h3>
    ${prog.phase === 'sort' ? `<div class="pileSize"><small>Pieces on the table at once</small><div>${PILE_SIZES.map(([n, t]) => `<button value="pile${n}" class="${n === pileSize() ? 'on' : ''}">${t}<em>${n}</em></button>`).join('')}</div></div>
      <button value="skip">Skip sorting</button>` : ''}
    ${set.steps && prog.phase !== 'sort' ? `<button value="mode">${prog.freeBuild ? 'Back to step-by-step' : 'Free build with these pieces'}</button>` : ''}
    ${prog.phase !== 'sort' && (!set.steps || prog.freeBuild) ? `<div class="pileSize"><small>Baseplate size (studs)</small><div>${PLATE_SIZES.map(n => `<button value="plate${n}" class="${n === prog.plateN ? 'on' : ''}">${n}<em>× ${n}</em></button>`).join('')}</div></div>` : ''}
    ${set.imported && prog.phase !== 'sort' ? `<button value="isteps">${prog.ist?.off ? 'Show the manual’s steps' : 'Hide the manual’s steps'}</button>` : ''}
    <button value="reset">Start over (sort again)</button>
    ${set.imported ? '<button value="delete">Delete this set</button>' : ''}
    <div class="acts"><button value="">Close</button></div>`, (v) => {
    if (v?.startsWith('pile')) { setPileSize(+v.slice(4)); openSet(set); toast(`Up to ${v.slice(4)} pieces at a time`); }
    if (v?.startsWith('plate')) {
      const n = +v.slice(5), min = resizePlate(prog, n);
      if (min) toast(`Pieces reach past ${n} studs: ${min} is the smallest that fits`);
      else { saveProgress(set.id, prog); openSet(set); toast(`Baseplate ${n} × ${n}`); }
    }
    if (v === 'isteps') { prog.ist = { i: 0, got: {}, ...prog.ist, off: !prog.ist?.off }; saveProgress(set.id, prog); openSet(set); }
    if (v === 'skip') { prog.phase = 'build'; prog.sorted = []; saveProgress(set.id, prog); openSet(set); }
    if (v === 'mode') { prog.freeBuild = !prog.freeBuild; saveProgress(set.id, prog); openSet(set); }
    if (v === 'reset') ask('Reset all progress for this set?').then(ok => { if (ok) { resetProgress(set.id); openSet(set); } });
    if (v === 'delete') ask('Delete this imported set?').then(ok => { if (ok) { deleteImportedSet(set.id); deleteManual(set.id); renderHome(); } });
  });
};

// ---------- dialogs ----------
// In-page yes/no (browser confirm() is blocked inside some hosts, such as claude.ai pages).
function ask(question) {
  return new Promise(res => dialog(`<h3>${esc(question)}</h3>
    <div class="acts"><button value="">Cancel</button><button value="yes" class="primary">Yes</button></div>`, v => res(v === 'yes')));
}
function dialog(html, onClose) {
  dlgBody.innerHTML = html;
  dlgBody.querySelectorAll('button:not([value])').forEach(b => b.value = '');
  dlg.onclose = () => onClose?.(dlg.returnValue, dlgBody);
  dlg.returnValue = '';
  dlg.showModal();
}
function logDialog(title) {
  dialog(`<h3>${esc(title)}</h3><div class="log"></div><div class="extra"></div><div class="acts"><button value="">Cancel</button></div>`);
  const logEl = dlgBody.querySelector('.log');
  return {
    log: (s) => { logEl.textContent += s + '\n'; logEl.scrollTop = 1e9; },
    extra: dlgBody.querySelector('.extra'),
    acts: dlgBody.querySelector('.acts'),
  };
}
function previewInventory(inv) {
  return '<div class="grid">' + inv.slice(0, 80).map(i => `<span><img src="${thumbnail(i.p, i.c)}" alt="">×${i.qty}</span>`).join('') + '</div>'
    + (inv.length > 80 ? `<small>…and ${inv.length - 80} more kinds</small>` : '');
}
function offerSave(d, data) {
  const set = imp.makeImportedSet(data);
  d.extra.innerHTML = `<p><b>${esc(set.name)}</b>: ${set.blurb}</p>${previewInventory(set.inventory)}
    ${set.parts.some(p => p.kind === 'special') ? '<small>Pieces that are not plain bricks, plates, tiles or slopes show as simple stand-in blocks for now.</small>' : ''}`;
  d.acts.innerHTML = '<button value="">Cancel</button><button value="save" class="primary">Add set</button>';
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'save') return;
    saveImportedSet(set);
    // keep the manual, so it can be read while building
    const kept = data.pdf ? await saveManual(set.id, data.pdf) : true;
    renderHome();
    toast(kept ? 'Set added' : 'Set added (the manual could not be stored on this browser)');
  };
}
const needKey = (d) => {
  d.log('This step needs a free Rebrickable API key (rebrickable.com → Account → Settings → API).');
  d.acts.innerHTML = '<button value="">Close</button><button value="key" class="primary">Enter key</button>';
  dlg.onclose = () => { if (dlg.returnValue === 'key') keyDialog(); };
};

$('#pdfIn').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  const d = logDialog('Reading manual');
  try {
    const r = await imp.readManual(file, d.log);
    const offline = await imp.offlineAvailable();
    d.extra.innerHTML = `<label>Set number (optional, for the name)<br><input type="text" id="setNum" inputmode="numeric" value="${esc(r.setNumbers[0] || '')}"></label>
      <small>${r.elements.length
        ? `${r.elements.length} element types read from the parts list.${offline ? ' They are matched offline: no key needed.' : ''}`
        : 'No parts list text found in this PDF, so the set number is needed (online lookup with a Rebrickable key).'}</small>`;
    d.acts.innerHTML = '<button value="">Cancel</button><button value="go" class="primary">Get pieces</button>';
    dlg.onclose = async () => {
      if (dlg.returnValue !== 'go') return;
      const num = dlgBody.querySelector('#setNum').value.trim();
      const d2 = logDialog('Finding pieces');
      try {
        let data = null;
        const name = (num && (await imp.setName(num) || `Set ${num}`)) || r.title;
        if (r.elements.length && offline) {
          const s = await imp.setFromElementsOffline(r.elements, d2.log);
          if (s.missing.length && imp.getKey()) {
            d2.log(`Looking up the other ${s.missing.length} online…`);
            try {
              const more = await imp.setFromElements(s.missing, d2.log);
              s.inventory.push(...more.inventory); s.parts.push(...more.parts); s.colors.push(...more.colors);
            } catch (err) { d2.log('Online lookup failed: ' + err.message); }
          }
          data = { ...s, name, source: `manual ${file.name}` };
        } else if (!imp.getKey()) return needKey(d2);
        else if (num) {
          d2.log(`Looking up set ${num}…`);
          const s = await imp.setFromNumber(num, d2.log);
          data = { ...s, source: `manual ${file.name}` };
        } else if (r.elements.length) {
          d2.log(`Looking up ${r.elements.length} elements (about one a second)…`);
          data = { ...(await imp.setFromElements(r.elements, d2.log)), name, source: `manual ${file.name}` };
        } else { d2.log('Nothing to look up: enter the set number.'); return; }
        data.pdf = file;
        offerSave(d2, data);
      } catch (err) { d2.log('Failed: ' + err.message); }
    };
  } catch (err) { d.log('Could not read PDF: ' + err.message); }
};

$('#csvIn').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  const d = logDialog('Reading parts list');
  try {
    const inventory = imp.readCSV(await file.text());
    d.log(`${inventory.length} rows, ${inventory.reduce((a, b) => a + b.qty, 0)} pieces`);
    let parts = [];
    if (imp.getKey()) parts = await imp.nameParts(inventory, d.log);
    else d.log('No API key: parts not in the built-in catalogue show as stand-in blocks.');
    offerSave(d, { name: file.name.replace(/\.csv$/i, ''), inventory, parts, source: 'CSV' });
  } catch (err) { d.log('Failed: ' + err.message); }
};

$('#setNumBtn').onclick = () => {
  dialog(`<h3>Add by set number</h3><input type="text" id="num" placeholder="e.g. 21369" inputmode="numeric">
    <div class="acts"><button value="">Cancel</button><button value="go" class="primary">Look up</button></div>`, async (v, body) => {
    const num = body.querySelector('#num').value.trim();
    if (v !== 'go' || !num) return;
    const d = logDialog('Finding pieces');
    if (!imp.getKey()) return needKey(d);
    try { const s = await imp.setFromNumber(num, d.log); offerSave(d, { ...s, source: `set ${s.setNum}` }); }
    catch (err) { d.log('Failed: ' + err.message); }
  });
};

function keyDialog() {
  dialog(`<h3>Rebrickable API key</h3>
    <small>Free from rebrickable.com (Account → Settings → API). It stays on this phone and is only sent to rebrickable.com to look up parts.</small>
    <input type="password" id="key" value="${esc(imp.getKey())}" autocomplete="off">
    <div class="acts"><button value="">Cancel</button><button value="save" class="primary">Save</button></div>`, (v, body) => {
    if (v === 'save') { imp.setKey(body.querySelector('#key').value); toast('Key saved'); }
  });
}
$('#keyBtn').onclick = keyDialog;

// ---------- boot ----------
(async () => {
  initStage($('#view'));
  initManual({ toast });
  window.__bb = { stage: (await import('./stage.js')).stage }; // handle for automated play-testing
  await loadCatalog();
  const [n] = await Promise.all([loadBlenderModels(), loadLdrawIndex()]);
  loadImportedSets().forEach(imp.registerSetAssets);
  $('#loading').textContent = n ? `${n} Blender-made brick models loaded.` : 'Using generated bricks.';
  renderHome();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
