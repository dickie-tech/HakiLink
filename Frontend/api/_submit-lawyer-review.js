const { db, auth, admin } = require("./_lib/firebaseAdmin");

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        // Authenticate the client.
        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const idToken = authorization.substring(7);
        const decodedToken = await auth.verifyIdToken(idToken, true);
        const clientId = decodedToken.uid;

        // Validate the review.
        const { appointmentId, rating, comment } = req.body || {};

        if (
            typeof appointmentId !== "string" ||
            !appointmentId.trim() ||
            appointmentId.length > 128
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid appointment ID is required."
            });
        }

        if (
            !Number.isInteger(rating) ||
            rating < 1 ||
            rating > 5
        ) {
            return res.status(400).json({
                success: false,
                message: "Rating must be a whole number between 1 and 5."
            });
        }

        if (
            comment !== undefined &&
            (typeof comment !== "string" || comment.length > 1000)
        ) {
            return res.status(400).json({
                success: false,
                message: "Review comments must not exceed 1000 characters."
            });
        }

        const cleanComment =
            typeof comment === "string" ? comment.trim() : "";

        // Prepare Firestore references.
        const appointmentRef = db
            .collection("appointments")
            .doc(appointmentId);

        const clientRef = db
            .collection("users")
            .doc(clientId);

        const reviewRef = db
            .collection("lawyerReviews")
            .doc(appointmentId);

        const serverTimestamp =
            admin.firestore.FieldValue.serverTimestamp();

        await db.runTransaction(async transaction => {
            // All reads happen before writes.
            const appointmentSnapshot =
                await transaction.get(appointmentRef);

            const clientSnapshot =
                await transaction.get(clientRef);

            if (!appointmentSnapshot.exists) {
                throw new Error("APPOINTMENT_NOT_FOUND");
            }

            const appointment = appointmentSnapshot.data();

            if (appointment.clientId !== clientId) {
                throw new Error("NOT_APPOINTMENT_CLIENT");
            }

            if (!clientSnapshot.exists ||
                clientSnapshot.data().role !== "client") {
                throw new Error("CLIENT_ACCOUNT_REQUIRED");
            }

            if (appointment.status !== "completed") {
                throw new Error("APPOINTMENT_NOT_COMPLETED");
            }

            if (!appointment.lawyerId) {
                throw new Error("LAWYER_NOT_FOUND");
            }

            if (appointment.reviewSubmitted === true) {
                throw new Error("REVIEW_ALREADY_SUBMITTED");
            }

            const lawyerRef = db
                .collection("publicLawyers")
                .doc(appointment.lawyerId);

            const lawyerSnapshot =
                await transaction.get(lawyerRef);

            const reviewSnapshot =
                await transaction.get(reviewRef);

            if (reviewSnapshot.exists) {
                throw new Error("REVIEW_ALREADY_SUBMITTED");
            }

            if (
                !lawyerSnapshot.exists ||
                lawyerSnapshot.data().isVerified !== true ||
                lawyerSnapshot.data().verificationStatus !== "verified"
            ) {
                throw new Error("LAWYER_NOT_VERIFIED");
            }

            const lawyer = lawyerSnapshot.data();

            const ratingSum =
                Number(lawyer.ratingSum) || 0;

            const ratingCount =
                Number(lawyer.ratingCount) || 0;

            const newRatingSum = ratingSum + rating;
            const newRatingCount = ratingCount + 1;

            const ratingAverage = Number(
                (newRatingSum / newRatingCount).toFixed(2)
            );

            // Save the review using the appointment ID.
            transaction.create(reviewRef, {
                appointmentId,
                clientId,
                lawyerId: appointment.lawyerId,
                rating,
                comment: cleanComment,
                createdAt: serverTimestamp
            });

            // Update the lawyer's aggregate rating.
            transaction.update(lawyerRef, {
                ratingSum: newRatingSum,
                ratingCount: newRatingCount,
                ratingAverage,
                updatedAt: serverTimestamp
            });

            // Prevent another review for this appointment.
            transaction.update(appointmentRef, {
                reviewSubmitted: true,
                reviewedAt: serverTimestamp
            });
        });

        return res.status(200).json({
            success: true,
            message: "Your review was submitted successfully."
        });

    } catch (error) {
        console.error("Lawyer review submission error:", error);

        const errors = {
            APPOINTMENT_NOT_FOUND: [404, "Appointment not found."],
            NOT_APPOINTMENT_CLIENT: [403, "You cannot review this appointment."],
            CLIENT_ACCOUNT_REQUIRED: [403, "A client account is required."],
            APPOINTMENT_NOT_COMPLETED: [400, "Only completed appointments can be reviewed."],
            LAWYER_NOT_FOUND: [400, "This appointment has no assigned lawyer."],
            REVIEW_ALREADY_SUBMITTED: [409, "You have already reviewed this appointment."],
            LAWYER_NOT_VERIFIED: [400, "This lawyer does not have an active verified profile."]
        };

        const knownError = errors[error.message];

        if (knownError) {
            return res.status(knownError[0]).json({
                success: false,
                message: knownError[1]
            });
        }

        return res.status(500).json({
            success: false,
            message: "An error occurred while submitting your review."
        });
    }
};
