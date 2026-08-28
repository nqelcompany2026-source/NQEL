/**
 * Reusable Gemini AI service layer.
 * Every AI feature in the app (order validation, courier assistant, smart
 * reminders) goes through this file so the API key handling, model choice,
 * and error handling live in exactly one place.
 */
const { GoogleGenerativeAI } = require('@google/generative-ai');

const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-3.6-flash';

let cachedClient = null;
let cachedKey = null; // the API key the cached client was built with — lets us
                       // pick up a key that gets added/changed on Railway
                       // without needing a redeploy of this module.
let hasLoggedMissingKeyWarning = false;

// Reads the key fresh every time instead of once at module load, so that
// adding GEMINI_API_KEY on Railway (or fixing a typo) takes effect on the
// very next request — no restart required beyond Railway's own env reload.
function getApiKey() {
  const raw = process.env.GEMINI_API_KEY;
  return typeof raw === 'string' ? raw.trim() : '';
}

function isConfigured() {
  const key = getApiKey();
  if (!key && !hasLoggedMissingKeyWarning) {
    hasLoggedMissingKeyWarning = true;
    console.warn(
      '[GEMINI] تحذير: متغير البيئة GEMINI_API_KEY غير مضبوط — ميزات الذكاء الاصطناعي (order-chat, courier-assist, ' +
      'smart-reminders, sign-interpret) هتشتغل بوضع fallback بدون AI. ' +
      'ضيف GEMINI_API_KEY في إعدادات المشروع على Railway (Variables) وأعد النشر لتفعيلها.'
    );
  }
  return Boolean(key);
}

function getClient() {
  const key = getApiKey();
  if (!key) {
    const err = new Error('لم يتم ضبط مفتاح Gemini API على السيرفر (GEMINI_API_KEY).');
    err.code = 'NO_GEMINI_KEY';
    throw err;
  }
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new GoogleGenerativeAI(key);
    cachedKey = key;
    console.log(`[GEMINI] تم تفعيل الاتصال بـ Gemini API (model: ${MODEL_NAME}).`);
  }
  return cachedClient;
}

// Pulls the first {...} JSON object out of a model response, tolerating
// ```json fences or stray text around it.
function extractJSON(text) {
  const cleaned = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('لم يتم العثور على استجابة JSON صالحة من الذكاء الاصطناعي.');
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

/**
 * Converts a `data:image/xxx;base64,...` string (what the frontend uploads
 * as) into the inlineData part shape the Gemini SDK expects.
 */
function imagePartFromDataUrl(dataUrl) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl || '');
  if (!match) throw new Error('صيغة الصورة غير صالحة.');
  return { inlineData: { mimeType: match[1], data: match[2] } };
}

async function callModel({ systemInstruction, prompt, imageParts = [] }) {
  const genAI = getClient();
  try {
    const model = genAI.getGenerativeModel({ model: MODEL_NAME, systemInstruction });
    const parts = [{ text: prompt }, ...imageParts];
    const result = await model.generateContent(parts);
    return result.response.text();
  } catch (err) {
    // Surface the most common misconfiguration causes clearly in the logs
    // (bad/expired key, wrong model name, quota) instead of a bare stack
    // trace, so this is diagnosable from Railway logs alone.
    const status = err?.status || err?.response?.status;
    console.error(
      `[GEMINI] فشل استدعاء النموذج "${MODEL_NAME}"${status ? ` (HTTP ${status})` : ''}: ${err.message}`
    );
    if (status === 401 || status === 403 || /API key/i.test(err.message || '')) {
      console.error('[GEMINI] تأكد إن GEMINI_API_KEY صحيح ومفعّل على https://aistudio.google.com/apikey.');
    } else if (status === 404 || /not found/i.test(err.message || '')) {
      console.error(`[GEMINI] تأكد إن اسم الموديل في GEMINI_MODEL ("${MODEL_NAME}") متاح فعلاً لمفتاح الـ API ده.`);
    } else if (status === 429) {
      console.error('[GEMINI] تم تجاوز حد الاستخدام (quota) الخاص بمفتاح Gemini API.');
    }
    throw err;
  }
}

async function generateJSON(args) {
  const text = await callModel(args);
  return extractJSON(text);
}

async function generateText(args) {
  return callModel(args);
}

module.exports = { isConfigured, generateJSON, generateText, imagePartFromDataUrl, MODEL_NAME };
