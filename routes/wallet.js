const express = require('express');
const router = express.Router();
const { randomUUID: uuidv4 } = require('crypto');
const { load, save } = require('../config/database');
const { authMiddleware, adminOnly } = require('../middleware/auth');
const { uploadReceipt } = require('../middleware/upload');

// ======= GET my wallet info =======
// GET /api/wallet
router.get('/', authMiddleware, (req, res) => {
  const db = load();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });

  const myTransactions = db.walletTransactions
    .filter(t => t.userId === req.user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  res.json({
    success: true,
    wallet: {
      balance: user.walletBalance,
      transactions: myTransactions,
    }
  });
});

// ======= REQUEST wallet top-up (with receipt) =======
// POST /api/wallet/charge
router.post('/charge', authMiddleware, uploadReceipt.single('receipt'), (req, res) => {
  try {
    const { amount, paymentMethod, paymentRef } = req.body;
    const parsedAmount = parseFloat(amount);

    if (!parsedAmount || parsedAmount < 50) {
      return res.status(400).json({ success: false, message: 'الحد الأدنى للشحن هو 50 جنيه.' });
    }
    if (!paymentMethod) {
      return res.status(400).json({ success: false, message: 'يرجى اختيار طريقة الدفع.' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'يرجى رفع صورة الإيصال.' });
    }

    const db = load();

    const txn = {
      id: uuidv4(),
      userId: req.user.id,
      userName: req.user.name,
      type: 'charge_request',
      amount: parsedAmount,
      paymentMethod,
      paymentRef: paymentRef || '',
      receiptImage: `/uploads/receipts/${req.file.filename}`,
      status: 'pending',  // pending → approved / rejected
      adminNote: '',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
    };

    db.walletTransactions.push(txn);

    // Notify admin
    const admins = db.users.filter(u => u.role === 'admin');
    admins.forEach(admin => {
      db.notifications.push({
        id: uuidv4(),
        userId: admin.id,
        type: 'wallet_charge_request',
        title: 'طلب شحن محفظة جديد 💳',
        message: `${req.user.name} يطلب شحن محفظته بمبلغ ${parsedAmount} جنيه عبر ${paymentMethod}.`,
        transactionId: txn.id,
        read: false,
        createdAt: new Date().toISOString(),
      });
    });

    save(db);
    res.status(201).json({
      success: true,
      message: 'تم إرسال طلب الشحن! سيتم مراجعته من الإدارة خلال 24 ساعة.',
      transaction: txn,
    });

  } catch (err) {
    console.error('[WALLET CHARGE ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

// ======= ADMIN: Approve wallet charge =======
// PUT /api/wallet/charge/:id/approve
router.put('/charge/:id/approve', authMiddleware, adminOnly, (req, res) => {
  const { adminNote } = req.body;
  const db = load();

  const txnIdx = db.walletTransactions.findIndex(t => t.id === req.params.id);
  if (txnIdx === -1) return res.status(404).json({ success: false, message: 'العملية غير موجودة.' });

  const txn = db.walletTransactions[txnIdx];
  if (txn.status !== 'pending') {
    return res.status(400).json({ success: false, message: 'هذه العملية تمت مراجعتها بالفعل.' });
  }

  // Update transaction
  db.walletTransactions[txnIdx].status = 'approved';
  db.walletTransactions[txnIdx].adminNote = adminNote || '';
  db.walletTransactions[txnIdx].reviewedAt = new Date().toISOString();

  // Add balance to user
  const userIdx = db.users.findIndex(u => u.id === txn.userId);
  if (userIdx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });
  db.users[userIdx].walletBalance += txn.amount;

  // Add approved transaction record
  db.walletTransactions.push({
    id: uuidv4(),
    userId: txn.userId,
    userName: txn.userName,
    type: 'credit',
    amount: txn.amount,
    paymentMethod: txn.paymentMethod,
    description: `شحن محفظة عبر ${txn.paymentMethod} - تمت الموافقة`,
    status: 'done',
    relatedId: txn.id,
    createdAt: new Date().toISOString(),
  });

  // Notify user
  db.notifications.push({
    id: uuidv4(),
    userId: txn.userId,
    type: 'wallet_approved',
    title: 'تم شحن محفظتك ✅',
    message: `تمت الموافقة على شحن محفظتك بمبلغ ${txn.amount} جنيه. الرصيد الحالي: ${db.users[userIdx].walletBalance} جنيه.`,
    read: false,
    createdAt: new Date().toISOString(),
  });

  save(db);
  res.json({
    success: true,
    message: `تم شحن محفظة ${txn.userName} بمبلغ ${txn.amount} جنيه.`,
    newBalance: db.users[userIdx].walletBalance,
  });
});

// ======= ADMIN: Reject wallet charge =======
// PUT /api/wallet/charge/:id/reject
router.put('/charge/:id/reject', authMiddleware, adminOnly, (req, res) => {
  const { adminNote } = req.body;
  const db = load();

  const txnIdx = db.walletTransactions.findIndex(t => t.id === req.params.id);
  if (txnIdx === -1) return res.status(404).json({ success: false, message: 'العملية غير موجودة.' });

  const txn = db.walletTransactions[txnIdx];
  if (txn.status !== 'pending') {
    return res.status(400).json({ success: false, message: 'هذه العملية تمت مراجعتها بالفعل.' });
  }

  db.walletTransactions[txnIdx].status = 'rejected';
  db.walletTransactions[txnIdx].adminNote = adminNote || 'تم الرفض من قِبل الإدارة.';
  db.walletTransactions[txnIdx].reviewedAt = new Date().toISOString();

  db.notifications.push({
    id: uuidv4(),
    userId: txn.userId,
    type: 'wallet_rejected',
    title: 'تم رفض طلب شحن المحفظة ❌',
    message: `عذراً، تم رفض طلب شحن المحفظة بمبلغ ${txn.amount} جنيه. السبب: ${adminNote || 'تواصل مع الإدارة.'}`,
    read: false,
    createdAt: new Date().toISOString(),
  });

  save(db);
  res.json({ success: true, message: 'تم رفض طلب الشحن.' });
});

// ======= ADMIN: Get all pending charges =======
// GET /api/wallet/pending
router.get('/pending', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const pending = db.walletTransactions
    .filter(t => t.type === 'charge_request' && t.status === 'pending')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ success: true, transactions: pending });
});

