const { db, auth, admin } = require("./_lib/firebaseAdmin");

// ========================================
// ADMIN USER MANAGEMENT API
// GET: List users
// POST: Suspend or reactivate a user
// ========================================

module.exports = async function handler(req, res) {
    try {
        // 1. VERIFY ADMIN
        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const decodedToken = await auth.verifyIdToken(
            authorization.substring(7),
            true
        );

        if (decodedToken.admin !== true) {
            return res.status(403).json({
                success: false,
                message: "Administrator privileges are required."
            });
        }

        // 2. LIST USERS
        if (req.method === "GET") {
            const result = await auth.listUsers(1000);

            const userRecords = result.users;
            const userRefs = userRecords.map(user =>
                db.collection("users").doc(user.uid)
            );

            const profiles = userRefs.length
                ? await db.getAll(...userRefs)
                : [];

            const users = userRecords.map((user, index) => {
                const profile = profiles[index]?.exists
                    ? profiles[index].data()
                    : {};

                return {
                    uid: user.uid,
                    email: user.email || "",
                    displayName: profile.firmName ||
                        profile.fullName ||
                        profile.name ||
                        user.displayName ||
                        "",
                    role: profile.role || "unknown",
                    phone: profile.phone || "",
                    isDisabled: user.disabled,
                    accountStatus: user.disabled ? "suspended" : "active",
                    verificationStatus: profile.verificationStatus || "not_applicable",
                    createdAt: user.metadata.creationTime || null,
                    lastSignInAt: user.metadata.lastSignInTime || null
                };
            });

            users.sort((a, b) =>
                (a.displayName || a.email).localeCompare(
                    b.displayName || b.email
                )
            );

            return res.status(200).json({
                success: true,
                users,
                count: users.length,
                truncated: Boolean(result.pageToken)
            });
        }

        // 3. SUSPEND OR REACTIVATE USER
        if (req.method === "POST") {
            const { uid, suspended } = req.body || {};

            if (
                typeof uid !== "string" ||
                !uid.trim() ||
                uid.length > 128 ||
                typeof suspended !== "boolean"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "A valid user ID and suspension status are required."
                });
            }

            // Never allow an administrator to suspend their own account.
            if (uid === decodedToken.uid) {
                return res.status(400).json({
                    success: false,
                    message: "You cannot suspend or modify your own administrator account."
                });
            }

            const targetUser = await auth.getUser(uid);

            // Never allow another administrator account to be modified here.
            if (targetUser.customClaims?.admin === true) {
                return res.status(403).json({
                    success: false,
                    message: "Administrator accounts cannot be suspended through User Management."
                });
            }

            const userRef = db.collection("users").doc(uid);
            const profileSnapshot = await userRef.get();

            if (!profileSnapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "HakiLink user profile not found."
                });
            }

            // 4. UPDATE FIREBASE AUTHENTICATION
            await auth.updateUser(uid, {
                disabled: suspended
            });

            // 5. UPDATE FIRESTORE PROFILE
            await userRef.set({
                accountStatus: suspended ? "suspended" : "active",
                accountStatusUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
                accountStatusUpdatedBy: decodedToken.uid
            }, { merge: true });

            return res.status(200).json({
                success: true,
                message: suspended
                    ? "User account suspended successfully."
                    : "User account reactivated successfully.",
                uid,
                accountStatus: suspended ? "suspended" : "active"
            });
        }

        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });

    } catch (error) {
        console.error("Admin user management error:", error);

        if (error.code === "auth/user-not-found") {
            return res.status(404).json({
                success: false,
                message: "The requested authentication account was not found."
            });
        }

        return res.status(500).json({
            success: false,
            message: "Unable to complete the user management request."
        });
    }
};
