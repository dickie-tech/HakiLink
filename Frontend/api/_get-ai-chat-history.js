const { auth, db } = require("./_lib/firebaseAdmin");

module.exports = async function handler(req, res) {
    if (req.method !== "GET" && req.method !== "DELETE") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed."
        });
    }

    try {
        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const idToken = authorization.substring(7);
        const decodedToken = await auth.verifyIdToken(idToken, true);
        const uid = decodedToken.uid;
        const collection = db.collection("aiAssistantMessages");

        if (req.method === "DELETE") {
            let deletedCount = 0;

            while (true) {
                const snapshot = await collection
                    .where("uid", "==", uid)
                    .limit(450)
                    .get();

                if (snapshot.empty) break;

                const batch = db.batch();

                snapshot.docs.forEach((doc) => {
                    batch.delete(doc.ref);
                });

                await batch.commit();
                deletedCount += snapshot.size;
            }

            return res.status(200).json({
                success: true,
                message: "Your chat history has been cleared.",
                deletedCount
            });
        }

        const snapshot = await collection
            .where("uid", "==", uid)
            .orderBy("createdAt", "desc")
            .limit(50)
            .get();

        const messages = snapshot.docs
            .map((doc) => ({
                id: doc.id,
                role: doc.data().role,
                text: doc.data().text,
                createdAt: doc.data().createdAt
            }))
            .reverse();

        return res.status(200).json({
            success: true,
            messages
        });

    } catch (error) {
        console.error("AI chat history request error:", error);

        return res.status(500).json({
            success: false,
            message: req.method === "DELETE"
                ? "Unable to clear your chat history."
                : "Unable to load your previous conversations."
        });
    }
};
