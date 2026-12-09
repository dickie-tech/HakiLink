// ========================================
// HAKILINK API ROUTER
// Dispatches existing API endpoint URLs to their original handlers.
// Each handler is loaded only when its endpoint is requested.
// ========================================

const handlers = {
    "create-application-draft": () => require("./_create-application-draft.js"),
    "create-firm-verification-draft": () => require("./_create-firm-verification-draft.js"),
    "create-firm-verification-upload-url": () => require("./_create-firm-verification-upload-url.js"),
    "create-upload-url": () => require("./_create-upload-url.js"),
    "create-verification-draft": () => require("./_create-verification-draft.js"),
    "create-verification-upload-url": () => require("./_create-verification-upload-url.js"),
    "delete-application-document": () => require("./_delete-application-document.js"),
    "get-firm-verification": () => require("./_get-firm-verification.js"),
    "get-lawyer-verification": () => require("./_get-lawyer-verification.js"),
    "get-admin-verifications": () => require("./_get-admin-verifications.js"),
    "register-application-document": () => require("./_register-application-document.js"),
    "register-firm-verification-document": () => require("./_register-firm-verification-document.js"),
    "register-verification-document": () => require("./_register-verification-document.js"),
    "review-lawyer-verification": () => require("./_review-lawyer-verification.js"),
    "review-firm-verification": () => require("./_review-firm-verification.js"),
    "submit-firm-application": () => require("./_submit-firm-application.js"),
    "submit-firm-verification": () => require("./_submit-firm-verification.js"),
    "submit-lawyer-verification": () => require("./_submit-lawyer-verification.js"),
    "submit-lawyer-review": () => require("./_submit-lawyer-review.js"),
    "update-firm-verification-draft": () => require("./_update-firm-verification-draft.js"),
    "create-admin-verification-document-url": () =>
    require("./_create-admin-verification-document-url.js"),
    "admin-users": () => require("./_admin-users.js"),
    "admin-analytics": () => require("./_admin-analytics.js"),
    "ai-legal-assistant": () =>
    require("./_ai-legal-assistant.js"),
    "get-ai-chat-history": () =>
    require("./_get-ai-chat-history.js"),
"manage-lawyer-availability": () => require("./_manage-lawyer-availability.js"),
    "create-appointment-booking": () => require("./_create-appointment-booking.js"),
    "cancel-appointment-booking": () => require("./_cancel-appointment-booking.js"),
    "get-appointment-booking-status": () => require("./_get-appointment-booking-status.js"),
    "mpesa-callback": () => require("./_mpesa-callback.js"),
    
};

module.exports = async function handler(req, res) {
    const endpointValue = req.query && req.query.endpoint;
    const endpoint = Array.isArray(endpointValue)
        ? endpointValue[0]
        : endpointValue;

    if (
        typeof endpoint !== "string" ||
        !Object.prototype.hasOwnProperty.call(handlers, endpoint)
    ) {
        return res.status(404).json({
            success: false,
            message: "API endpoint not found."
        });
    }

    try {
        const endpointHandler = handlers[endpoint]();
        return await endpointHandler(req, res);
    } catch (error) {
        console.error("HakiLink API router error:", error);

        return res.status(500).json({
            success: false,
            message: "An unexpected server error occurred."
        });
    }
};
