import supabase from '../../../../lib/db';
import { getMerchantFromRequest, secureJson, secureError } from '../../../../lib/auth';
import { getWallet, topUp, cashOut, b2bTransfer, issueAdvance, getCreditScore, getMerchantStats } from '../../../../lib/wallet';

// ── GET /api/wallet ───────────────────────────────────────────────────
export async function GET(req) {
  const path = new URL(req.url).pathname;
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);
  const id = merchant.merchant_id;

  if (path === '/api/wallet') {
    const w = await getWallet(id);
    const { data: pending = [] } = await supabase.from('transactions')
      .select('amount').eq('to_id', id).eq('status', 'PROCESSING');
    const pendingAmount = pending.reduce((s,t) => s + parseFloat(t.amount), 0);
    return secureJson({ ...w, pendingAmount });
  }

  if (path === '/api/transactions') {
    const url = new URL(req.url);
    const days = parseInt(url.searchParams.get('days') || '30');
    const limit = parseInt(url.searchParams.get('limit') || '50');
    const type = url.searchParams.get('type');
    const since = new Date(Date.now() - days * 86400000).toISOString();

    let query = supabase.from('transactions').select('*')
      .eq('merchant_id', id).gte('created_at', since)
      .order('created_at', { ascending: false }).limit(limit);
    if (type) query = query.eq('type', type);

    const { data: txns = [] } = await query;
    const total = txns.filter(t => t.type === 'PAYMENT').reduce((s,t) => s + parseFloat(t.amount), 0);
    return secureJson({ transactions: txns, total, count: txns.length });
  }

  if (path === '/api/analytics') {
    const days = parseInt(new URL(req.url).searchParams.get('days') || '7');
    const stats = await getMerchantStats(id, days);
    return secureJson(stats);
  }

  if (path === '/api/credit') {
    const credit = await getCreditScore(id);
    const { data: advances = [] } = await supabase.from('advances')
      .select('*').eq('merchant_id', id);
    return secureJson({ ...credit, advances });
  }

  if (path === '/api/menu') {
    const { data: items = [] } = await supabase.from('menu_items')
      .select('*').eq('merchant_id', id).eq('active', true);
    return secureJson({ items });
  }

  if (path === '/api/suppliers') {
    const { data: suppliers = [] } = await supabase.from('suppliers')
      .select('*').eq('merchant_id', id);
    return secureJson({ suppliers });
  }

  if (path === '/api/notifications') {
    return secureJson({ notifications: [] });
  }

  return secureError('Not found', 404);
}

// ── POST routes ───────────────────────────────────────────────────────
export async function POST(req) {
  const path = new URL(req.url).pathname;
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);
  const id = merchant.merchant_id;
  const body = await req.json().catch(() => ({}));

  if (path === '/api/wallet/topup') {
    const { amount, source, flwRef } = body;
    if (!amount || parseFloat(amount) < 10) return secureError('Minimum top-up is D10');
    const result = await topUp(id, parseFloat(amount), source || 'MANUAL', flwRef || null);
    return secureJson(result);
  }

  if (path === '/api/wallet/cashout') {
    const { amount, bankAccount } = body;
    if (!amount || parseFloat(amount) < 50) return secureError('Minimum cash-out is D50');
    try {
      const result = await cashOut({ merchantId: id, amount: parseFloat(amount), bankAccount });
      return secureJson(result);
    } catch (e) { return secureError(e.message); }
  }

  if (path === '/api/wallet/bank-transfer') {
    const { amount, bankName, accountNumber, accountName, routingNote } = body;
    if (!amount || !bankName || !accountNumber || !accountName) {
      return secureError('Amount, bank, account number and account name required');
    }
    const a = parseFloat(amount);
    const fee = a < 5000 ? 15 : 0;
    try {
      const result = await cashOut({ merchantId: id, amount: a, bankAccount: `${bankName} / ${accountNumber}` });
      return secureJson({ ...result, fee, net: a - fee, estimatedArrival: '1–2 business days' });
    } catch (e) { return secureError(e.message); }
  }

  if (path === '/api/credit/apply') {
    const credit = await getCreditScore(id);
    if (!credit.eligible) return secureError('Not yet eligible. Build more transaction history.');
    const requested = parseFloat(body.amount);
    if (!requested || requested <= 0) return secureError('Invalid amount');
    if (requested > credit.creditLimit) return secureError(`Maximum advance is D${credit.creditLimit}`);
    try {
      const result = await issueAdvance({ merchantId: id, principal: requested });
      return secureJson(result);
    } catch (e) { return secureError(e.message); }
  }

  if (path === '/api/menu') {
    const { name, price, category } = body;
    if (!name || !price) return secureError('Name and price required');
    const { data: item } = await supabase.from('menu_items').insert({
      merchant_id: id, name, price: parseFloat(price),
      category: category || 'General', active: true,
    }).select().single();
    return secureJson({ success: true, item });
  }

  if (path === '/api/suppliers') {
    const { name, kasheId, phone } = body;
    const { data: s } = await supabase.from('suppliers').insert({
      merchant_id: id, name, kashe_id: kasheId || null, phone: phone || null, amount_due: 0,
    }).select().single();
    return secureJson({ success: true, supplier: s });
  }

  if (path === '/api/suppliers/pay') {
    const { toId, amount, invoiceRef } = body;
    try {
      const result = await b2bTransfer({ fromId: id, toId, amount: parseFloat(amount), invoiceRef });
      return secureJson(result);
    } catch (e) { return secureError(e.message); }
  }

  return secureError('Not found', 404);
}

export async function DELETE(req) {
  const path = new URL(req.url).pathname;
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);

  // DELETE /api/menu/:id
  const menuMatch = path.match(/\/api\/menu\/(.+)/);
  if (menuMatch) {
    await supabase.from('menu_items').update({ active: false })
      .eq('id', menuMatch[1]).eq('merchant_id', merchant.merchant_id);
    return secureJson({ success: true });
  }

  return secureError('Not found', 404);
}
