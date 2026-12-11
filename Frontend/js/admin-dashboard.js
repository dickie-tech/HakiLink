import { auth } from "./firebase.js";

import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";

const $ = id => document.getElementById(id);

let currentUser = null;
let lawyers = [];
let firms = [];
let allUsers = [];
let selectedApplication = null;


async function apiRequest(endpoint, method = "GET", body = null) {
    if (!currentUser) throw new Error("You are not authenticated.");

    const token = await currentUser.getIdToken();

    const response = await fetch(`/api/router?endpoint=${encodeURIComponent(endpoint)}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { "Content-Type": "application/json" } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });

    const result = await response.json();

    if (!response.ok || result.success === false) {
        throw new Error(result.message || "The request failed.");
    }

    return result;
}

function showMessage(message, type = "success") {
    const element = $("adminMessage");
    element.textContent = message;
    element.className = `message ${type}`;
}

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function showSection(section) {
    document.querySelectorAll(".dashboard-section").forEach(item => {
        item.classList.add("hidden");
    });

    $(`${section}Section`).classList.remove("hidden");

    document.querySelectorAll(".nav-link").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.section === section
        );
    });
}

function renderApplications(items, containerId, type) {
    const container = $(containerId);

    if (!items.length) {
        container.innerHTML = `<div class="empty-state">No pending ${type} applications.</div>`;
        return;
    }

    container.innerHTML = items.map(item => {
        const name = type === "lawyer"
            ? item.fullName
            : item.firmName;

        const location = item.location || item.practiceArea || "Not provided";

        return `
            <article class="application-item">
                <div>
                    <h3>${escapeHTML(name || "Unnamed applicant")}</h3>
                    <p>
                        ${type === "lawyer" ? "Bar number" : "Registration number"}:
                        ${escapeHTML(type === "lawyer" ? item.barNumber : item.registrationNumber)}
                    </p>
                    <p>Location / Practice: ${escapeHTML(location)}</p>
                    <p>Documents: ${(item.documents || []).length}</p>
                </div>
                <div class="application-actions">
                    <button class="review-button"
                        data-review-type="${type}"
                        data-review-id="${escapeHTML(type === "lawyer" ? item.lawyerId : item.firmId)}">
                        Review Application
                    </button>
                </div>
            </article>
        `;
    }).join("");
}

async function loadApplications() {
    $("overviewApplications").innerHTML =
        '<div class="empty-state">Loading applications...</div>';

    const result = await apiRequest("get-admin-verifications");

    lawyers = result.lawyers || [];
    firms = result.firms || [];

    $("totalPending").textContent = result.counts?.totalPending ?? lawyers.length + firms.length;
    $("pendingLawyers").textContent = result.counts?.pendingLawyers ?? lawyers.length;
    $("pendingFirms").textContent = result.counts?.pendingFirms ?? firms.length;

    $("lawyerNavCount").textContent = lawyers.length;
    $("firmNavCount").textContent = firms.length;

    $("lawyerResultCount").textContent = `${lawyers.length} applications`;
    $("firmResultCount").textContent = `${firms.length} applications`;

    renderApplications(lawyers, "lawyerApplications", "lawyer");
    renderApplications(firms, "firmApplications", "firm");

    const combined = [
        ...lawyers.map(item => ({ ...item, type: "lawyer" })),
        ...firms.map(item => ({ ...item, type: "firm" }))
    ];

    const overview = $("overviewApplications");

    if (!combined.length) {
        overview.innerHTML =
            '<div class="empty-state">There are no pending verification applications.</div>';
    } else {
        overview.innerHTML = combined.map(item => {
            const name = item.type === "lawyer"
                ? item.fullName
                : item.firmName;

            return `
                <article class="application-item">
                    <div>
                        <h3>${escapeHTML(name || "Unnamed applicant")}</h3>
                        <p>${item.type === "lawyer" ? "Lawyer" : "Law Firm"} Verification</p>
                    </div>
                    <span class="admin-badge">Pending</span>
                </article>
            `;
        }).join("");
    }
}
async function viewVerificationDocument(entityType, entityId, documentId) {
    // Open a tab immediately to avoid browser popup blocking.
    const documentTab = window.open("about:blank", "_blank");

    if (!documentTab) {
        showMessage("Please allow pop-ups to view verification documents.", "error");
        return;
    }

    try {
        documentTab.document.write(
            "<p style='font-family:Arial;padding:30px'>Loading secure document...</p>"
        );

        const result = await apiRequest(
            "create-admin-verification-document-url",
            "POST",
            {
                entityType,
                entityId,
                documentId
            }
        );

        if (!result.signedUrl) {
            throw new Error("The secure document link was not returned.");
        }

        documentTab.location.replace(result.signedUrl);

    } catch (error) {
        documentTab.close();
        showMessage(error.message || "Unable to open document.", "error");
    }
}

function openReview(type, id) {
    const collection = type === "lawyer" ? lawyers : firms;

    const application = collection.find(item =>
        (type === "lawyer" ? item.lawyerId : item.firmId) === id
    );

    if (!application) return;

    selectedApplication = { type, id, application };

    $("modalTitle").textContent =
        type === "lawyer" ? "Review Lawyer Application" : "Review Firm Application";

    const fields = type === "lawyer"
        ? {
            "Full Name": application.fullName,
            "Bar Number": application.barNumber,
            "Practising Certificate": application.practisingCertificateNumber,
            "Practice Area": application.practiceArea,
            "Experience": `${application.yearsOfExperience ?? 0} years`,
            "Qualification": application.qualification,
            "Institution": application.institution,
            "Notes": application.notes
        }
        : {
            "Firm Name": application.firmName,
            "Registered Name": application.registeredName,
            "Registration Number": application.registrationNumber,
            "Registration Type": application.registrationType,
            "Registration Date": application.registrationDate,
            "Location": application.location,
            "Physical Address": application.physicalAddress,
            "Contact Email": application.contactEmail,
            "Contact Phone": application.contactPhone,
            "Notes": application.notes
        };

    const currentYear = new Date().getFullYear();

    $("modalDetails").innerHTML = `
        <div class="detail-grid">
            ${Object.entries(fields).map(([label, value]) => `
                <div class="detail-field">
                    <small>${escapeHTML(label)}</small>
                    <strong>${escapeHTML(value || "Not provided")}</strong>
                </div>
            `).join("")}
        </div>

        ${type === "lawyer" ? `
            <section class="lsk-verification-panel">
                <h3>LSK / Practising Certificate Verification</h3>

                <p>
                    Verify this advocate using the official sources before approval.
                    Record the result of your checks below.
                </p>

                <div class="lsk-verification-links">
                    <a href="https://online.lsk.or.ke/"
                       target="_blank"
                       rel="noopener noreferrer">
                        Open LSK Advocate Search
                    </a>

                    <a href="https://jams.court.go.ke/verify-certificate"
                       target="_blank"
                       rel="noopener noreferrer">
                        Verify Judiciary Practising Certificate
                    </a>
                </div>

                <div class="detail-field">
                    <label for="lskStatus">LSK Advocate Status</label>
                    <select id="lskStatus" required>
                        <option value="">Select verified status</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                        <option value="suspended">Suspended</option>
                        <option value="struck_off">Struck Off</option>
                        <option value="unknown">Unknown</option>
                        <option value="deceased">Deceased</option>
                    </select>
                </div>

                <div class="detail-field">
                    <label for="lskVerificationMethod">Verification Method</label>
                    <select id="lskVerificationMethod" required>
                        <option value="">Select method</option>
                        <option value="lsk_search">LSK Advocate Search</option>
                        <option value="jams_certificate">Judiciary Certificate Verification</option>
                        <option value="both">Both LSK and Judiciary checks</option>
                        <option value="direct_lsk_confirmation">Direct LSK Confirmation</option>
                    </select>
                </div>

                <div class="detail-field">
                    <label for="lskCertificateYear">
                        Practising Certificate Year
                    </label>
                    <input
                        type="number"
                        id="lskCertificateYear"
                        min="2020"
                        max="2100"
                        value="${currentYear}"
                        required
                    >
                </div>

                <div class="detail-field">
                    <label for="lskEvidenceReference">
                        Evidence Reference / Verification Notes
                    </label>
                    <textarea
                        id="lskEvidenceReference"
                        rows="3"
                        maxlength="300"
                        placeholder="Enter the certificate serial number or relevant LSK lookup details..."
                        required
                    ></textarea>
                </div>

                <small>
                    Approval requires an Active LSK status, a current-year
                    practising certificate and recorded verification evidence.
                </small>
            </section>
        ` : ""}
    `;

    $("modalDocuments").innerHTML = `
        <h3>Supporting Documents</h3>

        <div class="document-list">
            ${(application.documents || []).length
                ? application.documents.map(document => `
                    <div class="document-item">
                        <div>
                            <strong>${escapeHTML(document.fileName || "Unnamed document")}</strong>
                            <p>${escapeHTML(document.documentType || "Supporting document")}</p>
                        </div>

                        <button
                            type="button"
                            class="review-button"
                            data-view-document="true"
                            data-entity-type="${type}"
                            data-entity-id="${escapeHTML(id)}"
                            data-document-id="${escapeHTML(document.documentId || "")}"
                            ${document.documentId ? "" : "disabled"}>
                            View Document
                        </button>
                    </div>
                `).join("")
                : '<div class="empty-state">No documents registered.</div>'}
        </div>
    `;

    $("rejectionReason").value = "";
    $("reviewModal").classList.remove("hidden");
}


function closeReview() {
    $("reviewModal").classList.add("hidden");
    selectedApplication = null;
}



async function reviewApplication(decision) {
    if (!selectedApplication) return;

    const { type, id } = selectedApplication;

    const rejectionReason = $("rejectionReason").value.trim();

    if (decision === "reject" && !rejectionReason) {
        showMessage("Please provide a rejection reason.", "error");
        return;
    }

    let lskVerification = null;

    if (type === "lawyer" && decision === "approve") {
        const status = $("lskStatus")?.value;
        const method = $("lskVerificationMethod")?.value;
        const certificateYear = Number($("lskCertificateYear")?.value);
        const evidenceReference = $("lskEvidenceReference")?.value.trim();

        const currentYear = new Date().getFullYear();

        const allowedMethods = [
            "lsk_search",
            "jams_certificate",
            "both",
            "direct_lsk_confirmation"
        ];

        if (status !== "active") {
            showMessage(
                "You can only approve an advocate with an Active LSK status.",
                "error"
            );
            return;
        }

        if (!allowedMethods.includes(method)) {
            showMessage("Select a valid verification method.", "error");
            return;
        }

        if (certificateYear !== currentYear) {
            showMessage(
                `The practising certificate must be valid for ${currentYear}.`,
                "error"
            );
            return;
        }

        if (!evidenceReference || evidenceReference.length > 300) {
            showMessage(
                "Enter a valid verification evidence reference (maximum 300 characters).",
                "error"
            );
            return;
        }

        lskVerification = {
            status,
            method,
            certificateYear,
            evidenceReference
        };
    }

    if (!confirm(`Are you sure you want to ${decision} this ${type} application?`)) {
        return;
    }

    const endpoint = type === "lawyer"
        ? "review-lawyer-verification"
        : "review-firm-verification";

    const payload = type === "lawyer"
        ? {
            lawyerId: id,
            decision,
            rejectionReason,
            ...(lskVerification ? { lskVerification } : {})
        }
        : {
            firmId: id,
            decision,
            rejectionReason
        };

    try {
        $("approveButton").disabled = true;
        $("rejectButton").disabled = true;

        await apiRequest(endpoint, "POST", payload);

        closeReview();

        showMessage(
            `${type === "lawyer" ? "Lawyer" : "Law firm"} application ${decision === "approve" ? "approved" : "rejected"} successfully.`
        );

        await loadApplications();

    } catch (error) {
        showMessage(error.message, "error");
    } finally {
        $("approveButton").disabled = false;
        $("rejectButton").disabled = false;
    }
}


// ========================================
// USER MANAGEMENT
// ========================================

async function loadUsers() {
    const tableBody = $("usersTableBody");

    tableBody.innerHTML = `
        <tr><td colspan="5">Loading users...</td></tr>
    `;

    try {
        const result = await apiRequest("admin-users");

        allUsers = result.users || [];

        renderUsers();

        $("userResultCount").textContent =
            `${allUsers.length} registered users` +
            (result.truncated ? " (first 1,000 shown)" : "");

    } catch (error) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5">${escapeHTML(error.message)}</td>
            </tr>
        `;

        $("userResultCount").textContent = "Unable to load users";
        throw error;
    }
}

