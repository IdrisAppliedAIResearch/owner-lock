// Decides whether something really came from the owner. Used by the lock at the door and by the guards.
//
// Nothing on this PC is secret, because the agents on it can read files and reach every local port:
//   owners.json   public keys only: one per Face ID, and one that is made from the password
//   certificate   "this key of this page speaks for the owner", signed by Face ID or by the password key
//   allow         "yes to exactly this request of this device", signed by that key. It exists only in the page's memory.
// So a proof can be read, copied and passed on by anyone, and is still worth nothing for another request.
import { createECDH, createHash, createPrivateKey, createPublicKey, pbkdf2Sync, randomBytes, timingSafeEqual, verify } from 'node:crypto';

export const ITERATIONS = 2_000_000;            // PBKDF2-SHA-512: slow on purpose, for whoever guesses offline
const SKEW = 2 * 60_000;                        // clocks of two devices may differ by this much
export const b64u = bytes => Buffer.from(bytes).toString('base64url');
export const fresh = (size = 16) => b64u(randomBytes(size));
const sha256 = data => createHash('sha256').update(data).digest();
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const token = (value, max = 400) => text(value, max) && /^[A-Za-z0-9_-]+$/.test(value);

// What gets signed. web/lock.js writes the same lines.
export const certText = c => ['owner-lock', 'unlock', '1', c.challenge, c.key, String(c.at)].join('\n');
export const allowText = a => ['owner-lock', 'allow', '1', a.for, a.request, a.hash, String(a.at)].join('\n');
export const faceText = f => ['owner-lock', 'add-face', '1', f.id, f.publicKey, f.name, String(f.at)].join('\n');
export const hashOf = shown => b64u(sha256(Buffer.from(shown, 'utf8')));

const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;      // of the curve P-256
/** The key a password stands for. The page makes it the same way, so the password itself never travels. */
export function passwordKey(password, salt, iterations = ITERATIONS) {
  const long = pbkdf2Sync(Buffer.from(password.normalize('NFC'), 'utf8'), Buffer.from(salt, 'base64url'), iterations, 48, 'sha512');
  const d = Buffer.from((BigInt(`0x${long.toString('hex')}`) % (ORDER - 1n) + 1n).toString(16).padStart(64, '0'), 'hex');
  const pair = createECDH('prime256v1'); pair.setPrivateKey(d); const point = pair.getPublicKey();
  return { publicKey: b64u(point), privateKey: createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33)) }, format: 'jwk' }) };
}
export function passwordEntry(password, iterations = ITERATIONS) { const salt = fresh(); return { salt, iterations, publicKey: passwordKey(password, salt, iterations).publicKey }; }

function pageKey(raw) {
  const point = Buffer.from(raw, 'base64url');
  if (point.length !== 65 || point[0] !== 4) throw new Error('not a key');
  return createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33)) }, format: 'jwk' });
}
const signedBy = (key, message, signature) => verify('sha256', Buffer.from(message), { key: pageKey(key), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));

function signedByFace(cert, owners, message) {
  const face = owners.faces?.find(({ id }) => id === cert.face?.id);
  if (!face || !token(cert.face.data, 2000) || !token(cert.face.client, 4000)) return 'unknown Face ID';
  const data = Buffer.from(cert.face.data, 'base64url'), client = Buffer.from(cert.face.client, 'base64url');
  let said; try { said = JSON.parse(client.toString('utf8')); } catch { return 'unreadable'; }
  if (said.type !== 'webauthn.get' || said.crossOrigin === true) return 'not a sign-in';
  if (said.challenge !== hashOf(message)) return 'signed something else';
  if (!owners.origins?.includes(said.origin)) return 'signed on another page';
  if (data.length < 37 || !timingSafeEqual(data.subarray(0, 32), sha256(owners.rpId))) return 'signed for another name';
  if ((data[32] & 5) !== 5) return 'nobody looked';          // 1: somebody was there, 4: and it was the owner's face or code
  const key = createPublicKey({ key: Buffer.from(face.publicKey, 'base64url'), format: 'der', type: 'spki' });
  return verify('sha256', Buffer.concat([data, sha256(client)]), key, Buffer.from(cert.signature, 'base64url')) ? '' : 'wrong signature';
}

