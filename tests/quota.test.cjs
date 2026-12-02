// Tests du compteur sans Redis : node tests/quota.test.cjs
const assert = require("node:assert");
const { count, valid } = require("../api/quota.js");

function fakeRedis() {
  const db = new Map();
  return async (cmds) => cmds.map(([op, k, v]) => {
    if (op === "GET") return db.has(k) ? db.get(k) : null;
    if (op === "SET") { db.set(k, v); return "OK"; }
    if (op === "INCRBY") { const n = (Number(db.get(k)) || 0) + v; db.set(k, String(n)); return n; }
    if (op === "EXPIRE") return 1;
    throw new Error(op);
  });
}

const id = "a".repeat(64);
const noon = Date.UTC(2026, 11, 2, 12, 0);

(async () => {
  const r = fakeRedis();
  // Lecture seule : 150 restants
  assert.deepStrictEqual((await count({ id, tz: 60, used: 0 }, r, noon)).remaining, 150);
  // 100 puis 60 corrigés : plafonné à 0
  assert.strictEqual((await count({ id, tz: 60, used: 100 }, r, noon)).remaining, 50);
  assert.strictEqual((await count({ id, tz: 60, used: 60 }, r, noon)).remaining, 0);
  // Réinstallation (aucun envoi en attente) : toujours 0
  assert.strictEqual((await count({ id, tz: 60, used: 0 }, r, noon)).remaining, 0);
  // Fuseau +14 h : le jour passe au lendemain (gain possible une fois)...
  const ahead = await count({ id, tz: 840, used: 0 }, r, noon);
  assert.strictEqual(ahead.day, "2026-12-03");
  // ... mais revenir au fuseau d'origine ne fait pas reculer le jour
  const back = await count({ id, tz: 60, used: 10 }, r, noon);
  assert.strictEqual(back.day, "2026-12-03");
  assert.strictEqual(back.remaining, 140);
  // Le lendemain réel, le compteur repart
  const next = await count({ id: "b".repeat(64), tz: -180, used: 0 }, r, noon + 86400000);
  assert.strictEqual(next.remaining, 150);
  // Requêtes refusées
  assert.ok(!valid({ id: "x", tz: 0, used: 0 }));
  assert.ok(!valid({ id, tz: 900, used: 0 }));
  assert.ok(!valid({ id, tz: 0, used: -1 }));
  assert.ok(!valid({ id, tz: 0.5, used: 0 }));
  assert.ok(valid({ id, tz: -180, used: 3 }));
  console.log("quota : tous les tests passent");
})().catch((e) => { console.error(e); process.exit(1); });
