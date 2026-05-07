# Truck Track Real App Starter

This version is no longer just a single HTML/localStorage prototype. It has:

- Node.js + Express backend
- SQLite database file saved in `/data/truck_track.db`
- Real login authentication with hashed passwords
- JWT session tokens
- Super Admin account
- Subscriber company accounts
- 14-day free trial
- Monthly / Quarterly / Semi-Annual / Annual subscription plans
- Manual payment submission with proof upload
- Super Admin payment verification
- Optional PayMongo hosted checkout integration
- Company-separated data
- Role access:
  - Super Admin: manage subscriber companies and payments
  - Owner: users, trucks, loads, reports, subscription
  - Staff: dashboard, load monitoring, reports
  - Driver/Porter: dashboard and assigned load monitoring only

## Requirements

Install Node.js first.

Recommended: Node.js 20 LTS or newer.

## How to run on laptop

1. Extract this ZIP.
2. Open the extracted folder in VS Code.
3. Open Terminal in VS Code.
4. Run:

```bash
npm install
```

5. Copy `.env.example` and rename it to `.env`.
6. Open `.env` and change:

```env
JWT_SECRET=change_this_to_a_long_random_secret
SUPER_ADMIN_EMAIL=admin@trucktrack.local
SUPER_ADMIN_PASSWORD=ChangeMe123!
```

7. Start the app:

```bash
npm start
```

8. Open browser:

```text
http://localhost:3000
```

## First login

Default Super Admin from `.env.example`:

```text
Email: admin@trucktrack.local
Password: ChangeMe123!
```

Change this before real deployment.

## Recommended test flow

1. Login as Super Admin.
2. Add a subscriber company.
3. Logout.
4. Login using the subscriber company email/password.
5. Add Staff, Driver, and Porter accounts.
6. Add Truck.
7. Add Load and assign driver/porter.
8. Logout.
9. Login as Driver or Porter.
10. Confirm they only see Dashboard and assigned Load Monitoring.
11. Submit manual subscription payment.
12. Login as Super Admin and verify the payment.

## PayMongo setup

Manual payment works immediately. PayMongo checkout needs your own PayMongo account and secret API key.

In `.env`, add:

```env
PAYMONGO_SECRET_KEY=sk_test_or_live_your_key_here
PAYMONGO_SUCCESS_URL=http://localhost:3000/?payment=success
PAYMONGO_CANCEL_URL=http://localhost:3000/?payment=cancelled
```

Then restart:

```bash
npm start
```

Important: For full automatic activation after online payment, configure PayMongo webhooks in production. This starter creates the checkout session and stores the payment record, but Super Admin verification is still available as a safe fallback.

## Deploy online

For real paying customers, deploy the backend to a server/cloud platform and use a production database. SQLite is okay for testing and small demos, but PostgreSQL or MySQL is better for many companies/users.

Suggested production stack:

- Frontend + backend: Render, Railway, Fly.io, DigitalOcean, or VPS
- Database: PostgreSQL or MySQL
- Payments: PayMongo Checkout + Webhooks
- Domain: your own domain name
- HTTPS: required

## Security reminders

Before real launch:

- Change `JWT_SECRET`
- Change Super Admin email/password
- Use HTTPS
- Use a production database
- Add password reset
- Add email verification
- Add audit logs
- Add automated payment webhook verification
- Back up the database regularly
