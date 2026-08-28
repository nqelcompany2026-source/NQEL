const multer = require('multer');
const path = require('path');
const { randomUUID: uuidv4 } = require('crypto');
const fs = require('fs');

function createStorage(dest) {
  return multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(__dirname, '../uploads', dest);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, uuidv4() + ext);
    }
  });
}

const imageFilter = (req, file, cb) => {
  const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error('يُسمح فقط بصور: JPG, PNG, WEBP'), false);
};

const uploadIdCard   = multer({ storage: createStorage('id-cards'),  fileFilter: imageFilter, limits: { fileSize: 10 * 1024 * 1024 } });
const uploadReceipt  = multer({ storage: createStorage('receipts'),   fileFilter: imageFilter, limits: { fileSize: 10 * 1024 * 1024 } });
const uploadOrder    = multer({ storage: createStorage('orders'),     fileFilter: imageFilter, limits: { fileSize: 10 * 1024 * 1024 } });

module.exports = { uploadIdCard, uploadReceipt, uploadOrder };
