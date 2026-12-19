// Vercel serverless function: completes a Pi payment (step 2 of 2).
// Needs the PI_API_KEY environment variable set in Vercel.
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const { paymentId, txid } = req.body || {};
  if (!paymentId || !txid) return res.status(400).json({ error: 'missing_fields' });
  try {
    const r = await fetch('https://api.minepi.com/v2/payments/' + encodeURIComponent(paymentId) + '/complete', {
      method: 'POST',
      headers: { Authorization: 'Key ' + process.env.PI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ txid })
    });
    const data = await r.json().catch(() => ({}));
    return res.status(r.ok ? 200 : r.status).json(data);
  } catch (e) {
    return res.status(500).json({ error: 'complete_failed' });
  }
};
