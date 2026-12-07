const { db, auth } = require("./_lib/firebaseAdmin");
const mpesaCallbackHandler = require("./_mpesa-callback.js");

function send(res, status, data) {
    return res.status(status).json(data);
}

function toISOString(value) {
    return value?.toDate ? value.toDate().toISOString() : null;
}

module.exports = async function handler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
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
        const bookingId = String(req.query?.bookingId || "").trim();

        if (!bookingId || bookingId.length > 150) {
            return send(res, 400, {
                success: false,
                message: "A valid booking reference is required."
            });
        }

        const bookingRef = db.collection("bookings").doc(bookingId);
        const bookingSnapshot = await bookingRef.get();

        if (!bookingSnapshot.exists) {
            return send(res, 404, {
                success: false,
                message: "Booking not found."
            });
        }

        let booking = bookingSnapshot.data();

        if (booking.clientId !== decoded.uid) {
            return send(res, 403, {
                success: false,
                message: "You are not authorised to view this booking."
            });
        }

        // Retry a saved Safaricom callback for pending bookings.
        if (
            ["pending_payment", "initiation_unknown", "cancelled"].includes(booking.status)
        ) {
            const callbackRef = db.collection("mpesaUnmatchedCallbacks")
                .doc(String(booking.checkoutRequestId || ""));

            if (booking.checkoutRequestId) {
                const callbackSnapshot = await callbackRef.get();

                if (
                    callbackSnapshot.exists &&
                    callbackSnapshot.data().payload
                ) {
                    const callbackData = callbackSnapshot.data();

                    const replayResponse = {
                        statusCode: 200,
                        body: null,
                        setHeader() {},
                        status(code) {
                            this.statusCode = code;
                            return this;
                        },
                        json(body) {
                            this.body = body;
                            return this;
                        }
                    };

                    try {
                        await mpesaCallbackHandler(
                            {
                                method: "POST",
                                body: callbackData.payload
                            },
                            replayResponse
                        );

                        const refreshedSnapshot = await bookingRef.get();

                        if (refreshedSnapshot.exists) {
                            booking = refreshedSnapshot.data();

                            if (
                                ["paid", "paid_needs_review", "failed"]
                                    .includes(booking.status)
                            ) {
                                await callbackRef.update({
                                    status: "processed",
                                    processedAt: require("firebase-admin")
                                        .firestore.FieldValue.serverTimestamp(),
                                    updatedAt: require("firebase-admin")
                                        .firestore.FieldValue.serverTimestamp()
                                });
                            }
                        }
                    } catch (recoveryError) {
                        console.error(
                            "Booking payment recovery attempt failed:",
                            recoveryError
                        );
                    }
                }
            }
        }
        const paymentRef = db.collection("payments").doc(bookingId);
        const paymentSnapshot = await paymentRef.get();
        const payment = paymentSnapshot.exists
            ? paymentSnapshot.data()
            : null;

        let appointment = null;

        if (booking.appointmentId) {
            const appointmentSnapshot = await db.collection("appointments")
                .doc(booking.appointmentId)
                .get();

            if (
                appointmentSnapshot.exists &&
                appointmentSnapshot.data().clientId === decoded.uid
            ) {
                const data = appointmentSnapshot.data();

                appointment = {
                    id: appointmentSnapshot.id,
                    lawyerId: data.lawyerId || null,
                    title: data.title || "Client consultation",
                    dateTime: toISOString(data.dateTime),
                    status: data.status || "scheduled"
                };
            }
        }

        return send(res, 200, {
            success: true,
            status: booking.status || "unknown",
            booking: {
                id: bookingId,
                status: booking.status || "unknown",
                amount: booking.amount,
                currency: booking.currency || "KES",
                lawyerId: booking.lawyerId,
                slotId: booking.slotId,
                createdAt: toISOString(booking.createdAt),
                updatedAt: toISOString(booking.updatedAt),
                receiptNumber:
                    booking.receiptNumber ||
                    payment?.receiptNumber ||
                    null,
                paymentStatus: payment?.status || booking.status || "pending",
                paymentVerificationStatus:
                    booking.paymentVerificationStatus || "pending",
                appointment
            }
        });

    } catch (error) {
        console.error("Booking status retrieval error:", error);

        return send(res, 500, {
            success: false,
            message: "Unable to retrieve booking status."
        });
    }
};
