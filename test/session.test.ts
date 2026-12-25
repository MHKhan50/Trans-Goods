import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp, SESSION_COOKIE } from "../src/server.ts";
import { MemorySms } from "../src/sms.ts";

async function start(trustProxy: boolean) {
  const sms = new MemorySms();
  const app = createApp({ dbPath: ":memory:", sms, trustProxy });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  return { app, sms, base };
}

const json = { "Content-Type": "application/json" };

async function signUp(base: string, sms: MemorySms, phone: string) {
  await fetch(base + "/api/auth/otp", { method: "POST", headers: json, body: JSON.stringify({ phone, purpose: "register" }) });
  const code = sms.lastCode("+92" + phone.slice(1));
  return fetch(base + "/api/auth/register", {
    method: "POST", headers: json,
    body: JSON.stringify({ role: "customer", name: "Cookie User", phone, password: "secret-pass", code }),
  });
}

test("the session is an HttpOnly, SameSite=Strict cookie that signs the browser in and out", async () => {
  const { app, sms, base } = await start(false);
  try {
    const r = await signUp(base, sms, "03007770001");
    assert.equal(r.status, 201);
    const set = r.headers.get("set-cookie")!;
    assert.match(set, new RegExp(`^${SESSION_COOKIE}=[^;]+`));
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Strict/);
    const cookie = set.split(";")[0];
    const me = await fetch(base + "/api/me", { headers: { Cookie: cookie } });
    assert.equal(me.status, 200);
    const events = await fetch(base + "/api/events", { headers: { Cookie: cookie } });
    assert.equal(events.status, 200, "the live stream works with the cookie alone");
    await events.body?.cancel();
    const out = await fetch(base + "/api/auth/logout", { method: "POST", headers: { Cookie: cookie } });
    assert.match(out.headers.get("set-cookie")!, /Max-Age=0/);
    assert.equal((await fetch(base + "/api/me", { headers: { Cookie: cookie } })).status, 401);
  } finally {
    await app.close();
  }
});

test("a token in the URL is no longer accepted", async () => {
  const { app, sms, base } = await start(false);
  try {
    const token = ((await (await signUp(base, sms, "03007770002")).json()) as { token: string }).token;
    assert.equal((await fetch(`${base}/api/me?token=${token}`)).status, 401);
  } finally {
    await app.close();
  }
});

test("cookie-signed changes from another site are refused", async () => {
  const { app, sms, base } = await start(false);
  try {
    const cookie = (await signUp(base, sms, "03007770003")).headers.get("set-cookie")!.split(";")[0];
    const evil = await fetch(base + "/api/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example" } });
    assert.equal(evil.status, 403);
    const own = await fetch(base + "/api/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: base } });
    assert.equal(own.status, 200);
  } finally {
    await app.close();
  }
});

test("behind the proxy, code limits count each client, not the proxy", async () => {
  const { app, base } = await start(true);
  try {
    // 25 different people, all reaching the app through the same proxy address
    for (let i = 0; i < 25; i++) {
      const r = await fetch(base + "/api/auth/otp", {
        method: "POST",
        headers: { ...json, "X-Forwarded-For": `203.0.113.${i + 1}` },
        body: JSON.stringify({ phone: `0300888${String(i).padStart(4, "0")}`, purpose: "register" }),
      });
      assert.equal(r.status, 200, `client ${i} was blocked`);
    }
    // one client asking for many numbers is still limited (20 per hour)
    let blocked = 0;
    for (let i = 0; i < 22; i++) {
      const r = await fetch(base + "/api/auth/otp", {
        method: "POST",
        headers: { ...json, "X-Forwarded-For": "198.51.100.7" },
        body: JSON.stringify({ phone: `0301999${String(i).padStart(4, "0")}`, purpose: "register" }),
      });
      if (r.status === 429) blocked++;
    }
    assert.equal(blocked, 2);
  } finally {
    await app.close();
  }
});

test("without a trusted proxy, X-Forwarded-For is ignored", async () => {
  const { app, base } = await start(false);
  try {
    let blocked = 0;
    for (let i = 0; i < 22; i++) {
      const r = await fetch(base + "/api/auth/otp", {
        method: "POST",
        headers: { ...json, "X-Forwarded-For": `203.0.113.${i + 1}` }, // spoofed, must not help
        body: JSON.stringify({ phone: `0302777${String(i).padStart(4, "0")}`, purpose: "register" }),
      });
      if (r.status === 429) blocked++;
    }
    assert.equal(blocked, 2);
  } finally {
    await app.close();
  }
});
