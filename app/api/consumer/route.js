import bcrypt from 'bcryptjs';
import supabase from '../../../../lib/db';
import { signConsumerToken, getConsumerFromRequest, secureJson, secureError } from '../../../../lib/auth';
import { getWallet, topUp, pay } from '../../../../lib/wallet';
import { authLimiter, registerLimiter, getIp } from '../../../../lib/rateLimit';

// ── POST /api/consumer/* ───────────────────────────────────────────────
export async function POST(req) {
  const path = new URL(req.url).pathname;

  if (path.endsWith('/register')) return handleRegister(req);
  if (path.endsWith('/login'))    return handleLogin(req);
  if (path.endsWith('/topup'))    return handleTopup(req);
  if (path.match(/\/pay\/.+/))    return handlePay(req, path);
  return secureError('Not found', 404);
}

async function handleRegister(req) {
  const ip = getIp(req);
  const limit = registerLimiter(ip);
  if (!limit.ok) return secureError('Too many requests', 429);

  const body = await req.json().catch(() => ({}));
  const { phone, name, pin } = body;
  if (!phone || !pin) return secureError('Phone and PIN required');
  if (String(pin).length !== 4) return secureError('PIN must be exactly 4 digits');

  const { data: existing } = await supabase.from('consumers')
    .select('consumer_id').eq('phone', phone).single();
  if (existing) return secureError('An account with this phone already exists');

  const pinHash = await bcrypt.hash(String(pin), 12);
  const consumerId = 'KASHE-CSM-' + Math.random().toString(36).slice(2,8).toUpperCase();

  const { data: consumer, error } = await supabase.from('consumers').insert({
    consumer_id: consumerId, phone, name: name || 'Kashe User',
    pin_hash: pinHash, kyc_tier: 1, status: 'active',
  }).select().single();

  if (error) return secureError('Registration failed', 500);

  await getWallet(consumerId);

  // Seed demo balance
  if (process.env.DEMO_MODE === 'true') {
    await topUp(consumerId, 5000, 'SEED', 'demo_seed');
  }

  const token = signConsumerToken(consumerId);
  return secureJson({ success: true, consumerId, token });
}

async function handleLogin(req) {
  const ip = getIp(req);
  const limit = authLimiter(ip);
  if (!limit.ok) return secureError('Too many attempts', 429);

  const body = await req.json().catch(() => ({}));
  const { phone, pin } = body;
  if (!phone || !pin) return secureError('Phone and PIN required');

  const { data: consumer } = await supabase.from('consumers')
    .select('*').eq('phone', phone).single();
  if (!consumer) return secureError('Invalid phone or PIN', 401);

  const valid = await bcrypt.compare(String(pin), consumer.pin_hash);
  if (!valid) return secureError('Invalid phone or PIN', 401);

  const token = signConsumerToken(consumer.consumer_id);
  return secureJson({ success: true, consumerId: consumer.consumer_id, token });
}

async function handleTopup(req) {
  const consumer = await getConsumerFromRequest(req);
  if (!consumer) return secureError('Login required', 401);

  const body = await req.json().catch(() => ({}));
  const { amount, source } = body;
  if (!amount || parseFloat(amount) < 10) return secureError('Minimum top-up is D10');
  const result = await topUp(consumer.consumer_id, parseFloat(amount), source || 'MOBILE_MONEY', null);
  return secureJson(result);
}

async function handlePay(req, path) {
  const billIdMatch = path.match(/\/pay\/(.+)/);
  const billId = billIdMatch?.[1];
  if (!billId) return secureError('Bill ID required');

  const body = await req.json().catch(() => ({}));
  const { consumerId, consumerName, consumerPhone, tipAmount, method } = body;

  const { data: bill } = await supabase.from('bills')
    .select('*').eq('bill_id', billId).single();
  if (!bill) return secureError('Bill not found', 404);
  if (bill.status !== 'PENDING') return secureError(`Bill is ${bill.status}`, 409);
  if (new Date(bill.expires_at) < new Date()) {
    await supabase.from('bills').update({ status: 'EXPIRED' }).eq('bill_id', billId);
    return secureError('Bill expired', 410);
  }

  const totalAmount = parseFloat(bill.amount) + (parseFloat(tipAmount) || 0);
  const effectiveConsumerId = consumerId || `GUEST-${Date.now()}`;

  try {
    // Demo: seed consumer wallet if needed
    if (process.env.DEMO_MODE === 'true') {
      await topUp(effectiveConsumerId, totalAmount + 500, 'DEMO', 'auto').catch(() => {});
    }

    const result = await pay({
      consumerId: effectiveConsumerId,
      merchantId: bill.merchant_id,
      amount: totalAmount,
      billId,
      method: method || 'QR',
    });

    // Update consumer info on transaction
    if (consumerName || consumerPhone) {
      await supabase.from('transactions').update({
        consumer_name: consumerName || 'Guest',
        consumer_phone: consumerPhone || null,
      }).eq('txn_id', result.txnId);
    }

    return secureJson({
      success: true,
      txnId: result.txnId,
      amount: totalAmount,
      merchantName: bill.merchant_name,
      message: 'Payment successful!',
    });
  } catch (e) {
    return secureError(e.message);
  }
}

// ── GET /api/consumer/wallet ───────────────────────────────────────────
export async function GET(req) {
  const path = new URL(req.url).pathname;
  const consumer = await getConsumerFromRequest(req);
  if (!consumer) return secureError('Login required', 401);

  if (path.endsWith('/wallet')) {
    const w = await getWallet(consumer.consumer_id);
    return secureJson(w);
  }

  if (path.endsWith('/transactions')) {
    const { data: txns = [] } = await supabase.from('transactions')
      .select('*')
      .or(`from_id.eq.${consumer.consumer_id},to_id.eq.${consumer.consumer_id}`)
      .order('created_at', { ascending: false })
      .limit(50);
    return secureJson({ transactions: txns });
  }

  return secureError('Not found', 404);
}
