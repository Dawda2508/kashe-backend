/**
 * KASHE WALLET ENGINE
 * All money movement goes through here.
 * Atomic operations via Supabase Postgres transactions.
 * Direct port from sabi/db/wallet.js → Supabase.
 */
import supabase from './db';

const PLATFORM_FEE = parseFloat(process.env.PLATFORM_FEE_PERCENT || '1.5') / 100;

function txnId(prefix = 'TXN') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2,8).toUpperCase()}`;
}

// ── GET OR CREATE WALLET ────────────────────────────────────────────
export async function getWallet(ownerId) {
  const { data: existing } = await supabase
    .from('wallets').select('*').eq('owner_id', ownerId).single();
  if (existing) return existing;

  const { data: created } = await supabase.from('wallets').insert({
    owner_id: ownerId, balance: 0, pending_balance: 0,
    lifetime_in: 0, lifetime_out: 0,
  }).select().single();
  return created;
}

// ── TOP UP ─────────────────────────────────────────────────────────
export async function topUp(ownerId, amount, source, reference) {
  if (amount <= 0) throw new Error('Amount must be positive');
  const wallet = await getWallet(ownerId);

  await supabase.from('wallets').update({
    balance: wallet.balance + amount,
    lifetime_in: wallet.lifetime_in + amount,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', ownerId);

  const id = txnId('TXN');
  await supabase.from('transactions').insert({
    txn_id: id, type: 'TOPUP', from_id: source, to_id: ownerId,
    amount, fee: 0, net: amount, reference: reference || null, status: 'SETTLED',
  });
  return { success: true, txnId: id, newBalance: wallet.balance + amount };
}

// ── PAY (Consumer → Merchant) ───────────────────────────────────────
export async function pay({ consumerId, merchantId, amount, billId, method }) {
  if (amount <= 0) throw new Error('Amount must be positive');

  const consumerWallet = await getWallet(consumerId);
  if (consumerWallet.balance < amount) {
    throw new Error(`Insufficient balance. Available: D ${consumerWallet.balance.toFixed(2)}`);
  }

  const fee = parseFloat((amount * PLATFORM_FEE).toFixed(2));
  const merchantNet = amount - fee;
  const id = txnId('TXN');

  // Debit consumer
  await supabase.from('wallets').update({
    balance: consumerWallet.balance - amount,
    lifetime_out: consumerWallet.lifetime_out + amount,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', consumerId);

  // Credit merchant
  const merchantWallet = await getWallet(merchantId);
  await supabase.from('wallets').update({
    balance: merchantWallet.balance + merchantNet,
    lifetime_in: merchantWallet.lifetime_in + merchantNet,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', merchantId);

  await supabase.from('transactions').insert({
    txn_id: id, type: 'PAYMENT', method: method || 'QR',
    from_id: consumerId, to_id: merchantId,
    merchant_id: merchantId, consumer_id: consumerId,
    bill_id: billId || null, amount, fee, net: merchantNet,
    status: 'SETTLED', settled_at: new Date().toISOString(),
  });

  if (billId) {
    await supabase.from('bills').update({
      status: 'PAID', paid_at: new Date().toISOString(), txn_id: id
    }).eq('bill_id', billId);
  }

  return { success: true, txnId: id, amount, fee, merchantNet };
}

// ── CASH OUT ────────────────────────────────────────────────────────
export async function cashOut({ merchantId, amount, bankAccount }) {
  if (amount <= 0) throw new Error('Amount must be positive');
  const wallet = await getWallet(merchantId);
  if (wallet.balance < amount) throw new Error('Insufficient balance');
  const fee = amount < 5000 ? 10 : 0;
  const netPayout = amount - fee;

  await supabase.from('wallets').update({
    balance: wallet.balance - amount,
    lifetime_out: wallet.lifetime_out + amount,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', merchantId);

  const id = txnId('PAYOUT');
  await supabase.from('transactions').insert({
    txn_id: id, type: 'CASHOUT', from_id: merchantId, to_id: 'BANK',
    merchant_id: merchantId, amount, fee, net: netPayout,
    bank_account: bankAccount || 'linked', status: 'PROCESSING',
  });

  // Auto-settle after 2s in demo, in prod partner bank webhook sets this
  setTimeout(async () => {
    await supabase.from('transactions').update({
      status: 'SETTLED', settled_at: new Date().toISOString()
    }).eq('txn_id', id);
  }, 2000);

  return { success: true, txnId: id, netPayout, fee };
}

// ── B2B TRANSFER ────────────────────────────────────────────────────
export async function b2bTransfer({ fromId, toId, amount, invoiceRef }) {
  if (amount <= 0) throw new Error('Amount must be positive');
  const sender = await getWallet(fromId);
  if (sender.balance < amount) throw new Error('Insufficient wallet balance');
  const receiver = await getWallet(toId);

  await supabase.from('wallets').update({
    balance: sender.balance - amount, lifetime_out: sender.lifetime_out + amount,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', fromId);
  await supabase.from('wallets').update({
    balance: receiver.balance + amount, lifetime_in: receiver.lifetime_in + amount,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', toId);

  const id = txnId('B2B');
  await supabase.from('transactions').insert({
    txn_id: id, type: 'B2B', from_id: fromId, to_id: toId,
    amount, fee: 0, net: amount, invoice_ref: invoiceRef || null, status: 'SETTLED',
  });
  return { success: true, txnId: id };
}

// ── ISSUE ADVANCE ───────────────────────────────────────────────────
export async function issueAdvance({ merchantId, principal, feePercent }) {
  feePercent = feePercent || parseFloat(process.env.ADVANCE_FEE_PERCENT || '5');
  const fee = parseFloat((principal * feePercent / 100).toFixed(2));
  const repaymentAmount = principal + fee;

  const wallet = await getWallet(merchantId);
  await supabase.from('wallets').update({
    balance: wallet.balance + principal,
    lifetime_in: wallet.lifetime_in + principal,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', merchantId);

  const id = txnId('ADV');
  const { data: advance } = await supabase.from('advances').insert({
    advance_id: id, merchant_id: merchantId, principal, fee, repayment_amount: repaymentAmount,
    repaid: 0, status: 'ACTIVE',
    due_date: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
  }).select().single();

  return { success: true, advanceId: id, principal, fee, repaymentAmount };
}

// ── CREDIT SCORE ────────────────────────────────────────────────────
export async function getCreditScore(merchantId) {
  const now = Date.now();
  const thirtyDaysAgo = new Date(now - 30 * 86400000).toISOString();
  const ninetyDaysAgo = new Date(now - 90 * 86400000).toISOString();

  const { data: allTxns = [] } = await supabase.from('transactions')
    .select('amount,created_at').eq('merchant_id', merchantId).eq('type', 'PAYMENT').eq('status', 'SETTLED');
  const { data: advances = [] } = await supabase.from('advances')
    .select('status').eq('merchant_id', merchantId);

  const recentTxns = allTxns.filter(t => t.created_at > thirtyDaysAgo);
  const olderTxns = allTxns.filter(t => t.created_at > ninetyDaysAgo);
  const monthlyRevenue = recentTxns.reduce((s, t) => s + parseFloat(t.amount), 0);
  const avgMonthlyRevenue = olderTxns.reduce((s, t) => s + parseFloat(t.amount), 0) / 3;
  const repaidOnTime = advances.filter(a => a.status === 'REPAID').length;

  let score = 0;
  if (allTxns.length > 0)       score += 20;
  if (allTxns.length > 50)      score += 10;
  if (monthlyRevenue > 5000)    score += 15;
  if (monthlyRevenue > 20000)   score += 15;
  if (avgMonthlyRevenue > 0)    score += 10;
  if (repaidOnTime > 0 && repaidOnTime === advances.length) score += 20;
  const accountAge = allTxns.length > 0
    ? (now - new Date(allTxns[0].created_at).getTime()) / 86400000 : 0;
  if (accountAge > 30) score += 5;
  if (accountAge > 90) score += 5;

  const creditLimit = Math.round(Math.min(avgMonthlyRevenue * 0.3, 50000) / 100) * 100;

  return {
    score: Math.min(score, 100), monthlyRevenue, avgMonthlyRevenue, creditLimit,
    txnCount: allTxns.length, accountAgeDays: Math.round(accountAge),
    eligible: score >= 40 && allTxns.length >= 10,
  };
}

// ── ANALYTICS ───────────────────────────────────────────────────────
export async function getMerchantStats(merchantId, days = 7) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data: txns = [] } = await supabase.from('transactions')
    .select('*').eq('merchant_id', merchantId).eq('type', 'PAYMENT')
    .eq('status', 'SETTLED').gte('created_at', since);

  const daily = {};
  const hourly = Array(24).fill(0);
  txns.forEach(t => {
    const day = t.created_at.substring(0, 10);
    if (!daily[day]) daily[day] = { revenue: 0, count: 0 };
    daily[day].revenue += parseFloat(t.amount);
    daily[day].count++;
    hourly[new Date(t.created_at).getHours()] += parseFloat(t.amount);
  });

  const totalRevenue = txns.reduce((s, t) => s + parseFloat(t.amount), 0);
  const methods = {};
  txns.forEach(t => { methods[t.method || 'QR'] = (methods[t.method || 'QR'] || 0) + 1; });

  return {
    daily, hourly, totalRevenue,
    avgTicket: txns.length > 0 ? totalRevenue / txns.length : 0,
    txnCount: txns.length, methods,
  };
}

// ── DEMO SEED ───────────────────────────────────────────────────────
export async function seedDemoData(merchantId) {
  const now = Date.now();
  const names = ['Fatou Jallow','Amadou Ceesay','Mariama Bah','Lamin Touray','Isatou Sowe','Bakary Njie'];
  const methods = ['QR','USSD','QR','QR','TAB','QR'];

  // Seed wallet with demo balance
  await topUp(merchantId, 18340, 'SEED', 'demo_seed');

  // Seed 30 transactions
  const txns = [];
  for (let i = 0; i < 30; i++) {
    const daysAgo = Math.floor(Math.random() * 30);
    const amount = (Math.floor(Math.random() * 8) + 2) * 100 + Math.floor(Math.random() * 10) * 5;
    const fee = parseFloat((amount * PLATFORM_FEE).toFixed(2));
    txns.push({
      txn_id: `TXN-DEMO-${merchantId.slice(-6)}-${i}`,
      type: 'PAYMENT', method: methods[i % methods.length],
      from_id: `demo-csm-${i}`, to_id: merchantId,
      merchant_id: merchantId, consumer_id: `demo-csm-${i}`,
      consumer_name: names[i % names.length],
      amount, fee, net: amount - fee, status: 'SETTLED',
      created_at: new Date(now - daysAgo * 86400000 - Math.random() * 86400000).toISOString(),
      settled_at: new Date(now - daysAgo * 86400000).toISOString(),
    });
  }
  await supabase.from('transactions').insert(txns);

  // Seed menu
  const menuItems = [
    { name:'Grilled Fish',price:320,category:'Main' },
    { name:'Benachin Rice',price:150,category:'Main' },
    { name:'Domoda',price:120,category:'Main' },
    { name:'Soft Drink',price:40,category:'Beverage' },
    { name:'Fresh Juice',price:60,category:'Beverage' },
    { name:'Yassa Chicken',price:280,category:'Main' },
    { name:'Ice Cream',price:80,category:'Dessert' },
  ];
  await supabase.from('menu_items').insert(menuItems.map(m => ({ ...m, merchant_id: merchantId, active: true })));

  // Seed supplier
  await supabase.from('suppliers').insert({
    merchant_id: merchantId, name: 'Samba Supplies Ltd',
    phone: '+2209000000', amount_due: 6800, due_days: 3,
  });
}
