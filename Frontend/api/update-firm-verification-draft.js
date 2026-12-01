
const { db, auth, admin } = require("./_lib/firebaseAdmin");

// ========================================
// TEXT VALIDATION
// ========================================

function cleanText(value, maxLength = 250) {
    if (typeof value !== "string") return "";

    return value
        .trim()
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .slice(0, maxLength);
}

// ========================================
// UPDATE FIRM VERIFICATION DRAFT
// ========================================

module.exports = async function handler(req, res) {

    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // 1. VERIFY AUTHENTICATION

        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const idToken = authorization.substring(7);
        const decodedToken = await auth.verifyIdToken(idToken, true);

        const firmId = decodedToken.uid;

        // 2. VERIFY FIRM ACCOUNT

        const userSnapshot = await db
            .collection("users")
            .doc(firmId)
            .get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Firm account not found."
            });
        }

        if (userSnapshot.data().role !== "lawfirm") {
            return res.status(403).json({
                success: false,
                message: "Only registered law firms can update this application."
            });
        }

        // 3. CLEAN SUBMITTED FIELDS

        const body = req.body || {};

        const allowedFields = {
            firmName: cleanText(body.firmName, 150),
            registeredName: cleanText(body.registeredName, 200),
            registrationNumber: cleanText(body.registrationNumber, 100),
            registrationType: cleanText(body.registrationType, 100),
            registrationDate: cleanText(body.registrationDate, 30),
            location: cleanText(body.location, 150),
            physicalAddress: cleanText(body.physicalAddress, 300),
            contactEmail: cleanText(body.contactEmail, 150).toLowerCase(),
            contactPhone: cleanText(body.contactPhone, 40),
            notes: cleanText(body.notes, 2000)
        };

        // Only update fields actually supplied by the client.
        const updates = {};

        for (const [field, value] of Object.entries(allowedFields)) {
            if (Object.prototype.hasOwnProperty.call(body, field)) {
                updates[field] = value;
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                success: false,
                message: "No verification details were provided."
            });
        }

        if (
            updates.contactEmail &&
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.contactEmail)
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid contact email address."
            });
        }

        // 4. VERIFY AND UPDATE DRAFT

        const verificationRef = db
            .collection("firmVerifications")
            .doc(firmId);

        await db.runTransaction(async transaction => {

            const snapshot = await transaction.get(verificationRef);

            if (!snapshot.exists) {
                throw new Error("VERIFICATION_NOT_FOUND");
            }

            const verification = snapshot.data();

            if (verification.firmId !== firmId) {
                throw new Error("NOT_VERIFICATION_OWNER");
            }

            if (verification.status !== "draft") {
                throw new Error("VERIFICATION_NOT_EDITABLE");
            }

            transaction.update(verificationRef, {
                ...updates,
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        });

        return res.status(200).json({
            success: true,
            message: "Firm verification details saved successfully."
        });

    } catch (error) {

        const messages = {
            VERIFICATION_NOT_FOUND: [
                404,
                "Verification draft not found. Please start your application first."
            ],
            NOT_VERIFICATION_OWNER: [
                403,
                "You do not own this verification application."
            ],
            VERIFICATION_NOT_EDITABLE: [
                409,
                "This application is no longer editable."
            ]
        };

        const knownError = messages[error.message];

        if (knownError) {
            return res.status(knownError[0]).json({
                success: false,
                message: knownError[1]
            });
        }

        console.error("Firm verification draft update error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to save firm verification details."
        });
    }
};
