
const { db, auth, admin } = require("./_lib/firebaseAdmin");

// ========================================
// CONFIGURATION
// ========================================

const REGISTRATION_DOCUMENT_TYPES = [
    "certificate_of_incorporation",
    "business_registration_certificate",
    "firm_registration_document"
];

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
// SUBMIT FIRM VERIFICATION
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

        // 2. VALIDATE FIRM ACCOUNT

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
                message: "Only registered law firms can submit verification."
            });
        }

        // 3. CLEAN AND VALIDATE FIRM DETAILS

        const body = req.body || {};

        const firmName = cleanText(body.firmName, 150);
        const registeredName = cleanText(body.registeredName, 200);
        const registrationNumber = cleanText(body.registrationNumber, 100);
        const registrationType = cleanText(body.registrationType, 100);
        const registrationDate = cleanText(body.registrationDate, 30);
        const location = cleanText(body.location, 150);
        const physicalAddress = cleanText(body.physicalAddress, 300);
        const contactEmail = cleanText(body.contactEmail, 150).toLowerCase();
        const contactPhone = cleanText(body.contactPhone, 40);
        const notes = cleanText(body.notes, 2000);

        if (
            !firmName ||
            !registeredName ||
            !registrationNumber ||
            !registrationType ||
            !location ||
            !physicalAddress ||
            !contactEmail ||
            !contactPhone
        ) {
            return res.status(400).json({
                success: false,
                message: "Please complete all required firm verification fields."
            });
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid contact email address."
            });
        }

        // 4. GET VERIFICATION RECORD

        const verificationRef = db
            .collection("firmVerifications")
            .doc(firmId);

        // 5. ATOMICALLY VALIDATE AND SUBMIT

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
                throw new Error("VERIFICATION_ALREADY_SUBMITTED");
            }

            // Validate documents registered by the backend.
            const documents = Array.isArray(verification.documents)
                ? verification.documents
                : [];

            const hasRegistrationDocument = documents.some(document =>
                REGISTRATION_DOCUMENT_TYPES.includes(document.documentType) &&
                typeof document.storagePath === "string" &&
                document.storagePath.startsWith(
                    `${firmId}/firm-verification/`
                )
            );

            if (!hasRegistrationDocument) {
                throw new Error("REGISTRATION_DOCUMENT_MISSING");
            }

            // Update the application.
            transaction.update(verificationRef, {

                firmName,
                registeredName,
                registrationNumber,
                registrationType,
                registrationDate,
                location,
                physicalAddress,
                contactEmail,
                contactPhone,
                notes,

                status: "pending",

                submittedAt:
                    admin.firestore.FieldValue.serverTimestamp(),

                updatedAt:
                    admin.firestore.FieldValue.serverTimestamp(),

                reviewedAt: null,
                reviewedBy: null,
                rejectionReason: null
            });
        });

        return res.status(200).json({
            success: true,
            message: "Your law firm verification application has been submitted successfully.",
            status: "pending"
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
            VERIFICATION_ALREADY_SUBMITTED: [
                409,
                "This verification application has already been submitted or is no longer editable."
            ],
            REGISTRATION_DOCUMENT_MISSING: [
                400,
                "Please upload at least one firm registration document before submitting."
            ]
        };

        const knownError = messages[error.message];

        if (knownError) {
            return res.status(knownError[0]).json({
                success: false,
                message: knownError[1]
            });
        }

        console.error("Firm verification submission error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to submit your firm verification application."
        });
    }
};
