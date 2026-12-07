const { db, auth, admin } = require("./_lib/firebaseAdmin");
const mpesaCallbackHandler = require("./_mpesa-callback.js");

const FieldValue = admin.firestore.FieldValue;
const Timestamp = admin.firestore.Timestamp;

function send(res, status, data) {
    return res.status(status).json(data);
}

function normalisePhone(value) {
    let phone = String(value || "").replace(/[\s-]/g, "");

    if (phone.startsWith("+")) {
        phone = phone.slice(1);
    }

    if (phone.startsWith("0")) {
        phone = "254" + phone.slice(1);
    }

    if (phone.startsWith("7") || phone.startsWith("1")) {
        phone = "254" + phone;
    }

    return /^254[17]\d{8}$/.test(phone) ? phone : null;
}

function getDarajaConfig() {
    const config = {
        environment: process.env.MPESA_ENV || "sandbox",
        consumerKey: process.env.MPESA_CONSUMER_KEY,
        consumerSecret: process.env.MPESA_CONSUMER_SECRET,
        shortcode: process.env.MPESA_SHORTCODE,
        passkey: process.env.MPESA_PASSKEY,
        callbackUrl: process.env.MPESA_CALLBACK_URL,
        transactionType:
            process.env.MPESA_TRANSACTION_TYPE || "CustomerPayBillOnline"
    };

    if (
        !config.consumerKey ||
        !config.consumerSecret ||
        !config.shortcode ||
        !config.passkey ||
        !config.callbackUrl
    ) {
        throw new Error("M-Pesa environment variables are incomplete.");
    }

    if (!["sandbox", "production"].includes(config.environment)) {
        throw new Error("Invalid MPESA_ENV configuration.");
    }

    const callback = new URL(config.callbackUrl);

    if (callback.protocol !== "https:") {
        throw new Error("The M-Pesa callback URL must use HTTPS.");
    }

    return config;
}

function getDarajaBaseUrl(environment) {
    return environment === "production"
        ? "https://api.safaricom.co.ke"
        : "https://sandbox.safaricom.co.ke";
}

function getNairobiTimestamp() {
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

    for (const part of parts) {
        values[part.type] = part.value;
    }

    return (
        values.year +
        values.month +
        values.day +
        values.hour +
        values.minute +
        values.second
    );
}