function renderUsers() {
    const search = $("userSearch").value.trim().toLowerCase();
    const role = $("userRoleFilter").value;

    const filteredUsers = allUsers.filter(user => {
        const matchesRole =
            role === "all" || user.role === role;

        const searchableText = [
            user.displayName,
            user.email,
            user.phone,
            user.uid
        ].join(" ").toLowerCase();

        return matchesRole && searchableText.includes(search);
    });

    const tableBody = $("usersTableBody");

    $("userResultCount").textContent =
        `${filteredUsers.length} of ${allUsers.length} users`;

    if (!filteredUsers.length) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5">No matching users found.</td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = filteredUsers.map(user => {
        const name = user.displayName || "Unnamed user";

        const roleLabels = {
            client: "Client",
            lawyer: "Lawyer",
            lawfirm: "Law Firm",
            unknown: "Other"
        };

        const verification = user.verificationStatus || "Not applicable";

        return `
            <tr>
                <td>
                    <strong>${escapeHTML(name)}</strong>
                    <small class="user-email">
                        ${escapeHTML(user.email)}
                    </small>
                </td>

                <td>${escapeHTML(roleLabels[user.role] || user.role)}</td>

                <td>${escapeHTML(verification)}</td>

                <td>
                    <span class="account-status ${user.isDisabled ? "suspended" : "active"}">
                        ${user.isDisabled ? "Suspended" : "Active"}
                    </span>
                </td>

                <td>
                    <button
                        type="button"
                        class="${user.isDisabled ? "reactivate-user-button" : "suspend-user-button"}"
                        data-user-action="${user.isDisabled ? "reactivate" : "suspend"}"
                        data-user-id="${escapeHTML(user.uid)}">
                        ${user.isDisabled ? "Reactivate" : "Suspend"}
                    </button>
                </td>
            </tr>
        `;
    }).join("");
}

