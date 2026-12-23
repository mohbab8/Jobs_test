// ضع هذا الملف في المستودع داخل مجلد api باسم send-test.js (Testnet فقط)
const PiNetwork = require("pi-backend").default;

const AMOUNT = 0.1;     // المبلغ يحدده الخادم فقط
const MAX_USERS = 100;  // حد أقصى لعدد المستلمين

async function db(path, options = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return fetch(`${process.env.SUPABASE_URL}/rest/v1/test_sends${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`,
      "Content-Type": "application/json", ...options.headers },
  });
}

// يعالج الدفعات العالقة حتى لا تمنع الدفعات الجديدة
async function clearIncomplete(pi) {
  const data = await pi.getIncompleteServerPayments();
  const list = Array.isArray(data) ? data : data.incomplete_server_payments || [];
  for (const p of list) {
    const txid = p.transaction && p.transaction.txid;
    if (txid) await pi.completePayment(p.identifier, txid);
    else if (Date.now() - Date.parse(p.created_at) > 10 * 60 * 1000)
      await pi.cancelPayment(p.identifier);
  }
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  let uid, paymentId, pi, submitted = false, claimed = false;
  try {
    // التحقق من هوية المستخدم من خوادم Pi، ولا نثق بأي uid من المتصفح
    const me = await fetch("https://api.minepi.com/v2/me", {
      headers: { Authorization: `Bearer ${(req.body || {}).accessToken}` },
    });
    if (!me.ok) return res.status(401).json({ error: "login" });
    uid = (await me.json()).uid;

    const count = await db("?select=uid", { headers: { Prefer: "count=exact", Range: "0-0" } });
    if (!count.ok) throw new Error(`database ${count.status} ${await count.text()}`);
    if (Number(count.headers.get("content-range").split("/")[1]) >= MAX_USERS)
      return res.status(429).json({ error: "limit" });

    // حجز المستخدم أولاً: uid مفتاح فريد، فلا يأخذ مرتين
    const claim = await db("", { method: "POST", body: JSON.stringify({ uid }) });
    if (claim.status === 409) return res.status(409).json({ error: "already" });
    if (!claim.ok) throw new Error(`database ${claim.status} ${await claim.text()}`);
    claimed = true;

    pi = new PiNetwork(process.env.PI_API_KEY, process.env.PI_WALLET_SEED);
    await clearIncomplete(pi);
    paymentId = await pi.createPayment({
      amount: AMOUNT, memo: "Jobs test Pi", metadata: { type: "testnet-gift" }, uid,
    });
    const payment = await pi.getPayment(paymentId);
    if (payment.network !== "Pi Testnet") throw new Error("Testnet only");

    submitted = true;
    const txid = await pi.submitPayment(paymentId);
    await db(`?uid=eq.${encodeURIComponent(uid)}`, {
      method: "PATCH", body: JSON.stringify({ payment_id: paymentId, txid }),
    });
    await pi.completePayment(paymentId, txid);
    return res.status(200).json({ ok: true, amount: AMOUNT, txid });
  } catch (e) {
    console.error(e.message, e.response && e.response.data);
    // إذا فشل قبل الإرسال نفك الحجز ليستطيع المحاولة مرة أخرى
    if (claimed && !submitted) {
      if (paymentId) await pi.cancelPayment(paymentId).catch(() => {});
      await db(`?uid=eq.${encodeURIComponent(uid)}`, { method: "DELETE" }).catch(() => {});
    }
    return res.status(500).json({ error: "failed" });
  }
};
