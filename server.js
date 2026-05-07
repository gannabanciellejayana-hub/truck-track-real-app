require('dotenv').config();

const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const axios = require('axios');
const Database = require('better-sqlite3');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'dev_only_change_me';
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
const DB_FILE = process.env.DB_FILE || './data/truck_track.db';

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
fs.mkdirSync(path.join(__dirname, 'uploads', 'payment-proofs'), { recursive: true });

const db = new Database(DB_FILE);
db.pragma('foreign_keys = ON');

function nowIso() {
  return new Date().toISOString();
}

function addDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function comparePassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

function money(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function initializeDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT,
      address TEXT,
      status TEXT NOT NULL DEFAULT 'trial',
      plan TEXT NOT NULL DEFAULT 'trial',
      trial_ends_at TEXT,
      subscription_ends_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('superadmin','owner','staff','driver','porter')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      plan TEXT NOT NULL,
      amount INTEGER NOT NULL,
      months INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      start_at TEXT,
      end_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      subscription_id INTEGER,
      plan TEXT NOT NULL,
      amount INTEGER NOT NULL,
      method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reference_no TEXT,
      proof_file TEXT,
      paymongo_checkout_id TEXT,
      paymongo_checkout_url TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      verified_at TEXT,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      user_id INTEGER,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('driver','porter','staff')),
      phone TEXT,
      salary_type TEXT DEFAULT 'percentage',
      salary_rate REAL DEFAULT 0,
      assigned_driver_id INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (assigned_driver_id) REFERENCES employees(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS trucks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      plate_no TEXT NOT NULL,
      truck_name TEXT,
      capacity TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS loads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      load_date TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      material TEXT NOT NULL,
      quarry_source TEXT,
      delivery_location TEXT,
      truck_id INTEGER,
      driver_id INTEGER,
      porter_id INTEGER,
      quantity REAL NOT NULL DEFAULT 1,
      quarry_cost REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      other_expenses REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Pending',
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      amount_paid REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
      FOREIGN KEY (truck_id) REFERENCES trucks(id) ON DELETE SET NULL,
      FOREIGN KEY (driver_id) REFERENCES employees(id) ON DELETE SET NULL,
      FOREIGN KEY (porter_id) REFERENCES employees(id) ON DELETE SET NULL
    );
  `);

  const adminEmail = process.env.SUPER_ADMIN_EMAIL || 'admin@trucktrack.local';
  const adminPassword = process.env.SUPER_ADMIN_PASSWORD || 'ChangeMe123!';
  const admin = db.prepare('SELECT id FROM users WHERE role = ? LIMIT 1').get('superadmin');
  if (!admin) {
    db.prepare(`INSERT INTO users (company_id, name, email, password_hash, role, is_active, created_at)
      VALUES (NULL, ?, ?, ?, 'superadmin', 1, ?)`).run('Truck Track Super Admin', adminEmail, hashPassword(adminPassword), nowIso());
    console.log(`Super Admin created: ${adminEmail} / ${adminPassword}`);
  }
}

initializeDatabase();

app.use(cors());
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, path.join(__dirname, 'uploads', 'payment-proofs')),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `proof_${Date.now()}_${Math.round(Math.random() * 1e9)}${ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024 }
});

const PLANS = {
  monthly: { label: 'Monthly', amount: 799, months: 1 },
  quarterly: { label: 'Quarterly', amount: 2397, months: 3 },
  semi_annual: { label: 'Semi-Annual', amount: 4794, months: 6 },
  annual: { label: 'Annual', amount: 9588, months: 12 }
};

function signToken(user) {
  return jwt.sign({ id: user.id, company_id: user.company_id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: '12h' });
}

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token.' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, company_id, name, email, role, is_active FROM users WHERE id = ?').get(decoded.id);
    if (!user || !user.is_active) return res.status(401).json({ error: 'Inactive or invalid user.' });
    req.user = user;
    next();
  } catch (err) {
    res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Access denied.' });
    next();
  };
}

function requireCompany(req, res, next) {
  if (!req.user.company_id) return res.status(400).json({ error: 'This action requires a company account.' });
  next();
}

function checkSubscription(req, res, next) {
  if (req.user.role === 'superadmin') return next();
  const company = db.prepare('SELECT status, trial_ends_at, subscription_ends_at FROM companies WHERE id = ?').get(req.user.company_id);
  if (!company) return res.status(403).json({ error: 'Company not found.' });
  const today = new Date();
  const trialOk = company.status === 'trial' && company.trial_ends_at && new Date(company.trial_ends_at) >= today;
  const activeOk = company.status === 'active' && company.subscription_ends_at && new Date(company.subscription_ends_at) >= today;
  if (!trialOk && !activeOk) {
    db.prepare('UPDATE companies SET status = ? WHERE id = ?').run('expired', req.user.company_id);
    return res.status(402).json({ error: 'Subscription expired. Please renew to continue.' });
  }
  next();
}

