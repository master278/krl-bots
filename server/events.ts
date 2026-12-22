import type { Response } from "express";

const clients = new Set<Response>();

export function addSseClient(res: Response): void {
  clients.add(res);
  res.on("close", () => {
    clients.delete(res);
  });
}

export function broadcast(type: string, payload: Record<string, unknown> = {}): void {
  const message = `data: ${JSON.stringify({ type, at: Date.now(), ...payload })}\n\n`;
  for (const client of clients) {
    try {
      client.write(message);
    } catch {
      clients.delete(client);
    }
  }
}

export function heartbeat(): void {
  for (const client of clients) {
    try {
      client.write(": ping\n\n");
    } catch {
      clients.delete(client);
    }
  }
}

export function clientCount(): number {
  return clients.size;
}
