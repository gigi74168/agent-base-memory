import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Encode, base32Decode, hotp, totp, verifyTotp, generateSecret } from '../src/totp.js';

// Vecteurs officiels RFC 4226 (annexe D) et RFC 6238 (annexe B, SHA-1)
const RFC_SECRET = Buffer.from('12345678901234567890');

test('HOTP : vecteurs RFC 4226', () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  expected.forEach((code, i) => assert.equal(hotp(RFC_SECRET, i), code));
});

test('TOTP : vecteurs RFC 6238 (8 derniers chiffres tronqués à 6)', () => {
  const b32 = base32Encode(RFC_SECRET);
  assert.equal(totp(b32, { time: 59 * 1000 }), '287082');
  assert.equal(totp(b32, { time: 1111111109 * 1000 }), '081804');
  assert.equal(totp(b32, { time: 1234567890 * 1000 }), '005924');
  assert.equal(totp(b32, { time: 2000000000 * 1000 }), '279037');
});

test('base32 aller-retour', () => {
  const s = generateSecret();
  assert.match(s, /^[A-Z2-7]{32}$/);
  assert.deepEqual(base32Encode(base32Decode(s)), s);
});

test('verifyTotp : fenêtre ±1, refuse les codes rejoués et invalides', () => {
  const s = generateSecret();
  const now = Date.now();
  const c = verifyTotp(s, totp(s, { time: now }), { time: now });
  assert.ok(c != null);
  assert.equal(verifyTotp(s, totp(s, { time: now }), { time: now, lastCounter: c }), null, 'code rejoué');
  assert.ok(verifyTotp(s, totp(s, { time: now - 30000 }), { time: now }) != null, 'code précédent accepté');
  assert.equal(verifyTotp(s, totp(s, { time: now - 120000 }), { time: now }), null, 'code trop vieux');
  assert.equal(verifyTotp(s, 'abc123'), null);
  assert.equal(verifyTotp(s, ''), null);
});
