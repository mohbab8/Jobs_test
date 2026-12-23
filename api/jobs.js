// إعلانات الوظائف المشتركة: GET للقراءة، POST للنشر، DELETE لحذف إعلانك
const CATS = ["tech","design","marketing","sales","finance","health","education","eng","crafts","admin","hosp","other"];
const TYPES = ["full","part","contract","freelance","intern"];
const MAX_PER_USER = 20;

function db(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL}/rest/v1/jobs${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`,
      "Content-Type": "application/json", ...options.headers },
  });
}

// التحقق من المستخدم من خوادم Pi
async function piUser(req) {
  const auth = req.headers.authorization;
  if (!auth) return null;
  const r = await fetch("https://api.minepi.com/v2/me", { headers: { Authorization: auth } });
  return r.ok ? r.json() : null;
}

const text = (v, max) => String(v || "").trim().slice(0, max);

function clean(b) {
  const geo = Array.isArray(b.geo) && b.geo.length === 2 && b.geo.every(Number.isFinite) ? b.geo : null;
  const price = Number(b.price);
  return {
    title: text(b.title, 120), co: text(b.co, 120), loc: text(b.loc, 80),
    area: text(b.area, 80), country: text(b.country, 80),
    desc: text(b.desc, 3000), sal: text(b.sal, 80),
    cat: CATS.includes(b.cat) ? b.cat : "other",
    type: TYPES.includes(b.type) ? b.type : "full",
    remote: b.remote === true, payPi: b.payPi === true,
    price: price > 0 && price <= 1e9 ? price : null,
    skills: (Array.isArray(b.skills) ? b.skills : []).slice(0, 15).map((s) => text(s, 40)).filter(Boolean),
    geo,
  };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const r = await db("?select=id,owner_name,data,created_at&order=created_at.desc&limit=100");
      if (!r.ok) throw new Error(`database ${r.status} ${await r.text()}`);
      return res.status(200).json({ jobs: await r.json() });
    }
    if (req.method !== "POST" && req.method !== "DELETE")
      return res.status(405).json({ error: "method" });

    const me = await piUser(req);
    if (!me) return res.status(401).json({ error: "login" });
    const owner = encodeURIComponent(me.uid);

    if (req.method === "DELETE") {
      const id = encodeURIComponent(String(req.query.id || ""));
      // لا يحذف إلا صاحب الإعلان
      const r = await db(`?id=eq.${id}&owner_uid=eq.${owner}`, {
        method: "DELETE", headers: { Prefer: "return=representation" } });
      if (!r.ok) throw new Error(`database ${r.status} ${await r.text()}`);
      return (await r.json()).length
        ? res.status(200).json({ ok: true })
        : res.status(404).json({ error: "not_found" });
    }

    const data = clean(req.body || {});
    if (!data.title || !data.loc || !data.desc) return res.status(400).json({ error: "missing" });

    const mine = await db(`?select=id&owner_uid=eq.${owner}&limit=${MAX_PER_USER}`);
    if (!mine.ok) throw new Error(`database ${mine.status} ${await mine.text()}`);
    if ((await mine.json()).length >= MAX_PER_USER) return res.status(429).json({ error: "limit" });

    const r = await db("", { method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ owner_uid: me.uid, owner_name: me.username, data }) });
    if (!r.ok) throw new Error(`database ${r.status} ${await r.text()}`);
    const [row] = await r.json();
    return res.status(200).json({ job: { id: row.id, owner_name: row.owner_name, data: row.data, created_at: row.created_at } });
  } catch (e) {
    console.error(e.message);
    return res.status(500).json({ error: "failed" });
  }
};
