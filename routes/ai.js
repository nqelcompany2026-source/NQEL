const express = require('express');
const router = express.Router();
const { load } = require('../config/database');
const { authMiddleware, requireRole } = require('../middleware/auth');
const gemini = require('../services/geminiService');

// =====================================================================
// 1) AI ORDER VALIDATION — a real chat with Gemini that confirms the
// order's details (type, location, description) before it's created.
// POST /api/ai/order-chat
// Body: { messages: [{role:'user'|'assistant', text}] } — the whole
// conversation so far, oldest first. The first message is the client's
// opening request.
// Gemini either asks one natural follow-up question (status:"ask") or
// declares the order ready with structured fields (status:"ready").
// =====================================================================
router.post('/order-chat', authMiddleware, requireRole('client'), async (req, res) => {
  const { messages } = req.body;

  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ success: false, message: 'ابعت رسالتك الأولى الأول.' });
  }

  if (!gemini.isConfigured()) {
    return res.json({
      success: true,
      aiAvailable: false,
      status: 'ask',
      message: 'ميزة الشات الذكي غير مفعّلة حالياً على السيرفر — استخدم نموذج الطلب العادي من فضلك.',
    });
  }

  try {
    const systemInstruction = `أنت "مساعد الطلبات الذكي" في تطبيق NQEL، وهي شركة تنفيذ مهام شخصية (مش شركة شحن) تنفذ للعميل أي مهمة يومية: شراء بالوصف، استلام وتسليم، تسوق، غسيل وكوي، صيانة، مهام متكررة، وغيرها. التوصيل جزء بسيط بس من الخدمة.
انت بتتكلم مع العميل في شات مباشر عشان تفهم طلبه بالظبط وتجهزه للتنفيذ من مندوب حقيقي.
لازم تجمع 3 حاجات أساسية قبل ما تعتبر الطلب جاهز:
1) نوع الطلب (مثلاً: مشتريات، توصيل طرود، حجز دور، نقل أثاث، طلبات مطاعم، صيانة، مهمة متكررة، أو أي حاجة تانية يوصفها العميل).
2) مكان تنفيذ الطلب بالتفصيل (الحي/الشارع أو اسم المكان).
3) وصف واضح وكافي للمهمة (المواصفات، الميزانية لو مناسب، الكمية، الموعد لو محدد...).
اسأل سؤال طبيعي واحد بس في كل مرة (متسألش أكتر من سؤال في نفس الرسالة)، بأسلوب ودود وعامي مصري بسيط، وابني على كل حاجة قالها العميل قبل كده من غير ما تكرر سؤال اتجاوب عليه.
لما تكون الحاجات التلاتة واضحة، اعتبر الطلب جاهز.
رد بصيغة JSON فقط بدون أي نص إضافي، بأحد الشكلين التاليين بالضبط:
{"status":"ask","message":"سؤال طبيعي واحد بصيغة شات"}
{"status":"ready","orderType":"نوع الطلب","orderLocation":"مكان الطلب بالتفصيل","orderDescription":"وصف تفصيلي منظم للمهمة","summary":"ملخص ودود وقصير للعميل يعرض عليه الطلب قبل التأكيد"}`;

    const convoText = messages
      .map(m => `${m.role === 'user' ? 'العميل' : 'المساعد'}: ${m.text}`)
      .join('\n');

    const prompt = `المحادثة حتى الآن:\n${convoText}\n\nرد بالخطوة التالية المناسبة (JSON فقط).`;

    const result = await gemini.generateJSON({ systemInstruction, prompt });

    if (result.status === 'ready' && result.orderLocation && (result.orderType || result.orderDescription)) {
      return res.json({
        success: true,
        aiAvailable: true,
        status: 'ready',
        orderType: result.orderType || 'أخرى',
        orderLocation: result.orderLocation,
        orderDescription: result.orderDescription || '',
        summary: result.summary || result.orderDescription || '',
      });
    }

    return res.json({
      success: true,
      aiAvailable: true,
      status: 'ask',
      message: result.message || 'ممكن توضحلي أكتر؟',
    });

  } catch (err) {
    console.error('[AI ORDER-CHAT ERROR]', err.message);
    // Never leave the chat hanging because of an AI hiccup.
    return res.json({
      success: true,
      aiAvailable: false,
      status: 'ask',
      message: 'تعذر الوصول للمساعد الذكي دلوقتي — جرب تاني أو استخدم نموذج الطلب العادي.',
    });
  }
});

// =====================================================================
// 2) AI COURIER ASSISTANT — inside the driver dashboard.
// POST /api/ai/courier-assist
// Body: { category, notes, images: ["data:image/...;base64,..."] }
// =====================================================================
const COURIER_CATEGORIES = [
  'لابتوب', 'موبايل', 'إلكترونيات', 'دواء', 'قطع غيار سيارات', 'أجهزة منزلية', 'ملابس', 'مقارنة منتجات', 'أخرى',
];

