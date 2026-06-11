import bcrypt from 'bcryptjs';
import supabase from '../../../../lib/db';
import { signAdminToken, getAdminFromRequest, secureJson, secureError } from '../../../../lib/auth';
import { issueAdvance } from '../../../../lib/wallet';
import { authLimiter, getIp } from '../../../../lib/rateLimit';

// ── POST /api/admin/* ─────────────────────────────────────────────────
export async function POST(req) {
  const path = new URL(req.url).pathname;

  if (path.endsWith('/login'))    return handleLogin(req);
  if (path.endsWith('/approve'))  return handleApprove(req);
  if (path.endsWith('/reject'))   return handleReject(req);
  return secureError('Not found', 404);
}

async function handleLogin(req) {
  const ip = getIp(req);
  const limit = authLimiter(ip);
  if (!limit.ok) return secureError('Too many attempts', 429);

  const body = await req.json().catch(() => ({}));
  const { email, password } = body;
  if (!email || !password) return secureError('Email and password required');

  const { data: admin } = await supabase.from('admins')
    .select('*').eq('email', email.toLowerCase()).single();
  if (!admin) return secureError('Invalid credentials', 401);

  const valid = await bcrypt.compare(password, admin.password_hash);
  if (!valid) return secureError('Invalid credentials', 401);

  const token = signAdminToken(admin.admin_id, admin.role);
  return secureJson({
    success: true,
    adminId: admin.admin_id,
    name: admin.name,
    role: admin.role,
    token,
  });
}

async function handleApprove(req) {
  const admin = await getAdminFromRequest(req);
  if (!admin) return secureError('Unauthorized', 401);

  const body = await req.json().catch(() => ({}));
  const { advanceId, note } = body;
  if (!advanceId) return secureError('Advance ID required');

  const { data: advance } = await supabase.from('advances')
    .select('*').eq('advance_id', advanceId).single();
  if (!advance) return secureError('Advance not found', 404);
  if (advance.status !== 'PENDING') return secureError('Advance is not pending');

  // Issue funds to merchant wallet
  await issueAdvance({
    merchantId: advance.merchant_id,
    principal: advance.principal,
    feePercent: parseFloat(process.env.ADVANCE_FEE_PERCENT || '5'),
  });

  await supabase.from('advances').update({
    status: 'ACTIVE',
    admin_note: note || null,
    approved_by: admin.admin_id,
    approved_at: new Date().toISOString(),
  }).eq('advance_id', advanceId);

  return secureJson({ success: true, message: 'Advance approved and funds disbursed' });
}

async function handleReject(req) {
  const admin = await getAdminFromRequest(req);
  if (!admin) return secureError('Unauthorized', 401);

  const body = await req.json().catch(() => ({}));
  const { advanceId, note } = body;

  await supabase.from('advances').update({
    status: 'REJECTED',
    admin_note: note || null,
    approved_by: admin.admin_id,
  }).eq('advance_id', advanceId);

  return secureJson({ success: true });
}

// ── GET /api/admin/* ──────────────────────────────────────────────────
export async function GET(req) {
  const path = new URL(req.url).pathname;
  const admin = await getAdminFromRequest(req);
  if (!admin) return secureError('Unauthorized', 401);

  if (path.endsWith('/stats')) {
    const [
      { count: merchantCount },
      { count: consumerCount },
      { data: recentTxns = [] },
      { data: pendingAdvances = [] },
    ] = await Promise.all([
      supabase.from('merchants').select('*', { count: 'exact', head: true }),
      supabase.from('consumers').select('*', { count: 'exact', head: true }),
      supabase.from('transactions').select('amount,type,status')
        .eq('type','PAYMENT').eq('status','SETTLED')
        .gte('created_at', new Date(Date.now() - 30*86400000).toISOString()),
      supabase.from('advances').select('*').eq('status','PENDING'),
    ]);

    const totalGMV = recentTxns.reduce((s,t) => s + parseFloat(t.amount), 0);
    const { data: wallets = [] } = await supabase.from('wallets').select('balance');
    const totalFloat = wallets.reduce((s,w) => s + parseFloat(w.balance), 0);

    return secureJson({
      merchantCount: merchantCount || 0,
      consumerCount: consumerCount || 0,
      monthlyGMV: totalGMV,
      totalFloat,
      pendingAdvances: pendingAdvances.length,
      txnCount: recentTxns.length,
    });
  }

  if (path.endsWith('/merchants')) {
    const { data: merchants = [] } = await supabase.from('merchants')
      .select('merchant_id,business_name,type,location,kyc_status,status,created_at,email,phone')
      .order('created_at', { ascending: false }).limit(100);
    return secureJson({ merchants });
  }

  if (path.endsWith('/advances')) {
    const status = new URL(req.url).searchParams.get('status') || 'PENDING';
    const { data: advances = [] } = await supabase.from('advances')
      .select('*').eq('status', status).order('created_at', { ascending: false });
    return secureJson({ advances });
  }

  if (path.endsWith('/transactions')) {
    const { data: txns = [] } = await supabase.from('transactions')
      .select('*').order('created_at', { ascending: false }).limit(100);
    return secureJson({ transactions: txns });
  }

  return secureError('Not found', 404);
}