async function changeUserStatus(uid, suspended) {
    const user = allUsers.find(item => item.uid === uid);

    if (!user) {
        showMessage("User could not be found.", "error");
        return;
    }

    const action = suspended ? "suspend" : "reactivate";

    const identity = user.displayName || user.email || uid;

    if (!confirm(`Are you sure you want to ${action} ${identity}?`)) {
        return;
    }

    try {
        await apiRequest("admin-users", "POST", {
            uid,
            suspended
        });

        showMessage(
            suspended
                ? "User account suspended successfully."
                : "User account reactivated successfully."
        );

        await loadUsers();

    } catch (error) {
        showMessage(error.message, "error");
    }
}


function renderAnalyticsTrend(containerId, items) {
    const container = $(containerId);

    if (!items || !items.length) {
        container.innerHTML = '<p class="analytics-empty">No trend data available.</p>';
        return;
    }

    const maximum = Math.max(1, ...items.map(item => Number(item.count) || 0));

    container.innerHTML = items.map(item => {
        const count = Number(item.count) || 0;
        const height = Math.max(4, count / maximum * 100);

        return `
            <div class="analytics-bar-item">
                <div class="analytics-bar-value">${count}</div>
                <div class="analytics-bar-track">
                    <div class="analytics-bar" style="height:${height}%"></div>
                </div>
                <div class="analytics-bar-label">${escapeHTML(item.month)}</div>
            </div>
        `;
    }).join("");
}

