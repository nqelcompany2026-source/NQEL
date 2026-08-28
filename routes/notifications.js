const express = require('express');
const router = express.Router();
const { load, save } = require('../config/database');
const { authMiddleware, adminOnly } = require('../middleware/auth');

// ======= GET my notifications =======
router.get('/', authMiddleware, (req, res) => {
  const db = load();
  const notifs = db.notifications
    .filter(n => n.userId === req.user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 50);
  const unreadCount = notifs.filter(n => !n.read).length;
  res.json({ success: true, notifications: notifs, unreadCount });
});

// ======= Mark notification as read =======
router.put('/:id/read', authMiddleware, (req, res) => {
  const db = load();
  const idx = db.notifications.findIndex(n => n.id === req.params.id && n.userId === req.user.id);
  if (idx !== -1) {
    db.notifications[idx].read = true;
    save(db);
  }
  res.json({ success: true });
});

// ======= Mark all as read =======
router.put('/read-all', authMiddleware, (req, res) => {
  const db = load();
  db.notifications.forEach((n, i) => {
    if (n.userId === req.user.id) db.notifications[i].read = true;
  });
  save(db);
  res.json({ success: true, message: 'تم تحديد جميع الإشعارات كمقروءة.' });
});

module.exports = router;
