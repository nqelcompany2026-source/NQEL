const jwt = require('jsonwebtoken');
const { load } = require('../config/database');

const JWT_SECRET = process.env.JWT_SECRET || 'NQEL_SUPER_SECRET_KEY_2024_DO_NOT_SHARE';

function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'غير مصرح. يرجى تسجيل الدخول.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const db = load();
    const user = db.users.find(u => u.id === decoded.id);
    if (!user || !user.active) {
      return res.status(401).json({ success: false, message: 'الحساب غير موجود أو معطل.' });
    }
    req.user = { id: user.id, role: user.role, name: user.name, email: user.email };
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'الجلسة منتهية. يرجى تسجيل الدخول مجدداً.' });
  }
}

function adminOnly(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'هذه الصفحة للمسؤولين فقط.' });
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ success: false, message: 'ليس لديك صلاحية للوصول.' });
    }
    next();
  };
}

function generateToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, email: user.email },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
}

module.exports = { authMiddleware, adminOnly, requireRole, generateToken };
