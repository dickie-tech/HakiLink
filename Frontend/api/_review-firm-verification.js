const { db, auth, admin } = require("./_lib/firebaseAdmin");

const REGISTRATION_DOCUMENT_TYPES = [
    "certificate_of_incorporation",
    "business_registration_certificate",
    "firm_registration_document"
];

module.exports = async function handler(req, res) {

    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // 1. VERIFY ADMIN

        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const decodedToken = await auth.verifyIdToken(
            authorization.substring(7),
            true
        );

        if (decodedToken.admin !== true) {
            return res.status(403).json({
                success: false,
                message: "Administrator privileges are required."
            });
        }

        const adminId = decodedToken.uid;

        // 2. VALIDATE REQUEST

        const { firmId, decision, rejectionReason } = req.body || {};

        if (
            typeof firmId !== "string" ||
            !firmId.trim() ||
            firmId.length > 128
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid firm ID."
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

        // 3. PREPARE REFERENCES

        const verificationRef = db
            .collection("firmVerifications")
            .doc(firmId);

        const userRef = db
            .collection("users")
            .doc(firmId);

        const logRef = db
            .collection("verificationLogs")
            .doc();

        const newStatus =
            decision === "approve" ? "verified" : "rejected";

        const serverTimestamp =
            admin.firestore.FieldValue.serverTimestamp();

        // 4. REVIEW TRANSACTIONALLY

        await db.runTransaction(async transaction => {

            const verificationSnapshot =
                await transaction.get(verificationRef);

            const userSnapshot =
                await transaction.get(userRef);

            if (!verificationSnapshot.exists) {
                throw new Error("VERIFICATION_NOT_FOUND");
            }

            if (!userSnapshot.exists) {
                throw new Error("FIRM_NOT_FOUND");
            }

            const verification = verificationSnapshot.data();
            const userData = userSnapshot.data();

            if (
                verification.firmId !== firmId ||
                userData.role !== "lawfirm"
            ) {
                throw new Error("INVALID_FIRM_RECORD");
            }

            if (verification.status !== "pending") {
                throw new Error("APPLICATION_NOT_PENDING");
            }

            const documents = Array.isArray(verification.documents)
                ? verification.documents
                : [];

            const hasValidRegistrationDocument = documents.some(document =>
                REGISTRATION_DOCUMENT_TYPES.includes(document.documentType) &&
                typeof document.storagePath === "string" &&
                document.storagePath.startsWith(
                    `${firmId}/firm-verification/`
                )
            );

            if (!hasValidRegistrationDocument) {
                throw new Error("REGISTRATION_DOCUMENT_MISSING");
            }

            // Update firm verification record.

            transaction.update(verificationRef, {
                status: newStatus,
                reviewedAt: serverTimestamp,
                reviewedBy: adminId,
                rejectionReason:
                    decision === "reject" ? cleanReason : null,
                updatedAt: serverTimestamp
            });

            // Update the main firm profile.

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

            // Record administrator decision.

            transaction.create(logRef, {
                firmId,
                entityType: "lawfirm",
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
                    ? "Law firm verification approved successfully."
                    : "Law firm verification rejected successfully.",
            firmId,
            status: newStatus
        });

    } catch (error) {

        const messages = {
            VERIFICATION_NOT_FOUND: [
                404,
                "Firm verification application not found."
            ],
            FIRM_NOT_FOUND: [
                404,
                "Firm account not found."
            ],
            INVALID_FIRM_RECORD: [
                400,
                "Invalid firm verification record."
            ],
            APPLICATION_NOT_PENDING: [
                409,
                "Only pending applications can be reviewed."
            ],
            REGISTRATION_DOCUMENT_MISSING: [
                400,
                "A valid firm registration document is required."
            ]
        };

        const knownError = messages[error.message];

        if (knownError) {
            return res.status(knownError[0]).json({
                success: false,
                message: knownError[1]
            });
        }

        console.error("Firm verification review error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to process firm verification decision."
        });
    }
};
