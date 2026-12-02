// Compteur journalier de la version gratuite de Date Fixer (150 fichiers corrigés par jour).
// L'appli envoie une empreinte anonyme de l'appareil (jamais l'identifiant lui-même), son fuseau
// horaire et le nombre de fichiers corrigés depuis son dernier envoi ; la réponse dit ce qui reste.
// Le jour est calculé avec l'heure du serveur dans le fuseau du téléphone, et ne recule jamais :
// réinstaller l'appli, changer la date ou le fuseau du téléphone ne rend pas de quota.
// Stockage : Upstash Redis (place de marché Vercel), clés effacées d'elles-mêmes après 2 à 3 jours.

const LIMIT = 150;

function dayFor(tzMinutes, now) {
  return new Date(now + tzMinutes * 60000).toISOString().slice(0, 10);
}

function valid(body) {
  const { id, tz, used } = body || {};
  return typeof id === "string" && /^[0-9a-f]{64}$/.test(id)
    && Number.isInteger(tz) && tz >= -720 && tz <= 840
    && Number.isInteger(used) && used >= 0 && used <= 1000;
}

async function count({ id, tz, used }, redis, now = Date.now()) {
  let day = dayFor(tz, now);
  const [last] = await redis([["GET", `d:${id}`]]);
  if (last && last > day) day = last;
  const key = `q:${day}:${id}`;
  const [, total] = await redis([
    ["SET", `d:${id}`, day, "EX", 259200],
    used > 0 ? ["INCRBY", key, used] : ["GET", key],
    ["EXPIRE", key, 172800],
  ]);
  const n = Number(total) || 0;
  return { day, used: n, limit: LIMIT, remaining: Math.max(0, LIMIT - n) };
}

function upstash() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return async (commands) => {
    const r = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
    });
    if (!r.ok) throw new Error(`redis ${r.status}`);
    return (await r.json()).map((x) => {
      if (x.error) throw new Error(x.error);
      return x.result;
    });
  };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method" });
  if (!valid(req.body)) return res.status(400).json({ error: "request" });
  const redis = upstash();
  if (!redis) return res.status(503).json({ error: "storage" });
  try {
    return res.status(200).json(await count(req.body, redis));
  } catch (e) {
    return res.status(502).json({ error: "storage" });
  }
};

module.exports.count = count;
module.exports.valid = valid;
