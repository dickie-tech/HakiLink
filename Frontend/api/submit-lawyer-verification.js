
const { db, auth, admin } = require("./_lib/firebaseAdmin");

// ========================================
// CONFIGURATION
// ========================================

const MAX_EXPERIENCE_YEARS = 70;

// Required supporting documents
const REQUIRED_DOCUMENTS = [
    "practising_certificate",
    "admission_certificate"
];

// ========================================
// TEXT VALIDATION
// ========================================

function cleanText(value, maxLength = 250) {

    if (typeof value !== "string") {
        return "";
    }

    return value
        .trim()
        .replace(/[\u0000-\u001F\u007F]/g, "")
        .slice(0, maxLength);
}

// ========================================
// SUBMIT LAWYER VERIFICATION
// ========================================

module.exports = async function handler(req, res) {

    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {

        // 1. VERIFY FIREBASE AUTHENTICATION

        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const idToken = authorization.substring(7);

        const decodedToken = await auth.verifyIdToken(idToken, true);

        const lawyerId = decodedToken.uid;

        // 2. VALIDATE SUBMITTED INFORMATION

        const {
            fullName,
            barNumber,
            practisingCertificateNumber,
            practiceArea,
            yearsOfExperience,
            qualification,
            institution,
            notes
        } = req.body || {};

        const cleanFullName = cleanText(fullName, 150);
        const cleanBarNumber = cleanText(barNumber, 100);
        const cleanCertificateNumber = cleanText(
            practisingCertificateNumber,
            100
        );
        const cleanPracticeArea = cleanText(practiceArea, 150);
        const cleanQualification = cleanText(qualification, 150);
        const cleanInstitution = cleanText(institution, 200);
        const cleanNotes = cleanText(notes, 2000);

        if (
            !cleanFullName ||
            !cleanBarNumber ||
            !cleanCertificateNumber ||
            !cleanPracticeArea ||
            !cleanQualification ||
            !cleanInstitution
        ) {
            return res.status(400).json({
                success: false,
                message: "Please complete all required verification fields."
            });
        }

        if (
            !Number.isInteger(yearsOfExperience) ||
            yearsOfExperience < 0 ||
            yearsOfExperience > MAX_EXPERIENCE_YEARS
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid number of years of experience."
            });
        }

        // 3. VERIFY LAWYER ACCOUNT

        const userRef = db.collection("users").doc(lawyerId);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Lawyer profile not found."
            });
        }

        if (userSnapshot.data().role !== "lawyer") {
            return res.status(403).json({
                success: false,
                message: "Only registered lawyers can submit verification."
            });
        }

        // 4. GET VERIFICATION RECORD

        const verificationRef = db
            .collection("lawyerVerifications")
            .doc(lawyerId);

        const verificationSnapshot = await verificationRef.get();

        if (!verificationSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Verification draft not found. Please start your application first."
            });
        }

        const verification = verificationSnapshot.data();

        if (verification.lawyerId !== lawyerId) {
            return res.status(403).json({
                success: false,
                message: "You do not own this verification application."
            });
        }

        if (verification.status !== "draft") {
            return res.status(409).json({
                success: false,
                message: "This application has already been submitted or is no longer editable."
            });
        }

        // 5. VALIDATE REGISTERED DOCUMENTS

        const documents = Array.isArray(verification.documents)
            ? verification.documents
            : [];

        if (documents.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Please upload your supporting verification documents."
            });
        }

        const uploadedTypes = new Set(
            documents.map(document => document.documentType)
        );

        const missingDocuments = REQUIRED_DOCUMENTS.filter(
            type => !uploadedTypes.has(type)
        );

        if (missingDocuments.length > 0) {
            return res.status(400).json({
                success: false,
                message:
                    "Please upload both your practising certificate and admission certificate before submitting."
            });
        }

        // 6. ATOMICALLY SUBMIT APPLICATION

        await db.runTransaction(async transaction => {

            const latestSnapshot = await transaction.get(
                verificationRef
            );

            if (!latestSnapshot.exists) {
                throw new Error("VERIFICATION_NOT_FOUND");
            }

            const latestData = latestSnapshot.data();

            if (latestData.lawyerId !== lawyerId) {
                throw new Error("NOT_VERIFICATION_OWNER");
            }

            if (latestData.status !== "draft") {
                throw new Error("VERIFICATION_ALREADY_SUBMITTED");
            }

            const latestDocuments = Array.isArray(
                latestData.documents
            )
                ? latestData.documents
                : [];

            const latestTypes = new Set(
                latestDocuments.map(document => document.documentType)
            );

            if (
                !REQUIRED_DOCUMENTS.every(
                    type => latestTypes.has(type)
                )
            ) {
                throw new Error("REQUIRED_DOCUMENTS_MISSING");
            }

            transaction.update(verificationRef, {

                fullName: cleanFullName,

                barNumber: cleanBarNumber,

                practisingCertificateNumber:
                    cleanCertificateNumber,

                practiceArea: cleanPracticeArea,

                yearsOfExperience,

                qualification: cleanQualification,

                institution: cleanInstitution,

                notes: cleanNotes,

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

        // 7. RETURN SUCCESS

        return res.status(200).json({
            success: true,
            message: "Your professional verification application has been submitted successfully.",
            status: "pending"
        });

    } catch (error) {

        const messages = {
            VERIFICATION_NOT_FOUND: [
                404,
                "Verification application not found."
            ],

            NOT_VERIFICATION_OWNER: [
                403,
                "You do not own this verification application."
            ],

            VERIFICATION_ALREADY_SUBMITTED: [
                409,
                "This verification application has already been submitted."
            ],

            REQUIRED_DOCUMENTS_MISSING: [
                400,
                "Required verification documents are missing."
            ]
        };

        const knownError = messages[error.message];

        if (knownError) {
            return res.status(knownError[0]).json({
                success: false,
                message: knownError[1]
            });
        }

        console.error(
            "Lawyer verification submission error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to submit your verification application."
        });
    }
};
