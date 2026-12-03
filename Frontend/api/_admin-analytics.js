const { db, auth } = require("./_lib/firebaseAdmin");

function toDate(value) {
    if (!value) return null;

    if (typeof value.toDate === "function") {
        return value.toDate();
    }

    if (value instanceof Date) {
        return value;
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function countBy(items, field) {
    return items.reduce((result, item) => {
        const key = String(item[field] || "unknown").toLowerCase();
        result[key] = (result[key] || 0) + 1;
        return result;
    }, {});
}

function monthlyTrend(items, dateField, months = 12) {
    const now = new Date();
    const result = [];

    for (let i = months - 1; i >= 0; i--) {
        const date = new Date(now.getFullYear(), now.getMonth() - i, 1);

        result.push({
            month: date.toLocaleString("en", {
                month: "short",
                year: "2-digit"
            }),
            year: date.getFullYear(),
            monthNumber: date.getMonth(),
            count: 0
        });
    }

    items.forEach(item => {
        const date = toDate(item[dateField]);
        if (!date) return;

        const bucket = result.find(entry =>
            entry.year === date.getFullYear() &&
            entry.monthNumber === date.getMonth()
        );

        if (bucket) bucket.count++;
    });

    return result.map(({ month, count }) => ({ month, count }));
}

module.exports = async function handler(req, res) {
    if (req.method !== "GET") {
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

        const collections = [
            "users",
            "lawyerVerifications",
            "firmVerifications",
            "publicLawyers",
            "publicFirms",
            "consultationRequests",
            "appointments",
            "lawyerReviews",
            "firmApplications",
            "verificationLogs"
        ];

        const snapshots = await Promise.all(
            collections.map(name => db.collection(name).get())
        );

        const data = {};

        collections.forEach((name, index) => {
            data[name] = snapshots[index].docs.map(document => ({
                id: document.id,
                ...document.data()
            }));
        });

        const users = data.users;
        const lawyers = data.publicLawyers;
        const firms = data.publicFirms;
        const consultations = data.consultationRequests;
        const appointments = data.appointments;
        const reviews = data.lawyerReviews;

        const verifiedLawyers = lawyers.filter(item =>
            item.isVerified === true &&
            item.verificationStatus === "verified"
        );

        const verifiedFirms = firms.filter(item =>
            item.isVerified === true &&
            item.verificationStatus === "verified"
        );

        const pendingLawyers = data.lawyerVerifications.filter(
            item => item.status === "pending"
        ).length;

        const pendingFirms = data.firmVerifications.filter(
            item => item.status === "pending"
        ).length;

        const ratingValues = reviews
            .map(item => Number(item.rating))
            .filter(value => Number.isFinite(value) && value >= 1 && value <= 5);

        const averageRating = ratingValues.length
            ? Number((
                ratingValues.reduce((sum, rating) => sum + rating, 0) /
                ratingValues.length
            ).toFixed(2))
            : 0;

        const practiceAreas = {};

        verifiedLawyers.forEach(lawyer => {
            const area = String(
                lawyer.practiceArea || "Not specified"
            ).trim();

            practiceAreas[area] = (practiceAreas[area] || 0) + 1;
        });

        const popularPracticeAreas = Object.entries(practiceAreas)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 8);

        const consultationStatuses = countBy(consultations, "status");
        const appointmentStatuses = countBy(appointments, "status");

        const approvedLawyerVerifications =
            data.lawyerVerifications.filter(item =>
                item.status === "verified"
            ).length;

        const rejectedLawyerVerifications =
            data.lawyerVerifications.filter(item =>
                item.status === "rejected"
            ).length;

        const approvedFirmVerifications =
            data.firmVerifications.filter(item =>
                item.status === "verified"
            ).length;

        const rejectedFirmVerifications =
            data.firmVerifications.filter(item =>
                item.status === "rejected"
            ).length;

        const roles = countBy(users, "role");

        const totalClients = roles.client || 0;
        const totalLawyerAccounts = roles.lawyer || 0;
        const totalFirmAccounts = roles.lawfirm || 0;

        return res.status(200).json({
            success: true,
            generatedAt: new Date().toISOString(),

            overview: {
                totalUsers: users.length,
                totalClients,
                totalLawyerAccounts,
                totalFirmAccounts,
                verifiedLawyers: verifiedLawyers.length,
                verifiedFirms: verifiedFirms.length,
                pendingVerifications: pendingLawyers + pendingFirms,
                totalConsultations: consultations.length,
                totalAppointments: appointments.length,
                totalReviews: reviews.length,
                averageRating
            },

            userGrowth: monthlyTrend(users, "createdAt"),

            consultationTrend: monthlyTrend(
                consultations,
                "requestedAt"
            ),

            appointmentTrend: monthlyTrend(
                appointments,
                "createdAt"
            ),

            verification: {
                lawyers: {
                    pending: pendingLawyers,
                    approved: approvedLawyerVerifications,
                    rejected: rejectedLawyerVerifications
                },
                firms: {
                    pending: pendingFirms,
                    approved: approvedFirmVerifications,
                    rejected: rejectedFirmVerifications
                },
                totalLogs: data.verificationLogs.length
            },

            consultations: {
                total: consultations.length,
                statuses: consultationStatuses
            },

            appointments: {
                total: appointments.length,
                statuses: appointmentStatuses
            },

            ratings: {
                totalReviews: reviews.length,
                averageRating,
                distribution: {
                    "1": ratingValues.filter(value => value === 1).length,
                    "2": ratingValues.filter(value => value === 2).length,
                    "3": ratingValues.filter(value => value === 3).length,
                    "4": ratingValues.filter(value => value === 4).length,
                    "5": ratingValues.filter(value => value === 5).length
                }
            },

            popularPracticeAreas,

            firmApplications: {
                total: data.firmApplications.length,
                statuses: countBy(data.firmApplications, "status")
            }
        });

    } catch (error) {
        console.error("Admin analytics error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load platform analytics."
        });
    }
};
