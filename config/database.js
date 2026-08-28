const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '../data/db.json');

// Ensure data directory exists
const dataDir = path.join(__dirname, '../data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

// Default DB structure
const defaultDB = {
  users: [],
  orders: [],
  shipments: [],
  walletTransactions: [],
  notifications: [],
  accessibilityEvents: [],
  paymentMethods: [
    { id: 1, name: 'فودافون كاش', number: '01000000000', active: true },
    { id: 2, name: 'انستاباي', number: '01000000000', active: true },
    { id: 3, name: 'اتصالات كاش', number: '01100000000', active: true },
    { id: 4, name: 'بنك مصر', accountName: 'NQEL', accountNumber: 'XXXX-XXXX-XXXX', active: true },
    { id: 5, name: 'تحويل بنكي', iban: 'EG12XXXXXXXX', bankName: 'بنك مصر', active: true },
  ],
  settings: {
    platformName: 'NQEL',
    orderCommission: 10,
    shipmentCommission: 8,
    minWalletCharge: 50,
    adminEmail: 'admin@nqel.com',
  },
  counters: { orders: 1000, shipments: 300, users: 0 }
};

// Seed admin user
function initDB() {
  if (!fs.existsSync(DB_PATH)) {
    const bcrypt = require('bcryptjs');
    const { randomUUID: uuidv4 } = require('crypto');
    const db = JSON.parse(JSON.stringify(defaultDB));
    const adminHash = bcrypt.hashSync('Admin@NQEL2024', 10);
    db.users.push({
      id: uuidv4(),
      name: 'مدير النظام',
      email: 'admin@nqel.com',
      password: adminHash,
      role: 'admin',
      verified: true,
      idCardUploaded: false,
      walletBalance: 0,
      createdAt: new Date().toISOString(),
      active: true,
    });
    save(db);
    return db;
  }
  return load();
}

function load() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    if (!db.accessibilityEvents) db.accessibilityEvents = [];
    return db;
  } catch {
    return JSON.parse(JSON.stringify(defaultDB));
  }
}

function save(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

module.exports = { initDB, load, save };
