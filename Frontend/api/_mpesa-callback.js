const { db, admin } = require("./_lib/firebaseAdmin");

const FieldValue = admin.firestore.FieldValue;

function normalisePhone(value) {
    let phone = String(value || "").replace(/[\s-]/g, "");

    if (phone.startsWith("+")) phone = phone.slice(1);
    if (phone.startsWith("0")) phone = "254" + phone.slice(1);
    if (phone.startsWith("7") || phone.startsWith("1")) {
        phone = "254" + phone;
    }

    return /^254[17]\d{8}$/.test(phone) ? phone : null;
}

function getConfig() {
    const config = {
        environment: process.env.MPESA_ENV || "sandbox",
        consumerKey: process.env.MPESA_CONSUMER_KEY,
        consumerSecret: process.env.MPESA_CONSUMER_SECRET,
        shortcode: process.env.MPESA_SHORTCODE,
        passkey: process.env.MPESA_PASSKEY
    };

    if (
        !config.consumerKey ||
        !config.consumerSecret ||
        !config.shortcode ||
        !config.passkey
    ) {
        throw new Error("M-Pesa configuration is incomplete.");
    }

    if (!["sandbox", "production"].includes(config.environment)) {
        throw new Error("Invalid M-Pesa environment.");
    }

    return config;
}

function baseUrl(environment) {
    return environment === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";
}

function getTimestamp() {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Nairobi",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
    }).formatToParts(new Date());

    const values = {};
    for (const part of parts) values[part.type] = part.value;

    return values.year + values.month + values.day +
        values.hour + values.minute + values.second;
}

async function getAccessToken(config) {
    const credentials = Buffer.from(
        `${config.consumerKey}:${config.consumerSecret}`
    ).toString("base64");

    const response = await fetch(
        `${baseUrl(config.environment)}/oauth/v1/generate?grant_type=client_credentials`,
        {
            headers: {
                Authorization: `Basic ${credentials}`
            }
        }
    );

    const result = await response.json();

    if (!response.ok || !result.access_token) {
        throw new Error("Safaricom authentication failed.");
    }

    return result.access_token;
}

async function queryStkTransaction(config, checkoutRequestId) {
    const token = await getAccessToken(config);
    const timestamp = getTimestamp();

    const password = Buffer.from(
        `${config.shortcode}${config.passkey}${timestamp}`
    ).toString("base64");

    const response = await fetch(
        `${baseUrl(config.environment)}/mpesa/stkpushquery/v1/query`,
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                BusinessShortCode: config.shortcode,
                Password: password,
                Timestamp: timestamp,
                CheckoutRequestID: checkoutRequestId
            })
        }
    );

    const result = await response.json();

    if (!response.ok || String(result.ResponseCode) !== "0") {
        throw new Error(
            result.errorMessage ||
            result.ResponseDescription ||
            "Safaricom transaction query failed."
        );
    }

    if (result.ResultCode === undefined || result.ResultCode === null) {
        return {
            completed: false,
            result
        };
    }

    return {
        completed: true,
        successful: String(result.ResultCode) === "0",
        result
    };
}

function getCallbackMetadata(callback) {
    const items = callback?.CallbackMetadata?.Item || [];
    const metadata = {};

    for (const item of items) {
        if (item?.Name) metadata[item.Name] = item.Value;
    }

    return metadata;
}

