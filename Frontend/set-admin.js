
require("dotenv").config();

const { auth } = require("./api/_lib/firebaseAdmin");

const ADMIN_UID = "9T4LzXDzklNw11qMSVgzYmJBGPw1";

async function assignAdmin() {
    try {
        const user = await auth.getUser(ADMIN_UID);

        await auth.setCustomUserClaims(ADMIN_UID, {
            ...user.customClaims,
            admin: true
        });

        console.log("================================");
        console.log("HAKILINK ADMIN SETUP SUCCESSFUL");
        console.log("================================");
        console.log("Email:", user.email);
        console.log("UID:", ADMIN_UID);
        console.log("Admin:", true);

    } catch (error) {
        console.error("ADMIN SETUP FAILED:", error.message);
        process.exitCode = 1;
    }
}

assignAdmin();