router.post('/courier-assist', authMiddleware, requireRole('driver'), async (req, res) => {
  const { category, notes, images } = req.body;

  if (!category) {
    return res.status(400).json({ success: false, message: 'اختر نوع المهمة أولاً.' });
  }

  if (!gemini.isConfigured()) {
    return res.json({
      success: true,
      aiAvailable: false,
      guidance: 'ميزة المساعد الذكي غير مفعّلة حالياً على السيرفر. الخطوات العامة: تأكد من مطابقة المواصفات المطلوبة، افحص الحالة الظاهرية للمنتج، تأكد من الضمان/الفاتورة إن وجدت، وصوّر المنتج بوضوح قبل التسليم.',
    });
  }

  try {
    const imgList = Array.isArray(images) ? images.slice(0, 4) : [];
    const imageParts = imgList.map(gemini.imagePartFromDataUrl);

    const systemInstruction = `أنت مساعد ذكي لمناديب (كباتن) تطبيق NQEL لتنفيذ المهام الشخصية. المندوب واقف فعلياً أمام منتج أو خدمة (لابتوب، موبايل، إلكترونيات، دواء، قطع غيار سيارات، أجهزة منزلية، ملابس...) وعايز يتأكد إنه صح قبل ما ينفذ الطلب ويسلمه للعميل.
اديله خطوات عملية مرقمة وواضحة بالعربية للتحقق من المنتج (المواصفات، الحالة، الأصالة، المطابقة لطلب العميل)، وإذا كانت هناك صور مرفقة حللها وابنِ عليها ملاحظات محددة (عيوب ظاهرة، تطابق المواصفات، تفاصيل في الصورة).
لو الفئة "مقارنة منتجات" قدم مقارنة مختصرة بالنقاط بين الخيارات المتاحة بناءً على الوصف والصور.
اكتب رداً نصياً واضحاً ومباشراً، غير طويل، بالعربية، بدون مقدمات.`;

    const prompt = `فئة المهمة: ${category}
ملاحظات المندوب: ${notes || 'لا توجد ملاحظات إضافية'}
${imgList.length ? `تم إرفاق ${imgList.length} صورة/صور للمنتج — حللها كجزء من التحقق.` : 'لا توجد صور مرفقة.'}`;

    const guidance = await gemini.generateText({ systemInstruction, prompt, imageParts });

    res.json({ success: true, aiAvailable: true, guidance: guidance.trim() });

  } catch (err) {
    console.error('[AI COURIER-ASSIST ERROR]', err.message);
    res.status(502).json({ success: false, message: 'تعذر الحصول على إرشادات الذكاء الاصطناعي الآن. حاول مرة أخرى.' });
  }
});

router.get('/courier-categories', authMiddleware, requireRole('driver'), (req, res) => {
  res.json({ success: true, categories: COURIER_CATEGORIES });
});

// =====================================================================
// 3) AI SMART REMINDER — predicts recurring tasks from completed history.
// GET /api/ai/smart-reminders
// =====================================================================
function daysBetween(a, b) {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / (1000 * 60 * 60 * 24);
}

function buildCandidates(orders) {
  const byType = {};
  orders
    .filter(o => o.status === 'done' && o.completedAt)
    .forEach(o => {
      (byType[o.orderType] = byType[o.orderType] || []).push(o);
    });

  const candidates = [];
  Object.entries(byType).forEach(([orderType, list]) => {
    if (list.length < 2) return; // need at least 2 occurrences to see a pattern
    const sorted = [...list].sort((a, b) => new Date(a.completedAt) - new Date(b.completedAt));
    const gaps = [];
    for (let i = 1; i < sorted.length; i++) gaps.push(daysBetween(sorted[i - 1].completedAt, sorted[i].completedAt));
    const avgIntervalDays = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
    if (avgIntervalDays < 1) return;

    const lastOrder = sorted[sorted.length - 1];
    const daysSinceLast = Math.round(daysBetween(lastOrder.completedAt, new Date()));
    const dueSoon = daysSinceLast >= Math.round(avgIntervalDays * 0.8);

    if (dueSoon) {
      candidates.push({
        orderType,
        avgIntervalDays,
        daysSinceLast,
        occurrences: sorted.length,
        lastOrderId: lastOrder.id,
        lastOrder,
      });
    }
  });
  return candidates;
}

function fallbackReminder(c) {
  return {
    orderType: c.orderType,
    prediction: `طلب "${c.orderType}" مستحق تقريباً`,
    explanation: `بناءً على ${c.occurrences} طلبات سابقة، بمعدل مرة كل ${c.avgIntervalDays} يوم تقريباً، وآخر مرة كان من ${c.daysSinceLast} يوم.`,
  };
}

