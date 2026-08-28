const express = require('express');
const router = express.Router();
const { load } = require('../config/database');
const { authMiddleware, adminOnly } = require('../middleware/auth');

// ======= GET Admin Dashboard Stats =======
// GET /api/admin/stats
router.get('/stats', authMiddleware, adminOnly, (req, res) => {
  const db = load();

  const totalUsers    = db.users.filter(u => u.role !== 'admin').length;
  const totalDrivers  = db.users.filter(u => u.role === 'driver').length;
  const activeDrivers = db.users.filter(u => u.role === 'driver' && u.verified && u.active).length;
  const totalClients  = db.users.filter(u => u.role === 'client').length;
  const totalShippers = db.users.filter(u => u.role === 'shipper').length;

  const totalOrders     = db.orders.length;
  const newOrders       = db.orders.filter(o => o.status === 'new').length;
  const doneOrders      = db.orders.filter(o => o.status === 'done').length;
  const activeOrders    = db.orders.filter(o => ['accepted','in_progress'].includes(o.status)).length;

  const totalShipments  = db.shipments.length;
  const newShipments    = db.shipments.filter(s => s.status === 'new').length;
  const doneShipments   = db.shipments.filter(s => s.status === 'done').length;

  const pendingIdReviews   = db.users.filter(u => u.idCardStatus === 'pending_review').length;
  const pendingWalletReqs  = db.walletTransactions.filter(t => t.type === 'charge_request' && t.status === 'pending').length;

  const totalWalletBalance = db.users
    .filter(u => u.role !== 'admin')
    .reduce((sum, u) => sum + (u.walletBalance || 0), 0);

  const totalCredited = db.walletTransactions
    .filter(t => t.status === 'approved' || (t.type === 'credit' && t.status === 'done'))
    .reduce((sum, t) => sum + (t.amount || 0), 0);

  // Recent activity (last 10)
  const recentOrders    = db.orders.slice(-10).reverse();
  const recentShipments = db.shipments.slice(-10).reverse();
  const pendingWallet   = db.walletTransactions
    .filter(t => t.type === 'charge_request' && t.status === 'pending')
    .sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  const pendingDrivers  = db.users
    .filter(u => u.idCardStatus === 'pending_review')
    .map(u => { const {password:_, ...s} = u; return s; });

  res.json({
    success: true,
    stats: {
      users: { total: totalUsers, drivers: totalDrivers, activeDrivers, clients: totalClients, shippers: totalShippers },
      orders: { total: totalOrders, new: newOrders, done: doneOrders, active: activeOrders },
      shipments: { total: totalShipments, new: newShipments, done: doneShipments },
      wallet: { totalBalance: totalWalletBalance, totalCredited, pendingRequests: pendingWalletReqs },
      pending: { idReviews: pendingIdReviews, walletRequests: pendingWalletReqs },
    },
    recent: { orders: recentOrders, shipments: recentShipments },
    pendingWallet,
    pendingDrivers,
    settings: db.settings,
    paymentMethods: db.paymentMethods,
  });
});

// ======= GET Admin all orders =======
router.get('/orders', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const orders = db.orders
    .map(o => {
      const client = db.users.find(u => u.id === o.clientId);
      const driver = o.driverId ? db.users.find(u => u.id === o.driverId) : null;
      return { ...o, clientPhone: client?.phone, driverPhone: driver?.phone };
    })
    .sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ success: true, orders });
});

// ======= GET Admin all shipments =======
router.get('/shipments', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const shipments = db.shipments
    .sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ success: true, shipments });
});

// ======= GET Admin all wallet transactions =======
router.get('/wallet', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const txns = db.walletTransactions.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  const usersMap = {};
  db.users.forEach(u => { usersMap[u.id] = u.name; });
  const enriched = txns.map(t => ({ ...t, userName: usersMap[t.userId] || t.userName }));
  res.json({ success: true, transactions: enriched });
});

// ======= GET settings =======
router.get('/settings', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  res.json({ success: true, settings: db.settings, paymentMethods: db.paymentMethods });
});

module.exports = router;
