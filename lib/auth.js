import jwt from 'jsonwebtoken';
import supabase from './db';

const SECRET = process.env.JWT_SECRET;
if (!SECRET) throw new Error('JWT_SECRET env var is required');

export function signMerchantToken(merchantId) {
  return jwt.sign({ merchantId, role: 'merchant' }, SECRET, { expiresIn: '7d' });
}

export function signConsumerToken(consumerId) {
  return jwt.sign({ consumerId, role: 'consumer' }, SECRET, { expiresIn: '7d' });
}

export function signAdminToken(adminId, role) {
  return jwt.sign({ adminId, role }, SECRET, { expiresIn: '12h' });
}

/** Extract and verify merchant from request. Returns merchant row or null. */
export async function getMerchantFromRequest(req) {
  try {
    const auth = req.headers.get('authorization');
    const token = auth?.replace('Bearer ', '');
    if (!token) return null;
    const decoded = jwt.verify(token, SECRET);
    if (decoded.role !== 'merchant') return null;
    const { data } = await supabase
      .from('merchants')
      .select('*')
      .eq('merchant_id', decoded.merchantId)
      .single();
    return data || null;
  } catch { return null; }
}

/** Extract and verify consumer from request. Returns consumer row or null. */
export async function getConsumerFromRequest(req) {
  try {
    const auth = req.headers.get('authorization');
    const token = auth?.replace('Bearer ', '');
    if (!token) return null;
    const decoded = jwt.verify(token, SECRET);
    if (decoded.role !== 'consumer') return null;
    const { data } = await supabase
      .from('consumers')
      .select('*')
      .eq('consumer_id', decoded.consumerId)
      .single();
    return data || null;
  } catch { return null; }
}

/** Extract and verify admin from request. */
export async function getAdminFromRequest(req) {
  try {
    const auth = req.headers.get('authorization');
    const token = auth?.replace('Bearer ', '');
    if (!token) return null;
    const decoded = jwt.verify(token, SECRET);
    if (!['staff','superadmin'].includes(decoded.role)) return null;
    const { data } = await supabase
      .from('admins')
      .select('*')
      .eq('admin_id', decoded.adminId)
      .single();
    return data || null;
  } catch { return null; }
}

/** Standard security headers added to every response */
export const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:;",
};

/** Wrap a response with security headers */
export function secureJson(data, status = 200) {
  return Response.json(data, { status, headers: SECURITY_HEADERS });
}

export function secureError(message, status = 400) {
  return Response.json({ error: message }, { status, headers: SECURITY_HEADERS });
}
