/**
 * Who may use Playlister.
 *
 * - With a password (PLAYLISTER_PASSWORD in the environment, or Settings → Password, kept in
 *   settings.json as a scrypt hash), every /api request needs a signed-in session: a cookie the
 *   sign-in sets (HttpOnly, SameSite=Lax, 30 days), signed with a key kept in
 *   data/.cache/session-key. Changing (or removing) the password signs everyone out. Wrong
 *   passwords are slowed down, and after 10 in 15 minutes from one address, refused for a while.
 * - Without one, only this computer may use it: requests from any other address, or that came
 *   through a proxy (X-Forwarded-For, or a name other than localhost: see isLocal), are refused,
 *   so a container port or a reverse proxy can't put an open library on the network by accident. PLAYLISTER_OPEN=1 lets every address in
 *   (for a network you trust).
 *
 * The page itself (HTML, scripts) isn't secret; your library, files and keys are behind /api.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { HttpError, isObject, writeAtomic } from './util.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'playlister_session';
const SESSION_DAYS = 30;
const MIN_LENGTH = 8;
const TRIES = 10;
const TRIES_WINDOW = 15 * 60_000;

/**
 * Is this request from this computer (and not passed on by a proxy)? A proxy on this computer
 * (Caddy, `tailscale serve`) connects from 127.0.0.1 too: it gives itself away by the headers it
 * adds, or by the name it was asked for (anything but localhost / 127.0.0.1).
 */
export function isLocal(req) {
  const a = String(req.socket?.remoteAddress ?? '');
  const loopback = a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1' || a.startsWith('127.');
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  const localName = host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
  return loopback && localName && !req.headers['x-forwarded-for'] && !req.headers.forwarded;
}

async function hashOf(password, salt = crypto.randomBytes(16)) {
  const hash = await scrypt(String(password).normalize('NFC'), salt, 32, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString('base64'), hash: hash.toString('base64') };
}