function getEmployeeIdByUser(userId) {
  const emp = db.prepare('SELECT id FROM employees WHERE user_id = ?').get(userId);
  return emp ? emp.id : null;
}

app.get('/api/health', (req, res) => res.json({ ok: true, app: 'Truck Track Real App', time: nowIso() }));

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase());
  if (!user || !comparePassword(password || '', user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (!user.is_active) return res.status(403).json({ error: 'Account is disabled.' });
  const safeUser = { id: user.id, company_id: user.company_id, name: user.name, email: user.email, role: user.role };
  res.json({ token: signToken(user), user: safeUser });
});

app.get('/api/me', auth, (req, res) => {
  const company = req.user.company_id ? db.prepare('SELECT * FROM companies WHERE id = ?').get(req.user.company_id) : null;
  res.json({ user: req.user, company });
});

app.post('/api/superadmin/companies', auth, requireRole('superadmin'), (req, res) => {
  const { name, email, phone, address, owner_password } = req.body;
  if (!name || !email || !owner_password) return res.status(400).json({ error: 'Company name, email, and owner password are required.' });
  const emailClean = String(email).trim().toLowerCase();
  const tx = db.transaction(() => {
    const info = db.prepare(`INSERT INTO companies (name, email, phone, address, status, plan, trial_ends_at, subscription_ends_at, created_at)
      VALUES (?, ?, ?, ?, 'trial', 'trial', ?, NULL, ?)`).run(name, emailClean, phone || '', address || '', addDays(14), nowIso());
    db.prepare(`INSERT INTO users (company_id, name, email, password_hash, role, is_active, created_at)
      VALUES (?, ?, ?, ?, 'owner', 1, ?)`).run(info.lastInsertRowid, `${name} Owner`, emailClean, hashPassword(owner_password), nowIso());
    return info.lastInsertRowid;
  });
  const companyId = tx();
  res.json({ ok: true, company: db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) });
});

app.get('/api/superadmin/companies', auth, requireRole('superadmin'), (req, res) => {
  const rows = db.prepare('SELECT * FROM companies ORDER BY created_at DESC').all();
  res.json(rows);
});

