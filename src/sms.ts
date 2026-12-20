// Text messages (one-time codes). The provider is chosen with SMS_PROVIDER:
//   console  (default) - prints the message in the server log, for development only
//   webhook  - POSTs {to, text} as JSON to SMS_WEBHOOK_URL with "Authorization: Bearer SMS_WEBHOOK_TOKEN";
//              put a small adapter for any Pakistani SMS gateway (Jazz, Telenor, Zong, Twilio...) behind it.

export interface SmsSender {
  readonly name: string;
  send(to: string, text: string): Promise<void>;
}

export class ConsoleSms implements SmsSender {
  readonly name = "console";
  async send(to: string, text: string): Promise<void> {
    console.log(`[sms to ${to}] ${text}`);
  }
}

export class WebhookSms implements SmsSender {
  readonly name = "webhook";
  private url: string;
  private token: string;
  constructor(url: string, token = "") {
    this.url = url;
    this.token = token;
  }
  async send(to: string, text: string): Promise<void> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify({ to, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`SMS gateway answered ${res.status}`);
  }
}

/** Keeps messages in memory; used by the tests. */
export class MemorySms implements SmsSender {
  readonly name = "memory";
  sent: Array<{ to: string; text: string }> = [];
  async send(to: string, text: string): Promise<void> {
    this.sent.push({ to, text });
  }
  lastCode(to: string): string | undefined {
    const m = [...this.sent].reverse().find((s) => s.to === to);
    return m?.text.match(/\b(\d{6})\b/)?.[1];
  }
}

export function smsFromEnv(env = process.env): SmsSender {
  if (env.SMS_PROVIDER === "webhook") {
    if (!env.SMS_WEBHOOK_URL) throw new Error("SMS_PROVIDER=webhook needs SMS_WEBHOOK_URL");
    return new WebhookSms(env.SMS_WEBHOOK_URL, env.SMS_WEBHOOK_TOKEN);
  }
  return new ConsoleSms();
}