// ======= ADMIN: Get all wallet transactions =======
// GET /api/wallet/all
router.get('/all', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const all = db.walletTransactions
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ success: true, transactions: all });
});

// ======= ADMIN: Manual balance adjustment =======
// POST /api/wallet/adjust
router.post('/adjust', authMiddleware, adminOnly, (req, res) => {
  const { userId, amount, description } = req.body;
  if (!userId || amount === undefined) return res.status(400).json({ success: false, message: 'يرجى ملء جميع الحقول.' });

  const db = load();
  const userIdx = db.users.findIndex(u => u.id === userId);
  if (userIdx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });

  const parsedAmount = parseFloat(amount);
  db.users[userIdx].walletBalance += parsedAmount;
  if (db.users[userIdx].walletBalance < 0) db.users[userIdx].walletBalance = 0;

  db.walletTransactions.push({
    id: uuidv4(),
    userId,
    userName: db.users[userIdx].name,
    type: parsedAmount >= 0 ? 'admin_credit' : 'admin_debit',
    amount: Math.abs(parsedAmount),
    description: description || `تعديل يدوي من الإدارة`,
    status: 'done',
    createdAt: new Date().toISOString(),
  });

  db.notifications.push({
    id: uuidv4(),
    userId,
    type: 'wallet_adjusted',
    title: parsedAmount >= 0 ? 'تم إضافة رصيد 💰' : 'تم خصم رصيد',
    message: `${description || 'تعديل رصيد من الإدارة'}: ${parsedAmount >= 0 ? '+' : ''}${parsedAmount} جنيه.`,
    read: false,
    createdAt: new Date().toISOString(),
  });

  save(db);
  res.json({ success: true, message: 'تم تعديل الرصيد.', newBalance: db.users[userIdx].walletBalance });
});

