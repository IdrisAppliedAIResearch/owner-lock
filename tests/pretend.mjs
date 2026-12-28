// Pretends to be the owner's page and phone, for tests. The real page does the same in web/lock.js.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { allowText, b64u, certText, faceText, fresh, hashOf, passwordKey } from '../lib/proof.mjs';
const sha256 = d => createHash('sha256').update(d).digest();
export function page() { const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); const { x, y } = publicKey.export({ format: 'jwk' });
  return { key: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])), sign: message => b64u(sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' })) }; }
export function phone(rpId = 'example.ts.net', origin = 'https://desk.example.ts.net') { const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), id = fresh(20);
  return { id, publicKey: b64u(publicKey.export({ format: 'der', type: 'spki' })), scan(challenge, { flags = 5, type = 'webauthn.get', at = origin, rp = rpId, ...more } = {}) { const client = Buffer.from(JSON.stringify({ type, challenge, origin: at, crossOrigin: false, ...more })), data = Buffer.concat([sha256(rp), Buffer.from([flags, 0, 0, 0, 0])]);
    return { face: { id, data: b64u(data), client: b64u(client) }, signature: b64u(sign('sha256', Buffer.concat([data, sha256(client)]), privateKey)) }; } }; }
export function byPassword(owner, password, p = page(), at = Date.now(), challenge = fresh()) { const cert = { v: 1, by: 'password', challenge, key: p.key, at }; cert.signature = b64u(sign('sha256', Buffer.from(certText(cert)), { key: passwordKey(password, owner.password.salt, owner.password.iterations).privateKey, dsaEncoding: 'ieee-p1363' })); return { p, cert }; }
export function byFace(device, options, p = page(), at = Date.now(), challenge = fresh()) { const cert = { v: 1, by: 'face', challenge, key: p.key, at }; Object.assign(cert, device.scan(hashOf(certText(cert)), options)); return { p, cert }; }
export function allow({ p, cert }, { request, text }, at = Date.now(), device = 'desktop') { const a = { for: device, request, hash: hashOf(text), at }; return { cert, allow: a, signature: p.sign(allowText(a)) }; }
export function addFace({ p, cert }, device, name = 'iPhone', at = Date.now()) { const face = { id: device.id, publicKey: device.publicKey, name, at }; return { cert, face, signature: p.sign(faceText(face)) }; }
