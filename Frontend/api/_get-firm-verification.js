
const { db, auth } = require("./_lib/firebaseAdmin");

// ========================================
// GET FIRM VERIFICATION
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

        const firmId = decodedToken.uid;

        // 2. VERIFY LAW FIRM ACCOUNT

        const userSnapshot = await db
            .collection("users")
            .doc(firmId)
            .get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Law firm account not found."
            });
        }

        if (userSnapshot.data().role !== "lawfirm") {
            return res.status(403).json({
                success: false,
                message: "Only law firms can access firm verification details."
            });
        }

        // 3. GET FIRM VERIFICATION RECORD

        const verificationSnapshot = await db
            .collection("firmVerifications")
            .doc(firmId)
            .get();

        if (!verificationSnapshot.exists) {
            return res.status(200).json({
                success: true,
                exists: false,
                message: "No firm verification application found.",
                verification: null
            });
        }

        const data = verificationSnapshot.data();

        // 4. RETURN SAFE APPLICATION INFORMATION

        const verification = {
            firmId,

            firmName: data.firmName || "",

            registrationNumber: data.registrationNumber || "",

            registrationType: data.registrationType || "",

            registeredName: data.registeredName || "",

            registrationDate: data.registrationDate || "",

            location: data.location || "",

            physicalAddress: data.physicalAddress || "",

            contactEmail: data.contactEmail || "",

            contactPhone: data.contactPhone || "",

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
            "Get firm verification error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve firm verification information."
        });
    }
};
