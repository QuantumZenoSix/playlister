/**
 * Fetching a web page whose address came from outside: a link you pasted or imported, an artist's
 * own domain for their Bandcamp page, where a page sends you on to. Only from the public internet:
 * never this computer, your home network, your tailnet, the container's host or a cloud's
 * metadata address (a "Bandcamp" link on a domain of someone's could otherwise point Playlister,
 * on your home server, at any of them). Each redirect is checked the same way, and at most
 * `maxBytes` of the page are read.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { HttpError } from './util.js';

/** The services' own domains: theirs to answer for, not looked up first. */
const KNOWN = /(^|\.)(bandcamp\.com|spotify\.com|youtube\.com|youtube-nocookie\.com|youtu\.be|soundcloud\.com|bcbits\.com)$/i;

const v4 = (ip) => ip.split('.').map(Number);
/** Whether an IP address is one only this computer or a private network can reach. */
export function privateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = v4(ip);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // (carrier-grade NAT: Tailscale's 100.64/10)
      (a === 169 && b === 254) || // (link-local: cloud metadata)
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const s = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return privateAddress(mapped[1]);
    return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s) || s.startsWith('64:ff9b:');
  }
  return true; // (not an address at all: refused)
}

async function checkHost(url) {
  if (!/^https?:$/.test(url.protocol)) throw new HttpError(400, 'Only http and https links can be read');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (KNOWN.test(host)) return;
  let addresses;
  try {
    addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
  } catch {
    throw new HttpError(502, `Couldn’t find ${host}`);
  }
  if (!addresses.length || addresses.some(privateAddress)) {
    throw new HttpError(400, `${host} isn’t on the public internet: Playlister only reads pages that are`);
  }
}

/**
 * fetch(), for a page from outside (see the top). → { status, ok, url (where it ended up), headers,
 * text() } (text: the first `maxBytes`, or an error past that)
 */
export async function publicFetch(href, { headers = {}, timeout = 15_000, maxBytes = 4_000_000, maxRedirects = 5 } = {}) {
  let url = new URL(href);
  const signal = AbortSignal.timeout(timeout);
  for (let hop = 0; ; hop++) {
    await checkHost(url);
    const res = await fetch(url.href, { headers, signal, redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= maxRedirects) throw new HttpError(502, 'Too many redirects');
      await res.body?.cancel().catch(() => {});
      url = new URL(location, url);
      continue;
    }
    return {
      status: res.status,
      ok: res.ok,
      url: url.href,
      headers: res.headers,
      async text() {
        if (!res.body) return '';
        const reader = res.body.getReader();
        const chunks = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new HttpError(502, 'That page is too big to read');
          }
          chunks.push(value);
        }
        return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
      },
    };
  }
}
