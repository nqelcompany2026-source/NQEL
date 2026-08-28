const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { load, save } = require('../config/database');
const { authMiddleware, adminOnly } = require('../middleware/auth');
const { uploadIdCard } = require('../middleware/upload');
const { randomUUID: uuidv4 } = require('crypto');

// ======= DRIVER: Upload ID card =======
// POST /api/users/id-card
router.post('/id-card', authMiddleware, uploadIdCard.fields([
  { name: 'idFront', maxCount: 1 },
  { name: 'idBack', maxCount: 1 }
]), (req, res) => {
  try {
    if (req.user.role !== 'driver') {
      return res.status(403).json({ success: false, message: 'هذا الطلب للمناديب فقط.' });
    }
    if (!req.files?.idFront?.[0]) {
      return res.status(400).json({ success: false, message: 'صورة البطاقة الأمامية مطلوبة.' });
    }

    const db = load();
    const idx = db.users.findIndex(u => u.id === req.user.id);

    db.users[idx].idCardFront = `/uploads/id-cards/${req.files.idFront[0].filename}`;
    db.users[idx].idCardBack  = req.files?.idBack?.[0] ? `/uploads/id-cards/${req.files.idBack[0].filename}` : null;
    db.users[idx].idCardUploaded = true;
    db.users[idx].idCardStatus = 'pending_review';

    // Notify admins
    const admins = db.users.filter(u => u.role === 'admin');
    admins.forEach(admin => {
      db.notifications.push({
        id: uuidv4(),
        userId: admin.id,
        type: 'id_card_submitted',
        title: 'طلب تحقق هوية جديد 🪪',
        message: `المندوب ${req.user.name} رفع صورة بطاقة هويته. يرجى المراجعة.`,
        targetUserId: req.user.id,
        read: false,
        createdAt: new Date().toISOString(),
      });
    });

    save(db);
    res.json({ success: true, message: 'تم رفع صورة البطاقة بنجاح! سيتم مراجعتها خلال 24 ساعة.' });

  } catch (err) {
    console.error('[ID CARD UPLOAD ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= ADMIN: Approve driver ID =======
// PUT /api/users/:id/approve
router.put('/:id/approve', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const idx = db.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });

  db.users[idx].verified = true;
  db.users[idx].idCardStatus = 'approved';

  db.notifications.push({
    id: uuidv4(),
    userId: req.params.id,
    type: 'id_approved',
    title: 'تم تفعيل حسابك كمندوب ✅',
    message: 'تم مراجعة بطاقة هويتك والموافقة عليها. يمكنك الآن قبول الطلبات والشحنات!',
    read: false,
    createdAt: new Date().toISOString(),
  });

  save(db);
  res.json({ success: true, message: 'تم تفعيل حساب المندوب.' });
});

// ======= ADMIN: Reject driver ID =======
// PUT /api/users/:id/reject-id
router.put('/:id/reject-id', authMiddleware, adminOnly, (req, res) => {
  const { reason } = req.body;
  const db = load();
  const idx = db.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });

  db.users[idx].idCardStatus = 'rejected';
  db.users[idx].idCardUploaded = false;

  db.notifications.push({
    id: uuidv4(),
    userId: req.params.id,
    type: 'id_rejected',
    title: 'تم رفض صورة البطاقة ❌',
    message: `عذراً، لم تُقبل صورة بطاقتك. السبب: ${reason || 'الصورة غير واضحة'}. يرجى رفع صورة أوضح.`,
    read: false,
    createdAt: new Date().toISOString(),
  });

  save(db);
  res.json({ success: true, message: 'تم رفض صورة البطاقة وسيُعلَم المندوب.' });
});

// ======= ADMIN: Toggle user active status =======
// PUT /api/users/:id/toggle-active
router.put('/:id/toggle-active', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const idx = db.users.findIndex(u => u.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });
  if (db.users[idx].role === 'admin') return res.status(403).json({ success: false, message: 'لا يمكن تعطيل حساب المسؤول.' });

  db.users[idx].active = !db.users[idx].active;
  save(db);
  const status = db.users[idx].active ? 'تفعيل' : 'تعطيل';
  res.json({ success: true, message: `تم ${status} حساب المستخدم.`, active: db.users[idx].active });
});

// ======= ADMIN: Get all users =======
// GET /api/users
router.get('/', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const users = db.users.map(u => {
    const { password: _, ...safe } = u;
    return safe;
  });
  res.json({ success: true, users });
});

// ======= ADMIN: Get single user =======
router.get('/:id', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });
  const { password: _, ...safe } = user;
  // Get user's orders, shipments, transactions
  const orders = db.orders.filter(o => o.clientId === user.id || o.driverId === user.id);
  const shipments = db.shipments.filter(s => s.shipperId === user.id || s.driverId === user.id);
  const transactions = db.walletTransactions.filter(t => t.userId === user.id);
  res.json({ success: true, user: safe, orders, shipments, transactions });
});

// ======= Update own profile =======
// PUT /api/users/profile
router.put('/profile/update', authMiddleware, async (req, res) => {
  const { name, phone } = req.body;
  const db = load();
  const idx = db.users.findIndex(u => u.id === req.user.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });

  if (name) db.users[idx].name = name.trim();
  if (phone) db.users[idx].phone = phone.trim();
  db.users[idx].updatedAt = new Date().toISOString();

  save(db);
  const { password: _, ...safe } = db.users[idx];
  res.json({ success: true, message: 'تم تحديث البيانات بنجاح.', user: safe });
});

// ======= ADMIN: Update settings =======
// PUT /api/users/admin/settings
router.put('/admin/settings', authMiddleware, adminOnly, async (req, res) => {
  const { adminEmail, newPassword, platformName, orderCommission, shipmentCommission, minWalletCharge } = req.body;
  const db = load();
  const idx = db.users.findIndex(u => u.role === 'admin');

  if (adminEmail) db.users[idx].email = adminEmail;
  if (newPassword) {
    if (newPassword.length < 6) return res.status(400).json({ success: false, message: 'كلمة المرور قصيرة.' });
    db.users[idx].password = await bcrypt.hash(newPassword, 12);
  }
  if (platformName) db.settings.platformName = platformName;
  if (orderCommission !== undefined) db.settings.orderCommission = parseFloat(orderCommission);
  if (shipmentCommission !== undefined) db.settings.shipmentCommission = parseFloat(shipmentCommission);
  if (minWalletCharge !== undefined) db.settings.minWalletCharge = parseFloat(minWalletCharge);

  save(db);
  res.json({ success: true, message: 'تم حفظ الإعدادات بنجاح.' });
});

// ======= ADMIN: Update payment methods =======
router.put('/admin/payment-methods', authMiddleware, adminOnly, (req, res) => {
  const { paymentMethods } = req.body;
  const db = load();
  db.paymentMethods = paymentMethods;
  save(db);
  res.json({ success: true, message: 'تم تحديث طرق الدفع.' });
});

// ======= GET payment methods (public) =======
router.get('/public/payment-methods', (req, res) => {
  const db = load();
  const active = db.paymentMethods.filter(p => p.active);
  res.json({ success: true, paymentMethods: active });
});

module.exports = router;
