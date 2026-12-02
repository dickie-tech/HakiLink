
const { db, auth, admin } = require("./_lib/firebaseAdmin");

// ========================================
// CREATE LAWYER VERIFICATION DRAFT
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

        // 2. VERIFY LAWYER ACCOUNT

        const userRef = db.collection("users").doc(lawyerId);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Lawyer profile not found."
            });
        }

        const userData = userSnapshot.data();

        if (userData.role !== "lawyer") {
            return res.status(403).json({
                success: false,
                message: "Only registered lawyers can request professional verification."
            });
        }

        // 3. CHECK EXISTING VERIFICATION

        const verificationRef = db
            .collection("lawyerVerifications")
            .doc(lawyerId);

        let verificationData;

        await db.runTransaction(async transaction => {

            const snapshot = await transaction.get(verificationRef);

            if (snapshot.exists) {
                verificationData = snapshot.data();

                // Do not overwrite an existing submission.
                if (
                    verificationData.status === "pending" ||
                    verificationData.status === "verified"
                ) {
                    return;
                }

                // Rejected or withdrawn applications can be edited
                // and submitted again.
                transaction.update(verificationRef, {
                    status: "draft",
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });

                verificationData = {
                    ...verificationData,
                    status: "draft"
                };

                return;
            }

            const newDraft = {
                lawyerId,
                fullName: userData.fullName || "",
                barNumber: userData.barAdmissionNumber || "",
                practisingCertificateNumber: "",
                practiceArea: userData.practiceArea || "",
                yearsOfExperience: 0,
                qualification: "",
                institution: "",
                notes: "",
                documents: [],
                status: "draft",
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                submittedAt: null,
                reviewedAt: null,
                reviewedBy: null,
                rejectionReason: null
            };

            transaction.create(verificationRef, newDraft);
            verificationData = newDraft;
        });

        // 4. RETURN RESULT

        return res.status(200).json({
            success: true,
            message: "Verification draft retrieved successfully.",
            verification: {
                lawyerId,
                status: verificationData.status,
                fullName: verificationData.fullName || "",
                barNumber: verificationData.barNumber || "",
                practisingCertificateNumber:
                    verificationData.practisingCertificateNumber || "",
                practiceArea: verificationData.practiceArea || "",
                yearsOfExperience:
                    verificationData.yearsOfExperience || 0,
                qualification: verificationData.qualification || "",
                institution: verificationData.institution || "",
                notes: verificationData.notes || "",
                documents: verificationData.documents || []
            }
        });

    } catch (error) {

        console.error("Verification draft error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create or retrieve verification draft."
        });
    }
};
