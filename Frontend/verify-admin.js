
require("dotenv").config({
    path: require("path").join(__dirname, ".env")
});

const { auth } = require("./api/_lib/firebaseAdmin");

const ADMIN_UID = "9T4LzXDzklNw11qMSVgzYmJBGPw1";

async function verifyAdmin() {
    try {
        const user = await auth.getUser(ADMIN_UID);

        console.log("ADMIN VERIFICATION");
        console.log("-------------------");
        console.log("Email:", user.email);
        console.log("Custom Claims:", user.customClaims);

        if (user.customClaims?.admin === true) {
            console.log("RESULT: Administrator verified!");
        } else {
            console.log("RESULT: Administrator claim missing!");
        }

    } catch (error) {
        console.error("Verification failed:", error.message);
    }
}

verifyAdmin();
