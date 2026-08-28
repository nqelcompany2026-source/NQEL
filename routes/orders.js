const express = require('express');
const router = express.Router();
const { randomUUID: uuidv4 } = require('crypto');
const { load, save } = require('../config/database');
const { authMiddleware, requireRole, adminOnly } = require('../middleware/auth');
const { uploadOrder } = require('../middleware/upload');
const { parseVoiceOrder, isValidGesture, logAccessibilityEvent } = require('../middleware/accessibility');
const path = require('path');

// Shared order-creation logic used by the normal form POST /, the voice
// POST /voice, and the gesture POST /gesture routes below — keeps the
// notification/counter logic in one place instead of duplicated 3 times.
function buildAndSaveOrder(db, req, { orderType, orderLocation, orderDetails, orderDescription, orderSize, orderImage }) {
  db.counters.orders++;
  const orderId = `ORD-${db.counters.orders}`;

  const newOrder = {
    id: uuidv4(),
    orderId,
    clientId: req.user.id,
    clientName: req.user.name,
    orderType,
    orderLocation,
    orderDetails: orderDetails || '',
    orderDescription: orderDescription || '',
    orderSize: orderSize || 'متوسط',
    orderImage: orderImage || null,
    status: 'new',
    driverId: null,
    driverName: null,
    acceptedAt: null,
    completedAt: null,
    createdAt: new Date().toISOString(),
  };

  db.orders.push(newOrder);

  const drivers = db.users.filter(u => u.role === 'driver' && u.verified && u.active);
  drivers.forEach(driver => {
    db.notifications.push({
      id: uuidv4(),
      userId: driver.id,
      type: 'new_order',
      title: 'طلب جديد متاح!',
      message: `طلب جديد: ${orderType} - ${orderLocation}`,
      orderId: newOrder.id,
      read: false,
      createdAt: new Date().toISOString(),
    });
  });

  return newOrder;
}

