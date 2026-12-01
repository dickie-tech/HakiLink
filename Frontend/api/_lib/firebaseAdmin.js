
const path = require("path");
const fs = require("fs");

const { initializeApp, getApps, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

const {
    getFirestore,
    FieldValue,
    Timestamp
} = require("firebase-admin/firestore");

// ========================================
// LOAD FIREBASE SERVICE ACCOUNT
// ========================================

let serviceAccount;

try {
    // Option 1: Vercel environment variable
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        serviceAccount = JSON.parse(
            process.env.FIREBASE_SERVICE_ACCOUNT_JSON
        );
    }

    // Option 2: Local service account JSON file
    else if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
        const keyPath = path.resolve(
            process.cwd(),
            process.env.FIREBASE_SERVICE_ACCOUNT_PATH
        );

        if (!fs.existsSync(keyPath)) {
            throw new Error("Service account file not found.");
        }

        serviceAccount = JSON.parse(
            fs.readFileSync(keyPath, "utf8")
        );
    }

    else {
        throw new Error(
            "Firebase service account credentials are missing."
        );
    }

    if (
        !serviceAccount.project_id ||
        !serviceAccount.client_email ||
        !serviceAccount.private_key
    ) {
        throw new Error("Service account credentials are incomplete.");
    }

} catch (error) {
    console.error("Firebase Admin configuration error:", error.message);
    throw new Error("Firebase Admin initialization failed.");
}

// ========================================
// INITIALIZE FIREBASE ADMIN
// ========================================

const app = getApps().length
    ? getApps()[0]
    : initializeApp({
        credential: cert(serviceAccount)
    });

// ========================================
// FIREBASE SERVICES
// ========================================

const db = getFirestore(app);
const auth = getAuth(app);

// ========================================
// FIRESTORE COMPATIBILITY HELPER
// ========================================

const firestore = Object.assign(
    () => db,
    {
        FieldValue,
        Timestamp
    }
);

const admin = {
    firestore
};

// ========================================
// EXPORT SERVICES
// ========================================

module.exports = {
    admin,
    db,
    auth
};