function renderAnalyticsBreakdown(containerId, entries) {
    const container = $(containerId);
    const validEntries = (entries || []).filter(entry =>
        Number.isFinite(Number(entry.value))
    );

    if (!validEntries.length) {
        container.innerHTML = '<p class="analytics-empty">No statistics available.</p>';
        return;
    }

    const maximum = Math.max(1, ...validEntries.map(entry => Number(entry.value)));

    container.innerHTML = validEntries.map(entry => {
        const value = Number(entry.value);
        const width = Math.max(0, Math.min(100, value / maximum * 100));

        return `
            <div class="analytics-breakdown-item">
                <div class="analytics-breakdown-heading">
                    <span>${escapeHTML(entry.label)}</span>
                    <strong>${value.toLocaleString()}</strong>
                </div>
                <div class="analytics-progress-track">
                    <div class="analytics-progress-fill" style="width:${width}%"></div>
                </div>
            </div>
        `;
    }).join("");
}

function renderStatusAnalytics(containerId, statuses) {
    const entries = Object.entries(statuses || {}).map(([label, value]) => ({
        label: label.replace(/_/g, " "),
        value: Number(value) || 0
    })).sort((a, b) => b.value - a.value);

    renderAnalyticsBreakdown(containerId, entries);
}

async function loadAnalytics() {
    const button = $("refreshAnalyticsButton");

    if (button) {
        button.disabled = true;
        button.textContent = "Loading...";
    }

    try {
        const result = await apiRequest("admin-analytics");
        const overview = result.overview || {};

        $("analyticsTotalUsers").textContent = (overview.totalUsers || 0).toLocaleString();
        $("analyticsUserBreakdown").textContent =
            `${overview.totalClients || 0} clients ? ${overview.totalLawyerAccounts || 0} lawyers ? ${overview.totalFirmAccounts || 0} firms`;

        $("analyticsVerifiedLawyers").textContent = (overview.verifiedLawyers || 0).toLocaleString();
        $("analyticsVerifiedFirms").textContent = (overview.verifiedFirms || 0).toLocaleString();
        $("analyticsConsultations").textContent = (overview.totalConsultations || 0).toLocaleString();
        $("analyticsAppointments").textContent = (overview.totalAppointments || 0).toLocaleString();
        $("analyticsAverageRating").textContent = Number(overview.averageRating || 0).toFixed(2) + " / 5";
        $("analyticsReviewCount").textContent = `Based on ${overview.totalReviews || 0} client reviews`;

        renderAnalyticsTrend("userGrowthChart", result.userGrowth);
        renderAnalyticsTrend("consultationChart", result.consultationTrend);
        renderAnalyticsTrend("appointmentChart", result.appointmentTrend);

        const verification = result.verification || {};

        renderAnalyticsBreakdown("verificationAnalytics", [
            { label: "Lawyers pending", value: verification.lawyers?.pending || 0 },
            { label: "Lawyers approved", value: verification.lawyers?.approved || 0 },
            { label: "Lawyers rejected", value: verification.lawyers?.rejected || 0 },
            { label: "Firms pending", value: verification.firms?.pending || 0 },
            { label: "Firms approved", value: verification.firms?.approved || 0 },
            { label: "Firms rejected", value: verification.firms?.rejected || 0 }
        ]);

        renderStatusAnalytics("consultationStatuses", result.consultations?.statuses);
        renderStatusAnalytics("appointmentStatuses", result.appointments?.statuses);

        const ratings = result.ratings || {};

        renderAnalyticsBreakdown("ratingAnalytics", [
            { label: "5 stars", value: ratings.distribution?.["5"] || 0 },
            { label: "4 stars", value: ratings.distribution?.["4"] || 0 },
            { label: "3 stars", value: ratings.distribution?.["3"] || 0 },
            { label: "2 stars", value: ratings.distribution?.["2"] || 0 },
            { label: "1 star", value: ratings.distribution?.["1"] || 0 }
        ]);

        renderAnalyticsBreakdown("practiceAreaAnalytics",
            (result.popularPracticeAreas || []).map(item => ({
                label: item.name,
                value: item.count
            }))
        );

        $("analyticsUpdated").textContent =
            "Last updated: " + new Date(result.generatedAt).toLocaleString();

    } catch (error) {
        console.error("Analytics loading error:", error);
        showMessage(error.message || "Unable to load analytics.", "error");
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "? Refresh Analytics";
        }
    }
}

