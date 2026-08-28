require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const helmet     = require('helmet');
const morgan     = require('morgan');
const path       = require('path');
const fs         = require('fs');

const { initDB } = require('./config/database');
const gemini = require('./services/geminiService');

// ======= Initialize DB =======
const db = initDB();
console.log('✅ Database initialized');

// ======= Gemini AI status =======
// Logged once at boot so it's immediately visible in Railway's deploy logs
// whether the AI features will work, without needing to hit an endpoint.
if (gemini.isConfigured()) {
  console.log(`✅ Gemini AI مفعّل (model: ${gemini.MODEL_NAME})`);
} else {
  console.warn('⚠️  Gemini AI غير مفعّل — أضف GEMINI_API_KEY في Railway Variables لتفعيل ميزات الذكاء الاصطناعي.');
}

const app  = express();
const PORT = process.env.PORT || 5000;

// ======= MIDDLEWARE =======
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false,  // disabled to allow inline scripts in HTML
}));
app.use(cors({ origin: '*', credentials: true }));
app.use(morgan('dev'));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// ======= STATIC FILES =======
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

// ======= HEALTH CHECK =======
app.get('/health', (req, res) => {
  res.json({
    success: true,
    status: 'NQEL Backend is running 🚀',
    time: new Date().toISOString(),
    version: '1.0.0',
  });
});

// ======= API ROUTES =======
app.use('/api/auth',          require('./routes/auth'));
app.use('/api/orders',        require('./routes/orders'));
// app.use('/api/shipments', require('./routes/shipments')); // removed — shipping is no longer a separate service on NQEL
app.use('/api/wallet',        require('./routes/wallet'));
app.use('/api/users',         require('./routes/users'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/admin',         require('./routes/admin'));
app.use('/api/accessibility', require('./routes/accessibility'));
app.use('/api/ai',            require('./routes/ai'));

// ======= ERROR HANDLER =======
app.use((err, req, res, next) => {
  console.error('[SERVER ERROR]', err.stack || err.message);

  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, message: 'حجم الملف كبير جداً. الحد الأقصى 10MB.' });
  }
  if (err.message?.includes('يُسمح فقط')) {
    return res.status(400).json({ success: false, message: err.message });
  }

  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'خطأ داخلي في السيرفر.',
  });
});

// ======= 404 for API =======
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: `المسار ${req.path} غير موجود.` });
});

// ======= SERVE FRONTEND for all other routes =======
app.use((req, res, next) => {
  if (!req.path.startsWith('/api') && !req.path.startsWith('/uploads')) {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  } else {
    next();
  }
});

// ======= START SERVER =======
app.listen(PORT, () => {
  console.log('');
  console.log('╔═══════════════════════════════════════════╗');
  console.log('║          NQEL Backend Server               ║');
  console.log('╠═══════════════════════════════════════════╣');
  console.log(`║  🚀 Running on: http://localhost:${PORT}      ║`);
  console.log(`║  📧 Admin Email: admin@nqel.com            ║`);
  console.log(`║  🔑 Admin Password: Admin@NQEL2024         ║`);
  console.log('╚═══════════════════════════════════════════╝');
  console.log('');
});

module.exports = app;
