const ASSET_PATH = /^\/solo-media\/[a-f0-9-]{36}$/i;
const KINDS = ['scenario', 'destiny', 'fork', 'dream', 'wormhole', 'jootsy'];
const escapeText = value => String(value).replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
const scriptData = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function base64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384) binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  return btoa(binary);
}

// Pure, read-only packaging. The caller supplies authenticated reads, never writes.
export async function createStoryExport(state, {readAsset, readViewer, onProgress = () => {}, now = new Date()} = {}) {
  if (state.edit_session) throw Error('Finish your writing session and Commit to the board before downloading. Your draft stays saved.');
  const committed = state.cards.filter(card => !card.deleted && !card.draft);
  const cardIDs = new Set(committed.map(card => card.id));
  const paths = state.paths.filter(path => !path.deleted && !path.draft && cardIDs.has(path.from_card_id) && cardIDs.has(path.to_card_id));
  const byPath = new Map(paths.map(path => [path.id, path]));
  const assets = {}, requested = new Map();
  const file = url => {
    if (!url) return null;
    if (!ASSET_PATH.test(url)) throw Error('A saved attachment could not be included. Your project has not been changed.');
    if (!requested.has(url)) requested.set(url, `file-${requested.size + 1}`);
    return requested.get(url);
  };
  const cards = committed.map(card => {
    const incoming = byPath.get(card.parent_path_id);
    const model = card.model_mode === 'none' ? null : card.model_mode === 'card' ? card.model_url : state.world.default_model_url;
    const external = card.media_kind === 'embed' && card.media_url ? new URL(card.media_url) : null;
    if (external && external.protocol !== 'https:') throw Error('Use an HTTPS media link before downloading.');
    const kind = card.type === 'scenario' ? 'scenario' : incoming?.kind || 'destiny';
    return {id: card.id, kind: KINDS.includes(kind) ? kind : 'destiny', title: card.type === 'scenario' ? card.scenario_title : incoming?.label || 'Card',
      body: card.body, image: card.media_kind === 'image' ? file(card.media_url) : null,
      sound: file(card.audio_url), video: file(card.video_url), model: file(model), external: external?.href || null};
  });
  const starts = cards.filter(card => card.kind === 'scenario').map(card => card.id);
  if (!starts.length) throw Error('Add a starting scenario before downloading your story.');
  let complete = 0;
  for (const [url, id] of requested) {
    onProgress({complete, total: requested.size});
    const asset = await readAsset(url);
    const bytes = new Uint8Array(asset.bytes);
    if (!bytes.length) throw Error('An attachment was empty. Please try downloading again. Your project has not been changed.');
    assets[id] = {type: asset.type, base64: base64(bytes)};
    onProgress({complete: ++complete, total: requested.size});
  }
  const hasModels = cards.some(card => card.model);
  const viewer = hasModels ? await readViewer() : '';
  const data = {format: 'jootsy-solo-story', version: 1, title: state.project.title, exportedAt: now.toISOString(),
    starts, cards, paths: paths.map(path => ({from: path.from_card_id, to: path.to_card_id, label: path.label, kind: path.kind})), assets};
  const title = escapeText(data.title);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${title} · Jootsy Solo</title>
<style>${readerStyle}</style></head><body>
<header><strong>JOOTSY! Solo</strong><span>${title}</span><nav aria-label="Story views"><button id="play" type="button" aria-pressed="true">Play</button><button id="cards" type="button" aria-pressed="false">Cards</button></nav></header>
<div class="toolbar"><label>Beginning <select id="beginning"></select></label><button id="back" type="button">Back</button><button id="restart" type="button">Restart</button></div>
<main id="story"></main><footer>Saved story · ${cards.length} cards · ${escapeText(now.toISOString().slice(0, 10))}<span id="external-note" hidden>Uploaded files are included. External links and some compressed 3D models need internet access.</span></footer>
<script id="story-data" type="application/json">${scriptData(data)}</script>
${hasModels ? `<script type="module">${viewer.replace(/<\/script/gi, '<\\/script')}</script>` : ''}
<script>(${storyReader.toString()})();</script></body></html>`;
  const filename = `${data.title.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/g, '').slice(0, 100) || 'Jootsy-Solo'}-${now.toISOString().slice(0, 10)}.html`;
  return {html, filename, cards: cards.length, attachments: requested.size, title: data.title, exportedAt: data.exportedAt};
}

// Standard ZIP (stored entries), with no dependency on a server or zip service.
export function createStoryZip(story) {
  const encoder = new TextEncoder();
  const readme = `JOOTSY SOLO — ${story.title}\nExported ${story.exportedAt}\n\nUpload this ZIP file to D2L.\n\nTo play the submitted story:\n1. Download and unzip this file.\n2. Open ${story.filename} in Chrome or Safari.\n3. Choose options to explore the story, or use Cards to inspect the whole system.\n\nNo Jootsy account or login is needed to play this copy.\nUploaded images, sound, video and GLB objects are included in the HTML file.\nExternal media links and some compressed 3D models need internet access.\n\nThis copy contains ${story.cards} committed cards and ${story.attachments} uploaded files.\nThe editable project remains in the author's Jootsy Solo account.\n`;
  const entries = [[story.filename, story.html], ['READ-ME.txt', readme]];
  const parts = [], directory = [];
  let offset = 0, directoryLength = 0;
  const stamp = new Date(story.exportedAt), year = Math.max(1980, Math.min(2107, stamp.getUTCFullYear()));
  const date = ((year - 1980) << 9) | ((stamp.getUTCMonth() + 1) << 5) | stamp.getUTCDate();
  const time = (stamp.getUTCHours() << 11) | (stamp.getUTCMinutes() << 5) | Math.floor(stamp.getUTCSeconds() / 2);
  for (const [name, value] of entries) {
    const filename = encoder.encode(name), bytes = encoder.encode(value), checksum = crc32(bytes);
    if (bytes.length + offset > 0xffffffff) throw Error('This story is too large for a ZIP download. The saved project has not been changed.');
    const local = new Uint8Array(30 + filename.length), l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);l.setUint16(4, 20, true);l.setUint16(6, 0x800, true);
    l.setUint16(10, time, true);l.setUint16(12, date, true);l.setUint32(14, checksum, true);
    l.setUint32(18, bytes.length, true);l.setUint32(22, bytes.length, true);l.setUint16(26, filename.length, true);local.set(filename, 30);
    const central = new Uint8Array(46 + filename.length), c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);c.setUint16(4, 20, true);c.setUint16(6, 20, true);c.setUint16(8, 0x800, true);
    c.setUint16(12, time, true);c.setUint16(14, date, true);c.setUint32(16, checksum, true);
    c.setUint32(20, bytes.length, true);c.setUint32(24, bytes.length, true);c.setUint16(28, filename.length, true);c.setUint32(42, offset, true);central.set(filename, 46);
    parts.push(local, bytes);directory.push(central);offset += local.length + bytes.length;directoryLength += central.length;
  }
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);e.setUint16(8, entries.length, true);e.setUint16(10, entries.length, true);
  e.setUint32(12, directoryLength, true);e.setUint32(16, offset, true);
  return {blob: new Blob([...parts, ...directory, end], {type: 'application/zip'}), filename: story.filename.replace(/\.html$/, '.zip')};
}

