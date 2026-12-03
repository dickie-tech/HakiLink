const { db, admin } = require("../api/_lib/firebaseAdmin");

async function backfillPublicLawyers() {
    console.log("Starting verified lawyer profile backfill...");

    const verificationSnapshot = await db
        .collection("lawyerVerifications")
        .where("status", "==", "verified")
        .get();

    console.log(`Found ${verificationSnapshot.size} approved verification records.`);

    let published = 0;
    let skipped = 0;
    const serverTimestamp = admin.firestore.FieldValue.serverTimestamp;

    for (const verificationDoc of verificationSnapshot.docs) {
        const lawyerId = verificationDoc.id;
        const verification = verificationDoc.data();

        const userRef = db.collection("users").doc(lawyerId);
        const publicRef = db.collection("publicLawyers").doc(lawyerId);

        const [userSnapshot, publicSnapshot] = await Promise.all([
            userRef.get(),
            publicRef.get()
        ]);

        if (!userSnapshot.exists) {
            console.log(`SKIPPED ${lawyerId}: user account not found.`);
            skipped++;
            continue;
        }

        const user = userSnapshot.data();

        const requiredDocuments = new Set(
            Array.isArray(verification.documents)
                ? verification.documents.map(doc => doc.documentType)
                : []
        );

        const eligible =
            verification.lawyerId === lawyerId &&
            user.role === "lawyer" &&
            user.isVerified === true &&
            user.verificationStatus === "verified" &&
            requiredDocuments.has("practising_certificate") &&
            requiredDocuments.has("admission_certificate");

        if (!eligible) {
            console.log(`SKIPPED ${lawyerId}: verification checks did not pass.`);
            skipped++;
            continue;
        }

        const existing = publicSnapshot.exists
            ? publicSnapshot.data()
            : {};

        const ratingSum = Number(existing.ratingSum);
        const ratingCount = Number(existing.ratingCount);
        const safeRatingSum =
            Number.isFinite(ratingSum) && ratingSum >= 0 ? ratingSum : 0;
        const safeRatingCount =
            Number.isFinite(ratingCount) && ratingCount >= 0
                ? ratingCount
                : 0;

        const existingAverage = Number(existing.ratingAverage);
        const ratingAverage =
            Number.isFinite(existingAverage) &&
            existingAverage >= 0 &&
            existingAverage <= 5
                ? existingAverage
                : safeRatingCount > 0
                    ? Number((safeRatingSum / safeRatingCount).toFixed(2))
                    : 0;

        await publicRef.set({
            uid: lawyerId,
            fullName: user.fullName || "HakiLink Lawyer",
            practiceArea: user.practiceArea || "",
            isVerified: true,
            verificationStatus: "verified",
            ratingSum: safeRatingSum,
            ratingCount: safeRatingCount,
            ratingAverage,
            publishedAt: existing.publishedAt || serverTimestamp(),
            updatedAt: serverTimestamp()
        }, { merge: true });

        console.log(`PUBLISHED: ${user.fullName || lawyerId}`);
        published++;
    }

    console.log("\nBackfill completed.");
    console.log(`Published: ${published}`);
    console.log(`Skipped: ${skipped}`);
}

backfillPublicLawyers().catch(error => {
    console.error("Backfill failed:", error);
    process.exitCode = 1;
});
