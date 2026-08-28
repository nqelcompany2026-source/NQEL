/**
 * Reusable Gemini AI service layer.
 * Every AI feature in the app (order validation, courier assistant, smart
 * reminders) goes through this file so the API key handling, model choice,
 * and error handling live in exactly one place.
 */
const { GoogleGenerativeAI } = require('@google/generative-ai');

const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-3.6-flash';

let cachedClient = null;

function isConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function getClient() {
  if (!process.env.GEMINI_API_KEY) {
    const err = new Error('لم يتم ضبط مفتاح Gemini API على السيرفر (GEMINI_API_KEY).');
    err.code = 'NO_GEMINI_KEY';
    throw err;
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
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
  const model = genAI.getGenerativeModel({ model: MODEL_NAME, systemInstruction });
  const parts = [{ text: prompt }, ...imageParts];
  const result = await model.generateContent(parts);
  return result.response.text();
}

async function generateJSON(args) {
  const text = await callModel(args);
  return extractJSON(text);
}

async function generateText(args) {
  return callModel(args);
}

module.exports = { isConfigured, generateJSON, generateText, imagePartFromDataUrl, MODEL_NAME };