/** '' if this certificate comes from the owner, otherwise why not. */
export function certProblem(cert, owners, { now = Date.now(), maxAge = 60 * 60_000 } = {}) {
  try {
    if (!cert || cert.v !== 1 || !token(cert.challenge) || !token(cert.key) || !token(cert.signature, 2000) || !Number.isSafeInteger(cert.at)) return 'incomplete';
    if (cert.at > now + SKEW || now - cert.at > maxAge) return 'too old';
    if (cert.at < (owners.since ?? 0)) return 'signed out';        // also a page that is still open
    if (cert.by === 'face') return signedByFace(cert, owners, certText(cert));
    if (cert.by !== 'password' || !owners.password) return 'unknown way to sign in';
    pageKey(cert.key);
    return signedBy(owners.password.publicKey, certText(cert), cert.signature) ? '' : 'wrong password';
  } catch { return 'unreadable'; }
}

/** '' if the owner said yes to exactly this request of this device's guard, whose text was shown as `shown`. */
export function allowProblem(proof, { request, shown, device }, owners, { now = Date.now(), maxAge } = {}) {
  const problem = certProblem(proof?.cert, owners, { now, maxAge });
  if (problem) return problem;
  try {
    const { allow, signature } = proof;
    if (!allow || !token(signature) || !Number.isSafeInteger(allow.at)) return 'incomplete';
    // Another device may show this question as its own and pass the answer on. The page signs whose question it was.
    if (allow.for !== device) return 'meant for another device';
    if (allow.request !== request) return 'meant for another request';
    if (allow.hash !== hashOf(shown)) return 'another text was shown';
    if (Math.abs(now - allow.at) > SKEW || allow.at < proof.cert.at - SKEW) return 'too old';
    return signedBy(proof.cert.key, allowText(allow), signature) ? '' : 'wrong signature';
  } catch { return 'unreadable'; }
}

/** '' if the owner has just typed the password and wants to add this Face ID. */
export function faceProblem({ cert, face, signature } = {}, owners, { now = Date.now() } = {}) {
  const problem = certProblem(cert, owners, { now, maxAge: 10 * 60_000 });
  if (problem) return problem;
  if (cert.by !== 'password') return 'adding a Face ID needs the password';
  try {
    if (!token(face?.id, 1400) || !token(face.publicKey, 1000) || !text(face.name, 60) || /[\r\n]/.test(face.name) || !token(signature) || Math.abs(now - face.at) > SKEW) return 'incomplete';
    const key = createPublicKey({ key: Buffer.from(face.publicKey, 'base64url'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1') return 'unknown kind of key';
    return signedBy(cert.key, faceText(face), signature) ? '' : 'wrong signature';
  } catch { return 'unreadable'; }
}

/** What a guard keeps: its own questions, each good for one answer. A question that nobody proves stays unanswered. */
export class Questions {
  #open = new Map();
  /** @param device whose guard this is, as a function if it can change: a proof for any other device is refused. */
  constructor(readOwners, device) { this.readOwners = readOwners; this.device = typeof device === 'function' ? device : () => device; if (!device) throw new Error('Whose guard is it?'); }
  ask(shown) { const request = fresh(); this.#open.set(request, shown); return { request, text: shown }; }
  /** '' once, for a proof that fits. A wrong one leaves the question open, so nobody else can use it up. */
  problem(request, proof, now) {
    const shown = this.#open.get(request);
    if (shown === undefined) return 'no such question';
    const problem = allowProblem(proof, { request, shown, device: this.device() }, this.readOwners(), { now });
    if (!problem) this.#open.delete(request);
    return problem;
  }
  close(request) { this.#open.delete(request); }
}