async function getDarajaAccessToken(config) {
    const baseUrl = getDarajaBaseUrl(config.environment);

    const credentials = Buffer.from(
        `${config.consumerKey}:${config.consumerSecret}`
    ).toString("base64");

    const response = await fetch(
        `${baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
        {
            method: "GET",
            headers: {
                Authorization: `Basic ${credentials}`
            }
        }
    );

    const result = await response.json();

    if (!response.ok || !result.access_token) {
        throw new Error("Could not authenticate with Safaricom Daraja.");
    }

    return result.access_token;
}

async function initiateStkPush(config, booking, phone) {
    const baseUrl = getDarajaBaseUrl(config.environment);
    const accessToken = await getDarajaAccessToken(config);
    const timestamp = getNairobiTimestamp();

    const password = Buffer.from(
        `${config.shortcode}${config.passkey}${timestamp}`
    ).toString("base64");

    const payload = {
        BusinessShortCode: config.shortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: config.transactionType,
        Amount: booking.amount,
        PartyA: phone,
        PartyB: config.shortcode,
        PhoneNumber: phone,
        CallBackURL: config.callbackUrl,
        AccountReference: `HL${booking.id.slice(0, 8)}`,
        TransactionDesc: "HakiLink"
    };

    const response = await fetch(
        `${baseUrl}/mpesa/stkpush/v1/processrequest`,
        {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        }
    );

    const result = await response.json();

    if (
        !response.ok ||
        String(result.ResponseCode) !== "0" ||
        !result.CheckoutRequestID ||
        !result.MerchantRequestID
    ) {
        throw new Error(
            result.errorMessage ||
            result.ResponseDescription ||
            "Safaricom could not initiate the payment."
        );
    }

    return result;
}

module.exports = async function handler(req, res) {
    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return send(res, 405, {
            success: false,
            message: "Method not allowed."
        });
    }

    let bookingRef;
    let slotRef;
    let bookingId;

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
        const userRef = db.collection("users").doc(decoded.uid);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists ||
            userSnapshot.data().role !== "client") {
            return send(res, 403, {
                success: false,
                message: "Only client accounts can make bookings."
            });
        }

        const slotId = String(req.body?.slotId || "").trim();
        const phone = normalisePhone(req.body?.phoneNumber);
        const requestId = req.body?.requestId
            ? String(req.body.requestId).trim()
            : null;

        if (!slotId || slotId.length > 150) {
            return send(res, 400, {
                success: false,
                message: "A valid availability slot is required."
            });
        }

        if (!phone) {
            return send(res, 400, {
                success: false,
                message: "Enter a valid Kenyan M-Pesa phone number."
            });
        }

        if (requestId && requestId.length > 150) {
            return send(res, 400, {
                success: false,
                message: "Invalid consultation request reference."
            });
        }

        const config = getDarajaConfig();

        slotRef = db.collection("lawyerAvailability").doc(slotId);
        bookingRef = db.collection("bookings").doc();
        bookingId = bookingRef.id;

        const userData = userSnapshot.data();
        const clientName =
            userData.fullName ||
            userData.displayName ||
            userData.name ||
            "HakiLink Client";

        const now = new Date();
        const expiry = new Date(now.getTime() + 5 * 60 * 1000);

        let bookingDetails;

        await db.runTransaction(async transaction => {
            const slotSnapshot = await transaction.get(slotRef);

            if (!slotSnapshot.exists) {
                throw new Error("The selected session does not exist.");
            }

            const slot = slotSnapshot.data();

            const lawyerRef = db.collection("publicLawyers")
                .doc(slot.lawyerId);

            const lawyerSnapshot = await transaction.get(lawyerRef);

            if (
                !lawyerSnapshot.exists ||
                lawyerSnapshot.data().isVerified !== true ||
                lawyerSnapshot.data().verificationStatus !== "verified"
            ) {
                throw new Error("This lawyer is not currently verified.");
            }

            if (requestId) {
                const requestRef = db.collection("consultationRequests")
                    .doc(requestId);

                const requestSnapshot = await transaction.get(requestRef);

                if (!requestSnapshot.exists) {
                    throw new Error("Consultation request not found.");
                }

                const request = requestSnapshot.data();

                if (
                    request.clientId !== decoded.uid ||
                    request.lawyerId !== slot.lawyerId ||
                    String(request.status).toLowerCase() !== "accepted"
                ) {
                    throw new Error(
                        "The consultation request is not eligible for booking."
                    );
                }
            }

            const startAt = slot.startAt?.toDate?.();
            const endAt = slot.endAt?.toDate?.();
            const amount = Number(slot.consultationFee);

            if (
                !startAt ||
                !endAt ||
                startAt <= now ||
                endAt <= startAt ||
                !Number.isSafeInteger(amount) ||
                amount < 1
            ) {
                throw new Error("The selected session has invalid details.");
            }

            if (slot.status === "reserved") {
                const reservationExpiry =
                    slot.reservationExpiresAt?.toDate?.();

                if (!reservationExpiry || reservationExpiry > now) {
                    throw new Error(
                        "This session is currently reserved by another client."
                    );
                }

                if (!slot.reservationBookingId) {
                    throw new Error(
                        "This session requires payment reconciliation before it can be released."
                    );
                }

                const previousBookingRef = db.collection("bookings")
                    .doc(slot.reservationBookingId);

                const previousBookingSnapshot =
                    await transaction.get(previousBookingRef);

                if (!previousBookingSnapshot.exists) {
                    throw new Error(
                        "This session requires payment reconciliation before it can be released."
                    );
                }

                const previousStatus =
                    previousBookingSnapshot.data().status;

                if (
                    !["failed", "expired", "cancelled"].includes(
                        previousStatus
                    )
                ) {
                    throw new Error(
                        "The previous payment has not been conclusively resolved. This session cannot yet be released."
                    );
                }
            } else if (slot.status !== "available") {
                throw new Error(
                    "This session is no longer available."
                );
            }
            bookingDetails = {
                id: bookingId,
                clientId: decoded.uid,
                clientName,
                lawyerId: slot.lawyerId,
                requestId,
                slotId,
                amount,
                currency: "KES",
                phoneNumber: phone,
                status: "pending_payment"
            };

            transaction.create(bookingRef, {
                ...bookingDetails,
                reservationExpiresAt: Timestamp.fromDate(expiry),
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            transaction.update(slotRef, {
                status: "reserved",
                reservationBookingId: bookingId,
                reservationExpiresAt: Timestamp.fromDate(expiry),
                updatedAt: FieldValue.serverTimestamp()
            });
        });

        let stkResult;

        try {
            stkResult = await initiateStkPush(
                config,
                bookingDetails,
                phone
            );
        } catch (error) {
            const retryExpiry = new Date(Date.now() + 10 * 60 * 1000);

            await db.runTransaction(async transaction => {
                const latestSlot = await transaction.get(slotRef);
                const latestBooking = await transaction.get(bookingRef);

                if (
                    latestSlot.exists &&
                    latestSlot.data().reservationBookingId === bookingId
                ) {
                    transaction.update(slotRef, {
                        reservationExpiresAt: Timestamp.fromDate(retryExpiry),
                        updatedAt: FieldValue.serverTimestamp()
                    });
                }

                if (latestBooking.exists) {
                    transaction.update(bookingRef, {
                        status: "initiation_unknown",
                        initiationError:
                            "STK initiation outcome could not be confirmed.",
                        reservationExpiresAt: Timestamp.fromDate(retryExpiry),
                        updatedAt: FieldValue.serverTimestamp()
                    });
                }
            });

            return send(res, 202, {
                success: true,
                bookingId,
                status: "initiation_unknown",
                message: "We could not confirm whether the payment prompt was initiated. Your session is temporarily reserved. Check your booking status before trying again."
            });
        }
        await bookingRef.update({
            checkoutRequestId: stkResult.CheckoutRequestID,
            merchantRequestId: stkResult.MerchantRequestID,
            stkResponseDescription:
                stkResult.ResponseDescription || "",
            updatedAt: FieldValue.serverTimestamp()
        });
        // Recover a callback that arrived before the checkout ID was saved.
        try {
            const unmatchedCallbackRef = db.collection("mpesaUnmatchedCallbacks")
                .doc(String(stkResult.CheckoutRequestID));

            const unmatchedSnapshot = await unmatchedCallbackRef.get();

            if (unmatchedSnapshot.exists) {
                const unmatchedCallback = unmatchedSnapshot.data();

                if (
                    unmatchedCallback.status === "pending" &&
                    unmatchedCallback.payload
                ) {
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

                    await mpesaCallbackHandler(
                        {
                            method: "POST",
                            body: unmatchedCallback.payload
                        },
                        replayResponse
                    );

                    const replayDescription =
                        replayResponse.body?.ResultDesc || "";

                    if (
                        replayResponse.statusCode === 200 &&
                        replayResponse.body?.ResultCode === 0 &&
                        !/still pending/i.test(replayDescription)
                    ) {
                        await unmatchedCallbackRef.update({
                            status: "processed",
                            processedAt: FieldValue.serverTimestamp(),
                            updatedAt: FieldValue.serverTimestamp()
                        });
                    } else {
                        await unmatchedCallbackRef.update({
                            lastReplayAt: FieldValue.serverTimestamp(),
                            lastReplayResult: replayDescription,
                            updatedAt: FieldValue.serverTimestamp()
                        });
                    }
                }
            }
        } catch (replayError) {
            // Do not lose the booking response if callback recovery fails.
            console.error(
                "Saved M-Pesa callback could not be replayed:",
                replayError
            );
        }

        return send(res, 200, {
            success: true,
            bookingId,
            status: "pending_payment",
            customerMessage:
                stkResult.CustomerMessage ||
                "Check your phone and enter your M-Pesa PIN to authorize payment."
        });

    } catch (error) {
        console.error("Appointment booking error:", error);

        const message = error.message || "Unable to initiate booking.";

        const clientErrors = [
            "The selected session does not exist.",
            "This lawyer is not currently verified.",
            "Consultation request not found.",
            "The consultation request is not eligible for booking.",
            "The selected session has invalid details.",
            "This session is currently reserved by another client.",
            "This session is no longer available."
        ];

        const status = clientErrors.includes(message) ? 409 : 500;

        return send(res, status, {
            success: false,
            message: status === 500
                ? "Unable to initiate payment. Please try again."
                : message
        });
    }
};
