// v0.18.5 : l'ambiance « Machine à écrire » est retirée ; un appareil réglé dessus passe sur Doux.
import test from 'node:test';
import assert from 'node:assert/strict';

const box = new Map();
globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, String(v)) };
globalThis.document = { documentElement: { dataset: {} }, addEventListener() {} };
const { PACKS, soundPrefs, installSounds } = await import('../public/js/sound.js');

const start = (saved) => { box.set('abm-sound', JSON.stringify(saved)); installSounds(); return JSON.parse(box.get('abm-sound')); };

test('deux ambiances : doux et rétro', () => assert.deepEqual(PACKS, ['doux', 'retro']));

test('« machine » devient « doux » au démarrage, volume et état gardés', () => {
  assert.deepEqual(start({ on: true, vol: 0.8, pack: 'machine' }), { on: true, vol: 0.8, pack: 'doux' });
  assert.equal(document.documentElement.dataset.sound, 'doux');
  assert.deepEqual(start({ on: false, vol: 0, pack: 'machine' }), { on: false, vol: 0, pack: 'doux' });
  assert.equal(document.documentElement.dataset.sound, 'off');
  assert.deepEqual(soundPrefs(), { on: false, vol: 0, pack: 'doux' });
});

test('les réglages doux et rétro ne bougent pas', () => {
  for (const p of [{ on: true, vol: 0.3, pack: 'retro' }, { on: false, vol: 1, pack: 'doux' }]) assert.deepEqual(start(p), p);
});
