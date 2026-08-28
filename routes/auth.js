const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { randomUUID: uuidv4 } = require('crypto');
const { load, save } = require('../config/database');
const { generateToken, authMiddleware } = require('../middleware/auth');

// ======= REGISTER =======
// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, phone, role } = req.body;

    if (!name || !email || !password || !role) {
      return res.status(400).json({ success: false, message: 'يرجى ملء جميع الحقول المطلوبة.' });
    }

    const validRoles = ['client', 'driver'];
    if (!validRoles.includes(role)) {
      return res.status(400).json({ success: false, message: 'نوع الحساب غير صالح.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' });
    }

    const db = load();
    const existingUser = db.users.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (existingUser) {
      return res.status(409).json({ success: false, message: 'البريد الإلكتروني مستخدم بالفعل.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const newUser = {
      id: uuidv4(),
      name: name.trim(),
      email: email.toLowerCase().trim(),
      password: hashedPassword,
      phone: phone || '',
      role,
      verified: role === 'client' || role === 'shipper',  // drivers need ID verification
      idCardUploaded: false,
      idCardFront: null,
      idCardBack: null,
      idCardStatus: role === 'driver' ? 'pending_upload' : 'not_required',
      walletBalance: 0,
      active: true,
      createdAt: new Date().toISOString(),
      lastLogin: null,
    };

    db.users.push(newUser);
    db.counters.users++;
    save(db);

    const token = generateToken(newUser);
    const { password: _, ...userSafe } = newUser;

    res.status(201).json({
      success: true,
      message: 'تم إنشاء الحساب بنجاح!',
      token,
      user: userSafe,
    });

  } catch (err) {
    console.error('[REGISTER ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر. حاول مجدداً.' });
  }
});

// ======= LOGIN =======
// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'البريد الإلكتروني وكلمة المرور مطلوبان.' });
    }

    const db = load();
    const user = db.users.find(u => u.email.toLowerCase() === email.toLowerCase());

    if (!user) {
      return res.status(401).json({ success: false, message: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
    }

    if (!user.active) {
      return res.status(403).json({ success: false, message: 'حسابك معطل. تواصل مع الإدارة.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.' });
    }

    // Update last login
    const idx = db.users.findIndex(u => u.id === user.id);
    db.users[idx].lastLogin = new Date().toISOString();
    save(db);

    const token = generateToken(user);
    const { password: _, ...userSafe } = user;

    res.json({
      success: true,
      message: `أهلاً بك ${user.name}!`,
      token,
      user: userSafe,
    });

  } catch (err) {
    console.error('[LOGIN ERROR]', err);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر. حاول مجدداً.' });
  }
});

// ======= ME (get current user) =======
// GET /api/auth/me
router.get('/me', authMiddleware, (req, res) => {
  const db = load();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ success: false, message: 'المستخدم غير موجود.' });
  const { password: _, ...userSafe } = user;
  res.json({ success: true, user: userSafe });
});

// ======= CHANGE PASSWORD =======
// PUT /api/auth/change-password
router.put('/change-password', authMiddleware, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!oldPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'يرجى ملء جميع الحقول.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.' });
    }

    const db = load();
    const idx = db.users.findIndex(u => u.id === req.user.id);
    const isMatch = await bcrypt.compare(oldPassword, db.users[idx].password);
    if (!isMatch) return res.status(400).json({ success: false, message: 'كلمة المرور الحالية غير صحيحة.' });

    db.users[idx].password = await bcrypt.hash(newPassword, 12);
    save(db);
    res.json({ success: true, message: 'تم تغيير كلمة المرور بنجاح.' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'خطأ في السيرفر.' });
  }
});

module.exports = router;
