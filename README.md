# Kashe API v2 — Setup Guide
## From zero to live backend in 30 minutes

---

## What's in this package

This is the **complete Next.js API backend** for Kashe. It replaces the
missing API layer on your Vercel deployment.

Every route from the go-live audit is here:
- ✅ `/api/health` — status check
- ✅ `/api/merchant/register` — with rate limiting (5/hr per IP)
- ✅ `/api/merchant/login` — with rate limiting (10/15min per IP)
- ✅ `/api/merchant/me` — profile + wallet + stats
- ✅ `/api/wallet` — balance + pending
- ✅ `/api/wallet/cashout` — cash out to bank
- ✅ `/api/wallet/bank-transfer` — transfer to any Gambian bank
- ✅ `/api/wallet/topup` — top up wallet
- ✅ `/api/transactions` — full history
- ✅ `/api/analytics` — daily/hourly stats
- ✅ `/api/credit` — credit score engine
- ✅ `/api/credit/apply` — apply for advance
- ✅ `/api/bills/create` — dynamic QR bill with real QR image
- ✅ `/api/bills/static-qr` — merchant static QR
- ✅ `/api/menu` — menu items CRUD
- ✅ `/api/suppliers` — supplier management
- ✅ `/api/consumer/register` — consumer wallet
- ✅ `/api/consumer/login` — consumer auth
- ✅ `/api/consumer/wallet` — consumer balance
- ✅ `/api/consumer/pay/:billId` — pay a merchant QR
- ✅ `/api/admin/login` — admin console auth
- ✅ `/api/admin/stats` — platform KPIs
- ✅ `/api/admin/merchants` — merchant directory
- ✅ `/api/admin/advances` — loan approval queue
- ✅ `/api/admin/approve` — approve advance + disburse
- ✅ `/api/admin/reject` — reject advance

Security:
- ✅ Rate limiting on all auth endpoints
- ✅ Security headers on every response (X-Frame-Options, CSP, etc.)
- ✅ JWT authentication with 7-day expiry
- ✅ Bcrypt password hashing (12 rounds)
- ✅ Input validation on all routes
- ✅ Negative amount rejected
- ✅ Double-payment blocked (idempotency on bills)

---

## Step 1 — Set up Supabase (5 minutes)

1. Go to **supabase.com** → Sign up free → New project
2. Give it a name (e.g. "kashe-prod"), pick a region closest to Gambia
   (eu-west-1 or eu-central-1 are closest)
3. Wait ~2 minutes for the project to provision
4. Go to **SQL Editor** in your Supabase dashboard
5. Paste the entire SQL block from `lib/db.js` (the comment block at the bottom)
   and click Run — this creates all tables
6. Go to **Settings → API**:
   - Copy the **Project URL** → `SUPABASE_URL`
   - Copy the **service_role** key (NOT anon key) → `SUPABASE_SERVICE_KEY`

---

## Step 2 — Add to your Vercel project (5 minutes)

Option A — Add API files to your existing v0 project:
1. In your v0.app project, go to Files
2. Create the folder structure: `app/api/...`
3. Copy each route file from this package into the matching path
4. Copy `lib/db.js`, `lib/auth.js`, `lib/wallet.js`, `lib/rateLimit.js`
5. Copy `middleware.js` to your project root

Option B — Deploy as a separate Vercel project:
1. Download this package
2. Push to a new GitHub repo
3. Import into Vercel
4. Add environment variables (Step 3)
5. Update your frontend to point to the new API URL

---

## Step 3 — Environment variables in Vercel (5 minutes)

1. Vercel dashboard → your project → Settings → Environment Variables
2. Add each variable from `.env.example`
3. Required minimum to go live:
   ```
   SUPABASE_URL          (from Step 1)
   SUPABASE_SERVICE_KEY  (from Step 1)
   JWT_SECRET            (generate: openssl rand -hex 32)
   NEXT_PUBLIC_BASE_URL  = https://kashe-app.vercel.app
   DEMO_MODE             = true (for now)
   ```
4. Click Save → Vercel auto-redeploys

---

## Step 4 — Verify it works (2 minutes)

Open your browser console at kashe-app.vercel.app and run:

```javascript
const r = await fetch('/api/health');
const d = await r.json();
console.log(d);
// Should show: { ok: true, db: 'connected', mode: 'demo' }
```

If `db: 'connected'` — you're live.

---

## Step 5 — Change admin password

The default admin account is:
- Email: `admin@kashe.gm`
- Password: `kashe2026`

**Change this immediately** by running in Supabase SQL editor:
```sql
update admins
set password_hash = crypt('YOUR_NEW_PASSWORD', gen_salt('bf', 12))
where email = 'admin@kashe.gm';
```

---

## Step 6 — Go live with real payments (when ready)

1. Get Flutterwave live keys from flutterwave.com
2. Get Africa's Talking live keys for Gambia SMS
3. Set `DEMO_MODE=false` in Vercel env vars
4. Redeploy

---

## Default admin credentials
- URL: kashe-app.vercel.app/admin
- Email: admin@kashe.gm
- Password: kashe2026 ← CHANGE THIS

---

*Kashe Technologies Ltd · Banjul, The Gambia · Confidential*
