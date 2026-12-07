import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {Script, createContext} from 'node:vm';
import {createStoryExport, createStoryZip} from '../public/solo/export.js';
import {triangleGLB} from './solo-fixtures.mjs';

const asset = suffix => `/solo-media/00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const model = asset('1'), image = asset('2'), sound = asset('3'), video = asset('4');
const state = {
  project: {title: 'Test story </script><img onerror=alert(1)>', account_id: 'private-account'},
  world: {default_model_url: model}, player: {email: 'private@example.test'}, edit_session: null,
  cards: [
    {id: 'start', type: 'scenario', scenario_title: 'Door', body: 'I arrive.', model_mode: 'inherit'},
    {id: 'first', type: 'open', parent_path_id: 'p1', body: 'A saved branch.', media_kind: 'image', media_url: image, audio_url: sound, model_mode: 'none'},
    {id: 'second', type: 'open', parent_path_id: 'p2', body: 'A moving branch.', video_url: video, model_mode: 'card', model_url: model},
    {id: 'draft', type: 'open', draft: true, body: 'PRIVATE DRAFT MUST NOT EXPORT'},
    {id: 'gone', type: 'open', deleted: true, body: 'DELETED CARD MUST NOT EXPORT'}
  ],
  paths: [
    {id: 'p1', from_card_id: 'start', to_card_id: 'first', label: 'Open it', kind: 'fork'},
    {id: 'p2', from_card_id: 'start', to_card_id: 'second', label: 'Wait here', kind: 'fork'},
    {id: 'p3', from_card_id: 'first', to_card_id: 'start', label: 'Return', kind: 'wormhole'},
    {id: 'p4', from_card_id: 'second', to_card_id: 'first', label: 'Cross over', kind: 'jootsy'},
    {id: 'private', from_card_id: 'first', to_card_id: 'draft', kind: 'dream', draft: true},
    {id: 'deleted', from_card_id: 'start', to_card_id: 'gone', kind: 'destiny'}
  ]
};
const before = structuredClone(state), reads = [];
const fixtures = new Map([
  [model, {bytes: triangleGLB(), type: 'model/gltf-binary'}],
  [image, {bytes: new Uint8Array([255, 216, 255, 217]), type: 'image/jpeg'}],
  [sound, {bytes: await readFile('tests/fixtures/tone.mp3'), type: 'audio/mpeg'}],
  [video, {bytes: await readFile('tests/fixtures/clip.mp4'), type: 'video/mp4'}]
]);
const options = {now: new Date('2026-12-07T20:00:00Z'),
  readAsset: async path => {reads.push(path);return fixtures.get(path);},
  readViewer: async () => readFile('node_modules/@google/model-viewer/dist/model-viewer.min.js', 'utf8')};
const result = await createStoryExport(state, options);
assert.deepEqual(state, before, 'Export must not mutate any project state');
assert.equal(result.cards, 3);assert.equal(result.attachments, 4);assert.equal(new Set(reads).size, reads.length);
assert(!result.html.includes('PRIVATE DRAFT MUST NOT EXPORT'));assert(!result.html.includes('DELETED CARD MUST NOT EXPORT'));
assert(!result.html.includes('private-account'));assert(!result.html.includes('private@example.test'));
assert(!/[<>:/\\]/.test(result.filename));
const serialized = result.html.match(/<script id="story-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
assert(!serialized.includes('<'));const data = JSON.parse(serialized);
assert.equal(data.title, state.project.title);assert.equal(data.paths.length, 4);
assert.equal(data.cards.find(card => card.id === 'first').model, null);
assert.equal(data.cards[0].model, data.cards.find(card => card.id === 'second').model);
for (const [url, fixture] of fixtures) {
  const file = Object.values(data.assets).find(value => value.type === fixture.type);
  assert.deepEqual(Buffer.from(file.base64, 'base64'), Buffer.from(fixture.bytes), url);
}
for (const match of result.html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]);
// Execute the exported reader against a small DOM fixture, including both loops.
class Node {
  constructor(tag) {this.tagName = tag;this.children = [];this.textContent = '';this.style = {setProperty() {}};this.attributes = {};}
  append(...nodes) {this.children.push(...nodes);}
  replaceChildren(...nodes) {this.children = nodes;}
  setAttribute(name, value) {this.attributes[name] = value;}
  querySelectorAll(selector) {const names = selector.split(',');return this.children.flatMap(child => [...(names.includes(child.tagName) ? [child] : []), ...child.querySelectorAll(selector)]);}
  querySelector(selector) {return this.querySelectorAll(selector)[0];}
  focus() {}
  pause() {}
}
const nodes = new Map(['story-data', 'story', 'beginning', 'back', 'play', 'cards', 'restart', 'external-note'].map(id => [id, new Node('div')]));
nodes.get('story-data').textContent = serialized;nodes.get('beginning').value = 'start';
const urls = [], readerContext = createContext({document: {getElementById: id => nodes.get(id), createElement: tag => new Node(tag)},
  URL: {createObjectURL: blob => {urls.push(blob);return 'blob:fixture-'+urls.length;}}, Blob, atob, Uint8Array});
new Script(result.html.match(/<script>([\s\S]*?)<\/script>/)[1]).runInContext(readerContext);
const heading = () => nodes.get('story').querySelector('h1').textContent;
const choose = label => nodes.get('story').querySelectorAll('button').find(button => button.textContent === label).onclick();
assert.equal(heading(), 'Door');choose('Open it');assert.equal(heading(), 'Open it');choose('Return');assert.equal(heading(), 'Door');
choose('Wait here');choose('Cross over');assert.equal(heading(), 'Open it');
nodes.get('back').onclick();assert.equal(heading(), 'Wait here');
nodes.get('restart').onclick();assert.equal(heading(), 'Door');
nodes.get('cards').onclick();assert.equal(nodes.get('story').querySelectorAll('article').length, 3);
nodes.get('play').onclick();assert.equal(heading(), 'Door');
assert(urls.length >= 3);
await assert.rejects(createStoryExport({...state, edit_session: {id: 'unfinished'}}, options), /Commit to the board/);
await assert.rejects(createStoryExport(state, {...options, readAsset: async () => {throw Error('Missing file');}}), /Missing file/);
const unsupported = structuredClone(state);unsupported.cards[0].model_mode = 'none';unsupported.cards[1].media_url = 'https://outside.example/private';
await assert.rejects(createStoryExport(unsupported, options), /attachment could not be included/);
const external = structuredClone(state);external.cards[1].media_kind = 'embed';external.cards[1].media_url = 'javascript:alert(1)';
await assert.rejects(createStoryExport(external, options), /HTTPS/);
const archive = createStoryZip(result);
assert.equal(archive.blob.type, 'application/zip');assert(archive.filename.endsWith('.zip'));
if (process.env.SOLO_EXPORT_TEST_ARTIFACT) await writeFile(process.env.SOLO_EXPORT_TEST_ARTIFACT, Buffer.from(await archive.blob.arrayBuffer()));
console.log('PASS read-only story export: committed graph and loops; all uploaded media bytes; GLB overrides and deduplication; safe text and filenames; no private/account data; unfinished-session gate; attachment failures; playable HTML and ZIP.');

// Exercise the real client mutation queue with a transport that omits If-Match.
const source = await readFile('public/solo/app.js', 'utf8');
const apiSource = source.slice(source.indexOf('async function api('), source.indexOf('async function refresh('));
const seen = [], context = createContext({project: {id: 'fixture'}, S: {rev: 1}, mutations: Promise.resolve(),
  request: async (route, method, body, headers) => {
    assert.equal(headers['if-match'], undefined);
    assert.equal(headers['x-jootsy-revision'], String(seen.length + 1));seen.push(route);
    return {state: {rev: seen.length + 1}};
  },
  mergeState: state => {context.S.rev = state.rev;}
});
new Script(apiSource).runInContext(context);
await Promise.all([context.api('cards/start/cuts', 'POST', {kind: 'destiny'}), context.api('plays', 'POST', {body: 'My writing'})]);
assert.equal(context.S.rev, 3);assert.equal(seen.length, 2);
console.log('PASS single-window client: queued Destiny and autosave send updated application revisions without HTTP conditional headers.');
