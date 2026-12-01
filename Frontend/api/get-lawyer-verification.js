
const { db, auth } = require("./_lib/firebaseAdmin");

// ========================================
// GET LAWYER VERIFICATION
// ========================================

module.exports = async function handler(req, res) {

    if (req.method !== "GET") {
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

        // 2. VERIFY LAWYER ACCOUNT

        const userSnapshot = await db
            .collection("users")
            .doc(lawyerId)
            .get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Lawyer profile not found."
            });
        }

        if (userSnapshot.data().role !== "lawyer") {
            return res.status(403).json({
                success: false,
                message: "Only lawyers can access verification details."
            });
        }

        // 3. GET VERIFICATION RECORD

        const verificationSnapshot = await db
            .collection("lawyerVerifications")
            .doc(lawyerId)
            .get();

        if (!verificationSnapshot.exists) {
            return res.status(200).json({
                success: true,
                exists: false,
                message: "No professional verification application found.",
                verification: null
            });
        }

        const data = verificationSnapshot.data();

        // 4. RETURN SAFE APPLICATION INFORMATION

        const verification = {
            lawyerId,

            fullName: data.fullName || "",

            barNumber: data.barNumber || "",

            practisingCertificateNumber:
                data.practisingCertificateNumber || "",

            practiceArea: data.practiceArea || "",

            yearsOfExperience:
                data.yearsOfExperience ?? 0,

            qualification: data.qualification || "",

            institution: data.institution || "",

            notes: data.notes || "",

            status: data.status || "draft",

            documents: Array.isArray(data.documents)
                ? data.documents.map(document => ({
                    documentId: document.documentId,
                    documentType: document.documentType,
                    fileName: document.fileName,
                    mimeType: document.mimeType,
                    fileSize: document.fileSize,
                    uploadedAt: document.uploadedAt || null
                }))
                : [],

            createdAt: data.createdAt || null,

            updatedAt: data.updatedAt || null,

            submittedAt: data.submittedAt || null,

            reviewedAt: data.reviewedAt || null,

            rejectionReason: data.rejectionReason || null
        };

        // 5. RETURN RESPONSE

        return res.status(200).json({
            success: true,
            exists: true,
            verification
        });

    } catch (error) {

        console.error(
            "Get lawyer verification error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve verification information."
        });
    }
};
