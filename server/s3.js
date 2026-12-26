/**
 * Putting files in a bucket: Amazon S3, or anything that speaks its API (Cloudflare R2, Backblaze
 * B2, MinIO, Wasabi, DigitalOcean Spaces…). Only what sharing a playlist needs: put, delete, and a
 * check that the keys work and what's put can be opened by anyone. Requests are signed with AWS
 * Signature Version 4 (no SDK: node:crypto and fetch are enough).
 *
 * The settings (Settings → Sharing, kept in settings.json as shareStorage): endpoint (blank for
 * Amazon S3; else the S3 API address, e.g. https://<account>.r2.cloudflarestorage.com), region
 * (blank: worked out from the endpoint, else us-east-1), bucket, folder (where in the bucket),
 * publicUrl (where the bucket's files can be opened; blank for S3, B2, MinIO: the bucket's own
 * address), accessKeyId, secretAccessKey.
 */
import crypto from 'node:crypto';

const hex = (buf) => Buffer.from(buf).toString('hex');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
/** RFC 3986 encoding, as Signature Version 4 wants it (encodeURIComponent leaves !'()* alone). */
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const keyPath = (key) => String(key).split('/').map(enc).join('/');

/** What went wrong talking to the storage, in words: `code` is the storage's (AccessDenied…). */
export class StorageError extends Error {
  constructor(message, { code = '', status = 0 } = {}) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// ── Settings ─────────────────────────────────────────────────────────────

/** Which storage an endpoint is (for its defaults and advice). */
export function providerOf(endpoint) {
  const host = endpoint ? safeUrl(endpoint)?.hostname ?? '' : 's3.amazonaws.com';
  if (/(^|\.)amazonaws\.com$/.test(host)) return 'aws';
  if (/\.r2\.cloudflarestorage\.com$/.test(host)) return 'r2';
  if (/(^|\.)backblazeb2\.com$/.test(host)) return 'b2';
  if (/(^|\.)digitaloceanspaces\.com$/.test(host)) return 'spaces';
  if (/(^|\.)wasabisys\.com$/.test(host)) return 'wasabi';
  return 'other';
}

function safeUrl(v) {
  try {
    const u = new URL(String(v).trim());
    return /^https?:$/.test(u.protocol) ? u : null;
  } catch {
    return null;
  }
}

/** The region an endpoint's address names (s3.eu-west-1.amazonaws.com, s3.us-west-004.backblazeb2.com…). */
function regionOf(host) {
  return (
    /^s3[.-]([a-z0-9-]+)\.amazonaws\.com$/.exec(host)?.[1] ??
    /(?:^|\.)s3\.([a-z0-9-]+)\.(?:backblazeb2|wasabisys)\.com$/.exec(host)?.[1] ??
    /^([a-z0-9-]+)\.digitaloceanspaces\.com$/.exec(host)?.[1] ??
    null
  );
}

/**
 * Settings as given (a form, settings.json) → tidy ones, or a StorageError saying what's missing.
 * An endpoint that ends in the bucket's name (R2 shows its "S3 API" address so) gives the bucket.
 */
export function storageConfig(raw) {
  const s = (k) => String(raw?.[k] ?? '').trim();
  let endpoint = s('endpoint').replace(/\/+$/, '');
  let bucket = s('bucket');
  if (endpoint && !/^[a-z]+:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;
  if (endpoint) {
    const u = safeUrl(endpoint);
    if (!u) throw new StorageError('The endpoint isn’t a web address (https://…)');
    const tail = u.pathname.split('/').filter(Boolean);
    if (tail.length === 1 && (!bucket || tail[0] === bucket)) {
      bucket = tail[0];
      u.pathname = '/';
    }
    // Amazon's own address, given: the same as leaving it blank (its region is read from it).
    endpoint = u.href.replace(/\/+$/, '');
  }
  if (!bucket) throw new StorageError('Enter the bucket’s name');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,62}$/.test(bucket)) throw new StorageError(`“${bucket}” isn’t a bucket name (3 to 63 letters, digits, dots and dashes)`);
  const provider = providerOf(endpoint);
  const host = endpoint ? new URL(endpoint).hostname : '';
  const region = s('region') || regionOf(host) || (provider === 'r2' ? 'auto' : 'us-east-1');
  const folder = s('folder')
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');
  let publicUrl = s('publicUrl').replace(/\/+$/, '');
  if (publicUrl && !/^[a-z]+:\/\//i.test(publicUrl)) publicUrl = `https://${publicUrl}`;
  if (publicUrl && !safeUrl(publicUrl)) throw new StorageError('The public address isn’t a web address (https://…)');
  if (!publicUrl && provider === 'r2') {
    throw new StorageError('Cloudflare R2 serves files from an r2.dev address or your own domain (the bucket’s Settings → Public access): enter it as the public address');
  }
  const accessKeyId = s('accessKeyId');
  const secretAccessKey = s('secretAccessKey');
  if (!accessKeyId || !secretAccessKey) throw new StorageError('Enter both the access key ID and the secret access key');
  return { endpoint, region, bucket, folder, publicUrl, accessKeyId, secretAccessKey, provider };
}

/** Where a file goes in the bucket: in the folder. */
export const keyOf = (cfg, name) => (cfg.folder ? `${cfg.folder}/${name}` : name);

/** The storage API's address of a file (bucket in the host name for Amazon, else in the path). */
export function objectUrl(cfg, key) {
  if (!cfg.endpoint) {
    // (A bucket name with dots doesn't match Amazon's certificate as a host name: in the path then.)
    return cfg.bucket.includes('.')
      ? `https://s3.${cfg.region}.amazonaws.com/${enc(cfg.bucket)}/${keyPath(key)}`
      : `https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com/${keyPath(key)}`;
  }
  const u = new URL(cfg.endpoint);
  // An endpoint with the bucket in its host name (bucket.s3.…backblazeb2.com) already names it.
  if (u.hostname.startsWith(`${cfg.bucket.toLowerCase()}.`)) return `${cfg.endpoint}/${keyPath(key)}`;
  return `${cfg.endpoint}/${enc(cfg.bucket)}/${keyPath(key)}`;
}

/** Where anyone can open a file: under the public address, or the storage's own one. */
export function publicUrlOf(cfg, key) {
  if (cfg.publicUrl) return `${cfg.publicUrl}/${keyPath(key)}`;
  return objectUrl(cfg, key);
}

/** The storage, its bucket and folder: shares made elsewhere aren't updated here. */
export const placeOf = (cfg) => `${cfg.endpoint || 'aws'}|${cfg.bucket}|${cfg.folder}`;

// ── Signing ──────────────────────────────────────────────────────────────

/**
 * Signs a request (AWS Signature Version 4, service s3). `headers` are those to sign besides host,
 * x-amz-date and x-amz-content-sha256 (which this adds). → the headers to send, Authorization too.
 */
export function signRequest({ method, url, headers = {}, body = '', accessKeyId, secretAccessKey, region, date = new Date(), payloadHash = null }) {
  const u = new URL(url);
  const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const hash = payloadHash ?? sha256(body);
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])), host: u.host, 'x-amz-date': amzDate, 'x-amz-content-sha256': hash };
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map((k) => `${k}:${all[k].trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const query = [...u.searchParams]
    .map(([k, v]) => [enc(k), enc(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  // (The path is already encoded once, as S3 wants it: not again.)
  const canonical = [method, u.pathname || '/', query, canonicalHeaders, signedHeaders, hash].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), 's3'), 'aws4_request');
  const signature = hex(hmac(key, toSign));
  const out = { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
  delete out.host; // (fetch sets it, from the URL)
  return out;
}

// ── Requests ─────────────────────────────────────────────────────────────

const VERB = { PUT: 'upload', DELETE: 'delete', GET: 'read', HEAD: 'read' };

/** The storage's error answer (XML: <Code>, <Message>) in words. */
async function failure(res, cfg, method) {
  const text = await res.text().catch(() => '');
  const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? '';
  const message = /<Message>([^<]+)<\/Message>/.exec(text)?.[1] ?? '';
  const expecting = /expecting '([^']+)'/.exec(message)?.[1] ?? res.headers.get('x-amz-bucket-region');
  const words = {
    InvalidAccessKeyId: 'The storage doesn’t know that access key ID',
    SignatureDoesNotMatch: 'The secret access key doesn’t go with that access key ID',
    NoSuchBucket: `There’s no bucket called “${cfg.bucket}” there`,
    AccessDenied: `Those keys aren’t allowed to ${VERB[method] ?? 'do that'} in “${cfg.bucket}”${cfg.folder ? ` (folder ${cfg.folder})` : ''}`,
    AuthorizationHeaderMalformed: expecting ? `The bucket is in another region: ${expecting}` : 'The region isn’t the bucket’s',
    PermanentRedirect: expecting ? `The bucket is in another region: ${expecting}` : 'The bucket is in another region, or needs another endpoint',
    IllegalLocationConstraintException: 'The region isn’t the bucket’s',
    RequestTimeTooSkewed: 'This computer’s clock is off (the storage refuses requests more than 15 minutes out)',
    InvalidBucketName: `“${cfg.bucket}” isn’t a bucket name there`,
  }[code];
  const fallback = code ? `${code}${message ? `: ${message}` : ''}` : res.status === 301 || res.status === 307 ? 'The bucket is in another region, or needs another endpoint' : `the storage answered ${res.status}`;
  return new StorageError(words ?? fallback, { code, status: res.status });
}

/**
 * A storage: put(name, body, { type, cache }), remove(name), check(). `name` is a file's name in
 * the folder; put → its public address.
 */
export function createStorage(raw, { fetch = globalThis.fetch, timeout = 60_000 } = {}) {
  const cfg = raw?.provider ? raw : storageConfig(raw);

  async function send(method, key, { body = '', headers = {} } = {}) {
    const url = objectUrl(cfg, key);
    const signed = signRequest({ method, url, headers, body, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, region: cfg.region });
    let res;
    try {
      res = await fetch(url, { method, headers: signed, body: method === 'PUT' ? body : undefined, signal: AbortSignal.timeout(timeout), redirect: 'manual' });
    } catch (err) {
      const why = err?.name === 'TimeoutError' ? 'it didn’t answer' : (err?.cause?.code ?? err?.cause?.message ?? err?.message ?? 'no answer');
      throw new StorageError(`Couldn’t reach ${new URL(url).host}: ${why}`);
    }
    // (Deleting what isn't there is fine: it's gone either way.)
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw await failure(res, cfg, method);
    await res.arrayBuffer().catch(() => null);
    return res;
  }

  return {
    config: cfg,
    place: placeOf(cfg),
    /** The public address of a file in the folder. */
    url: (name) => publicUrlOf(cfg, keyOf(cfg, name)),
    async put(name, body, { type = 'application/octet-stream', cache = 'public, max-age=300' } = {}) {
      const data = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
      await send('PUT', keyOf(cfg, name), { body: data, headers: { 'content-type': type, 'cache-control': cache } });
      return publicUrlOf(cfg, keyOf(cfg, name));
    },
    async remove(name) {
      await send('DELETE', keyOf(cfg, name));
    },
    /**
     * Whether it all works: a small file is put, opened from its public address, and deleted.
     * Not putting it is an error; the rest are warnings (sharing works, but…). → { warnings: [] }
     */
    async check() {
      const name = `playlister-check-${crypto.randomBytes(6).toString('hex')}.txt`;
      const text = 'Playlister checked it can put files here. (It deletes this one right away.)\n';
      const url = await this.put(name, text, { type: 'text/plain; charset=utf-8', cache: 'no-store' });
      const warnings = [];
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20_000), cache: 'no-store' });
        const got = res.ok ? await res.text() : '';
        if (!res.ok || got !== text) {
          warnings.push(
            `Uploading works, but what’s uploaded can’t be opened at ${new URL(url).origin}${res.ok ? '' : ` (it answered ${res.status})`}: make the bucket${cfg.folder ? ` (or its ${cfg.folder} folder)` : ''} public, or enter the address it’s public at`,
          );
        }
      } catch (err) {
        warnings.push(`Uploading works, but ${new URL(url).host} didn’t answer for what’s uploaded (${err?.cause?.code ?? err?.message}): check the public address`);
      }
      try {
        await this.remove(name);
      } catch (err) {
        warnings.push(`Those keys can’t delete (${err.message}): a playlist you stop sharing would stay online. The check left ${name} in the bucket.`);
      }
      return { warnings, url };
    },
  };
}
