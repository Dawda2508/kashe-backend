import { secureJson } from '../../../lib/auth';
import supabase from '../../../lib/db';

export async function GET() {
  // Quick DB connectivity check
  const { error } = await supabase.from('merchants').select('merchant_id').limit(1);
  return secureJson({
    ok: true,
    status: 'online',
    db: error ? 'error' : 'connected',
    mode: process.env.DEMO_MODE === 'true' ? 'demo' : 'live',
    version: '2.0.0',
    timestamp: new Date().toISOString(),
  });
}
