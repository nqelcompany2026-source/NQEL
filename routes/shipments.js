const express = require('express');
const router = express.Router();
const { randomUUID: uuidv4 } = require('crypto');
const { load, save } = require('../config/database');
const { authMiddleware, requireRole, adminOnly } = require('../middleware/auth');

// ======= SHIPPER: Create new shipment =======
// POST /api/shipments
router.post('/', authMiddleware, requireRole('shipper'), (req, res) => {
  try {
    const { shipType, shipWeight, shipFrom, shipTo, shipNotes } = req.body;
    if (!shipType || !shipFrom || !shipTo) {
      return res.status(400).json({ success: false, message: 'نوع الشحن والمصدر والوجهة مطلوبة.' });
    }

    const db = load();
    db.counters.shipments++;
    const shipId = `SHIP-${db.counters.shipments}`;

    const newShipment = {
      id: uuidv4(),
      shipId,
      shipperId: req.user.id,
      shipperName: req.user.name,
      shipType,
      shipWeight: shipWeight || 0,
      shipFrom,
      shipTo,
      shipNotes: shipNotes || '',
      status: 'new',
      driverId: null,
      driverName: null,
      acceptedAt: null,
      completedAt: null,
      createdAt: new Date().toISOString(),
    };

    db.shipments.push(newShipment);

    // Notify all verified drivers
    const drivers = db.users.filter(u => u.role === 'driver' && u.verified && u.active);
    drivers.forEach(driver => {
      db.notifications.push({
        id: uuidv4(),
        userId: driver.id,
        type: 'new_shipment',
        title: 'شحنة جديدة متاحة!',
        message: `شحنة جديدة: ${shipType} - من ${shipFrom} إلى ${shipTo}`,
        shipmentId: newShipment.id,
        read: false,
        createdAt: new Date().toISOString(),
      });
    });

    save(db);
    res.status(201).json({ success: true, message: 'تم إنشاء طلب الشحن بنجاح!', shipment: newShipment });
  } catch (err) {
    console.error('[CREATE SHIPMENT ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= GET shipments (role-based) =======
router.get('/', authMiddleware, (req, res) => {
  const db = load();
  const { role, id } = req.user;
  let shipments = [];

  if (role === 'admin') {
    shipments = db.shipments;
  } else if (role === 'shipper') {
    shipments = db.shipments.filter(s => s.shipperId === id);
  } else if (role === 'driver') {
    shipments = db.shipments.filter(s => s.status === 'new' || s.driverId === id);
  }

  res.json({ success: true, shipments: shipments.reverse() });
});

// ======= GET single shipment =======
router.get('/:id', authMiddleware, (req, res) => {
  const db = load();
  const s = db.shipments.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ success: false, message: 'الشحنة غير موجودة.' });
  res.json({ success: true, shipment: s });
});

// ======= DRIVER: Accept shipment =======
router.put('/:id/accept', authMiddleware, requireRole('driver'), (req, res) => {
  const db = load();
  const idx = db.shipments.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الشحنة غير موجودة.' });

  const shipment = db.shipments[idx];
  if (shipment.status !== 'new') {
    return res.status(409).json({ success: false, message: 'تم قبول هذه الشحنة من قِبل موصل آخر.' });
  }

  const driver = db.users.find(u => u.id === req.user.id);
  if (!driver.verified || driver.idCardStatus === 'pending_upload') {
    return res.status(403).json({ success: false, message: 'يجب رفع بطاقة الهوية وانتظار الموافقة أولاً.' });
  }

  db.shipments[idx].status = 'accepted';
  db.shipments[idx].driverId = req.user.id;
  db.shipments[idx].driverName = req.user.name;
  db.shipments[idx].acceptedAt = new Date().toISOString();

  db.notifications.push({
    id: uuidv4(), userId: shipment.shipperId, type: 'shipment_accepted',
    title: 'تم قبول شحنتك! 📦',
    message: `شحنتك ${shipment.shipId} تم قبولها من الموصل ${req.user.name}.`,
    shipmentId: shipment.id, read: false, createdAt: new Date().toISOString(),
  });

  // Notify other drivers - taken
  db.users.filter(u => u.role === 'driver' && u.id !== req.user.id).forEach(d => {
    db.notifications.push({
      id: uuidv4(), userId: d.id, type: 'shipment_taken',
      title: 'تم أخذ الشحنة',
      message: `الشحنة ${shipment.shipId} تم قبولها من موصل آخر.`,
      shipmentId: shipment.id, read: false, createdAt: new Date().toISOString(),
    });
  });

  save(db);
  res.json({ success: true, message: 'تم قبول الشحنة بنجاح!', shipment: db.shipments[idx] });
});

// ======= DRIVER: Complete shipment =======
router.put('/:id/complete', authMiddleware, requireRole('driver'), (req, res) => {
  const db = load();
  const idx = db.shipments.findIndex(s => s.id === req.params.id && s.driverId === req.user.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الشحنة غير موجودة.' });

  db.shipments[idx].status = 'done';
  db.shipments[idx].completedAt = new Date().toISOString();

  db.notifications.push({
    id: uuidv4(), userId: db.shipments[idx].shipperId, type: 'shipment_done',
    title: 'تم تسليم شحنتك ✅',
    message: `شحنتك ${db.shipments[idx].shipId} تم تسليمها بنجاح.`,
    shipmentId: db.shipments[idx].id, read: false, createdAt: new Date().toISOString(),
  });
  save(db);
  res.json({ success: true, message: 'تم إكمال الشحنة بنجاح!', shipment: db.shipments[idx] });
});

// ======= ADMIN: Update shipment status =======
router.put('/:id/status', authMiddleware, adminOnly, (req, res) => {
  const { status } = req.body;
  const db = load();
  const idx = db.shipments.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الشحنة غير موجودة.' });
  db.shipments[idx].status = status;
  save(db);
  res.json({ success: true, message: 'تم تحديث حالة الشحنة.' });
});

// ======= ADMIN: Delete =======
router.delete('/:id', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const idx = db.shipments.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'الشحنة غير موجودة.' });
  db.shipments.splice(idx, 1);
  save(db);
  res.json({ success: true, message: 'تم حذف الشحنة.' });
});

module.exports = router;
