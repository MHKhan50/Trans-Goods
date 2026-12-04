import type { ServerResponse } from "node:http";

/**
 * Server-Sent Events hub. Each signed-in browser keeps one open connection and
 * receives booking updates and live driver positions without polling.
 */
export class EventHub {
  private clients = new Map<number, Set<ServerResponse>>();
  private heartbeat: NodeJS.Timeout;

  constructor(heartbeatMs = 25_000) {
    this.heartbeat = setInterval(() => this.broadcastComment("ping"), heartbeatMs);
    this.heartbeat.unref();
  }

  add(userId: number, res: ServerResponse): void {
    const set = this.clients.get(userId) ?? new Set();
    set.add(res);
    this.clients.set(userId, set);
    res.on("close", () => {
      set.delete(res);
      if (set.size === 0) this.clients.delete(userId);
    });
  }

  send(userId: number | null | undefined, event: string, data: unknown): void {
    if (userId == null) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients.get(userId) ?? []) res.write(payload);
  }

  sendMany(userIds: Iterable<number>, event: string, data: unknown): void {
    for (const id of new Set(userIds)) this.send(id, event, data);
  }

  connectedCount(): number {
    let n = 0;
    for (const set of this.clients.values()) n += set.size;
    return n;
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const set of this.clients.values()) for (const res of set) res.end();
    this.clients.clear();
  }

  private broadcastComment(text: string): void {
    for (const set of this.clients.values()) for (const res of set) res.write(`: ${text}\n\n`);
  }
}
