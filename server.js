import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import cron from 'node-cron';
import db, { initDb } from './db.js';
import { fetchBergParts, fetchMoskvorechieParts } from './services/suppliers.js';

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret_in_prod';

app.use(helmet());
app.use(cors({ origin: true }));
app.use(express.json({ limit: '100kb' }));
app.use(express.static('public'));

initDb();

const authAttempts = new Map();
function loginRateLimit(req, res, next) {
  const key = req.ip;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 10;
  const item = authAttempts.get(key) || { count: 0, start: now };
  if (now - item.start > windowMs) {
    authAttempts.set(key, { count: 1, start: now });
    return next();
  }

  if (item.count >= maxAttempts) {
    return res.status(429).json({ error: 'Слишком много попыток входа. Повторите позже.' });
  }

  item.count += 1;
  authAttempts.set(key, item);
  next();
}

function auth(requiredRoles = []) {
  return (req, res, next) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : null;
      if (!token) return res.status(401).json({ error: 'Требуется авторизация' });

      const payload = jwt.verify(token, JWT_SECRET);
      req.user = payload;

      if (requiredRoles.length > 0 && !requiredRoles.includes(payload.role)) {
        return res.status(403).json({ error: 'Недостаточно прав' });
      }
      next();
    } catch {
      return res.status(401).json({ error: 'Неверный токен' });
    }
  };
}

function assertNonEmpty(value, fieldName) {
  if (!value || !String(value).trim()) throw new Error(`Поле ${fieldName} обязательно`);
}

function getMarkupPercent() {
  const settings = db.prepare('SELECT markup_percent FROM settings WHERE id = 1').get();
  return settings?.markup_percent ?? 15;
}

function applyMarkup(basePrice) {
  const markup = getMarkupPercent();
  return Number((basePrice * (1 + markup / 100)).toFixed(2));
}

function upsertProducts(items, provider) {
  const upsert = db.prepare(`
    INSERT INTO products (supplier, supplier_sku, name, base_price, final_price, stock, updated_at)
    VALUES (@supplier, @supplier_sku, @name, @base_price, @final_price, @stock, CURRENT_TIMESTAMP)
    ON CONFLICT(supplier, supplier_sku) DO UPDATE SET
      name = excluded.name,
      base_price = excluded.base_price,
      final_price = excluded.final_price,
      stock = excluded.stock,
      updated_at = CURRENT_TIMESTAMP
  `);

  const tx = db.transaction(() => {
    for (const item of items) {
      upsert.run({ ...item, final_price: applyMarkup(item.base_price) });
    }
    db.prepare('INSERT INTO sync_logs (provider, records_count) VALUES (?, ?)').run(provider, items.length);
  });

  tx();
}

async function syncSuppliers() {
  const [mosParts, bergParts] = await Promise.all([
    fetchMoskvorechieParts(),
    fetchBergParts()
  ]);
  upsertProducts(mosParts, 'moskvorechie');
  upsertProducts(bergParts, 'berg');
}

await syncSuppliers();
cron.schedule('0 */12 * * *', async () => {
  try {
    await syncSuppliers();
    console.log('Supplier sync finished');
  } catch (err) {
    console.error('Supplier sync failed', err);
  }
});

app.post('/api/auth/login', loginRateLimit, (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT id, email, password_hash, role FROM users WHERE email = ?').get(email);

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Неверный email или пароль' });
  }

  const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, role: user.role, email: user.email });
});

app.post('/api/auth/change-password', auth(['admin', 'support', 'manager']), (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword || String(newPassword).length < 8) {
    return res.status(400).json({ error: 'Неверные данные для смены пароля' });
  }

  const user = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!user || !bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: 'Текущий пароль неверный' });
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(hash, req.user.id);
  return res.json({ message: 'Пароль обновлен' });
});

app.get('/api/catalog', (req, res) => {
  const q = (req.query.q || '').toString().trim();
  const supplier = (req.query.supplier || '').toString().trim();

  const rows = db.prepare(`
    SELECT id, supplier, supplier_sku, name, final_price, stock, updated_at
    FROM products
    WHERE (? = '' OR name LIKE '%' || ? || '%')
      AND (? = '' OR supplier = ?)
    ORDER BY updated_at DESC
  `).all(q, q, supplier, supplier);

  res.json(rows);
});