// ======= CLIENT: Create new order =======
// POST /api/orders
router.post('/', authMiddleware, requireRole('client'), uploadOrder.single('orderImage'), (req, res) => {
  try {
    const { orderType, orderLocation, orderDetails, orderDescription, orderSize } = req.body;

    if (!orderType || !orderLocation) {
      return res.status(400).json({ success: false, message: 'نوع الطلب ومكانه مطلوبان.' });
    }

    const db = load();
    const newOrder = buildAndSaveOrder(db, req, {
      orderType, orderLocation, orderDetails, orderDescription, orderSize,
      orderImage: req.file ? `/uploads/orders/${req.file.filename}` : null,
    });

    save(db);

    res.status(201).json({
      success: true,
      message: 'تم تقديم طلبك بنجاح! سيظهر للمناديب قريباً.',
      order: newOrder,
    });

  } catch (err) {
    console.error('[CREATE ORDER ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= CLIENT: Create new order VIA VOICE (accessibility — visually impaired) =======
// POST /api/orders/voice
// Body: { transcript } — speech-to-text transcript from the browser.
// This is keyword-based intent extraction (order type + location), not full
// language understanding — the full transcript is always kept as the order
// description so nothing the person said gets lost even when parsing misses.
router.post('/voice', authMiddleware, requireRole('client'), (req, res) => {
  try {
    const { transcript } = req.body;
    const parsed = parseVoiceOrder(transcript);

    if (!parsed) {
      return res.status(400).json({ success: false, message: 'لم نسمع أي طلب. حاول تاني وقول احتياجك بوضوح.' });
    }
    if (!parsed.orderLocation) {
      return res.status(400).json({
        success: false,
        message: 'قول المكان كمان — مثلاً "دواء من صيدلية سوهاج" أو "حجز دور عند دكتور في سوهاج".',
      });
    }

    const db = load();
    const newOrder = buildAndSaveOrder(db, req, {
      orderType: parsed.orderType,
      orderLocation: parsed.orderLocation,
      orderDescription: parsed.orderDescription,
    });
    logAccessibilityEvent(db, { userId: req.user.id, mode: 'voice', action: 'order_created:' + parsed.orderType });
    save(db);

    res.status(201).json({
      success: true,
      message: 'تم تقديم طلبك بالصوت بنجاح! سيظهر للمناديب قريباً.',
      order: newOrder,
    });
  } catch (err) {
    console.error('[VOICE ORDER ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= CLIENT: Create new order VIA GESTURE (accessibility — deaf/hard of hearing) =======
// POST /api/orders/gesture
// Body: { gestureCode, orderLocation } — gestureCode is one of a FIXED set of
// 3 shortcuts recognized by the camera on the frontend (thumbsup/peace/openpalm).
// This is NOT sign-language translation — each gesture maps to one preset
// order template; the location still has to be typed since a hand gesture
// can't specify an address.
const GESTURE_ORDER_TEMPLATES = {
  thumbsup: { orderType: 'توصيل طرود', orderDescription: 'طلب سريع تم إنشاؤه عبر إيماءة إبهام لأعلى.' },
  peace:    { orderType: 'حجز دور / موعد (دكتور، بنك، مصلحة حكومية)', orderDescription: 'طلب حجز موعد تم إنشاؤه عبر إيماءة إشارة النصر.' },
  openpalm: { orderType: 'مشتريات', orderDescription: 'طلب مشتريات تم إنشاؤه عبر إيماءة الكف المفتوح.' },
};

router.post('/gesture', authMiddleware, requireRole('client'), (req, res) => {
  try {
    const { gestureCode, orderLocation } = req.body;
    if (!isValidGesture(gestureCode) || !GESTURE_ORDER_TEMPLATES[gestureCode]) {
      return res.status(400).json({ success: false, message: 'إيماءة غير مدعومة لإنشاء طلب.' });
    }
    if (!orderLocation) {
      return res.status(400).json({ success: false, message: 'مكان الطلب مطلوب.' });
    }

    const db = load();
    const template = GESTURE_ORDER_TEMPLATES[gestureCode];
    const newOrder = buildAndSaveOrder(db, req, {
      orderType: template.orderType,
      orderLocation,
      orderDescription: template.orderDescription,
    });
    logAccessibilityEvent(db, { userId: req.user.id, mode: 'gesture', action: 'order_created:' + gestureCode });
    save(db);

    res.status(201).json({
      success: true,
      message: 'تم تقديم طلبك بالإيماءة بنجاح! سيظهر للمناديب قريباً.',
      order: newOrder,
    });
  } catch (err) {
    console.error('[GESTURE ORDER ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= CLIENT: Repeat a previous order (used by the AI Smart Reminder) =======
// POST /api/orders/:id/repeat
router.post('/:id/repeat', authMiddleware, requireRole('client'), (req, res) => {
  try {
    const db = load();
    const source = db.orders.find(o => o.id === req.params.id && o.clientId === req.user.id);
    if (!source) return res.status(404).json({ success: false, message: 'الطلب الأصلي غير موجود.' });

    const newOrder = buildAndSaveOrder(db, req, {
      orderType: source.orderType,
      orderLocation: source.orderLocation,
      orderDetails: source.orderDetails,
      orderDescription: source.orderDescription,
      orderSize: source.orderSize,
      orderImage: null, // don't reuse the old proof image on a fresh task
    });
    save(db);

    res.status(201).json({ success: true, message: 'تم تكرار الطلب بنجاح! سيظهر للمناديب قريباً.', order: newOrder });
  } catch (err) {
    console.error('[REPEAT ORDER ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= Get orders (role-based) =======
// GET /api/orders
router.get('/', authMiddleware, (req, res) => {
  const db = load();
  const { role, id } = req.user;
  let orders = [];

  if (role === 'admin') {
    orders = db.orders;
  } else if (role === 'client') {
    orders = db.orders.filter(o => o.clientId === id);
  } else if (role === 'driver') {
    // Driver sees: new orders (not accepted by anyone) + their own accepted orders
    orders = db.orders.filter(o =>
      (o.status === 'new') || (o.driverId === id)
    );
  }

  // Enrich with client info for admin/driver
  const enriched = orders.map(o => {
    const client = db.users.find(u => u.id === o.clientId);
    const driver = o.driverId ? db.users.find(u => u.id === o.driverId) : null;
    return {
      ...o,
      clientPhone: client?.phone || '',
      driverPhone: driver?.phone || '',
    };
  });

  res.json({ success: true, orders: enriched.reverse() });
});

// ======= Get single order =======
// GET /api/orders/:id
router.get('/:id', authMiddleware, (req, res) => {
  const db = load();
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: 'الطلب غير موجود.' });

  // Authorization
  const { role, id } = req.user;
  if (role === 'client' && order.clientId !== id) {
    return res.status(403).json({ success: false, message: 'ليس لديك صلاحية لعرض هذا الطلب.' });
  }

  const client = db.users.find(u => u.id === order.clientId);
  const driver = order.driverId ? db.users.find(u => u.id === order.driverId) : null;

  res.json({
    success: true,
    order: {
      ...order,
      clientPhone: client?.phone || '',
      clientEmail: client?.email || '',
      driverPhone: driver?.phone || '',
    }
  });
});

// ======= DRIVER: Accept order =======
// PUT /api/orders/:id/accept
router.put('/:id/accept', authMiddleware, requireRole('driver'), (req, res) => {
  const db = load();
  const idx = db.orders.findIndex(o => o.id === req.params.id);

  if (idx === -1) return res.status(404).json({ success: false, message: 'الطلب غير موجود.' });

  const order = db.orders[idx];

  // Check if already accepted
  if (order.status !== 'new') {
    return res.status(409).json({ success: false, message: 'عذراً، تم قبول هذا الطلب من قِبل مندوب آخر.' });
  }

  // Check driver wallet (minimum balance required)
  const driver = db.users.find(u => u.id === req.user.id);
  if (!driver.verified || driver.idCardStatus === 'pending_upload') {
    return res.status(403).json({ success: false, message: 'يجب رفع بطاقة الهوية وانتظار الموافقة أولاً.' });
  }

  db.orders[idx].status = 'accepted';
  db.orders[idx].driverId = req.user.id;
  db.orders[idx].driverName = req.user.name;
  db.orders[idx].acceptedAt = new Date().toISOString();

  // Notify client
  db.notifications.push({
    id: uuidv4(),
    userId: order.clientId,
    type: 'order_accepted',
    title: 'تم قبول طلبك! 🎉',
    message: `طلبك ${order.orderId} تم قبوله من المندوب ${req.user.name}. هو في الطريق إليك.`,
    orderId: order.id,
    read: false,
    createdAt: new Date().toISOString(),
  });

  // Notify other drivers - order is taken
  const otherDrivers = db.users.filter(u => u.role === 'driver' && u.id !== req.user.id);
  otherDrivers.forEach(d => {
    db.notifications.push({
      id: uuidv4(),
      userId: d.id,
      type: 'order_taken',
      title: 'تم أخذ الطلب',
      message: `الطلب ${order.orderId} تم قبوله من مندوب آخر.`,
      orderId: order.id,
      read: false,
      createdAt: new Date().toISOString(),
    });
  });

  save(db);

  res.json({ success: true, message: 'تم قبول الطلب بنجاح! سيصل إشعار للعميل.', order: db.orders[idx] });
});

// ======= DRIVER: Mark order as in_progress =======
// PUT /api/orders/:id/start
router.put('/:id/start', authMiddleware, requireRole('driver'), (req, res) => {
  const db = load();
  const idx = db.orders.findIndex(o => o.id === req.params.id && o.driverId === req.user.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الطلب غير موجود.' });
  if (db.orders[idx].status !== 'accepted') return res.status(400).json({ success: false, message: 'لا يمكن تغيير حالة الطلب الآن.' });

  db.orders[idx].status = 'in_progress';
  db.orders[idx].startedAt = new Date().toISOString();

  db.notifications.push({
    id: uuidv4(), userId: db.orders[idx].clientId, type: 'order_started',
    title: 'المندوب في الطريق 🚗',
    message: `المندوب ${req.user.name} في الطريق لتنفيذ طلبك ${db.orders[idx].orderId}.`,
    orderId: db.orders[idx].id, read: false, createdAt: new Date().toISOString(),
  });
  save(db);
  res.json({ success: true, message: 'تم تحديث الطلب إلى "جاري التنفيذ".', order: db.orders[idx] });
});

// ======= DRIVER: Complete order =======
// PUT /api/orders/:id/complete
router.put('/:id/complete', authMiddleware, requireRole('driver'), (req, res) => {
  const db = load();
  const idx = db.orders.findIndex(o => o.id === req.params.id && o.driverId === req.user.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الطلب غير موجود.' });
  if (!['accepted','in_progress'].includes(db.orders[idx].status)) {
    return res.status(400).json({ success: false, message: 'لا يمكن إكمال الطلب الآن.' });
  }

  db.orders[idx].status = 'done';
  db.orders[idx].completedAt = new Date().toISOString();

  db.notifications.push({
    id: uuidv4(), userId: db.orders[idx].clientId, type: 'order_done',
    title: 'تم تنفيذ طلبك ✅',
    message: `طلبك ${db.orders[idx].orderId} تم تنفيذه بنجاح.`,
    orderId: db.orders[idx].id, read: false, createdAt: new Date().toISOString(),
  });
  save(db);
  res.json({ success: true, message: 'تم إكمال الطلب بنجاح!', order: db.orders[idx] });
});

// ======= ADMIN: Update order status =======
// PUT /api/orders/:id/status
router.put('/:id/status', authMiddleware, adminOnly, (req, res) => {
  const { status } = req.body;
  const validStatuses = ['new','accepted','in_progress','done','cancelled'];
  if (!validStatuses.includes(status)) return res.status(400).json({ success: false, message: 'حالة غير صالحة.' });

  const db = load();
  const idx = db.orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الطلب غير موجود.' });

  db.orders[idx].status = status;
  db.orders[idx].updatedAt = new Date().toISOString();
  save(db);
  res.json({ success: true, message: 'تم تحديث حالة الطلب.', order: db.orders[idx] });
});

// ======= ADMIN: Delete order =======
// DELETE /api/orders/:id
router.delete('/:id', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const idx = db.orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الطلب غير موجود.' });
  db.orders.splice(idx, 1);
  save(db);
  res.json({ success: true, message: 'تم حذف الطلب.' });
});

module.exports = router;
