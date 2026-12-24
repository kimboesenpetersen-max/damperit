import {randomUUID} from 'node:crypto';

// Store receipts, never invitations, passwords or URLs. A product adapter must
// recognize the same idempotency key even after a crash before the receipt.
export function fulfillment(db, {provision, provisionProduct}) {
  if (provision && provisionProduct) throw Error('Vælg én oprettelsesmetode');
  db.exec(`
    CREATE TABLE IF NOT EXISTS checkout_payments (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      subscription_id TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL,
      amount_dkk_minor INTEGER NOT NULL,
      verified_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS checkout_steps (
      order_id TEXT NOT NULL REFERENCES checkout_payments(order_id),
      product TEXT NOT NULL CHECK(product IN ('apv','tidsreg','bundle')),
      attempts INTEGER NOT NULL DEFAULT 0,
      owner TEXT, lease_until INTEGER, completed_at INTEGER,
      PRIMARY KEY(order_id, product)
    );
  `);
  const active = new Map();
  const enabled = Boolean(provision || provisionProduct);
  const payment = db.prepare('SELECT * FROM checkout_payments WHERE order_id=?');
  const step = db.prepare('SELECT * FROM checkout_steps WHERE order_id=? AND product=?');
  const claim = db.prepare(`UPDATE checkout_steps SET attempts=attempts+1, owner=?, lease_until=?
    WHERE order_id=? AND product=? AND completed_at IS NULL AND (owner IS NULL OR lease_until<=?)`);
  const release = db.prepare(`UPDATE checkout_steps SET completed_at=?, owner=NULL, lease_until=NULL
    WHERE order_id=? AND product=? AND owner=?`);

  async function run(order, activation) {
    const {id, company, email, plan} = order;
    const products = provisionProduct ? (plan==='both' ? ['apv','tidsreg'] : [plan]) : ['bundle'];
    for (const product of products) {
      db.prepare('INSERT OR IGNORE INTO checkout_steps(order_id,product) VALUES (?,?)').run(id,product);
      if (step.get(id,product).completed_at !== null) continue;
      const owner=randomUUID(), now=Date.now();
      if (!claim.run(owner,now+120000,id,product,now).changes) throw Error('Ordren behandles allerede');
      try {
        const input = {orderId:id, companyName:company, email, plan, idempotencyKey:id+':'+product};
        if (provisionProduct) await provisionProduct(input, product);
        else await provision(input);
      } catch (error) {
        release.run(null,id,product,owner);
        throw error;
      }
      if (!release.run(Date.now(),id,product,owner).changes) throw Error('Ordren skal kontrolleres igen');
    }
    db.prepare("UPDATE orders SET state='test_ready' WHERE id=? AND state='paid'").run(id);
    await activation?.send(id);
  }

  async function complete(order, session, activation, authorize) {
    const {subscription, customer, amount_total:amount} = session;
    if (typeof subscription!=='string' || !/^sub_[A-Za-z0-9_]+$/.test(subscription) ||
        typeof customer!=='string' || !/^cus_[A-Za-z0-9_]+$/.test(customer)) return;
    const {id}=order;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT OR IGNORE INTO checkout_payments VALUES (?,?,?,?,?)')
        .run(id,subscription,customer,amount,Date.now());
      const paid=payment.get(id);
      if (!paid || paid.subscription_id!==subscription || paid.customer_id!==customer ||
          paid.amount_dkk_minor!==amount) throw Error('Betaling og ordre stemmer ikke overens');
      db.prepare("UPDATE orders SET state='paid' WHERE id=? AND state='pending'").run(id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    if (!enabled) return;
    if (authorize && !(await authorize(id))) return;
    if (active.has(id)) return active.get(id);
    if (order.state==='test_ready') return activation?.send(id);
    const task=run(order,activation);
    active.set(id,task);
    try { await task; } finally { active.delete(id); }
  }
  return {enabled,complete};
}
