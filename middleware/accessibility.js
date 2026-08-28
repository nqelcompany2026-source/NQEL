// middleware/accessibility.js
// -----------------------------------------------------------------------
// Shared helpers used by the accessibility-adjacent features that still
// talk to the backend:
//   - VOICE ORDER: the frontend uses the browser's Web Speech API to turn
//              speech into a text transcript, then sends that transcript
//              here for keyword parsing (documented above the function) —
//              NOT general natural-language understanding.
//   - GESTURE ORDER: the frontend sends one of 4 fixed preset gesture
//              codes (openpalm, thumbsup, peace, one) picked from buttons
//              in the order form — NOT sign-language translation.
// Note: the sign-language-to-text translation feature (camera →
// fingerspelling → WhatsApp) runs entirely in the browser via MediaPipe
// Hands and does not call the backend — it reuses the existing
// WhatsApp-voice wa.me flow on the frontend directly.
// -----------------------------------------------------------------------

const ALLOWED_GESTURES = ['openpalm', 'thumbsup', 'peace', 'one'];

// ---- Voice order parsing ----
// Free-form transcript, e.g. "عايز دواء من صيدلية سوهاج" or "حجز دور عند الدكتور في سوهاج"
// Keyword-matched against a small set of known order types. Falls back to
// "أخرى" (other) if nothing matches, and always keeps the raw transcript
// as the order description so no detail is lost even when parsing misses.
const ORDER_TYPE_KEYWORDS = [
  { type: 'حجز دور / موعد (دكتور، بنك، مصلحة حكومية)', keywords: ['دكتور', 'حجز', 'موعد', 'كشف'] },
  { type: 'مشتريات', keywords: ['دواء', 'صيدلية', 'اشتري', 'شراء', 'غرض'] },
  { type: 'توصيل طرود', keywords: ['توصيل', 'طرد', 'جهاز', 'صيانة'] },
  { type: 'نقل أثاث', keywords: ['أثاث', 'عفش', 'نقل'] },
  { type: 'طلبات مطاعم', keywords: ['مطعم', 'أكل', 'طلبات مطاعم'] },
];

const LOCATION_PATTERN = /(?:من|في|عند)\s+([^\.,،]+)/;

function parseVoiceOrder(transcript) {
  if (!transcript || typeof transcript !== 'string' || !transcript.trim()) return null;
  const t = transcript.trim();

  let orderType = 'أخرى';
  for (const entry of ORDER_TYPE_KEYWORDS) {
    if (entry.keywords.some(k => t.includes(k))) { orderType = entry.type; break; }
  }

  const locMatch = t.match(LOCATION_PATTERN);
  const orderLocation = locMatch ? locMatch[1].trim() : null;

  return { orderType, orderLocation, orderDescription: t };
}

function isValidGesture(code) {
  return ALLOWED_GESTURES.includes(code);
}

// ---- Usage logging (for hackathon impact metrics / debugging) ----
// mode: 'voice' | 'gesture'   action: free-form string, e.g. 'login', 'order', 'login_failed'
function logAccessibilityEvent(db, { userId = null, mode, action }) {
  if (!db.accessibilityEvents) db.accessibilityEvents = [];
  db.accessibilityEvents.push({
    userId,
    mode,
    action,
    createdAt: new Date().toISOString(),
  });
  // caller is responsible for save(db) — this only mutates the in-memory object
}

module.exports = {
  ALLOWED_GESTURES,
  parseVoiceOrder,
  isValidGesture,
  logAccessibilityEvent,
};
