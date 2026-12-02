
const { db, auth } = require("./_lib/firebaseAdmin");

// ========================================
// CREATE FIRM VERIFICATION DRAFT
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

        const userData = userSnapshot.data();

        if (userData.role !== "lawfirm") {
            return res.status(403).json({
                success: false,
                message: "Only law firms can create verification applications."
            });
        }

        // 3. GET FIRM PROFILE

        const publicFirmSnapshot = await db
            .collection("publicFirms")
            .doc(firmId)
            .get();

        const publicFirmData = publicFirmSnapshot.exists
            ? publicFirmSnapshot.data()
            : {};

        const firmName =
            publicFirmData.firmName ||
            userData.firmName ||
            "";

        // 4. CREATE OR PRESERVE VERIFICATION DRAFT

        const verificationRef = db
            .collection("firmVerifications")
            .doc(firmId);

        const result = await db.runTransaction(async transaction => {

            const verificationSnapshot = await transaction.get(
                verificationRef
            );

            // Never overwrite an existing application.
            if (verificationSnapshot.exists) {
                return {
                    created: false,
                    status: verificationSnapshot.data().status || "draft"
                };
            }

            const draftData = {
                firmId,

                firmName,

                registeredName: "",

                registrationNumber: "",

                registrationType: "",

                registrationDate: "",

                location: publicFirmData.location || "",

                physicalAddress: "",

                contactEmail: userData.email || "",

                contactPhone: userData.phone || "",

                notes: "",

                documents: [],

                status: "draft",

                createdAt: new Date(),

                updatedAt: new Date(),

                submittedAt: null,

                reviewedAt: null,

                rejectionReason: null
            };

            transaction.create(
                verificationRef,
                draftData
            );

            return {
                created: true,
                status: "draft"
            };
        });

        // 5. RETURN RESULT

        return res.status(200).json({
            success: true,
            created: result.created,
            status: result.status,
            message: result.created
                ? "Firm verification draft created successfully."
                : "An existing verification application was preserved."
        });

    } catch (error) {

        console.error(
            "Create firm verification draft error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to create firm verification draft."
        });
    }
};
