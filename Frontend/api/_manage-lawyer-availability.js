const { db, auth, admin } = require("./_lib/firebaseAdmin");

const MAX_FEE_KES = 1000000;
const MAX_SLOT_DURATION_HOURS = 4;

function sendError(res, status, message) {
    return res.status(status).json({
        success: false,
        message
    });
}

module.exports = async function handler(req, res) {
    if (!["GET", "POST"].includes(req.method)) {
        return sendError(res, 405, "Method not allowed.");
    }

    try {
        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return sendError(res, 401, "Authentication required.");
        }

        const idToken = authorization.substring(7);
        const decodedToken = await auth.verifyIdToken(idToken, true);
        const uid = decodedToken.uid;

        const userRef = db.collection("users").doc(uid);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists) {
            return sendError(res, 403, "User profile not found.");
        }

        const user = userSnapshot.data();

        // GET: retrieve availability for a lawyer.
        if (req.method === "GET") {
            const requestedLawyerId =
                typeof req.query?.lawyerId === "string"
                    ? req.query.lawyerId.trim()
                    : "";

            const isLawyer = user.role === "lawyer";
            const lawyerId = isLawyer
                ? (requestedLawyerId || uid)
                : requestedLawyerId;

            if (!lawyerId) {
                return sendError(res, 400, "A lawyer ID is required.");
            }

            if (!isLawyer && user.role !== "client") {
                return sendError(res, 403, "This account cannot view consultation availability.");
            }

            const lawyerRef = db.collection("publicLawyers").doc(lawyerId);
            const lawyerSnapshot = await lawyerRef.get();

            if (
                !lawyerSnapshot.exists ||
                lawyerSnapshot.data().isVerified !== true ||
                lawyerSnapshot.data().verificationStatus !== "verified"
            ) {
                return sendError(res, 404, "Verified lawyer not found.");
            }

            const availabilitySnapshot = await db
                .collection("lawyerAvailability")
                .where("lawyerId", "==", lawyerId)
                .get();

            const now = Date.now();

            const slots = availabilitySnapshot.docs
                .map(document => {
                    const data = document.data();

                    return {
                        id: document.id,
                        lawyerId: data.lawyerId,
                        startAt: data.startAt?.toDate?.()?.toISOString() || null,
                        endAt: data.endAt?.toDate?.()?.toISOString() || null,
                        consultationFee: data.consultationFee,
                        currency: data.currency || "KES",
                        status: data.status
                    };
                })
                .filter(slot => {
                    if (!slot.startAt || !slot.endAt) return false;

                    if (isLawyer) return true;

                    return (
                        slot.status === "available" &&
                        new Date(slot.startAt).getTime() > now
                    );
                })
                .sort((a, b) =>
                    new Date(a.startAt) - new Date(b.startAt)
                );

            return res.status(200).json({
                success: true,
                slots
            });
        }

        // POST: create or cancel a slot. Only verified lawyers may do this.
        if (user.role !== "lawyer") {
            return sendError(res, 403, "Only lawyer accounts can manage availability.");
        }

        const lawyerRef = db.collection("publicLawyers").doc(uid);
        const lawyerSnapshot = await lawyerRef.get();

        if (
            !lawyerSnapshot.exists ||
            lawyerSnapshot.data().isVerified !== true ||
            lawyerSnapshot.data().verificationStatus !== "verified"
        ) {
            return sendError(res, 403, "Only verified lawyers can publish consultation slots.");
        }

        const body = req.body || {};
        const action = body.action;

        if (action === "create") {
            const { startAt, endAt, consultationFee } = body;

            if (
                typeof startAt !== "string" ||
                typeof endAt !== "string" ||
                !Number.isFinite(Date.parse(startAt)) ||
                !Number.isFinite(Date.parse(endAt))
            ) {
                return sendError(res, 400, "Valid start and end dates are required.");
            }

            if (
                !Number.isSafeInteger(consultationFee) ||
                consultationFee < 1 ||
                consultationFee > MAX_FEE_KES
            ) {
                return sendError(res, 400, "Enter a whole-number consultation fee between KES 1 and KES 1,000,000.");
            }

            const startDate = new Date(startAt);
            const endDate = new Date(endAt);
            const now = Date.now();

            const duration = endDate.getTime() - startDate.getTime();

            if (startDate.getTime() <= now + 5 * 60 * 1000) {
                return sendError(res, 400, "The consultation slot must start at least five minutes in the future.");
            }

            if (
                duration <= 0 ||
                duration > MAX_SLOT_DURATION_HOURS * 60 * 60 * 1000
            ) {
                return sendError(res, 400, "A slot must have a valid duration of up to four hours.");
            }

            const availabilityRef = db.collection("lawyerAvailability").doc();
            const lawyerSlotsQuery = db
                .collection("lawyerAvailability")
                .where("lawyerId", "==", uid);

            await db.runTransaction(async transaction => {
                const existingSlots = await transaction.get(lawyerSlotsQuery);

                const hasConflict = existingSlots.docs.some(document => {
                    const slot = document.data();

                    if (!["available", "reserved", "booked"].includes(slot.status)) {
                        return false;
                    }

                    const existingStart = slot.startAt?.toMillis?.();
                    const existingEnd = slot.endAt?.toMillis?.();

                    if (!existingStart || !existingEnd) return false;

                    return (
                        startDate.getTime() < existingEnd &&
                        endDate.getTime() > existingStart
                    );
                });

                if (hasConflict) {
                    throw new Error("AVAILABILITY_OVERLAP");
                }

                transaction.create(availabilityRef, {
                    lawyerId: uid,
                    startAt: admin.firestore.Timestamp.fromDate(startDate),
                    endAt: admin.firestore.Timestamp.fromDate(endDate),
                    consultationFee,
                    currency: "KES",
                    status: "available",
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
            });

            return res.status(201).json({
                success: true,
                message: "Consultation slot published successfully.",
                slotId: availabilityRef.id
            });
        }

        if (action === "cancel") {
            const slotId = body.slotId;

            if (
                typeof slotId !== "string" ||
                !slotId.trim() ||
                slotId.length > 128
            ) {
                return sendError(res, 400, "A valid slot ID is required.");
            }

            const slotRef = db.collection("lawyerAvailability").doc(slotId);

            await db.runTransaction(async transaction => {
                const slotSnapshot = await transaction.get(slotRef);

                if (!slotSnapshot.exists) {
                    throw new Error("SLOT_NOT_FOUND");
                }

                const slot = slotSnapshot.data();

                if (slot.lawyerId !== uid) {
                    throw new Error("NOT_SLOT_OWNER");
                }

                if (slot.status !== "available") {
                    throw new Error("SLOT_NOT_CANCELLABLE");
                }

                transaction.update(slotRef, {
                    status: "cancelled",
                    updatedAt: admin.firestore.FieldValue.serverTimestamp()
                });
            });

            return res.status(200).json({
                success: true,
                message: "The consultation slot has been cancelled."
            });
        }

        return sendError(res, 400, "Unsupported availability action.");

    } catch (error) {
        console.error("Lawyer availability error:", error);

        const knownErrors = {
            AVAILABILITY_OVERLAP: [409, "This time overlaps with another published or booked slot."],
            SLOT_NOT_FOUND: [404, "Availability slot not found."],
            NOT_SLOT_OWNER: [403, "You cannot manage another lawyer's slot."],
            SLOT_NOT_CANCELLABLE: [409, "Only available, unbooked slots can be cancelled."]
        };

        const knownError = knownErrors[error.message];

        if (knownError) {
            return sendError(res, knownError[0], knownError[1]);
        }

        return sendError(res, 500, "An error occurred while managing lawyer availability.");
    }
};
