const express = require('express');
const router = express.Router();
const { load, save } = require('../config/database');
const { authMiddleware, adminOnly } = require('../middleware/auth');

// ======= Log an accessibility usage event =======
// POST /api/accessibility/log
// Called by the frontend every time voice/gesture mode starts, stops, or
// fires a command/gesture. No auth required — a blind visitor might use
// voice mode before logging in (e.g. to navigate to the login button).
router.post('/log', (req, res) => {
  try {
    const { mode, action } = req.body;
    if (!mode || !['voice', 'sign', 'gesture'].includes(mode)) {
      return res.status(400).json({ success: false, message: 'mode غير صالح.' });
    }
    if (!action || typeof action !== 'string' || action.length > 200) {
      return res.status(400).json({ success: false, message: 'action مطلوب.' });
    }
    const db = load();
    if (!db.accessibilityEvents) db.accessibilityEvents = [];
    db.accessibilityEvents.push({ userId: null, mode, action, createdAt: new Date().toISOString() });
    save(db);
    res.json({ success: true });
  } catch (err) {
    console.error('[ACCESSIBILITY LOG ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= ADMIN: Accessibility usage stats =======
// GET /api/accessibility/stats
// Aggregate counts of voice/gesture usage — useful for showing real
// adoption numbers (e.g. to hackathon judges) instead of just claiming
// the feature exists.
router.get('/stats', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const events = db.accessibilityEvents || [];

  const byMode = { voice: 0, gesture: 0 };
  const byAction = {};
  const users = new Set();

  events.forEach(e => {
    byMode[e.mode] = (byMode[e.mode] || 0) + 1;
    byAction[e.action] = (byAction[e.action] || 0) + 1;
    if (e.userId) users.add(e.userId);
  });

  res.json({
    success: true,
    stats: {
      totalEvents: events.length,
      eventsByMode: byMode,
      eventsByAction: byAction,
      uniqueUsers: users.size,
    },
  });
});

module.exports = router;