app.put('/api/superadmin/companies/:id', auth, requireRole('superadmin'), (req, res) => {
  const { name, email, phone, address, status, plan, subscription_ends_at } = req.body;
  db.prepare(`UPDATE companies SET name = ?, email = ?, phone = ?, address = ?, status = ?, plan = ?, subscription_ends_at = ? WHERE id = ?`)
    .run(name, String(email).trim().toLowerCase(), phone || '', address || '', status, plan, subscription_ends_at || null, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/superadmin/companies/:id', auth, requireRole('superadmin'), (req, res) => {
  db.prepare('DELETE FROM companies WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/superadmin/payments', auth, requireRole('superadmin'), (req, res) => {
  const rows = db.prepare(`SELECT p.*, c.name AS company_name FROM payments p JOIN companies c ON c.id = p.company_id ORDER BY p.created_at DESC`).all();
  res.json(rows);
});

app.post('/api/superadmin/payments/:id/verify', auth, requireRole('superadmin'), (req, res) => {
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  const plan = PLANS[payment.plan];
  if (!plan) return res.status(400).json({ error: 'Invalid plan.' });
  const start = nowIso();
  const end = addDays(plan.months * 30);
  const tx = db.transaction(() => {
    const sub = db.prepare(`INSERT INTO subscriptions (company_id, plan, amount, months, status, start_at, end_at, created_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`).run(payment.company_id, payment.plan, payment.amount, plan.months, start, end, nowIso());
    db.prepare('UPDATE payments SET status = ?, subscription_id = ?, verified_at = ? WHERE id = ?')
      .run('verified', sub.lastInsertRowid, nowIso(), payment.id);
    db.prepare('UPDATE companies SET status = ?, plan = ?, subscription_ends_at = ? WHERE id = ?')
      .run('active', payment.plan, end, payment.company_id);
  });
  tx();
  res.json({ ok: true, end_at: end });
});

app.get('/api/plans', (req, res) => res.json(PLANS));

app.post('/api/company/payments/manual', auth, requireCompany, upload.single('proof'), (req, res) => {
  const { plan, method, reference_no, notes } = req.body;
  const selected = PLANS[plan];
  if (!selected) return res.status(400).json({ error: 'Invalid plan.' });
  const proofPath = req.file ? `/uploads/payment-proofs/${req.file.filename}` : null;
  const info = db.prepare(`INSERT INTO payments (company_id, plan, amount, method, status, reference_no, proof_file, notes, created_at)
    VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)`).run(req.user.company_id, plan, selected.amount, method || 'manual', reference_no || '', proofPath, notes || '', nowIso());
  res.json({ ok: true, payment_id: info.lastInsertRowid, message: 'Payment submitted. Super Admin must verify it.' });
});

app.post('/api/company/payments/paymongo-checkout', auth, requireCompany, async (req, res) => {
  const { plan } = req.body;
  const selected = PLANS[plan];
  if (!selected) return res.status(400).json({ error: 'Invalid plan.' });
  const key = process.env.PAYMONGO_SECRET_KEY;
  if (!key) return res.status(400).json({ error: 'PAYMONGO_SECRET_KEY is not configured yet. Use manual payment first or add your PayMongo key in .env.' });

  const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(req.user.company_id);
  const amountInCentavos = selected.amount * 100;
  try {
    const response = await axios.post('https://api.paymongo.com/v1/checkout_sessions', {
      data: {
        attributes: {
          billing: { name: company.name, email: company.email },
          send_email_receipt: true,
          show_description: true,
          show_line_items: true,
          description: `Truck Track ${selected.label} Subscription`,
          line_items: [{
            currency: 'PHP',
            amount: amountInCentavos,
            name: `Truck Track ${selected.label} Plan`,
            quantity: 1
          }],
          payment_method_types: ['gcash', 'paymaya', 'card'],
          success_url: process.env.PAYMONGO_SUCCESS_URL || `${APP_URL}/?payment=success`,
          cancel_url: process.env.PAYMONGO_CANCEL_URL || `${APP_URL}/?payment=cancelled`
        }
      }
    }, {
      auth: { username: key, password: '' },
      headers: { 'Content-Type': 'application/json' }
    });
    const checkout = response.data.data;
    const checkoutUrl = checkout.attributes.checkout_url;
    const info = db.prepare(`INSERT INTO payments (company_id, plan, amount, method, status, paymongo_checkout_id, paymongo_checkout_url, created_at)
      VALUES (?, ?, ?, 'paymongo', 'pending', ?, ?, ?)`).run(req.user.company_id, plan, selected.amount, checkout.id, checkoutUrl, nowIso());
    res.json({ ok: true, payment_id: info.lastInsertRowid, checkout_url: checkoutUrl });
  } catch (err) {
    const details = err.response?.data || err.message;
    res.status(400).json({ error: 'Unable to create PayMongo checkout session.', details });
  }
});

app.get('/api/dashboard', auth, requireCompany, checkSubscription, (req, res) => {
  let where = 'WHERE company_id = ?';
  const params = [req.user.company_id];
  if (req.user.role === 'driver') {
    where += ' AND driver_id = ?';
    params.push(getEmployeeIdByUser(req.user.id) || 0);
  }
  if (req.user.role === 'porter') {
    where += ' AND porter_id = ?';
    params.push(getEmployeeIdByUser(req.user.id) || 0);
  }
  const loads = db.prepare(`SELECT * FROM loads ${where}`).all(...params);
  const totalLoads = loads.length;
  const totalIncome = money(loads.reduce((sum, l) => sum + Number(l.quantity) * Number(l.selling_price), 0));
  const totalExpenses = money(loads.reduce((sum, l) => sum + Number(l.quantity) * Number(l.quarry_cost) + Number(l.other_expenses), 0));
  const totalPaid = money(loads.reduce((sum, l) => sum + Number(l.amount_paid), 0));
  res.json({ totalLoads, totalIncome, totalExpenses, netProfit: money(totalIncome - totalExpenses), totalPaid, receivables: money(totalIncome - totalPaid) });
});

app.post('/api/users', auth, requireCompany, checkSubscription, requireRole('owner'), (req, res) => {
  const { name, email, password, role, phone, salary_type, salary_rate, assigned_driver_id } = req.body;
  if (!['staff','driver','porter'].includes(role)) return res.status(400).json({ error: 'Owner can only create staff, driver, or porter accounts.' });
  const tx = db.transaction(() => {
    const user = db.prepare(`INSERT INTO users (company_id, name, email, password_hash, role, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)`).run(req.user.company_id, name, String(email).trim().toLowerCase(), hashPassword(password), role, nowIso());
    db.prepare(`INSERT INTO employees (company_id, user_id, name, role, phone, salary_type, salary_rate, assigned_driver_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(req.user.company_id, user.lastInsertRowid, name, role, phone || '', salary_type || 'percentage', Number(salary_rate || 0), assigned_driver_id || null, nowIso());
    return user.lastInsertRowid;
  });
  const userId = tx();
  res.json({ ok: true, user_id: userId });
});

app.get('/api/users', auth, requireCompany, checkSubscription, requireRole('owner'), (req, res) => {
  const rows = db.prepare('SELECT id, company_id, name, email, role, is_active, created_at FROM users WHERE company_id = ? ORDER BY created_at DESC').all(req.user.company_id);
  res.json(rows);
});

app.get('/api/employees', auth, requireCompany, checkSubscription, (req, res) => {
  const rows = db.prepare('SELECT * FROM employees WHERE company_id = ? ORDER BY created_at DESC').all(req.user.company_id);
  res.json(rows);
});

app.post('/api/trucks', auth, requireCompany, checkSubscription, requireRole('owner','staff'), (req, res) => {
  const { plate_no, truck_name, capacity, status } = req.body;
  const info = db.prepare(`INSERT INTO trucks (company_id, plate_no, truck_name, capacity, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(req.user.company_id, plate_no, truck_name || '', capacity || '', status || 'active', nowIso());
  res.json({ ok: true, id: info.lastInsertRowid });
});

app.get('/api/trucks', auth, requireCompany, checkSubscription, (req, res) => {
  const rows = db.prepare('SELECT * FROM trucks WHERE company_id = ? ORDER BY created_at DESC').all(req.user.company_id);
  res.json(rows);
});

app.post('/api/loads', auth, requireCompany, checkSubscription, requireRole('owner','staff'), (req, res) => {
  const b = req.body;
  const info = db.prepare(`INSERT INTO loads (company_id, load_date, customer_name, material, quarry_source, delivery_location, truck_id, driver_id, porter_id, quantity, quarry_cost, selling_price, other_expenses, status, payment_status, amount_paid, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      req.user.company_id,
      b.load_date || nowIso().slice(0,10),
      b.customer_name,
      b.material,
      b.quarry_source || '',
      b.delivery_location || '',
      b.truck_id || null,
      b.driver_id || null,
      b.porter_id || null,
      Number(b.quantity || 1),
      Number(b.quarry_cost || 0),
      Number(b.selling_price || 0),
      Number(b.other_expenses || 0),
      b.status || 'Pending',
      b.payment_status || 'Unpaid',
      Number(b.amount_paid || 0),
      nowIso()
    );
  res.json({ ok: true, id: info.lastInsertRowid });
});

app.get('/api/loads', auth, requireCompany, checkSubscription, (req, res) => {
  let where = 'WHERE l.company_id = ?';
  const params = [req.user.company_id];
  if (req.user.role === 'driver') {
    where += ' AND l.driver_id = ?';
    params.push(getEmployeeIdByUser(req.user.id) || 0);
  }
  if (req.user.role === 'porter') {
    where += ' AND l.porter_id = ?';
    params.push(getEmployeeIdByUser(req.user.id) || 0);
  }
  const rows = db.prepare(`
    SELECT l.*, t.plate_no, d.name AS driver_name, p.name AS porter_name,
           (l.quantity * l.selling_price) AS total_amount,
           ((l.quantity * l.selling_price) - (l.quantity * l.quarry_cost) - l.other_expenses) AS profit
    FROM loads l
    LEFT JOIN trucks t ON t.id = l.truck_id
    LEFT JOIN employees d ON d.id = l.driver_id
    LEFT JOIN employees p ON p.id = l.porter_id
    ${where}
    ORDER BY l.load_date DESC, l.id DESC
  `).all(...params);
  res.json(rows);
});

app.put('/api/loads/:id/status', auth, requireCompany, checkSubscription, (req, res) => {
  const { status, payment_status, amount_paid } = req.body;
  const load = db.prepare('SELECT * FROM loads WHERE id = ? AND company_id = ?').get(req.params.id, req.user.company_id);
  if (!load) return res.status(404).json({ error: 'Load not found.' });
  if (req.user.role === 'driver' && load.driver_id !== getEmployeeIdByUser(req.user.id)) return res.status(403).json({ error: 'Not your assigned load.' });
  if (req.user.role === 'porter' && load.porter_id !== getEmployeeIdByUser(req.user.id)) return res.status(403).json({ error: 'Not your assigned load.' });
  db.prepare('UPDATE loads SET status = COALESCE(?, status), payment_status = COALESCE(?, payment_status), amount_paid = COALESCE(?, amount_paid) WHERE id = ?')
    .run(status || null, payment_status || null, amount_paid === undefined ? null : Number(amount_paid), req.params.id);
  res.json({ ok: true });
});

app.get('/api/reports/monthly', auth, requireCompany, checkSubscription, requireRole('owner','staff'), (req, res) => {
  const rows = db.prepare(`
    SELECT substr(load_date, 1, 7) AS month,
           COUNT(*) AS loads,
           SUM(quantity * selling_price) AS income,
           SUM(quantity * quarry_cost + other_expenses) AS expenses,
           SUM((quantity * selling_price) - (quantity * quarry_cost) - other_expenses) AS profit
    FROM loads WHERE company_id = ? GROUP BY substr(load_date, 1, 7) ORDER BY month DESC
  `).all(req.user.company_id);
  res.json(rows);
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Truck Track running on ${APP_URL}`);
});