// ======= REQUEST WITHDRAWAL =======
router.post('/withdraw', authMiddleware, (req, res) => {
  try {
    const { amount, method, accountDetails } = req.body;
    const parsed = parseFloat(amount);
    if (!parsed || parsed < 50) return res.status(400).json({ success: false, message: 'الحد الأدنى للسحب هو 50 جنيه.' });
    if (!method) return res.status(400).json({ success: false, message: 'يرجى اختيار طريقة السحب.' });
    if (!accountDetails) return res.status(400).json({ success: false, message: 'يرجى إدخال بيانات الحساب.' });
    const db = load();
    const idx = db.users.findIndex(u => u.id === req.user.id);
    if (idx === -1) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });
    if (db.users[idx].walletBalance < parsed) {
      return res.status(400).json({ success: false, message: `رصيدك غير كافٍ. المتاح: ${db.users[idx].walletBalance} جنيه.` });
    }
    db.users[idx].walletBalance -= parsed;
    const txn = {
      id: uuidv4(), userId: req.user.id, userName: req.user.name,
      type: 'withdraw_request', amount: parsed,
      paymentMethod: method, accountDetails, status: 'pending',
      adminNote: '', createdAt: new Date().toISOString(), reviewedAt: null,
    };
    db.walletTransactions.push(txn);
    db.users.filter(u => u.role === 'admin').forEach(admin => {
      db.notifications.push({
        id: uuidv4(), userId: admin.id, type: 'withdraw_request',
        title: 'طلب سحب رصيد 💸',
        message: `${req.user.name} يطلب سحب ${parsed} جنيه عبر ${method} — ${accountDetails}`,
        transactionId: txn.id, read: false, createdAt: new Date().toISOString(),
      });
    });
    save(db);
    res.status(201).json({ success: true, message: `تم تقديم طلب سحب ${parsed} جنيه! سيُحوَّل خلال 24 ساعة.`, newBalance: db.users[idx].walletBalance, transaction: txn });
  } catch (err) { res.status(500).json({ success: false, message: 'خطأ في السيرفر.' }); }
});

// ======= ADMIN: Approve withdrawal =======
router.put('/withdraw/:id/approve', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const idx = db.walletTransactions.findIndex(t => t.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'العملية غير موجودة.' });
  const txn = db.walletTransactions[idx];
  if (txn.status !== 'pending') return res.status(400).json({ success: false, message: 'تمت مراجعتها.' });
  db.walletTransactions[idx].status = 'approved';
  db.walletTransactions[idx].reviewedAt = new Date().toISOString();
  db.notifications.push({ id: uuidv4(), userId: txn.userId, type: 'withdraw_approved', title: 'تم تحويل رصيدك ✅', message: `تم تحويل ${txn.amount} جنيه إلى حسابك عبر ${txn.paymentMethod}.`, read: false, createdAt: new Date().toISOString() });
  save(db);
  res.json({ success: true, message: 'تم تأكيد السحب.' });
});

// ======= ADMIN: Reject withdrawal (refund) =======
router.put('/withdraw/:id/reject', authMiddleware, adminOnly, (req, res) => {
  const { adminNote } = req.body;
  const db = load();
  const idx = db.walletTransactions.findIndex(t => t.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'العملية غير موجودة.' });
  const txn = db.walletTransactions[idx];
  if (txn.status !== 'pending') return res.status(400).json({ success: false, message: 'تمت مراجعتها.' });
  db.walletTransactions[idx].status = 'rejected';
  db.walletTransactions[idx].adminNote = adminNote || '';
  db.walletTransactions[idx].reviewedAt = new Date().toISOString();
  const uIdx = db.users.findIndex(u => u.id === txn.userId);
  if (uIdx !== -1) db.users[uIdx].walletBalance += txn.amount;
  db.notifications.push({ id: uuidv4(), userId: txn.userId, type: 'withdraw_rejected', title: 'تم رفض طلب السحب ❌', message: `تم رفض سحب ${txn.amount} جنيه وأُعيد المبلغ لمحفظتك. السبب: ${adminNote || 'تواصل مع الإدارة.'}`, read: false, createdAt: new Date().toISOString() });
  save(db);
  res.json({ success: true, message: 'تم رفض السحب وإعادة المبلغ.' });
});

// ======= ADMIN: Pending withdrawals =======
router.get('/withdrawals/pending', authMiddleware, adminOnly, (req, res) => {
  const db = load();
  const pending = db.walletTransactions.filter(t => t.type === 'withdraw_request' && t.status === 'pending').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ success: true, transactions: pending });
});

module.exports = router;
