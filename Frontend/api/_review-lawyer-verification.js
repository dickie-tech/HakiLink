
const { db, auth, admin } = require("./_lib/firebaseAdmin");

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // 1. Authenticate administrator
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

        // 2. Validate request
        const {
            lawyerId,
            decision,
            rejectionReason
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

        // 3. References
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

        // 4. Perform all changes atomically
        await db.runTransaction(async transaction => {
            const verificationSnapshot =
                await transaction.get(verificationRef);

            const userSnapshot =
                await transaction.get(userRef);

            // Read existing public profile before any writes.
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

            // Update verification application.
            transaction.update(verificationRef, {
                status: newStatus,
                reviewedAt: serverTimestamp,
                reviewedBy: adminId,
                rejectionReason:
                    decision === "reject" ? cleanReason : null,
                updatedAt: serverTimestamp
            });

            // Update private lawyer profile.
            transaction.update(userRef, {
                verificationStatus: newStatus,
                isVerified: decision === "approve",
                verifiedAt:
                    decision === "approve" ? serverTimestamp : null,
                verificationRejectionReason:
                    decision === "reject" ? cleanReason : null,
                verificationReviewedAt: serverTimestamp,
                verificationReviewedBy: adminId
            });

            if (decision === "approve") {
                // Publish only approved, non-sensitive profile fields.
                // Preserve existing genuine rating totals if re-publishing.
                const existingPublicProfile =
                    publicLawyerSnapshot.exists
                        ? publicLawyerSnapshot.data()
                        : {};

                transaction.set(publicLawyerRef, {
                    uid: lawyerId,
                    fullName: userData.fullName || "HakiLink Lawyer",
                    practiceArea: userData.practiceArea || "",
                    isVerified: true,
                    verificationStatus: "verified",

                    ratingSum:
                        Number(existingPublicProfile.ratingSum) || 0,

                    ratingCount:
                        Number(existingPublicProfile.ratingCount) || 0,

                    ratingAverage:
                        Number(existingPublicProfile.ratingAverage) || 0,

                    publishedAt:
                        existingPublicProfile.publishedAt || serverTimestamp,

                    updatedAt: serverTimestamp
                });
            } else {
                // Rejected lawyers must not remain publicly searchable.
                transaction.delete(publicLawyerRef);
            }

            // Preserve administrator audit logging.
            transaction.create(logRef, {
                lawyerId,
                adminId,
                decision,
                previousStatus: "pending",
                newStatus,
                rejectionReason:
                    decision === "reject" ? cleanReason : null,
                createdAt: serverTimestamp
            });
        });

        return res.status(200).json({
            success: true,
            message:
                decision === "approve"
                    ? "Lawyer verified and published successfully."
                    : "Lawyer verification rejected and public profile removed.",
            lawyerId,
            status: newStatus
        });

    } catch (error) {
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

        console.error("Lawyer verification review error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to process verification decision."
        });
    }
};
