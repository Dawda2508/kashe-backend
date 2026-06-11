import bcrypt from 'bcryptjs';
import supabase from '../../../../lib/db';
import { signMerchantToken, getMerchantFromRequest, secureJson, secureError, SECURITY_HEADERS } from '../../../../lib/auth';
import { getWallet, seedDemoData } from '../../../../lib/wallet';
import { authLimiter, registerLimiter, getIp } from '../../../../lib/rateLimit';

// ── POST /api/merchant/register ───────────────────────────────────────
export async function POST(req) {
  const path = new URL(req.url).pathname;

  if (path.endsWith('/register')) return handleRegister(req);
  if (path.endsWith('/login'))    return handleLogin(req);
  if (path.endsWith('/logout'))   return handleLogout();
  return secureError('Not found', 404);
}

async function handleRegister(req) {
  const ip = getIp(req);
  const limit = registerLimiter(ip);
  if (!limit.ok) {
    return secureError(`Too many registrations. Try again in ${limit.retryAfter}s`, 429);
  }

  const body = await req.json().catch(() => ({}));
  const { businessName, ownerName, email, phone, password, type, location } = body;

  if (!businessName || !email || !phone || !password) {
    return secureError('Business name, email, phone and password are required');
  }
  if (password.length < 6) {
    return secureError('Password must be at least 6 characters');
  }
  if (parseFloat(password) && password.length === password.length) {/* ok */}

  // Check for existing email
  const { data: existing } = await supabase.from('merchants')
    .select('merchant_id').eq('email', email.toLowerCase()).single();
  if (existing) return secureError('An account with this email already exists');

  // Check phone
  const { data: phoneExist } = await supabase.from('merchants')
    .select('merchant_id').eq('phone', phone).single();
  if (phoneExist) return secureError('An account with this phone already exists');

  const passwordHash = await bcrypt.hash(password, 12);
  const merchantId = 'KASHE-MRC-' + Math.random().toString(36).slice(2,8).toUpperCase();

  const { data: merchant, error } = await supabase.from('merchants').insert({
    merchant_id: merchantId,
    business_name: businessName,
    owner_name: ownerName || businessName,
    email: email.toLowerCase(),
    phone,
    type: type || 'retail',
    location: location || 'Gambia',
    password_hash: passwordHash,
    kyc_status: 'pending',
    kyc_tier: 1,
    status: 'active',
  }).select().single();

  if (error) return secureError('Registration failed: ' + error.message, 500);

  // Seed demo data in demo mode
  if (process.env.DEMO_MODE === 'true') {
    await seedDemoData(merchantId).catch(console.error);
  } else {
    await getWallet(merchantId).catch(console.error);
  }

  const token = signMerchantToken(merchantId);
  return secureJson({ success: true, merchantId, businessName, token });
}

async function handleLogin(req) {
  const ip = getIp(req);
  const limit = authLimiter(ip);
  if (!limit.ok) {
    return secureError(`Too many login attempts. Try again in ${limit.retryAfter}s`, 429);
  }

  const body = await req.json().catch(() => ({}));
  const { email, password } = body;
  if (!email || !password) return secureError('Email and password required');

  const { data: merchant } = await supabase.from('merchants')
    .select('*').eq('email', email.toLowerCase()).single();
  if (!merchant) return secureError('Invalid email or password', 401);

  const valid = await bcrypt.compare(password, merchant.password_hash);
  if (!valid) return secureError('Invalid email or password', 401);

  const token = signMerchantToken(merchant.merchant_id);
  return secureJson({
    success: true,
    merchantId: merchant.merchant_id,
    businessName: merchant.business_name,
    token,
  });
}

function handleLogout() {
  return secureJson({ success: true });
}

// ── GET /api/merchant/me ──────────────────────────────────────────────
export async function GET(req) {
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);

  const wallet = await getWallet(merchant.merchant_id);
  const { data: txns = [] } = await supabase.from('transactions')
    .select('amount,method,created_at').eq('merchant_id', merchant.merchant_id)
    .eq('type','PAYMENT').eq('status','SETTLED')
    .gte('created_at', new Date(Date.now() - 30*86400000).toISOString());

  const totalRevenue = txns.reduce((s,t) => s + parseFloat(t.amount), 0);
  const methods = {};
  txns.forEach(t => { methods[t.method||'QR'] = (methods[t.method||'QR']||0) + 1; });

  const { password_hash, ...safe } = merchant;
  return secureJson({
    ...safe,
    wallet,
    stats: {
      totalRevenue,
      txnCount: txns.length,
      avgTicket: txns.length ? totalRevenue / txns.length : 0,
      methods,
    },
  });
}

// ── PUT /api/merchant/profile ─────────────────────────────────────────
export async function PUT(req) {
  const merchant = await getMerchantFromRequest(req);
  if (!merchant) return secureError('Login required', 401);

  const body = await req.json().catch(() => ({}));
  const { businessName, ownerName, location, type } = body;

  await supabase.from('merchants').update({
    business_name: businessName, owner_name: ownerName,
    location, type, updated_at: new Date().toISOString(),
  }).eq('merchant_id', merchant.merchant_id);

  return secureJson({ success: true });
}
