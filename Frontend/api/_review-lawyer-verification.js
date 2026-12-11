
const { db, auth, admin } = require("./_lib/firebaseAdmin");

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // ========================================
        // 1. AUTHENTICATE ADMINISTRATOR
        // ========================================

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

        const adminId = decodedToken.uid;

        // ========================================
        // 2. VALIDATE REQUEST
        // ========================================

        const {
            lawyerId,
            decision,
            rejectionReason,
            lskVerification
        } = req.body || {};

        if (
            typeof lawyerId !== "string" ||
            !lawyerId.trim() ||
            lawyerId.length > 128
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid lawyer ID."
            });
        }

        if (!["approve", "reject"].includes(decision)) {
            return res.status(400).json({
                success: false,
                message: "Decision must be approve or reject."
            });
        }

        const cleanReason =
            typeof rejectionReason === "string"
                ? rejectionReason.trim().slice(0, 2000)
                : "";

        if (decision === "reject" && !cleanReason) {
            return res.status(400).json({
                success: false,
                message: "A rejection reason is required."
            });
        }

        // ========================================
        // 3. VALIDATE LSK VERIFICATION
        // ========================================

        const currentYear = new Date().getFullYear();

        const allowedLSKMethods = [
            "lsk_search",
            "jams_certificate",
            "both",
            "direct_lsk_confirmation"
        ];

        let lskVerificationRecord = null;

        if (decision === "approve") {
            if (
                !lskVerification ||
                typeof lskVerification !== "object" ||
                Array.isArray(lskVerification)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "LSK verification evidence is required before approval."
                });
            }

            const status = lskVerification.status;
            const method = lskVerification.method;

            const certificateYear =
                Number(lskVerification.certificateYear);

            const evidenceReference =
                typeof lskVerification.evidenceReference === "string"
                    ? lskVerification.evidenceReference.trim()
                    : "";

            if (status !== "active") {
                return res.status(400).json({
                    success: false,
                    message: "Only advocates with Active LSK status can be approved."
                });
            }

            if (!allowedLSKMethods.includes(method)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid LSK verification method."
                });
            }

            if (certificateYear !== currentYear) {
                return res.status(400).json({
                    success: false,
                    message: `A valid ${currentYear} practising certificate is required.`
                });
            }

            if (
                !evidenceReference ||
                evidenceReference.length > 300
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Valid LSK verification evidence is required."
                });
            }

            lskVerificationRecord = {
                status: "active",
                method,
                certificateYear,
                evidenceReference,
                checkedAt: admin.firestore.FieldValue.serverTimestamp(),
                checkedBy: adminId
            };
        }

        // ========================================
        // 4. FIRESTORE REFERENCES
        // ========================================

        const verificationRef = db
            .collection("lawyerVerifications")
            .doc(lawyerId);

        const userRef = db
            .collection("users")
            .doc(lawyerId);

        const publicLawyerRef = db
            .collection("publicLawyers")
            .doc(lawyerId);

        const logRef = db
            .collection("verificationLogs")
            .doc();

        const newStatus =
            decision === "approve" ? "verified" : "rejected";

        const serverTimestamp =
            admin.firestore.FieldValue.serverTimestamp();

        // ========================================
        // 5. ATOMIC FIRESTORE TRANSACTION
        // ========================================

        await db.runTransaction(async transaction => {
            const verificationSnapshot =
                await transaction.get(verificationRef);

            const userSnapshot =
                await transaction.get(userRef);

            const publicLawyerSnapshot =
                await transaction.get(publicLawyerRef);

            if (!verificationSnapshot.exists) {
                throw new Error("VERIFICATION_NOT_FOUND");
            }

            if (!userSnapshot.exists) {
                throw new Error("LAWYER_NOT_FOUND");
            }

            const verification = verificationSnapshot.data();
            const userData = userSnapshot.data();

            if (
                verification.lawyerId !== lawyerId ||
                userData.role !== "lawyer"
            ) {
                throw new Error("INVALID_LAWYER_RECORD");
            }

            if (verification.status !== "pending") {
                throw new Error("APPLICATION_NOT_PENDING");
            }

            // ========================================
            // 6. VALIDATE LAWYER CREDENTIALS
            // ========================================

            if (
                decision === "approve" &&
                (
                    typeof verification.fullName !== "string" ||
                    !verification.fullName.trim() ||
                    typeof verification.barNumber !== "string" ||
                    !verification.barNumber.trim() ||
                    typeof verification.practisingCertificateNumber !== "string" ||
                    !verification.practisingCertificateNumber.trim()
                )
            ) {
                throw new Error("LAWYER_CREDENTIALS_MISSING");
            }

            // ========================================
            // 7. VALIDATE REQUIRED DOCUMENTS
            // ========================================

            const documents = Array.isArray(verification.documents)
                ? verification.documents
                : [];

            if (documents.length === 0) {
                throw new Error("DOCUMENTS_MISSING");
            }

            const documentTypes = new Set(
                documents.map(document => document.documentType)
            );

            if (
                !documentTypes.has("practising_certificate") ||
                !documentTypes.has("admission_certificate")
            ) {
                throw new Error("REQUIRED_DOCUMENTS_MISSING");
            }

            // ========================================
            // 8. UPDATE VERIFICATION APPLICATION
            // ========================================

            transaction.update(verificationRef, {
                status: newStatus,
                reviewedAt: serverTimestamp,
                reviewedBy: adminId,

                rejectionReason:
                    decision === "reject" ? cleanReason : null,

                lskVerification:
                    decision === "approve"
                        ? lskVerificationRecord
                        : null,

                updatedAt: serverTimestamp
            });

            // ========================================
            // 9. UPDATE PRIVATE LAWYER PROFILE
            // ========================================

            transaction.update(userRef, {
                verificationStatus: newStatus,

                isVerified: decision === "approve",

                verifiedAt:
                    decision === "approve"
                        ? serverTimestamp
                        : null,

                lskVerified: decision === "approve",

                lskVerifiedYear:
                    decision === "approve"
                        ? currentYear
                        : null,

                lskVerifiedAt:
                    decision === "approve"
                        ? serverTimestamp
                        : null,

                verificationRejectionReason:
                    decision === "reject"
                        ? cleanReason
                        : null,

                verificationReviewedAt: serverTimestamp,
                verificationReviewedBy: adminId
            });

            // ========================================
            // 10. PUBLISH OR REMOVE PUBLIC LAWYER
            // ========================================

            if (decision === "approve") {
                const existingPublicProfile =
                    publicLawyerSnapshot.exists
                        ? publicLawyerSnapshot.data()
                        : {};

                const ratingSum =
                    Number(existingPublicProfile.ratingSum) || 0;

                const ratingCount =
                    Number(existingPublicProfile.ratingCount) || 0;

                const ratingAverage =
                    ratingCount > 0
                        ? ratingSum / ratingCount
                        : 0;

                transaction.set(publicLawyerRef, {
                    uid: lawyerId,

                    fullName:
                        verification.fullName.trim(),

                    practiceArea:
                        verification.practiceArea ||
                        userData.practiceArea ||
                        "",

                    yearsOfExperience:
                        Number(verification.yearsOfExperience) || 0,

                    isVerified: true,
                    verificationStatus: "verified",

                    lskVerified: true,
                    practisingCertificateYear: currentYear,

                    ratingSum,
                    ratingCount,
                    ratingAverage,

                    publishedAt:
                        existingPublicProfile.publishedAt ||
                        serverTimestamp,

                    updatedAt: serverTimestamp
                }, { merge: true });

            } else {
                // Rejected lawyers must not remain publicly searchable.
                transaction.delete(publicLawyerRef);
            }

            // ========================================
            // 11. ADMINISTRATOR AUDIT LOG
            // ========================================

            transaction.create(logRef, {
                lawyerId,
                adminId,
                decision,

                previousStatus: "pending",
                newStatus,

                rejectionReason:
                    decision === "reject"
                        ? cleanReason
                        : null,

                lskVerification:
                    decision === "approve"
                        ? {
                            status: lskVerificationRecord.status,
                            method: lskVerificationRecord.method,
                            certificateYear:
                                lskVerificationRecord.certificateYear,
                            evidenceReference:
                                lskVerificationRecord.evidenceReference,
                            checkedBy: adminId
                        }
                        : null,

                createdAt: serverTimestamp
            });
        });

        // ========================================
        // 12. SUCCESS RESPONSE
        // ========================================

        return res.status(200).json({
            success: true,

            message:
                decision === "approve"
                    ? "Lawyer verified and published successfully."
                    : "Lawyer verification rejected and public profile removed.",

            lawyerId,
            status: newStatus,

            lskVerified: decision === "approve",

            practisingCertificateYear:
                decision === "approve"
                    ? currentYear
                    : null
        });

    } catch (error) {

        // ========================================
        // 13. ERROR HANDLING
        // ========================================

        const messages = {
            VERIFICATION_NOT_FOUND: [
                404,
                "Verification application not found."
            ],

            LAWYER_NOT_FOUND: [
                404,
                "Lawyer account not found."
            ],

            INVALID_LAWYER_RECORD: [
                400,
                "Invalid lawyer verification record."
            ],

            APPLICATION_NOT_PENDING: [
                409,
                "Only pending applications can be reviewed."
            ],

            LAWYER_CREDENTIALS_MISSING: [
                400,
                "Lawyer's full name, Bar Number and practising certificate number are required."
            ],

            DOCUMENTS_MISSING: [
                400,
                "The application has no registered supporting documents."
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
            "Lawyer verification review error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to process verification decision."
        });
    }
};
