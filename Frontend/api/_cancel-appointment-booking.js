const { db, auth, admin } = require("./_lib/firebaseAdmin");

const FieldValue = admin.firestore.FieldValue;

function send(res, status, data) {
    return res.status(status).json(data);
}

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return send(res, 405, {
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        const authorization = req.headers.authorization || "";
        const idToken = authorization.startsWith("Bearer ")
            ? authorization.slice(7)
            : null;

        if (!idToken) {
            return send(res, 401, {
                success: false,
                message: "Authentication required."
            });
        }

        const decoded = await auth.verifyIdToken(idToken, true);
        const bookingId = String(req.body?.bookingId || "").trim();

        if (!bookingId || bookingId.length > 150) {
            return send(res, 400, {
                success: false,
                message: "A valid booking reference is required."
            });
        }

        const bookingRef = db.collection("bookings").doc(bookingId);
        const paymentRef = db.collection("payments").doc(bookingId);
        let outcome = null;

        await db.runTransaction(async transaction => {
            const [bookingSnapshot, paymentSnapshot] = await Promise.all([
                transaction.get(bookingRef),
                transaction.get(paymentRef)
            ]);

            if (!bookingSnapshot.exists) {
                outcome = {
                    httpStatus: 404,
                    success: false,
                    message: "Booking not found."
                };
                return;
            }

            const booking = bookingSnapshot.data();

            if (booking.clientId !== decoded.uid) {
                outcome = {
                    httpStatus: 403,
                    success: false,
                    message: "You are not authorised to cancel this booking."
                };
                return;
            }

            if (booking.status === "cancelled") {
                outcome = {
                    httpStatus: 200,
                    success: true,
                    alreadyCancelled: true,
                    message: "This booking has already been cancelled."
                };
                return;
            }

            const payment = paymentSnapshot.exists
                ? paymentSnapshot.data()
                : null;

            if (
                booking.status === "paid" ||
                booking.status === "paid_needs_review" ||
                booking.paymentVerificationStatus === "verified" ||
                booking.receiptNumber ||
                payment?.status === "paid" ||
                payment?.status === "paid_needs_review"
            ) {
                outcome = {
                    httpStatus: 409,
                    success: false,
                    message: "Payment may have succeeded. This booking cannot be cancelled here. Please contact HakiLink support."
                };
                return;
            }

            if (
                !["pending_payment", "initiation_unknown"].includes(
                    booking.status
                )
            ) {
                outcome = {
                    httpStatus: 409,
                    success: false,
                    message: "Only bookings awaiting payment can be cancelled."
                };
                return;
            }

            const slotRef = db.collection("lawyerAvailability")
                .doc(booking.slotId);
            const slotSnapshot = await transaction.get(slotRef);

            transaction.update(bookingRef, {
                status: "cancelled",
                cancellationReason: "client_cancelled",
                cancelledBy: decoded.uid,
                cancelledAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            transaction.set(paymentRef, {
                bookingId,
                clientId: booking.clientId,
                lawyerId: booking.lawyerId,
                amount: booking.amount,
                currency: booking.currency || "KES",
                checkoutRequestId: booking.checkoutRequestId || null,
                merchantRequestId: booking.merchantRequestId || null,
                status: "cancelled",
                cancellationReason: "client_cancelled",
                updatedAt: FieldValue.serverTimestamp(),
                ...(paymentSnapshot.exists
                    ? {}
                    : { createdAt: FieldValue.serverTimestamp() })
            }, { merge: true });

            if (
                slotSnapshot.exists &&
                slotSnapshot.data().status === "reserved" &&
                slotSnapshot.data().reservationBookingId === bookingId
            ) {
                transaction.update(slotRef, {
                    status: "available",
                    reservationBookingId: FieldValue.delete(),
                    reservationExpiresAt: FieldValue.delete(),
                    updatedAt: FieldValue.serverTimestamp()
                });
            }

            outcome = {
                httpStatus: 200,
                success: true,
                alreadyCancelled: false,
                message: "Your unpaid booking has been cancelled and its session released."
            };
        });

        return send(res, outcome.httpStatus, {
            success: outcome.success,
            alreadyCancelled: outcome.alreadyCancelled || false,
            bookingId,
            message: outcome.message
        });

    } catch (error) {
        console.error("Appointment booking cancellation error:", error);

        return send(res, 500, {
            success: false,
            message: "Unable to cancel this booking. Please try again."
        });
    }
};
