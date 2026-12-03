const { createClient } = require("@supabase/supabase-js");
const { db, auth } = require("./_lib/firebaseAdmin");

const BUCKET = "lawyer-qualification-documents";
const SIGNED_URL_EXPIRY = 60;

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
    throw new Error("Supabase server configuration is incomplete.");
}

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SECRET_KEY,
    {
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    }
);

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // 1. Authenticate the administrator.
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
                message: "Administrator access required."
            });
        }

        // 2. Validate the requested application and document.
        const { entityType, entityId, documentId } = req.body || {};

        if (
            !["lawyer", "firm"].includes(entityType) ||
            typeof entityId !== "string" ||
            !entityId.trim() ||
            entityId.length > 128 ||
            typeof documentId !== "string" ||
            !documentId.trim() ||
            documentId.length > 128
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid document request."
            });
        }

        // 3. Retrieve the application from the correct collection.
        const collectionName = entityType === "lawyer"
            ? "lawyerVerifications"
            : "firmVerifications";

        const verificationSnapshot = await db
            .collection(collectionName)
            .doc(entityId)
            .get();

        if (!verificationSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Verification application not found."
            });
        }

        const verification = verificationSnapshot.data();

        const ownerId = entityType === "lawyer"
            ? verification.lawyerId
            : verification.firmId;

        if (ownerId !== entityId) {
            return res.status(403).json({
                success: false,
                message: "Application ownership could not be verified."
            });
        }

        // 4. Find the document using its stored document ID.
        const documents = Array.isArray(verification.documents)
            ? verification.documents
            : [];

        const document = documents.find(item =>
            item &&
            (
                item.documentId === documentId ||
                item.id === documentId
            )
        );

        if (!document || typeof document.storagePath !== "string") {
            return res.status(404).json({
                success: false,
                message: "Verification document not found."
            });
        }

        // 5. Enforce the expected private storage folder.
        const expectedPrefix = entityType === "lawyer"
            ? `${entityId}/verification/`
            : `${entityId}/firm-verification/`;

        const storagePath = document.storagePath;

        if (
            !storagePath.startsWith(expectedPrefix) ||
            storagePath.includes("..") ||
            storagePath.startsWith("/") ||
            storagePath.includes("\\")
        ) {
            return res.status(403).json({
                success: false,
                message: "Document storage location is invalid."
            });
        }

        // 6. Generate a short-lived signed viewing URL.
        const { data, error } = await supabase.storage
            .from(BUCKET)
            .createSignedUrl(storagePath, SIGNED_URL_EXPIRY);

        if (error || !data?.signedUrl) {
            console.error(
                "Admin document signing error:",
                error?.message
            );

            return res.status(500).json({
                success: false,
                message: "Unable to generate a secure document link."
            });
        }

        // 7. Return only the temporary URL and safe document metadata.
        return res.status(200).json({
            success: true,
            signedUrl: data.signedUrl,
            expiresIn: SIGNED_URL_EXPIRY,
            fileName: document.fileName || "Verification document",
            mimeType: document.mimeType || "application/octet-stream"
        });

    } catch (error) {
        console.error("Admin document access error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to access the verification document."
        });
    }
};