const crcTable = Uint32Array.from({length: 256}, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const readerStyle = `*{box-sizing:border-box}body{margin:0;background:#0e101a;color:#f5f3ef;font:16px/1.5 system-ui,sans-serif}header{display:flex;gap:1rem;align-items:center;flex-wrap:wrap;padding:1rem 1.4rem;border-bottom:1px solid #777}header>span{flex:1}nav,.toolbar{display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}.toolbar{padding:1rem;justify-content:center}button,select{font:inherit;color:inherit;background:#242736;border:1px solid #666979;border-radius:8px;padding:.5rem .85rem;cursor:pointer}button:hover,button[aria-pressed=true]{background:#404559}button:focus-visible,select:focus-visible,a:focus-visible{outline:3px solid #ffd84e;outline-offset:3px}button:disabled{opacity:.4;cursor:default}select{max-width:65vw}main{min-height:65vh;display:grid;justify-items:center;gap:1.2rem;padding:1rem 1rem 3rem}article{--suit:#b49bfa;background:#f7f3e9;color:#1c2030;border:4px solid var(--suit);border-radius:19px;width:min(420px,100%);min-height:550px;aspect-ratio:5/7;padding:1.3rem;display:flex;flex-direction:column;gap:.85rem;box-shadow:0 20px 70px #0005}article h1,article h2,article p{margin:0;overflow-wrap:anywhere}article p{white-space:pre-wrap}article h1{font-size:1.65rem}article .body{flex:1}article .kind{font-size:.8rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase}article img,article video{width:100%;max-height:240px;object-fit:contain;border-radius:8px}article audio{width:100%}article model-viewer{display:block;width:100%;height:240px;background:#e5e4e1;border-radius:8px}article a{color:#31446e}article button{color:#1c2030;background:white;border-color:var(--suit);text-align:left}article button:hover{background:#ece7f2}.choices{display:grid;gap:.6rem;margin-top:auto}.model-help{font-size:.8rem;color:#4a5062}.card-grid{width:100%;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:1.2rem;justify-items:center}.card-grid article{width:min(330px,100%);min-height:0;aspect-ratio:5/7}.card-grid .body{overflow:hidden;max-height:12em}footer{padding:1rem;text-align:center;color:#aeb4c8;font-size:.8rem}footer span{display:block}footer span[hidden]{display:none}a{overflow-wrap:anywhere}@media(max-width:500px){article{min-height:0;padding:1rem}header{padding:.8rem}}@media(prefers-reduced-motion:no-preference){main>article{animation:arrive .25s ease-out}@keyframes arrive{from{transform:translateY(12px)}to{transform:translateY(0)}}}`;

function storyReader() {
  'use strict';
  const data = JSON.parse(document.getElementById('story-data').textContent);
  const cards = new Map(data.cards.map(card => [card.id, card])), files = new Map();
  const main = document.getElementById('story'), beginning = document.getElementById('beginning');
  const back = document.getElementById('back'), play = document.getElementById('play'), overview = document.getElementById('cards');
  const colours = {scenario: '#b6d9bb', destiny: '#ad75ff', fork: '#4a94ff', dream: '#ffda55', wormhole: '#777888', jootsy: '#f978d1'};
  let current = data.starts[0], history = [], view = 'play';
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const source = id => {
    if (!id) return null;
    if (!files.has(id)) {
      const asset = data.assets[id], bytes = Uint8Array.from(atob(asset.base64), character => character.charCodeAt(0));
      files.set(id, URL.createObjectURL(new Blob([bytes], {type: asset.type})));
    }
    return files.get(id);
  };
  const navigate = id => {if (cards.has(id)) {history.push(current);current = id;view = 'play';render();}};
  for (const id of data.starts) {const option = element('option', cards.get(id).title);option.value = id;beginning.append(option);}
  if (data.cards.some(card => card.external || card.model)) document.getElementById('external-note').hidden = false;
  function cardFace(card, preview = false) {
    const article = element('article');article.style.setProperty('--suit', colours[card.kind]);
    article.append(element('div', card.kind === 'jootsy' ? 'Jootsy!' : card.kind, 'kind'));
    const heading = element(preview ? 'h2' : 'h1', card.title);heading.tabIndex = -1;article.append(heading);
    if (!preview) {
      if (card.image) {const image = element('img');image.src = source(card.image);image.alt = 'Image on this card';article.append(image);}
      if (card.video) {const video = element('video');video.src = source(card.video);video.controls = true;video.muted = true;video.loop = true;video.playsInline = true;article.append(video);}
      if (card.model) {const model = element('model-viewer');model.setAttribute('src', source(card.model));model.setAttribute('camera-controls', '');model.setAttribute('alt', '3D object on this card');model.setAttribute('touch-action', 'pan-y');article.append(model, element('p', 'Drag the object to turn it. Scroll or pinch to zoom.', 'model-help'));}
      if (card.sound) {const sound = element('audio');sound.src = source(card.sound);sound.controls = true;article.append(sound);}
      if (card.external) {const link = element('a', 'Open external media ↗');link.href = card.external;link.target = '_blank';link.rel = 'noopener noreferrer';article.append(link);}
    }
    article.append(element('p', preview ? card.body.slice(0, 250) + (card.body.length > 250 ? '…' : '') : card.body, 'body'));
    const choices = element('div', undefined, 'choices');
    if (preview) {const open = element('button', 'Play from here');open.type = 'button';open.onclick = () => navigate(card.id);choices.append(open);}
    else {
      const offered = data.paths.filter(path => path.from === card.id && cards.has(path.to));
      for (const path of offered) {const button = element('button', path.label || cards.get(path.to).title);button.type = 'button';button.onclick = () => navigate(path.to);choices.append(button);}
      if (!offered.length) choices.append(element('p', 'End of this path.'));
    }
    article.append(choices);return article;
  }
  function render() {
    main.querySelectorAll('audio,video').forEach(media => media.pause());
    main.replaceChildren();back.disabled = !history.length || view !== 'play';
    play.setAttribute('aria-pressed', String(view === 'play'));overview.setAttribute('aria-pressed', String(view === 'cards'));
    if (view === 'cards') {const grid = element('section', undefined, 'card-grid');grid.setAttribute('aria-label', 'All story cards');for (const card of data.cards) grid.append(cardFace(card, true));main.append(grid);}
    else {main.append(cardFace(cards.get(current)));main.querySelector('h1').focus({preventScroll: true});}
  }
  back.onclick = () => {if (history.length) {current = history.pop();render();}};
  document.getElementById('restart').onclick = () => {current = beginning.value;history = [];view = 'play';render();};
  beginning.onchange = () => {current = beginning.value;history = [];view = 'play';render();};
  play.onclick = () => {view = 'play';render();};overview.onclick = () => {view = 'cards';render();};
  render();
}
