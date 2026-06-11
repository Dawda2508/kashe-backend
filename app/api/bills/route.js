import QRCode from 'qrcode';
import supabase from '../../../../lib/db';
import { getMerchantFromRequest, secureJson, secureError } from '../../../../lib/auth';
import { pay, topUp } from '../../../../lib/wallet';

const QR_EXPIRY_MINS = parseInt(process.env.QR_EXPIRY_MINUTES || '15');
const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://kashe-app.vercel.app';

// ── POST /api/bills/create ────────────────────────────────────────────
export async function POST(req) {
  const path = new URL(req.url).pathname;
  if (path.endsWith('/create'))     return handleCreate(req);
  if (path.endsWith('/static-qr'))  return handleStaticQr(req);

  // POST /api/bills/:billId/pay — handled by dynamic route
  return secureError('Not found', 404);
}

async function handleCreate(req) {
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);

  const body = await req.json().catch(() => ({}));
  const { items, customAmount, reference, splitEnabled, tipEnabled } = body;

  let amount = 0, billItems = [];

  if (items && items.length > 0) {
    billItems = items.map(i => ({
      name: i.name, qty: i.qty || 1, price: parseFloat(i.price),
      subtotal: (i.qty || 1) * parseFloat(i.price),
    }));
    amount = billItems.reduce((s, i) => s + i.subtotal, 0);
  } else if (customAmount) {
    amount = parseFloat(customAmount);
    if (amount <= 0) return secureError('Amount must be greater than zero');
    billItems = [{ name: 'Custom charge', qty: 1, price: amount, subtotal: amount }];
  }

  if (amount <= 0) return secureError('Bill amount must be greater than zero');

  const billId = `BILL-${Date.now()}-${Math.random().toString(36).slice(2,8).toUpperCase()}`;
  const expiresAt = new Date(Date.now() + QR_EXPIRY_MINS * 60 * 1000).toISOString();
  const payUrl = `${BASE_URL}/pay/${billId}`;

  const qrDataUrl = await QRCode.toDataURL(payUrl, {
    errorCorrectionLevel: 'M', margin: 2, width: 300,
    color: { dark: '#0b0e0f', light: '#f7f4ef' },
  });

  const { data: bill } = await supabase.from('bills').insert({
    bill_id: billId,
    merchant_id: merchant.merchant_id,
    merchant_name: merchant.business_name,
    merchant_type: merchant.type,
    items: billItems,
    amount,
    currency: 'GMD',
    reference: reference || null,
    bill_type: 'standard',
    split_enabled: !!splitEnabled,
    tip_enabled: !!tipEnabled,
    status: 'PENDING',
    expires_at: expiresAt,
    pay_url: payUrl,
    qr_data_url: qrDataUrl,
  }).select().single();

  return secureJson({
    success: true, billId, amount, expiresAt, payUrl,
    qrDataUrl, expiryMinutes: QR_EXPIRY_MINS,
  });
}

async function handleStaticQr(req) {
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);

  const staticUrl = `${BASE_URL}/pay/merchant/${merchant.merchant_id}`;
  const qrDataUrl = await QRCode.toDataURL(staticUrl, {
    errorCorrectionLevel: 'H', margin: 2, width: 400,
    color: { dark: '#0b0e0f', light: '#f7f4ef' },
  });

  await supabase.from('merchants').update({
    static_qr_url: qrDataUrl, static_pay_url: staticUrl,
  }).eq('merchant_id', merchant.merchant_id);

  return secureJson({ success: true, qrDataUrl, staticUrl });
}

// ── GET /api/bills/:billId ────────────────────────────────────────────
export async function GET(req) {
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);

  const { data: bills } = await supabase.from('bills')
    .select('bill_id,amount,status,reference,created_at,expires_at,items')
    .eq('merchant_id', merchant.merchant_id)
    .order('created_at', { ascending: false })
    .limit(50);

  return secureJson({ bills: bills || [] });
}
