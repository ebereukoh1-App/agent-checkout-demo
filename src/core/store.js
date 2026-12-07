// In-memory store. Swap this for a database (Postgres, Redis) in production.
// Everything here is sample data: no real merchants, buyers or payments.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (f) => JSON.parse(readFileSync(join(root, 'data', f), 'utf8'));

export function createStore() {
  return {
    merchants: new Map(load('merchants.json').map((m) => [m.id, m])),
    products: new Map(load('catalog.json').map((p) => [p.id, p])),
    carts: new Map(),
    checkouts: new Map(),
    orders: new Map(),
    payments: new Map(),
    sessions: new Map(), // channel conversations, keyed by channel:userId
    audit: [],
  };
}

export const newId = (prefix) => `${prefix}_${randomUUID().slice(0, 8)}`;

// Every state change is logged so a merchant (or a regulator) can see exactly
// what an agent did on a buyer's behalf, and when.
export function audit(store, event, data = {}) {
  const entry = { at: new Date().toISOString(), event, ...data };
  store.audit.push(entry);
  return entry;
}

export class CommerceError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
