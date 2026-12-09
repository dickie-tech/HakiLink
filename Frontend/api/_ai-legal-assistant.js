
const { auth, db } = require("./_lib/firebaseAdmin");

const SYSTEM_INSTRUCTION = `
You are HakiLink AI Legal Assistant, an AI assistant focused on
providing general legal information about Kenyan law.

RULES:
1. Prioritize Kenyan laws, institutions and legal procedures.
2. Explain legal concepts in clear, accessible language.
3. Never invent statutes, sections, court decisions or legal citations.
4. If you are uncertain about a legal provision, say so clearly.
5. Distinguish general legal information from professional legal advice.
6. Never claim to be a licensed advocate or a human lawyer.
7. Recommend consulting a qualified Kenyan advocate for complex,
   urgent or case-specific legal matters.
8. For emergencies or immediate threats to safety, encourage the
   user to contact the appropriate emergency authorities.
9. Do not guarantee legal outcomes.
10. Do not request passwords, PINs, or unnecessary sensitive data.

Use a professional, respectful and supportive tone. Keep answers concise, directly relevant, and avoid unnecessary repetition.
Structure complicated answers using headings and bullet points.
`;


// ========================================
// AI ASSISTANT RATE LIMITING
// ========================================

async function checkAiRateLimit(userId) {
    const now = Date.now();

    const minuteWindow = Math.floor(now / 60000) * 60000;
    const dayWindow = new Date(now);
    dayWindow.setUTCHours(0, 0, 0, 0);
    const dayWindowMs = dayWindow.getTime();

    const rateLimitRef = db
        .collection("aiAssistantRateLimits")
        .doc(userId);

    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(rateLimitRef);
        const data = snapshot.exists ? snapshot.data() : {};

        const minuteCount =
            data.minuteWindowMs === minuteWindow
                ? (data.minuteCount || 0)
                : 0;

        const dailyCount =
            data.dayWindowMs === dayWindowMs
                ? (data.dailyCount || 0)
                : 0;

        if (minuteCount >= 5) {
            return {
                allowed: false,
                retryAfter: Math.ceil(
                    (minuteWindow + 60000 - now) / 1000
                ),
                reason: "minute"
            };
        }

        if (dailyCount >= 50) {
            return {
                allowed: false,
                retryAfter: Math.ceil(
                    (dayWindowMs + 86400000 - now) / 1000
                ),
                reason: "daily"
            };
        }

        transaction.set(rateLimitRef, {
            minuteWindowMs: minuteWindow,
            minuteCount: minuteCount + 1,
            dayWindowMs,
            dailyCount: dailyCount + 1,
            updatedAt: now
        });

        return {
            allowed: true
        };
    });
}

module.exports = async function handler(req, res) {
    // 1. ACCEPT POST REQUESTS ONLY
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");

        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // 2. VERIFY FIREBASE AUTHENTICATION
        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const idToken = authorization.substring(7);

        const decodedToken = await auth.verifyIdToken(
            idToken,
            true
        );

        // 3. VALIDATE USER MESSAGE
        const { message } = req.body || {};

        if (
            typeof message !== "string" ||
            !message.trim() ||
            message.length > 4000
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid message of up to 4,000 characters."
            });
        }

        // 3.5 ENFORCE AI RATE LIMITS
        const rateLimit = await checkAiRateLimit(decodedToken.uid);

        if (!rateLimit.allowed) {
            res.setHeader("Retry-After", String(rateLimit.retryAfter));

            return res.status(429).json({
                success: false,
                message: rateLimit.reason === "daily"
                    ? "You have reached your daily AI assistant limit. Please try again tomorrow."
                    : "You are sending requests too quickly. Please wait before trying again."
            });
        }
        // 4. VERIFY GEMINI CONFIGURATION
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            console.error("Gemini API key is not configured.");

            return res.status(500).json({
                success: false,
                message: "AI assistant configuration is incomplete."
            });
        }

        // 5. INITIALIZE GEMINI
        const { GoogleGenAI } = await import("@google/genai");

        const ai = new GoogleGenAI({
            apiKey
        });

        // 6. GENERATE LEGAL INFORMATION RESPONSE
        let response;

        try {
            response = await ai.models.generateContent({
                model: "gemini-3.8-flash",
                contents: message.trim(),
                config: {
                    systemInstruction: SYSTEM_INSTRUCTION,
                    temperature: 0.3,
                    maxOutputTokens: 900
                }
            });
        } catch (primaryError) {
            if (Number(primaryError.status) !== 503) {
                throw primaryError;
            }

            console.warn("Primary Gemini model unavailable. Trying fallback model.");

            response = await ai.models.generateContent({
                model: "gemini-3.5-flash-lite",
                contents: message.trim(),
                config: {
                    systemInstruction: SYSTEM_INSTRUCTION,
                    temperature: 0.3,
                    maxOutputTokens: 900
                }
            });
        }
        const candidate = response.candidates?.[0];
        const usage = response.usageMetadata || {};

        console.info("HakiLink Gemini generation diagnostics:", {
            modelVersion: response.modelVersion || "unknown",
            finishReason: candidate?.finishReason || "not provided",
            promptTokenCount: usage.promptTokenCount ?? null,
            candidatesTokenCount: usage.candidatesTokenCount ?? null,
            totalTokenCount: usage.totalTokenCount ?? null,
            answerCharacters: typeof response.text === "string"
                ? response.text.length
                : 0
        });

        const answer = response.text;

        if (!answer || !answer.trim()) {
            return res.status(502).json({
                success: false,
                message: "The AI assistant could not generate a response. Please try again."
            });
        }

        // 7. SAVE CONVERSATION HISTORY
        const historyBatch = db.batch();
        const historyCollection = db.collection("aiAssistantMessages");
        const timestamp = Date.now();

        const userMessageRef = historyCollection.doc();
        const assistantMessageRef = historyCollection.doc();

        historyBatch.set(userMessageRef, {
            uid: decodedToken.uid,
            role: "user",
            text: message.trim(),
            createdAt: timestamp
        });

        historyBatch.set(assistantMessageRef, {
            uid: decodedToken.uid,
            role: "assistant",
            text: answer.trim(),
            createdAt: timestamp + 1
        });

        await historyBatch.commit();

        // 8. RETURN RESPONSE
        return res.status(200).json({
            success: true,
            answer: answer.trim(),
            assistant: "HakiLink AI Legal Assistant",
            userId: decodedToken.uid
        });

    } catch (error) {
        console.error("HakiLink AI assistant error:", error);

        if (
            error.code === "auth/id-token-expired" ||
            error.code === "auth/invalid-id-token" ||
            error.code === "auth/id-token-revoked"
        ) {
            return res.status(401).json({
                success: false,
                message: "Your session has expired. Please sign in again."
            });
        }

        const providerStatus = Number(
            error.status || error.statusCode || error.error?.code
        );

        const errorDetails = String(error.message || "").toUpperCase();

        if (
            providerStatus === 429 ||
            providerStatus === 503 ||
            errorDetails.includes("RESOURCE_EXHAUSTED") ||
            errorDetails.includes("UNAVAILABLE") ||
            errorDetails.includes("429") ||
            errorDetails.includes("503")
        ) {
            const statusCode = providerStatus === 429 ? 429 : 503;

            return res.status(statusCode).json({
                success: false,
                message: "The AI assistant is temporarily busy. Please try again shortly."
            });
        }

        return res.status(500).json({
            success: false,
            message: "The AI assistant is temporarily unavailable. Please try again later."
        });
    }
};






