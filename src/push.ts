// Web Push (RFC 8030) with VAPID (RFC 8292) and encrypted payloads (RFC 8291), using only node:crypto.
// Lets a driver hear about a new job, and a customer about their booking, while the app is closed.
import { createECDH, createPrivateKey, hkdfSync, randomBytes, sign, createCipheriv, type KeyObject } from "node:crypto";

export interface PushSubscriptionData {
  endpoint: string;
  p256dh: string; // browser public key, base64url
  auth: string; // browser auth secret, base64url
}

export interface PushMessage {
  title: string;
  body: string;
  tag?: string;
}

export interface VapidKeys {
  publicKey: string; // uncompressed P-256 point, base64url (what the browser needs)
  privateKey: string; // 32-byte scalar, base64url
}

/** Push services run by the browser makers. Anything else is refused, so the server cannot be pointed at other hosts. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/];

export function isPushEndpoint(url: string, allowAnyHost = false): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (allowAnyHost || PUSH_HOSTS.some((re) => re.test(u.hostname)));
  } catch {
    return false;
  }
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: ecdh.getPrivateKey().toString("base64url") };
}

function vapidKeyObject(keys: VapidKeys): KeyObject {
  const pub = Buffer.from(keys.publicKey, "base64url");
  return createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: pub.subarray(1, 33).toString("base64url"),
      y: pub.subarray(33, 65).toString("base64url"),
    },
  });
}

/** RFC 8291 aes128gcm encryption of one record for one browser. */
export function encryptPayload(sub: PushSubscriptionData, plaintext: Buffer): Buffer {
  const uaPublic = Buffer.from(sub.p256dh, "base64url");
  const authSecret = Buffer.from(sub.auth, "base64url");
  const ecdh = createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

export class WebPush {
  readonly publicKey: string;
  private key: KeyObject;
  private subject: string;
  private fetchFn: typeof fetch;
  private allowAnyHost: boolean;

  constructor(keys: VapidKeys, opts: { subject?: string; fetch?: typeof fetch; allowAnyHost?: boolean } = {}) {
    this.publicKey = keys.publicKey;
    this.key = vapidKeyObject(keys);
    this.subject = opts.subject ?? "mailto:office@transgoods.invalid";
    this.fetchFn = opts.fetch ?? fetch;
    this.allowAnyHost = opts.allowAnyHost ?? false;
  }

  accepts(endpoint: string): boolean {
    return isPushEndpoint(endpoint, this.allowAnyHost);
  }

  private vapidJwt(audience: string): string {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: this.subject })}`;
    const sig = sign("sha256", Buffer.from(unsigned), { key: this.key, dsaEncoding: "ieee-p1363" });
    return `${unsigned}.${sig.toString("base64url")}`;
  }

  /** Send one message. Returns "gone" when the browser has dropped the subscription, so it can be deleted. */
  async send(sub: PushSubscriptionData, msg: PushMessage, ttlSeconds = 300): Promise<"ok" | "gone" | "failed"> {
    if (!this.accepts(sub.endpoint)) return "gone";
    const body = encryptPayload(sub, Buffer.from(JSON.stringify(msg)));
    try {
      const res = await this.fetchFn(sub.endpoint, {
        method: "POST",
        headers: {
          Authorization: `vapid t=${this.vapidJwt(new URL(sub.endpoint).origin)}, k=${this.publicKey}`,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(ttlSeconds),
          Urgency: "high",
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 410) return "gone";
      return res.ok ? "ok" : "failed";
    } catch {
      return "failed";
    }
  }
}