function send(res, status, body) {
    return res.status(status).json(body);
}

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return send(res, 405, {
            ResultCode: 1,
            ResultDesc: "Method not allowed."
        });
    }

    try {
        const callback = req.body?.Body?.stkCallback;

        if (
            !callback ||
            !callback.CheckoutRequestID ||
            !callback.MerchantRequestID
        ) {
            return send(res, 400, {
                ResultCode: 1,
                ResultDesc: "Invalid STK callback payload."
            });
        }

        const checkoutRequestId = String(callback.CheckoutRequestID);
        const merchantRequestId = String(callback.MerchantRequestID);
        // Persist every callback so pending verification can be retried.
        const callbackEventRef = db.collection("mpesaUnmatchedCallbacks")
            .doc(checkoutRequestId);

        async function markCallbackStatus(status) {
            await callbackEventRef.set({
                status,
                updatedAt: FieldValue.serverTimestamp(),
                lastProcessedAt: FieldValue.serverTimestamp()
            }, { merge: true });
        }

        await db.runTransaction(async transaction => {
            const existingCallback = await transaction.get(callbackEventRef);

            if (!existingCallback.exists) {
                transaction.create(callbackEventRef, {
                    checkoutRequestId,
                    merchantRequestId,
                    payload: req.body,
                    status: "pending",
                    receivedAt: FieldValue.serverTimestamp(),
                    updatedAt: FieldValue.serverTimestamp()
                });
            } else {
                // Preserve processed status when Safaricom sends duplicates.
                transaction.update(callbackEventRef, {
                    merchantRequestId,
                    payload: req.body,
                    lastReceivedAt: FieldValue.serverTimestamp(),
                    updatedAt: FieldValue.serverTimestamp()
                });
            }
        });

        let bookingQuery = await db.collection("bookings")
            .where("checkoutRequestId", "==", checkoutRequestId)
            .limit(1)
            .get();

        if (bookingQuery.empty) {
            console.warn(
                "Saving unmatched M-Pesa callback:",
                checkoutRequestId
            );

            const unmatchedRef = db.collection("mpesaUnmatchedCallbacks")
                .doc(checkoutRequestId);

            await unmatchedRef.set({
                checkoutRequestId,
                merchantRequestId,
                payload: req.body,
                lastReceivedAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            }, { merge: true });

            // Check again because booking creation may have completed
            // while this callback was being saved.
            bookingQuery = await db.collection("bookings")
                .where("checkoutRequestId", "==", checkoutRequestId)
                .limit(1)
                .get();

            if (bookingQuery.empty) {
                console.log(
                    "Callback safely stored for later reconciliation:",
                    checkoutRequestId
                );

                return send(res, 200, {
                    ResultCode: 0,
                    ResultDesc: "Callback received and saved for processing."
                });
            }
        }

        const bookingRef = bookingQuery.docs[0].ref;
        const bookingId = bookingRef.id;
        const initialBooking = bookingQuery.docs[0].data();

        if (initialBooking.merchantRequestId !== merchantRequestId) {
            return send(res, 400, {
                ResultCode: 1,
                ResultDesc: "Transaction reference mismatch."
            });
        }

        if (
            initialBooking.status === "paid" ||
            initialBooking.status === "paid_needs_review" ||
            initialBooking.status === "failed"
        ) {
            await markCallbackStatus(
                initialBooking.status === "paid"
                    ? "processed"
                    : initialBooking.status
            );

            return send(res, 200, {
                ResultCode: 0,
                ResultDesc: "Callback already processed."
            });
        }

        const config = getConfig();

        // Never trust the callback alone as proof of payment.
        const verification = await queryStkTransaction(
            config,
            checkoutRequestId
        );

        if (!verification.completed) {
            await bookingRef.update({
                lastCallbackAt: FieldValue.serverTimestamp(),
                paymentVerificationStatus: "pending",
                updatedAt: FieldValue.serverTimestamp()
            });

            return send(res, 200, {
                ResultCode: 0,
                ResultDesc: "Payment verification is still pending."
            });
        }

        const metadata = getCallbackMetadata(callback);
        const paymentRef = db.collection("payments").doc(bookingId);
        const slotRef = db.collection("lawyerAvailability")
            .doc(initialBooking.slotId);
        // One booking can create only one appointment document.
        const appointmentRef = db.collection("appointments").doc(bookingId);

        if (!verification.successful) {
            const failureOutcome = await db.runTransaction(async transaction => {
                const bookingSnapshot = await transaction.get(bookingRef);
                const slotSnapshot = await transaction.get(slotRef);
                const paymentSnapshot = await transaction.get(paymentRef);

                if (!bookingSnapshot.exists) {
                    throw new Error("Booking record no longer exists.");
                }

                const booking = bookingSnapshot.data();

                if (
                    booking.status === "paid" ||
                    booking.status === "paid_needs_review" ||
                    booking.status === "failed"
                ) {
                    return booking.status;
                }

                if (!paymentSnapshot.exists) {
                    transaction.create(paymentRef, {
                        bookingId,
                        clientId: booking.clientId,
                        lawyerId: booking.lawyerId,
                        amount: booking.amount,
                        currency: booking.currency || "KES",
                        checkoutRequestId,
                        merchantRequestId,
                        status: "failed",
                        resultCode: String(verification.result.ResultCode),
                        resultDescription:
                            verification.result.ResultDesc || "",
                        createdAt: FieldValue.serverTimestamp()
                    });
                }

                transaction.update(bookingRef, {
                    status: "failed",
                    paymentVerificationStatus: "failed",
                    failureReason:
                        verification.result.ResultDesc || "Payment failed.",
                    updatedAt: FieldValue.serverTimestamp()
                });

                if (
                    slotSnapshot.exists &&
                    slotSnapshot.data().reservationBookingId === bookingId
                ) {
                    transaction.update(slotRef, {
                        status: "available",
                        reservationBookingId: FieldValue.delete(),
                        reservationExpiresAt: FieldValue.delete(),
                        updatedAt: FieldValue.serverTimestamp()
                    });
                }

                return "failed";
            });

            const callbackStatus =
                failureOutcome === "paid"
                    ? "processed"
                    : failureOutcome === "paid_needs_review"
                        ? "paid_needs_review"
                        : "failed";

            await markCallbackStatus(callbackStatus);

            return send(res, 200, {
                ResultCode: 0,
                ResultDesc:
                    failureOutcome === "paid"
                        ? "Booking was already paid; no changes made."
                        : failureOutcome === "paid_needs_review"
                            ? "Booking already requires payment review."
                            : "Failed payment processed."
            });
        }
        // Cross-check callback metadata against the original booking.
        const callbackAmount = Number(metadata.Amount);
        const callbackPhone = normalisePhone(metadata.PhoneNumber);
        const receipt = String(metadata.MpesaReceiptNumber || "");

        if (
            !Number.isSafeInteger(callbackAmount) ||
            callbackAmount !== Number(initialBooking.amount) ||
            callbackPhone !== normalisePhone(initialBooking.phoneNumber) ||
            !receipt
        ) {
            console.error(
                "M-Pesa metadata mismatch; booking requires review:",
                bookingId
            );

            let mismatchFinalStatus = "paid_needs_review";

            await db.runTransaction(async transaction => {
                const latestBookingSnapshot =
                    await transaction.get(bookingRef);
                const latestPaymentSnapshot =
                    await transaction.get(paymentRef);

                if (!latestBookingSnapshot.exists) {
                    throw new Error(
                        "Booking missing during metadata review."
                    );
                }

                const latestBooking = latestBookingSnapshot.data();

                if (latestBooking.status === "paid") {
                    mismatchFinalStatus = "paid";
                } else {
                    mismatchFinalStatus = "paid_needs_review";

                    transaction.update(bookingRef, {
                        status: "paid_needs_review",
                        paymentVerificationStatus: "metadata_mismatch",
                        reviewReason:
                            "Safaricom payment verification succeeded, but callback metadata did not match the booking.",
                        updatedAt: FieldValue.serverTimestamp()
                    });
                }

                transaction.set(paymentRef, {
                    bookingId,
                    clientId: latestBooking.clientId,
                    lawyerId: latestBooking.lawyerId,
                    amount: latestBooking.amount,
                    currency: latestBooking.currency || "KES",
                    checkoutRequestId,
                    merchantRequestId,
                    status: mismatchFinalStatus,
                    receiptNumber: receipt || null,
                    callbackMetadata: metadata,
                    updatedAt: FieldValue.serverTimestamp(),
                    ...(latestPaymentSnapshot.exists
                        ? {}
                        : { createdAt: FieldValue.serverTimestamp() })
                }, { merge: true });
            });

            await markCallbackStatus(
                mismatchFinalStatus === "paid"
                    ? "processed"
                    : "paid_needs_review"
            );

            return send(res, 200, {
                ResultCode: 0,
                ResultDesc: "Payment received and flagged for review."
            });
        }

        let finalStatus = "paid";

        await db.runTransaction(async transaction => {
            const bookingSnapshot = await transaction.get(bookingRef);
            const slotSnapshot = await transaction.get(slotRef);
            const paymentSnapshot = await transaction.get(paymentRef);

            if (!bookingSnapshot.exists) {
                throw new Error("Booking record no longer exists.");
            }

            const booking = bookingSnapshot.data();

            if (booking.status === "paid") {
                finalStatus = "paid";
                return;
            }

            if (booking.status === "paid_needs_review") {
                finalStatus = "paid_needs_review";
                return;
            }

            if (
                !["pending_payment", "initiation_unknown"].includes(
                    booking.status
                )
            ) {
                throw new Error("Booking is not awaiting payment.");
            }

            const slot = slotSnapshot.exists
                ? slotSnapshot.data()
                : null;

            const slotStillReserved =
                slot &&
                slot.status === "reserved" &&
                slot.reservationBookingId === bookingId;

            if (!slotStillReserved) {
                finalStatus = "paid_needs_review";

                if (!paymentSnapshot.exists) {
                    transaction.create(paymentRef, {
                        bookingId,
                        clientId: booking.clientId,
                        lawyerId: booking.lawyerId,
                        amount: booking.amount,
                        currency: booking.currency || "KES",
                        checkoutRequestId,
                        merchantRequestId,
                        receiptNumber: receipt,
                        phoneNumber: callbackPhone,
                        status: finalStatus,
                        createdAt: FieldValue.serverTimestamp()
                    });
                }

                transaction.update(bookingRef, {
                    status: finalStatus,
                    paymentVerificationStatus: "verified",
                    receiptNumber: receipt,
                    reviewReason:
                        "Payment succeeded, but the reserved slot is no longer held by this booking.",
                    updatedAt: FieldValue.serverTimestamp()
                });

                return;
            }

            let requestSnapshot = null;
            let requestRef = null;

            if (booking.requestId) {
                requestRef = db.collection("consultationRequests")
                    .doc(booking.requestId);

                requestSnapshot = await transaction.get(requestRef);
            }

            const request = requestSnapshot?.exists
                ? requestSnapshot.data()
                : null;

            if (
                booking.requestId &&
                (!request || request.status !== "accepted")
            ) {
                finalStatus = "paid_needs_review";

                if (!paymentSnapshot.exists) {
                    transaction.create(paymentRef, {
                        bookingId,
                        clientId: booking.clientId,
                        lawyerId: booking.lawyerId,
                        amount: booking.amount,
                        currency: booking.currency || "KES",
                        checkoutRequestId,
                        merchantRequestId,
                        receiptNumber: receipt,
                        phoneNumber: callbackPhone,
                        status: finalStatus,
                        createdAt: FieldValue.serverTimestamp()
                    });
                }

                transaction.update(bookingRef, {
                    status: finalStatus,
                    paymentVerificationStatus: "verified",
                    receiptNumber: receipt,
                    reviewReason:
                        "Payment succeeded, but the consultation request is no longer accepted.",
                    updatedAt: FieldValue.serverTimestamp()
                });

                return;
            }

            if (!paymentSnapshot.exists) {
                transaction.create(paymentRef, {
                    bookingId,
                    clientId: booking.clientId,
                    lawyerId: booking.lawyerId,
                    amount: booking.amount,
                    currency: booking.currency || "KES",
                    checkoutRequestId,
                    merchantRequestId,
                    receiptNumber: receipt,
                    phoneNumber: callbackPhone,
                    status: "paid",
                    resultCode: "0",
                    resultDescription:
                        verification.result.ResultDesc || "Success",
                    createdAt: FieldValue.serverTimestamp()
                });
            }

            transaction.create(appointmentRef, {
                requestId: booking.requestId || null,
                clientId: booking.clientId,
                lawyerId: booking.lawyerId,
                clientName: booking.clientName || "HakiLink Client",
                title: request?.subject || "Client consultation",
                dateTime: slot.startAt,
                status: "scheduled",
                availabilitySlotId: booking.slotId,
                bookingId,
                paymentId: bookingId,
                amountPaid: booking.amount,
                currency: booking.currency || "KES",
                paymentStatus: "paid",
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            transaction.update(slotRef, {
                status: "booked",
                bookingId,
                appointmentId: appointmentRef.id,
                bookedAt: FieldValue.serverTimestamp(),
                reservationBookingId: FieldValue.delete(),
                reservationExpiresAt: FieldValue.delete(),
                updatedAt: FieldValue.serverTimestamp()
            });

            transaction.update(bookingRef, {
                status: "paid",
                paymentVerificationStatus: "verified",
                receiptNumber: receipt,
                appointmentId: appointmentRef.id,
                paidAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });
        });

        await markCallbackStatus(
            finalStatus === "paid"
                ? "processed"
                : "paid_needs_review"
        );

        return send(res, 200, {
            ResultCode: 0,
            ResultDesc: finalStatus === "paid"
                ? "Payment verified and appointment confirmed."
                : "Payment verified and booking flagged for review."
        });

    } catch (error) {
        console.error("M-Pesa callback processing error:", error);

        return send(res, 500, {
            ResultCode: 1,
            ResultDesc: "Payment callback processing failed."
        });
    }
};

