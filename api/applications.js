// طلبات التقديم: POST للتقديم، GET لطلباتي والمتقدمين على إعلاناتي، PATCH لتغيير الحالة
function db(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`,
      "Content-Type": "application/json", ...options.headers },
  });
}
async function rows(path, options) {
  const r = await db(path, options);
  if (!r.ok) throw Object.assign(new Error(`database ${r.status} ${await r.text()}`), { status: r.status });
  return r.json();
}
async function piUser(req) {
  const auth = req.headers.authorization;
  if (!auth) return null;
  const r = await fetch("https://api.minepi.com/v2/me", { headers: { Authorization: auth } });
  return r.ok ? r.json() : null;
}
const text = (v, max) => String(v || "").trim().slice(0, max);
const q = encodeURIComponent;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!["GET", "POST", "PATCH"].includes(req.method)) return res.status(405).json({ error: "method" });
    const me = await piUser(req);
    if (!me) return res.status(401).json({ error: "login" });

    if (req.method === "GET") {
      const mine = await rows(`applications?applicant_uid=eq.${q(me.uid)}&select=job_id,status,created_at&order=created_at.desc`);
      // المتقدمون يظهرون لصاحب الإعلان فقط
      const jobs = await rows(`jobs?owner_uid=eq.${q(me.uid)}&select=id`);
      const received = jobs.length
        ? await rows(`applications?job_id=in.(${jobs.map((j) => q(j.id)).join(",")})&select=id,job_id,applicant_name,data,status,created_at&order=created_at.desc`)
        : [];
      return res.status(200).json({ mine, received });
    }

    const b = req.body || {};
    if (req.method === "POST") {
      const [job] = await rows(`jobs?id=eq.${q(text(b.jobId, 60))}&select=id,owner_uid`);
      if (!job) return res.status(404).json({ error: "not_found" });
      if (job.owner_uid === me.uid) return res.status(400).json({ error: "own" });
      const data = {
        name: text(b.name, 80), headline: text(b.headline, 120), loc: text(b.loc, 80),
        note: text(b.note, 1000),
        skills: (Array.isArray(b.skills) ? b.skills : []).slice(0, 15).map((s) => text(s, 40)).filter(Boolean),
      };
      await rows("applications", { method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ job_id: job.id, applicant_uid: me.uid, applicant_name: me.username, data }) });
      return res.status(200).json({ ok: true });
    }

    // PATCH: صاحب الإعلان فقط يغير الحالة
    if (!["short", "rej"].includes(b.status)) return res.status(400).json({ error: "status" });
    const [app] = await rows(`applications?id=eq.${q(text(b.id, 60))}&select=id,job_id`);
    const [job] = app ? await rows(`jobs?id=eq.${q(app.job_id)}&owner_uid=eq.${q(me.uid)}&select=id`) : [];
    if (!job) return res.status(404).json({ error: "not_found" });
    await rows(`applications?id=eq.${q(app.id)}`, { method: "PATCH",
      headers: { Prefer: "return=representation" }, body: JSON.stringify({ status: b.status }) });
    return res.status(200).json({ ok: true });
  } catch (e) {
    if (e.status === 409) return res.status(409).json({ error: "already" });
    console.error(e.message);
    return res.status(500).json({ error: "failed" });
  }
};