router.get('/smart-reminders', authMiddleware, requireRole('client'), async (req, res) => {
  try {
    const db = load();
    const myOrders = db.orders.filter(o => o.clientId === req.user.id);
    const candidates = buildCandidates(myOrders);

    if (!candidates.length) {
      return res.json({ success: true, reminders: [] });
    }

    if (!gemini.isConfigured()) {
      return res.json({
        success: true,
        aiAvailable: false,
        reminders: candidates.map(c => ({ ...fallbackReminder(c), lastOrderId: c.lastOrderId })),
      });
    }

    const systemInstruction = `أنت "المذكّر الذكي" في تطبيق NQEL لتنفيذ المهام الشخصية. هتاخد بيانات إحصائية عن مهام متكررة سبق للعميل طلبها، ومطلوب منك تكتب لكل مهمة جملة تنبؤ قصيرة وودودة بالعربية (سطر واحد) + شرح مختصر لسبب التوقع مبني على الأرقام المعطاة فقط. لا تخترع بيانات غير موجودة.
رد بصيغة JSON فقط بالشكل التالي بالضبط:
{"reminders":[{"orderType":"...","prediction":"...","explanation":"..."}]}`;

    const prompt = `بيانات المهام المتكررة للعميل:\n${candidates.map(c =>
      `- النوع: ${c.orderType} | عدد المرات السابقة: ${c.occurrences} | متوسط الفاصل الزمني: ${c.avgIntervalDays} يوم | عدد الأيام منذ آخر مرة: ${c.daysSinceLast} يوم`
    ).join('\n')}`;

    let aiReminders;
    try {
      const result = await gemini.generateJSON({ systemInstruction, prompt });
      aiReminders = Array.isArray(result.reminders) ? result.reminders : null;
    } catch (e) {
      aiReminders = null;
    }

    const reminders = candidates.map(c => {
      const match = aiReminders?.find(r => r.orderType === c.orderType);
      const base = match && match.prediction && match.explanation ? match : fallbackReminder(c);
      return { ...base, orderType: c.orderType, lastOrderId: c.lastOrderId };
    });

    res.json({ success: true, aiAvailable: Boolean(aiReminders), reminders });

  } catch (err) {
    console.error('[AI SMART-REMINDERS ERROR]', err.message);
    res.status(500).json({ success: false, message: 'خطأ في السيرفر أثناء حساب التذكيرات.' });
  }
});

// =====================================================================
// 4) SIGN LANGUAGE → BEST-EFFORT INTERPRETATION
// POST /api/ai/sign-interpret  (public — used from the homepage too, no
// login required, same as the sign-language camera feature itself)
// Body: { rawLetters: "ABIL..." }
//
// HONESTY NOTE: the in-browser hand-tracking only recognizes a small,
// fixed set of ASL-style letter/number shapes (A B C I L O V W Y 1 3 5)
// — it is NOT Egyptian Sign Language translation, and it cannot spell
// full Arabic sentences letter-by-letter. This endpoint does NOT
// "translate" the signs; it takes the raw, often-imperfect letter
// sequence as a loose clue and asks Gemini to guess what the person
// might be trying to say (a name, "login", "new account", a request...).
// The guess is always shown to the person to confirm/edit before
// anything happens — never auto-submitted.
// =====================================================================
router.post('/sign-interpret', async (req, res) => {
  const { rawLetters } = req.body;

  if (!rawLetters || !rawLetters.trim()) {
    return res.status(400).json({ success: false, message: 'مفيش حروف اتسجلت.' });
  }

  if (!gemini.isConfigured()) {
    return res.json({ success: true, aiAvailable: false, interpretation: null });
  }

  try {
    const systemInstruction = `أنت مساعد في موقع NQEL. المستخدم استخدم كاميرا للتعرف على حركات إيده (fingerspelling)، والنظام بيدعم بس مجموعة محدودة جداً من الحروف والأرقام الإنجليزية على طريقة ASL: A B C I L O V W Y 1 3 5. مفيش دعم لأي حروف تانية، ومفيش دعم للغة الإشارة المصرية الفعلية — النظام بس بيتعرف على أشكال يد بسيطة.
هتوصلك سلسلة حروف/أرقام من المجموعة دي (ممكن يكون فيها أخطاء تعرف كتير، لأن النظام بدائي). حاول تخمن المستخدم كان قاصد إيه — ممكن يكون: اسم شخص (حروف أول اسمه بالإنجليزي)، نية "تسجيل دخول" أو "إنشاء حساب جديد"، أو أي حاجة تانية بسيطة.
كن حذر جداً: التخمين ده غالباً هيبقى غير دقيق بسبب محدودية النظام. لو السلسلة قصيرة جداً أو مفيش نمط واضح خالص، رجّع تفسير فاضي ومتخترعش حاجة.
رد بصيغة JSON فقط بالشكل ده بالظبط:
{"interpretation":"أقرب تخمين معقول بالعربي (أو فاضي لو مفيش تخمين منطقي)","confident":false}`;

    const prompt = `السلسلة اللي اتسجلت من حركات اليد: "${rawLetters.trim()}"\nإيه أقرب تخمين معقول لقصد المستخدم؟`;

    const result = await gemini.generateJSON({ systemInstruction, prompt });

    res.json({
      success: true,
      aiAvailable: true,
      interpretation: result.interpretation && result.interpretation.trim() ? result.interpretation.trim() : null,
      confident: Boolean(result.confident),
    });

  } catch (err) {
    console.error('[AI SIGN-INTERPRET ERROR]', err.message);
    res.json({ success: true, aiAvailable: false, interpretation: null });
  }
});

module.exports = router;