function initializeNavigation() {
    document.querySelectorAll(".nav-link").forEach(button => {
    button.addEventListener("click", () => {
            const section = button.dataset.section;

            showSection(section);

            if (section === "analytics") {
                loadAnalytics();
            }
            $("sidebar").classList.remove("open");

            if (section === "users") {
                loadUsers().catch(error => {
                    showMessage(error.message, "error");
                });
            }
        });
    });

    $("menuButton").addEventListener("click", () => {
        $("sidebar").classList.toggle("open");
    });
    // Close sidebar when clicking outside it
    document.addEventListener("click", (event) => {
        const sidebar = $("sidebar");
        const menuButton = $("menuButton");

        if (
            sidebar.classList.contains("open") &&
            !sidebar.contains(event.target) &&
            !menuButton.contains(event.target)
        ) {
            sidebar.classList.remove("open");
        }
    });

    $("refreshButton").addEventListener("click", async () => {
        try {
            await loadApplications();
            showMessage("Dashboard data refreshed.");
        } catch (error) {
            showMessage(error.message, "error");
        }
    });

    $("refreshAnalyticsButton").addEventListener("click", loadAnalytics);

    $("closeModal").addEventListener("click", closeReview);

    $("reviewModal").addEventListener("click", event => {
        if (event.target === $("reviewModal")) closeReview();
    });

    $("approveButton").addEventListener("click", () =>
        reviewApplication("approve")
    );

    $("rejectButton").addEventListener("click", () =>
        reviewApplication("reject")
    );

    document.addEventListener("click", event => {

        const documentButton = event.target.closest("[data-view-document]");

        if (documentButton) {
            viewVerificationDocument(
                documentButton.dataset.entityType,
                documentButton.dataset.entityId,
                documentButton.dataset.documentId
            );

            return;
        }

        const reviewButton = event.target.closest("[data-review-type]");

        if (reviewButton) {
            openReview(
                reviewButton.dataset.reviewType,
                reviewButton.dataset.reviewId
            );
        }
    });
    $("userSearch").addEventListener("input", renderUsers);

    $("userRoleFilter").addEventListener("change", renderUsers);

    $("refreshUsersButton").addEventListener("click", async () => {
        try {
            await loadUsers();
            showMessage("User list refreshed.");
        } catch (error) {
            showMessage(error.message, "error");
        }
    });

    $("usersTableBody").addEventListener("click", event => {
        const button = event.target.closest("[data-user-action]");

        if (!button) return;

        const uid = button.dataset.userId;
        const suspended = button.dataset.userAction === "suspend";

        changeUserStatus(uid, suspended);
    });

    $("logoutButton").addEventListener("click", async () => {
        await signOut(auth);
        window.location.href = "../pages/login.html";
    });
}

initializeNavigation();

onAuthStateChanged(auth, async user => {
    if (!user) {
        window.location.href = "../pages/login.html";
        return;
    }

    currentUser = user;

    try {
        const tokenResult = await user.getIdTokenResult(true);

        if (tokenResult.claims.admin !== true) {
            alert("Access denied. Administrator privileges are required.");
            await signOut(auth);
            window.location.href = "../pages/login.html";
            return;
        }

        $("adminEmail").textContent = user.email || "Administrator";

        await loadApplications();

    } catch (error) {
        console.error("Admin dashboard initialization error:", error);
        showMessage(error.message || "Unable to load administrator dashboard.", "error");
    }
});
