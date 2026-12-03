
const { db, auth } = require("./_lib/firebaseAdmin");

// ========================================
// GET PENDING LAWYER AND FIRM VERIFICATIONS
// ADMIN ONLY
// ========================================

module.exports = async function handler(req, res) {
    if (req.method !== "GET") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // 1. VERIFY ADMIN AUTHENTICATION

        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const idToken = authorization.substring(7);
        const decodedToken = await auth.verifyIdToken(idToken, true);

        if (decodedToken.admin !== true) {
            return res.status(403).json({
                success: false,
                message: "Administrator privileges are required."
            });
        }

        // 2. FETCH PENDING APPLICATIONS

        const [lawyerSnapshot, firmSnapshot] = await Promise.all([
            db.collection("lawyerVerifications")
                .where("status", "==", "pending")
                .limit(50)
                .get(),

            db.collection("firmVerifications")
                .where("status", "==", "pending")
                .limit(50)
                .get()
        ]);

        // 3. FORMAT LAWYER APPLICATIONS
        // Never send private storage paths to the browser.

        const lawyers = lawyerSnapshot.docs.map(document => {
            const data = document.data();

            return {
                lawyerId: document.id,
                fullName: data.fullName || "",
                barNumber: data.barNumber || "",
                practisingCertificateNumber:
                    data.practisingCertificateNumber || "",
                practiceArea: data.practiceArea || "",
                yearsOfExperience: data.yearsOfExperience ?? 0,
                qualification: data.qualification || "",
                institution: data.institution || "",
                notes: data.notes || "",
                status: data.status || "pending",

                documents: Array.isArray(data.documents)
                    ? data.documents.map(item => ({
                        documentId: item.documentId || item.id || "",
                        documentType: item.documentType || "",
                        fileName: item.fileName || "",
                        mimeType: item.mimeType || "",
                        fileSize: item.fileSize || 0,
                        uploadedAt: item.uploadedAt || null
                    }))
                    : [],

                submittedAt: data.submittedAt || null
            };
        });

        // 4. FORMAT LAW FIRM APPLICATIONS

        const firms = firmSnapshot.docs.map(document => {
            const data = document.data();

            return {
                firmId: document.id,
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
                status: data.status || "pending",

                documents: Array.isArray(data.documents)
                    ? data.documents.map(item => ({
                        documentId: item.documentId || item.id || "",
                        documentType: item.documentType || "",
                        fileName: item.fileName || "",
                        mimeType: item.mimeType || "",
                        fileSize: item.fileSize || 0,
                        uploadedAt: item.uploadedAt || null
                    }))
                    : [],

                submittedAt: data.submittedAt || null
            };
        });

        // 5. RETURN RESULTS

        return res.status(200).json({
            success: true,
            adminId: decodedToken.uid,
            counts: {
                pendingLawyers: lawyers.length,
                pendingFirms: firms.length,
                totalPending: lawyers.length + firms.length
            },
            lawyers,
            firms
        });

    } catch (error) {
        console.error("Get admin verifications error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve verification applications."
        });
    }
};