app.post('/api/orders', (req, res) => {
  const { customerName, customerPhone, city, address, comment, items } = req.body;

  try {
    assertNonEmpty(customerName, 'customerName');
    assertNonEmpty(customerPhone, 'customerPhone');
    assertNonEmpty(city, 'city');
    assertNonEmpty(address, 'address');
    if (!Array.isArray(items) || items.length === 0) throw new Error('Добавьте товары в заказ');
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const getProduct = db.prepare('SELECT id, final_price, stock FROM products WHERE id = ?');
  const insertOrder = db.prepare(`
    INSERT INTO orders (customer_name, customer_phone, city, address, comment, total_price)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertItem = db.prepare('INSERT INTO order_items (order_id, product_id, quantity, price) VALUES (?, ?, ?, ?)');
  const updateStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

  let result;
  const tx = db.transaction(() => {
    let total = 0;

    for (const it of items) {
      const product = getProduct.get(it.productId);
      if (!product) throw new Error(`Товар ${it.productId} не найден`);
      if (it.quantity <= 0 || it.quantity > product.stock) {
        throw new Error(`Недостаточно остатка для товара ${it.productId}`);
      }
      total += product.final_price * it.quantity;
    }

    result = insertOrder.run(customerName, customerPhone, city, address, comment || '', Number(total.toFixed(2)));
    for (const it of items) {
      const product = getProduct.get(it.productId);
      insertItem.run(result.lastInsertRowid, it.productId, it.quantity, product.final_price);
      updateStock.run(it.quantity, it.productId);
    }
  });

  try {
    tx();
    res.status(201).json({ orderId: result.lastInsertRowid, message: 'Заказ принят' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/support/requests', (req, res) => {
  const { customerName, customerPhone, message } = req.body;
  try {
    assertNonEmpty(customerName, 'customerName');
    assertNonEmpty(customerPhone, 'customerPhone');
    assertNonEmpty(message, 'message');
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const info = db.prepare(
    'INSERT INTO support_requests (customer_name, customer_phone, message) VALUES (?, ?, ?)'
  ).run(customerName, customerPhone, message);
  return res.status(201).json({ id: info.lastInsertRowid, message: 'Заявка в поддержку отправлена' });
});

app.get('/api/admin/overview', auth(['admin', 'manager', 'support']), (req, res) => {
  const stats = {
    products: db.prepare('SELECT COUNT(*) as count FROM products').get().count,
    orders: db.prepare('SELECT COUNT(*) as count FROM orders').get().count,
    pendingOrders: db.prepare("SELECT COUNT(*) as count FROM orders WHERE status = 'new'").get().count,
    supportRequests: db.prepare("SELECT COUNT(*) as count FROM support_requests WHERE status != 'resolved'").get().count,
    lastSync: db.prepare('SELECT synced_at FROM sync_logs ORDER BY id DESC LIMIT 1').get()?.synced_at || null
  };
  res.json(stats);
});

app.get('/api/admin/settings', auth(['admin', 'manager']), (req, res) => {
  res.json(db.prepare('SELECT markup_percent, support_email, support_phone FROM settings WHERE id = 1').get());
});

app.put('/api/admin/settings', auth(['admin']), (req, res) => {
  const { markupPercent, supportEmail, supportPhone } = req.body;
  if (typeof markupPercent !== 'number' || markupPercent < 0 || markupPercent > 200) {
    return res.status(400).json({ error: 'Наценка должна быть числом от 0 до 200' });
  }

  db.prepare(`
    UPDATE settings
    SET markup_percent = ?,
        support_email = COALESCE(?, support_email),
        support_phone = COALESCE(?, support_phone)
    WHERE id = 1
  `).run(markupPercent, supportEmail || null, supportPhone || null);

  db.prepare('UPDATE products SET final_price = ROUND(base_price * (1 + ?/100), 2)').run(markupPercent);
  res.json({ message: 'Настройки обновлены' });
});

app.get('/api/admin/users', auth(['admin']), (req, res) => {
  const users = db.prepare('SELECT id, email, role, created_at, updated_at FROM users ORDER BY id ASC').all();
  res.json(users);
});

app.post('/api/admin/users', auth(['admin']), (req, res) => {
  const { email, password, role } = req.body;
  if (!email || !password || String(password).length < 8 || !['admin', 'support', 'manager'].includes(role)) {
    return res.status(400).json({ error: 'Некорректные данные пользователя' });
  }

  try {
    const hash = bcrypt.hashSync(password, 10);
    const info = db.prepare('INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)').run(email, hash, role);
    res.status(201).json({ id: info.lastInsertRowid, email, role });
  } catch {
    res.status(409).json({ error: 'Пользователь с таким email уже существует' });
  }
});

app.get('/api/admin/orders', auth(['admin', 'manager', 'support']), (req, res) => {
  const orders = db.prepare(`
    SELECT id, customer_name, customer_phone, city, address, total_price, status, created_at
    FROM orders
    ORDER BY created_at DESC
  `).all();
  res.json(orders);
});

app.put('/api/admin/orders/:id/status', auth(['admin', 'manager', 'support']), (req, res) => {
  const allowed = ['new', 'processing', 'done', 'cancelled'];
  const { status } = req.body;
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Некорректный статус' });

  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ message: 'Статус обновлён' });
});

app.get('/api/admin/support/requests', auth(['admin', 'support']), (req, res) => {
  const rows = db.prepare(
    'SELECT id, customer_name, customer_phone, message, status, created_at, updated_at FROM support_requests ORDER BY created_at DESC'
  ).all();
  res.json(rows);
});

app.put('/api/admin/support/requests/:id/status', auth(['admin', 'support']), (req, res) => {
  const { status } = req.body;
  if (!['new', 'in_progress', 'resolved'].includes(status)) {
    return res.status(400).json({ error: 'Некорректный статус заявки' });
  }

  db.prepare('UPDATE support_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, req.params.id);
  res.json({ message: 'Статус заявки обновлён' });
});

app.listen(PORT, () => {
  console.log(`DKParts started on http://localhost:${PORT}`);
  console.log('Default admin: admin@dkparts.local / Admin123!ChangeMe');
});