async function matches(password, { salt, hash }) {
  const want = Buffer.from(hash, 'base64');
  const got = await scrypt(String(password ?? '').normalize('NFC'), Buffer.from(salt, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(got, want);
}

/**
 * readSettings / writeSettings: the library's settings.json; envPassword: PLAYLISTER_PASSWORD;
 * open: PLAYLISTER_OPEN=1.
 */
export function createAuth({ dataDir, readSettings, writeSettings, envPassword = '', open = false }) {
  const keyFile = path.join(dataDir, '.cache', 'session-key');
  let key = null;
  let fromEnv = null; // { salt, hash } of PLAYLISTER_PASSWORD, made on first use (a promise)
  const tries = new Map(); // address → [times of wrong passwords]

  async function sessionKey() {
    if (key) return key;
    const saved = await fsp.readFile(keyFile).catch(() => null);
    if (saved?.length === 32) return (key = saved);
    const fresh = crypto.randomBytes(32);
    try {
      await fsp.mkdir(path.dirname(keyFile), { recursive: true });
      await writeAtomic(keyFile, fresh);
    } catch (err) {
      if (err.code !== 'EACCES' && err.code !== 'EPERM' && err.code !== 'EROFS') throw err;
      throw new HttpError(503, `Playlister can’t write to its data folder (${dataDir}). Make it writable by the user Playlister runs as (in a container: create it before starting, owned by uid 1000).`);
    }
    await fsp.chmod(keyFile, 0o600).catch(() => {});
    return (key = fresh);
  }

  /** The password in force: { salt, hash, fromEnv } or null. */
  async function current() {
    if (envPassword) {
      // (Its salt comes from this install's session key: the same after a restart, so signing in
      // lasts as long as it says. A new random one each start signed every device out.)
      fromEnv ??= sessionKey().then((k) => hashOf(envPassword, crypto.createHmac('sha256', k).update('PLAYLISTER_PASSWORD salt').digest().subarray(0, 16)));
      return { ...(await fromEnv), fromEnv: true };
    }
    const p = (await readSettings()).password;
    return isObject(p) && p.salt && p.hash ? { salt: p.salt, hash: p.hash, fromEnv: false } : null;
  }

  // A session is "<expiry>.<signature>"; the signature covers the password's hash, so a new
  // password makes every older session invalid.
  const sign = async (expires, pw) => crypto.createHmac('sha256', await sessionKey()).update(`${expires}.${pw.hash}`).digest('base64url');
  async function sessionOf(req, pw) {
    const raw = cookies(req)[COOKIE];
    const [expires, sig] = String(raw ?? '').split('.');
    if (!expires || !sig || !(Number(expires) > Date.now())) return false;
    const want = Buffer.from(await sign(expires, pw));
    const got = Buffer.from(sig);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  async function startSession(req, res, pw) {
    const expires = Date.now() + SESSION_DAYS * 86_400_000;
    setCookie(req, res, `${expires}.${await sign(expires, pw)}`, SESSION_DAYS * 86_400);
  }

  /** { required, signedIn, fromEnv, open, local }: what the page needs to know. */
  async function status(req) {
    const pw = await current();
    return {
      required: Boolean(pw),
      signedIn: pw ? await sessionOf(req, pw) : true,
      fromEnv: Boolean(pw?.fromEnv),
      open,
      local: isLocal(req),
    };
  }

  /** Throws unless this request may use the API. */
  async function check(req) {
    const pw = await current();
    if (pw) {
      if (await sessionOf(req, pw)) return;
      const err = new HttpError(401, 'Sign in to Playlister');
      err.login = true;
      throw err;
    }
    if (!open && !isLocal(req)) {
      throw new HttpError(
        403,
        'Playlister only answers this computer until it has a password. Set one (Settings → Password, on this computer, or PLAYLISTER_PASSWORD), or set PLAYLISTER_OPEN=1 to let your whole network in.',
      );
    }
  }

  // Passwords are checked one at a time: guesses sent all at once each count (and wait their
  // turn), rather than each starting from the same count, and scrypt doesn't fill the thread pool.
  let checking = Promise.resolve();
  let waiting = 0; // (sign-ins in line: a flood of them is turned away rather than queued for ever)
  const oneAtATime = (fn) => {
    if (waiting >= 20) return Promise.reject(new HttpError(429, 'Too many sign-ins at once: try again in a moment'));
    waiting++;
    const run = checking.catch(() => {}).then(fn);
    checking = run;
    return run.finally(() => waiting--);
  };

  /** Signs in: { password } → status, with the session cookie set. */
  async function login(req, res, input) {
    const pw = await current();
    if (!pw) return status(req);
    const who = String(req.socket?.remoteAddress ?? '');
    const wrong = await oneAtATime(async () => {
      const recent = (tries.get(who) ?? []).filter((t) => Date.now() - t < TRIES_WINDOW);
      tries.set(who, recent);
      if (recent.length >= TRIES) {
        const wait = Math.ceil((recent[0] + TRIES_WINDOW - Date.now()) / 60_000);
        throw new HttpError(429, `Too many wrong passwords: try again in ${wait} minute${wait === 1 ? '' : 's'}`);
      }
      if (await matches(input?.password, pw)) {
        tries.delete(who);
        return 0;
      }
      recent.push(Date.now());
      return recent.length;
    });
    if (wrong) {
      await new Promise((r) => setTimeout(r, 400 + wrong * 150)); // (slows down guessing)
      throw new HttpError(401, 'That’s not the password');
    }
    await startSession(req, res, pw);
    return { required: true, signedIn: true, fromEnv: pw.fromEnv, open, local: isLocal(req) };
  }

  function logout(req, res) {
    setCookie(req, res, '', 0);
    return { signedIn: false };
  }

  /**
   * Sets, changes or removes the password kept in settings.json: { current?, password } ('' removes).
   * Changing one needs the current one. You stay signed in; every other session is signed out.
   */
  async function setPassword(req, res, input) {
    if (envPassword) throw new HttpError(409, 'The password is set by PLAYLISTER_PASSWORD on the server: change it there');
    const pw = await current();
    if (pw && !(await matches(input?.current, pw))) throw new HttpError(401, 'The current password isn’t right');
    const next = String(input?.password ?? '');
    if (!next) {
      if (!open && !isLocal(req)) throw new HttpError(403, 'Remove the password from the computer Playlister runs on (without one, other devices can’t get in)');
      await writeSettings({ password: undefined });
      setCookie(req, res, '', 0);
      return status(req);
    }
    if (next.length < MIN_LENGTH) throw new HttpError(400, `Use at least ${MIN_LENGTH} characters`);
    const saved = await hashOf(next);
    await writeSettings({ password: saved });
    await startSession(req, res, saved);
    return { required: true, signedIn: true, fromEnv: false, open, local: isLocal(req) };
  }

  return { status, check, login, logout, setPassword };
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    // (Another app's cookie on the same host may not be encoded the way this expects: skipped.)
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {}
  }
  return out;
}

function setCookie(req, res, value, maxAge) {
  const secure = req.socket?.encrypted || String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() === 'https';
  const cookie = `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, cookie) : cookie);
}
