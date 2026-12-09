
import { auth, db } from "./firebase.js";

import {
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";

import {
    doc,
    getDoc,
    collection,
    addDoc,
    setDoc,
    serverTimestamp,
    getDocs,
    query,
    where,
    onSnapshot,
    updateDoc,
     orderBy,
    increment
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";


// ============================================
// DOM ELEMENTS
// ============================================

const welcomeName = document.getElementById("welcomeName");
const topbarUserName = document.getElementById("topbarUserName");
const profileName = document.getElementById("profileName");
const profileFullName = document.getElementById("profileFullName");
const profileEmail = document.getElementById("profileEmail");
const profilePhone = document.getElementById("profilePhone");

const userAvatar = document.getElementById("userAvatar");
const profileAvatar = document.getElementById("profileAvatar");
const logoutButton = document.getElementById("logoutButton");

const lawyersGrid = document.getElementById("lawyersGrid");
const lawyerSearch = document.getElementById("lawyerSearch");
const practiceFilter = document.getElementById("practiceFilter");

// Consultation request modal
const consultationModal = document.getElementById("consultationModal");
const consultationForm = document.getElementById("consultationForm");
const selectedLawyerName = document.getElementById("selectedLawyerName");
const consultationSubject = document.getElementById("consultationSubject");
const consultationDescription = document.getElementById("consultationDescription");
const consultationFormMessage = document.getElementById("consultationFormMessage");
const submitConsultationRequest = document.getElementById("submitConsultationRequest");
const closeConsultationModal = document.getElementById("closeConsultationModal");
 // Lawyer availability modal
const availabilityModal = document.getElementById("availabilityModal");
const availabilityLawyerName = document.getElementById("availabilityLawyerName");
const availabilitySlotList = document.getElementById("availabilitySlotList");
const availabilityCalendarGrid = document.getElementById("availabilityCalendarGrid");
const availabilityCalendarTitle = document.getElementById("availabilityCalendarTitle");
const availabilitySelectedDateTitle = document.getElementById("availabilitySelectedDateTitle");
const previousAvailabilityMonth = document.getElementById("previousAvailabilityMonth");
const nextAvailabilityMonth = document.getElementById("nextAvailabilityMonth");
const availabilityMessage = document.getElementById("availabilityMessage");
const selectedSlotSummary = document.getElementById("selectedSlotSummary");
const closeAvailabilityModal = document.getElementById("closeAvailabilityModal");
const bookingMpesaPhone = document.getElementById("bookingMpesaPhone");
const bookAndPayButton = document.getElementById("bookAndPayButton");
const bookingPaymentMessage = document.getElementById("bookingPaymentMessage");
const checkExistingPaymentButton = document.getElementById("checkExistingPaymentButton");
const cancelPendingBookingButton = document.getElementById("cancelPendingBookingButton");

let bookingPaymentInProgress = false;
let bookingCancellationInProgress = false;
let activeBookingId = null;

function getPendingBookingStorageKey(uid) {
    return `hakilink_pending_booking_${uid}`;
}

function saveActiveBookingId(bookingId) {
    activeBookingId = bookingId;

    if (!auth.currentUser || !bookingId) return;

    try {
        sessionStorage.setItem(
            getPendingBookingStorageKey(auth.currentUser.uid),
            bookingId
        );
    } catch (error) {
        console.warn("Could not save pending booking reference:", error);
    }

    if (checkExistingPaymentButton) {
        checkExistingPaymentButton.hidden = false;
    }
    if (cancelPendingBookingButton) {
        cancelPendingBookingButton.hidden = false;
    }
}

function restoreActiveBookingId(user) {
    if (!user) return;

    try {
        activeBookingId = sessionStorage.getItem(
            getPendingBookingStorageKey(user.uid)
        );

        if (checkExistingPaymentButton) {
            checkExistingPaymentButton.hidden = !activeBookingId;
        }
        if (cancelPendingBookingButton) {
            cancelPendingBookingButton.hidden = !activeBookingId;
        }
    } catch (error) {
        console.warn("Could not restore pending booking reference:", error);
        activeBookingId = null;
    }
}

function clearActiveBookingId() {
    if (auth.currentUser) {
        try {
            sessionStorage.removeItem(
                getPendingBookingStorageKey(auth.currentUser.uid)
            );
        } catch (error) {
            console.warn("Could not clear pending booking reference:", error);
        }
    }

    activeBookingId = null;

    if (checkExistingPaymentButton) {
        checkExistingPaymentButton.hidden = true;
    }
    if (cancelPendingBookingButton) {
        cancelPendingBookingButton.hidden = true;
        cancelPendingBookingButton.disabled = false;
    }
}

// Requests section
const requestsCard = document.querySelector("#requests .requests-card");


// ============================================
// APPLICATION STATE
// ============================================

let currentClient = null;
let currentClientName = "";
let selectedLawyer = null;
let selectedAvailabilityLawyer = null;
let selectedAvailabilitySlot = null;

let availabilitySlots = [];
let selectedAvailabilityDate = null;
let availabilityMonth = null;
let lawyers = [];
let clientRequests = [];

let conversations = [];
let selectedConversationId = null;

let unsubscribeConversations = null;
let unsubscribeMessages = null;


// =====================================
// NOTIFICATION STATE
// =====================================

let unsubscribeNotifications = null;

const notificationButton =
    document.getElementById("notificationButton");

const notificationDropdown =
    document.getElementById("notificationDropdown");

const notificationCount =
    document.getElementById("notificationCount");

const notificationList =
    document.getElementById("notificationList");

const notificationSubtitle =
    document.getElementById("notificationSubtitle");

const markAllReadButton =
    document.getElementById("markAllReadButton");


// ============================================
// HELPER FUNCTIONS
// ============================================

function getInitials(name) {
    if (!name || typeof name !== "string") {
        return "HL";
    }

    const words = name.trim().split(/\s+/);

    if (words.length === 1) {
        return words[0].substring(0, 2).toUpperCase();
    }

    return (
        words[0].charAt(0) +
        words[words.length - 1].charAt(0)
    ).toUpperCase();
}


function formatDate(timestamp) {
    if (!timestamp) {
        return "Date unavailable";
    }

    try {
        const date = timestamp.toDate
            ? timestamp.toDate()
            : new Date(timestamp);

        if (Number.isNaN(date.getTime())) {
            return "Date unavailable";
        }

        return date.toLocaleString("en-KE", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
    } catch (error) {
        return "Date unavailable";
    }
}


function formatStatus(status) {
    const labels = {
        pending: "Pending",
        accepted: "Accepted",
        declined: "Declined",
        scheduled: "Scheduled",
        completed: "Completed",
        cancelled: "Cancelled"
    };

    return labels[status] || "Pending";
}


function createElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) {
        element.className = className;
    }

    if (text !== undefined && text !== null) {
        element.textContent = text;
    }

    return element;
}


// =====================================
// CLIENT NOTIFICATION SYSTEM
// =====================================

// Escape text before inserting notification content into HTML.
function escapeNotificationText(value = "") {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}


// Format Firestore timestamps.
function formatNotificationDate(timestamp) {
    if (!timestamp || typeof timestamp.toDate !== "function") {
        return "Just now";
    }

    return timestamp.toDate().toLocaleString([], {
        dateStyle: "medium",
        timeStyle: "short"
    });
}


// Listen for notifications belonging to the logged-in client.
function listenForClientNotifications(user) {

    // Stop any previous listener.
    if (unsubscribeNotifications) {
        unsubscribeNotifications();
    }

    const notificationsQuery = query(
        collection(db, "notifications"),
        where("recipientId", "==", user.uid)
    );

    unsubscribeNotifications = onSnapshot(
        notificationsQuery,

        snapshot => {
            const notifications = snapshot.docs.map(document => ({
                id: document.id,
                ...document.data()
            }));

            // Newest notifications first.
            notifications.sort((a, b) => {
                const dateA = a.createdAt?.toMillis?.() || 0;
                const dateB = b.createdAt?.toMillis?.() || 0;

                return dateB - dateA;
            });

            renderClientNotifications(notifications);
        },

        error => {
            console.error(
                "Error listening for client notifications:",
                error
            );

            if (notificationList) {
                notificationList.innerHTML = `
                    <div class="notification-empty">
                        <p>Unable to load notifications.</p>
                    </div>
                `;
            }
        }
    );
}


// Display notifications and update the unread badge.
function renderClientNotifications(notifications) {

    if (!notificationList) return;

    const unreadNotifications = notifications.filter(
        notification => notification.isRead === false
    );

    // Update notification count.
    if (notificationCount) {
        const unreadCount = unreadNotifications.length;

        notificationCount.textContent =
            unreadCount > 99 ? "99+" : unreadCount;

        notificationCount.hidden = unreadCount === 0;
    }

    // Update subtitle.
    if (notificationSubtitle) {
        notificationSubtitle.textContent =
            unreadNotifications.length > 0
                ? `${unreadNotifications.length} unread notification(s)`
                : "You're all caught up.";
    }

    // Empty state.
    if (notifications.length === 0) {
        notificationList.innerHTML = `
            <div class="notification-empty">
                <p>No notifications yet.</p>
            </div>
        `;
        return;
    }

    // Render notification items.
    notificationList.innerHTML = notifications.map(notification => {

        const title = escapeNotificationText(notification.title);
        const message = escapeNotificationText(notification.message);
        const date = formatNotificationDate(notification.createdAt);

        const unreadClass = notification.isRead
            ? ""
            : "unread";

        return `
            <div
                class="notification-item ${unreadClass}"
                data-notification-id="${escapeNotificationText(notification.id)}"
            >
                <div class="notification-icon">\u2696\uFE0F</div>

                <div>
                    <h4>${title}</h4>
                    <p>${message}</p>
                    <small>${escapeNotificationText(date)}</small>
                </div>
            </div>
        `;

    }).join("");
}


// Mark one notification as read.
async function markNotificationAsRead(notificationId) {

    try {
        await updateDoc(
            doc(db, "notifications", notificationId),
            {
                isRead: true
            }
        );

    } catch (error) {
        console.error("Could not mark notification as read:", error);
    }
}


// Mark all client notifications as read.
async function markAllClientNotificationsAsRead() {

    if (!currentClient) return;

    try {
        const notificationsQuery = query(
            collection(db, "notifications"),
            where("recipientId", "==", currentClient.uid)
        );

        const snapshot = await getDocs(notificationsQuery);

        const unreadNotifications = snapshot.docs.filter(
            notification => notification.data().isRead === false
        );

        await Promise.all(
            unreadNotifications.map(notification =>
                updateDoc(notification.ref, {
                    isRead: true
                })
            )
        );

    } catch (error) {
        console.error("Could not mark all notifications as read:", error);
    }
}


// Toggle notification dropdown.
if (notificationButton && notificationDropdown) {

    notificationButton.addEventListener("click", () => {

        const isOpening = notificationDropdown.hidden;

        notificationDropdown.hidden = !isOpening;

        notificationButton.setAttribute(
            "aria-expanded",
            String(isOpening)
        );
    });
}


// Mark a notification as read when clicked.
if (notificationList) {

    notificationList.addEventListener("click", event => {

        const notificationItem = event.target.closest(
            ".notification-item"
        );

        if (!notificationItem) return;

        const notificationId =
            notificationItem.dataset.notificationId;

        if (notificationId) {
            markNotificationAsRead(notificationId);
        }
    });
}


// Mark all notifications as read.
if (markAllReadButton) {
    markAllReadButton.addEventListener(
        "click",
        markAllClientNotificationsAsRead
    );
}


// Close dropdown when clicking outside.
document.addEventListener("click", event => {

    if (
        notificationDropdown &&
        notificationButton &&
        !event.target.closest(".notification-wrapper")
    ) {
        notificationDropdown.hidden = true;

        notificationButton.setAttribute(
            "aria-expanded",
            "false"
        );
    }
});


// ============================================
// LOAD CLIENT PROFILE
// ============================================

async function loadClientProfile(user) {
    try {
        const userRef = doc(db, "users", user.uid);
        const userSnapshot = await getDoc(userRef);

        if (!userSnapshot.exists()) {
            console.error("User profile not found in Firestore.");
            return;
        }

        const userData = userSnapshot.data();

        currentClient = user;

        currentClientName =
            userData.fullName ||
            user.displayName ||
            "HakiLink Client";

        const email = userData.email || user.email || "No email";
        const phone = userData.phone || "Not provided";

        if (welcomeName) {
            welcomeName.textContent = currentClientName;
        }

        if (topbarUserName) {
            topbarUserName.textContent = currentClientName;
        }

        if (profileName) {
            profileName.textContent = currentClientName;
        }

        if (profileFullName) {
            profileFullName.textContent = currentClientName;
        }

        if (profileEmail) {
            profileEmail.textContent = email;
        }

        if (profilePhone) {
            profilePhone.textContent = phone;
        }

        const initials = getInitials(currentClientName);

        if (userAvatar) {
            userAvatar.textContent = initials;
        }

        if (profileAvatar) {
            profileAvatar.textContent = initials;
        }

        // Warn if the logged-in account is not a client.
        if (userData.role && userData.role !== "client") {
            console.warn(
                "This account is not registered as a client."
            );
        }

    } catch (error) {
        console.error("Error loading client profile:", error);
    }
}


// ============================================
// LOAD LAWYERS FROM FIRESTORE
// ============================================


async function loadLawyers() {
    if (!lawyersGrid) return;

    lawyersGrid.textContent = "Loading verified lawyers...";

    try {
        const lawyersQuery = query(
            collection(db, "publicLawyers"),
            where("isVerified", "==", true),
            where("verificationStatus", "==", "verified")
        );

        const snapshot = await getDocs(lawyersQuery);

        lawyers = snapshot.docs
            .map(document => ({
                id: document.id,
                ...document.data()
            }))
            .filter(lawyer =>
                typeof lawyer.fullName === "string" &&
                typeof lawyer.practiceArea === "string"
            );

        renderLawyers();

    } catch (error) {
        console.error("Error loading verified lawyers:", error);

        lawyersGrid.textContent =
            "We couldn't load verified lawyers right now. Please try again later.";
    }
}



// ============================================
// DISPLAY LAWYER CARDS
// ============================================


function renderLawyers() {
    if (!lawyersGrid) return;

    const searchTerm = lawyerSearch
        ? lawyerSearch.value.trim().toLowerCase()
        : "";

    const selectedPractice = practiceFilter
        ? practiceFilter.value.trim().toLowerCase()
        : "";

    const filteredLawyers = lawyers.filter((lawyer) => {
        const name = lawyer.fullName.toLowerCase();
        const area = lawyer.practiceArea.toLowerCase();

        const matchesSearch =
            name.includes(searchTerm) ||
            area.includes(searchTerm);

        const matchesPractice =
            !selectedPractice ||
            selectedPractice === area;

        const isNotCurrentClient =
            !currentClient ||
            lawyer.id !== currentClient.uid;

        return matchesSearch && matchesPractice && isNotCurrentClient;
    });

    lawyersGrid.replaceChildren();

    if (filteredLawyers.length === 0) {
        const emptyMessage = createElement(
            "p",
            "lawyers-empty",
            lawyers.length === 0
                ? "No verified lawyers are listed yet. Please check back soon."
                : "No lawyers match your search. Try another name or practice area."
        );

        lawyersGrid.appendChild(emptyMessage);
        return;
    }

    filteredLawyers.forEach((lawyer) => {
        const card = createElement("article", "lawyer-card");

        const avatar = createElement(
            "div",
            "lawyer-avatar",
            getInitials(lawyer.fullName)
        );

        const name = createElement(
            "h3",
            "lawyer-name",
            lawyer.fullName
        );

        const specialty = createElement(
            "p",
            "lawyer-specialty",
            lawyer.practiceArea
        );

        // Genuine rating information from publicLawyers.
        const ratingAverage = Number(lawyer.ratingAverage) || 0;
        const ratingCount = Number(lawyer.ratingCount) || 0;

        const ratingElement = createElement(
            "p",
            "lawyer-rating"
        );

        if (ratingCount > 0) {
            const roundedStars = Math.round(
                Math.max(0, Math.min(5, ratingAverage))
            );

            const stars = "\u2605".repeat(roundedStars) +
            "\u2606".repeat(5 - roundedStars);

            ratingElement.textContent =
                `${stars} ${ratingAverage.toFixed(1)}/5 (${ratingCount} ${
                    ratingCount === 1 ? "review" : "reviews"
                })`;
        } else {
            ratingElement.textContent = "No ratings yet";
        }

        const description = createElement(
            "p",
            "lawyer-description",
            "Verified legal professional listed on HakiLink."
        );

        const requestButton = createElement(
            "button",
            "request-consultation-button",
            "Request Consultation"
        );

        requestButton.type = "button";

        requestButton.addEventListener("click", () => {
            openConsultationModal(lawyer);
        });
        const availabilityButton = createElement(
            "button",
            "view-availability-button",
            "View Available Slots"
        );

        availabilityButton.type = "button";

        availabilityButton.addEventListener("click", () => {
            openAvailabilityModal(lawyer);
        });

        const messageButton = createElement(
            "button",
            "message-lawyer-btn",
            "Message Lawyer"
        );

        messageButton.type = "button";

        messageButton.addEventListener("click", () => {
            startConversationWithLawyer(lawyer);
        });

        card.append(
            avatar,
            name,
            specialty,
            ratingElement,
            description,
            requestButton,
            availabilityButton,
            messageButton
        );

        lawyersGrid.appendChild(card);
    });
}



// ============================================
// ============================================
// CLIENT LAWYER AVAILABILITY
// ============================================

function formatAvailabilityDate(dateValue) {
    const date = new Date(dateValue);

    if (Number.isNaN(date.getTime())) {
        return "Date unavailable";
    }

    return date.toLocaleString("en-KE", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Africa/Nairobi"
    });
}


function openAvailabilityModal(lawyer) {
    if (!currentClient || !auth.currentUser) {
        alert("Please log in to view available consultation slots.");
        return;
    }

    selectedAvailabilityLawyer = {
        ...lawyer,
        uid: lawyer.uid || lawyer.id
    };

    selectedAvailabilitySlot = null;
    selectedAvailabilityDate = null;
    availabilitySlots = [];
    availabilityMonth = getCurrentNairobiMonth();

    availabilityLawyerName.textContent = lawyer.fullName;
    availabilitySlotList.replaceChildren();
    selectedSlotSummary.textContent = "No session selected.";
    if (bookingMpesaPhone) bookingMpesaPhone.value = "";

    if (activeBookingId) {
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                "An existing booking is awaiting payment confirmation. Check its status before making another booking.";
        }

        if (checkExistingPaymentButton) {
            checkExistingPaymentButton.hidden = false;
        }

        if (bookAndPayButton) bookAndPayButton.disabled = true;
    } else {
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent = "Select a session to continue.";
        }

        if (checkExistingPaymentButton) {
            checkExistingPaymentButton.hidden = true;
        }

        if (bookAndPayButton) bookAndPayButton.disabled = true;
    }
    availabilityMessage.textContent = "Loading available sessions...";
    availabilityModal.hidden = false;

    renderAvailabilityCalendar();

    loadClientAvailability(selectedAvailabilityLawyer.uid);
}


function getNairobiDateParts(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);

    if (Number.isNaN(date.getTime())) return null;

    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Nairobi",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(date);

    const result = {};

    parts.forEach(part => {
        if (part.type !== "literal") {
            result[part.type] = Number(part.value);
        }
    });

    return result;
}

function getAvailabilityDateKey(value) {
    const parts = getNairobiDateParts(value);

    if (!parts) return null;

    return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function getAvailabilitySlotDate(value) {
    if (value && typeof value === "object") {
        if (typeof value.toDate === "function") {
            return value.toDate();
        }

        const seconds = value.seconds ?? value._seconds;

        if (typeof seconds === "number") {
            return new Date(seconds * 1000);
        }
    }

    return new Date(value);
}

function getCurrentNairobiMonth() {
    const parts = getNairobiDateParts();
    return new Date(parts.year, parts.month - 1, 1);
}

function formatAvailabilityMonth(date) {
    return date.toLocaleDateString("en-KE", {
        month: "long",
        year: "numeric"
    });
}

function formatAvailabilitySelectedDate(dateKey) {
    if (!dateKey) return "Choose an available date";

    const [year, month, day] = dateKey.split("-").map(Number);
    const date = new Date(year, month - 1, day);

    return date.toLocaleDateString("en-KE", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
    });
}

function renderAvailabilityCalendar() {
    if (!availabilityCalendarGrid || !availabilityMonth) return;

    availabilityCalendarGrid.replaceChildren();

    availabilityCalendarTitle.textContent =
        formatAvailabilityMonth(availabilityMonth);

    const year = availabilityMonth.getFullYear();
    const month = availabilityMonth.getMonth();

    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const mondayOffset = (firstDay.getDay() + 6) % 7;

    const todayKey = getAvailabilityDateKey(new Date());

    const availableDateKeys = new Set(
        availabilitySlots
            .map(slot => getAvailabilityDateKey(slot.startAt))
            .filter(Boolean)
    );

    const totalCells = Math.ceil((mondayOffset + daysInMonth) / 7) * 7;

    for (let index = 0; index < totalCells; index++) {
        const dayNumber = index - mondayOffset + 1;

        if (dayNumber < 1 || dayNumber > daysInMonth) {
            availabilityCalendarGrid.appendChild(
                createElement("div", "calendar-empty-day")
            );
            continue;
        }

        const dateKey =
            `${year}-${String(month + 1).padStart(2, "0")}-${String(dayNumber).padStart(2, "0")}`;

        const hasAvailability = availableDateKeys.has(dateKey);
        const isPast = dateKey < todayKey;

        const dayButton = createElement(
            "button",
            "availability-calendar-day",
            String(dayNumber)
        );

        dayButton.type = "button";

        if (hasAvailability) {
            dayButton.classList.add("has-availability");
        }

        if (dateKey === selectedAvailabilityDate) {
            dayButton.classList.add("selected-day");
        }

        if (dateKey === todayKey) {
            dayButton.classList.add("today");
        }

        if (!hasAvailability || isPast) {
            dayButton.disabled = true;
        } else {
            dayButton.addEventListener("click", () => {
                selectedAvailabilityDate = dateKey;
                selectedAvailabilitySlot = null;
                selectedSlotSummary.textContent = "No session selected.";

                if (bookAndPayButton) bookAndPayButton.disabled = true;
                if (bookingPaymentMessage) {
                    bookingPaymentMessage.textContent = "Select a session to continue.";
                }

                renderAvailabilityCalendar();
                renderAvailabilitySlotsForSelectedDate();
            });
        }

        availabilityCalendarGrid.appendChild(dayButton);
    }

    const currentMonth = getCurrentNairobiMonth();

    previousAvailabilityMonth.disabled =
        availabilityMonth.getFullYear() === currentMonth.getFullYear() &&
        availabilityMonth.getMonth() === currentMonth.getMonth();
}

function renderAvailabilitySlotsForSelectedDate() {
    if (!availabilitySlotList) return;

    availabilitySlotList.replaceChildren();

    availabilitySelectedDateTitle.textContent =
        formatAvailabilitySelectedDate(selectedAvailabilityDate);

    if (!selectedAvailabilityDate) {
        availabilityMessage.textContent =
            "No available sessions have been published yet.";
        return;
    }

    const selectedDateSlots = availabilitySlots
        .filter(slot =>
            getAvailabilityDateKey(slot.startAt) === selectedAvailabilityDate
        )
        .sort((a, b) =>
            getAvailabilitySlotDate(a.startAt) -
            getAvailabilitySlotDate(b.startAt)
        );

    if (selectedDateSlots.length === 0) {
        availabilityMessage.textContent =
            "There are no available sessions on this date.";
        return;
    }

    availabilityMessage.textContent =
        `${selectedDateSlots.length} available session(s) on this date.`;

    selectedDateSlots.forEach(slot => {
        const slotCard = createElement("article", "client-availability-slot");

        const date = getAvailabilitySlotDate(slot.startAt);
        const endDate = getAvailabilitySlotDate(slot.endAt);
        const fee = Number(slot.consultationFee);

        const dateText = createElement(
            "p",
            "client-slot-date",
            date.toLocaleTimeString("en-KE", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Africa/Nairobi"
            })
        );

        const endText = createElement(
            "p",
            "client-slot-end",
            `Ends: ${endDate.toLocaleTimeString("en-KE", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Africa/Nairobi"
            })}`
        );

        const feeText = createElement(
            "p",
            "client-slot-fee",
            Number.isFinite(fee)
                ? `Consultation fee: KES ${fee.toLocaleString("en-KE")}`
                : "Consultation fee unavailable"
        );

        const selectButton = createElement(
            "button",
            "select-availability-slot",
            selectedAvailabilitySlot?.id === slot.id
                ? "Selected"
                : "Select this session"
        );

        selectButton.type = "button";

        if (selectedAvailabilitySlot?.id === slot.id) {
            selectButton.classList.add("selected");
        }

        selectButton.addEventListener("click", () => {
            selectedAvailabilitySlot = slot;

            if (bookAndPayButton) bookAndPayButton.disabled = Boolean(activeBookingId);
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Enter your M-Pesa number to request payment.";
            }

            selectedSlotSummary.textContent =
                `${formatAvailabilitySelectedDate(selectedAvailabilityDate)} \u2014 ` +
                `${date.toLocaleTimeString("en-KE", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: "Africa/Nairobi"
                })} \u2014 KES ${fee.toLocaleString("en-KE")}`;

            availabilitySlotList
                .querySelectorAll(".select-availability-slot")
                .forEach(button => {
                    button.textContent = "Select this session";
                    button.classList.remove("selected");
                });

            selectButton.textContent = "Selected";
            selectButton.classList.add("selected");
        });

        slotCard.append(dateText, endText, feeText, selectButton);
        availabilitySlotList.appendChild(slotCard);
    });
}

async function loadClientAvailability(lawyerId) {
    if (!lawyerId || !availabilitySlotList) return;

    availabilitySlots = [];
    availabilitySlotList.replaceChildren();

    availabilityMessage.textContent = "Loading available sessions...";

    renderAvailabilityCalendar();

    try {
        const idToken = await auth.currentUser.getIdToken();

        const response = await fetch(
            `/api/manage-lawyer-availability?lawyerId=${encodeURIComponent(lawyerId)}`,
            {
                method: "GET",
                headers: {
                    "Authorization": `Bearer ${idToken}`
                }
            }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.message || "Could not retrieve available sessions."
            );
        }

        availabilitySlots = Array.isArray(result.slots)
            ? result.slots
            : [];

        const availableDates = [
            ...new Set(
                availabilitySlots
                    .map(slot => getAvailabilityDateKey(slot.startAt))
                    .filter(Boolean)
            )
        ].sort();

        const todayKey = getAvailabilityDateKey(new Date());

        const futureDates = availableDates.filter(date => date >= todayKey);

        selectedAvailabilityDate = futureDates[0] || null;

        if (futureDates.length === 0) {
            availabilityMessage.textContent =
                "This lawyer has not published any available future sessions yet.";

            availabilitySelectedDateTitle.textContent = "No available dates";

            renderAvailabilityCalendar();
            return;
        }

        const [year, month] = futureDates[0].split("-").map(Number);
        availabilityMonth = new Date(year, month - 1, 1);

        renderAvailabilityCalendar();
        renderAvailabilitySlotsForSelectedDate();

    } catch (error) {
        console.error("Client availability loading error:", error);

        availabilityMessage.textContent =
            error.message ||
            "Unable to load available sessions. Please try again.";
    }
}

function delay(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function checkAppointmentBookingStatus(bookingId, idToken) {
    const response = await fetch(
        `/api/get-appointment-booking-status?bookingId=${encodeURIComponent(bookingId)}`,
        {
            method: "GET",
            headers: { Authorization: `Bearer ${idToken}` }
        }
    );

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to check payment status.");
    }

    return result;
}

async function monitorAppointmentPayment(bookingId, idToken) {
    for (let attempt = 0; attempt < 36; attempt++) {
        await delay(5000);

        let result;

        try {
            result = await checkAppointmentBookingStatus(bookingId, idToken);
        } catch (error) {
            console.warn("Payment status check failed:", error);
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Still checking your payment. Please do not make another payment.";
            }
            continue;
        }

        if (result.status === "paid") {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Payment verified! Your appointment has been confirmed.";
            }

            if (bookAndPayButton) bookAndPayButton.disabled = true;
            clearActiveBookingId();
            selectedAvailabilitySlot = null;

            if (selectedSlotSummary) {
                selectedSlotSummary.textContent = "Your appointment is confirmed. Select another session if needed.";
            }

            if (auth.currentUser) {
                await loadClientAppointments(auth.currentUser);
            }

            if (selectedAvailabilityLawyer) {
                await loadClientAvailability(selectedAvailabilityLawyer.uid);
            }

            return;
        }

        if (result.status === "paid_needs_review") {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Payment received but requires verification. Please contact HakiLink support. Do not pay again.";
            }
            return;
        }

        if (result.status === "cancelled") {
            clearActiveBookingId();
            selectedAvailabilitySlot = null;
            if (bookAndPayButton) bookAndPayButton.disabled = true;
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "This booking was cancelled. You can select another available session.";
            }
            if (selectedAvailabilityLawyer) {
                await loadClientAvailability(selectedAvailabilityLawyer.uid);
            }
            return;
        }

        if (["failed", "expired"].includes(result.status)) {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Payment was not completed. Refresh available sessions before trying again.";
            }

            clearActiveBookingId();
            selectedAvailabilitySlot = null;
            if (bookAndPayButton) bookAndPayButton.disabled = true;

            return;
        }

        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                result.status === "initiation_unknown"
                    ? "We are checking whether Safaricom received your payment request. Please do not retry yet."
                    : "Check your phone for the M-Pesa prompt and enter your PIN. Waiting for confirmation...";
        }
    }

    if (bookingPaymentMessage) {
        bookingPaymentMessage.textContent =
            "Confirmation is taking longer than expected. Booking reference: " +
            bookingId +
            ". Please do not make another payment until this booking is resolved.";
    }
}

async function cancelPendingAppointmentBooking() {
    if (!activeBookingId || !auth.currentUser || bookingCancellationInProgress) return;

    const bookingId = activeBookingId;
    const confirmed = window.confirm(
        "Cancel this unpaid booking? Its reserved session will be released so you can book again."
    );

    if (!confirmed) return;

    bookingCancellationInProgress = true;
    if (cancelPendingBookingButton) {
        cancelPendingBookingButton.disabled = true;
    }

    try {
        const idToken = await auth.currentUser.getIdToken();
        const response = await fetch("/api/cancel-appointment-booking", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({ bookingId })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(result.message || "Unable to cancel this booking.");
        }

        clearActiveBookingId();
        selectedAvailabilitySlot = null;

        if (selectedSlotSummary) {
            selectedSlotSummary.textContent = "Select an available session again.";
        }
        if (bookAndPayButton) bookAndPayButton.disabled = true;
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                "Your unpaid booking has been cancelled and its session released. You can now book another session.";
        }

        if (selectedAvailabilityLawyer) {
            await loadClientAvailability(selectedAvailabilityLawyer.uid);
        }

    } catch (error) {
        console.error("Appointment booking cancellation failed:", error);
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                error.message || "Unable to cancel this booking. Please try again.";
        }
    } finally {
        bookingCancellationInProgress = false;
        if (cancelPendingBookingButton) {
            cancelPendingBookingButton.disabled = false;
        }
    }
}

async function checkExistingAppointmentPayment() {
    if (!activeBookingId || !auth.currentUser) return;
    if (bookingPaymentInProgress) return;

    bookingPaymentInProgress = true;

    if (checkExistingPaymentButton) {
        checkExistingPaymentButton.disabled = true;
    }

    try {
        const idToken = await auth.currentUser.getIdToken();

        const result = await checkAppointmentBookingStatus(
            activeBookingId,
            idToken
        );

        if (result.status === "paid") {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Payment verified! Your appointment has been confirmed.";
            }

            clearActiveBookingId();
            await loadClientAppointments(auth.currentUser);
            selectedAvailabilitySlot = null;

            if (selectedSlotSummary) {
                selectedSlotSummary.textContent = "Your appointment is confirmed. Select another session if needed.";
            }

            if (bookAndPayButton) bookAndPayButton.disabled = true;

            if (selectedAvailabilityLawyer) {
                await loadClientAvailability(selectedAvailabilityLawyer.uid);
            }

        } else if (result.status === "paid_needs_review") {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Payment received but requires verification. Please contact HakiLink support. Do not pay again.";
            }

        } else if (result.status === "cancelled") {
            clearActiveBookingId();
            selectedAvailabilitySlot = null;
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "This booking was cancelled. You can now select another available session.";
            }
            if (selectedSlotSummary) {
                selectedSlotSummary.textContent = "Select an available session again.";
            }
            if (bookAndPayButton) bookAndPayButton.disabled = true;
            if (selectedAvailabilityLawyer) {
                await loadClientAvailability(selectedAvailabilityLawyer.uid);
            }

        } else if (["failed", "expired"].includes(result.status)) {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "The previous payment was not completed. Refresh available sessions before booking again.";
            }

            clearActiveBookingId();
            selectedAvailabilitySlot = null;

            if (selectedSlotSummary) {
                selectedSlotSummary.textContent =
                    "Select an available session again.";
            }

            if (bookAndPayButton) bookAndPayButton.disabled = true;

            if (selectedAvailabilityLawyer) {
                await loadClientAvailability(selectedAvailabilityLawyer.uid);
            }

        } else {
            if (bookingPaymentMessage) {
                bookingPaymentMessage.textContent =
                    "Your payment is still pending. Check your phone for the M-Pesa prompt. Do not submit another payment.";
            }
        }

    } catch (error) {
        console.error("Existing payment status check failed:", error);

        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                error.message || "Unable to check payment status. Please try again.";
        }

    } finally {
        bookingPaymentInProgress = false;

        if (checkExistingPaymentButton) {
            checkExistingPaymentButton.disabled = false;
        }
    }
}
async function submitAppointmentBooking() {
    if (bookingPaymentInProgress) return;

    if (activeBookingId) {
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                "An existing booking is awaiting payment resolution. Check its status before starting another payment.";
        }

        if (checkExistingPaymentButton) {
            checkExistingPaymentButton.hidden = false;
        }

        if (bookAndPayButton) bookAndPayButton.disabled = true;
        return;
    }

    if (!auth.currentUser || !selectedAvailabilityLawyer || !selectedAvailabilitySlot) {
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                "Please select an available session first.";
        }
        return;
    }

    const phoneNumber = bookingMpesaPhone?.value.trim() || "";

    if (!/^(?:07|01)\d{8}$|^254(?:7|1)\d{8}$/.test(phoneNumber)) {
        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                "Enter a valid Kenyan M-Pesa number, e.g. 0712345678.";
        }
        bookingMpesaPhone?.focus();
        return;
    }

    bookingPaymentInProgress = true;
    if (bookAndPayButton) bookAndPayButton.disabled = true;

    if (bookingPaymentMessage) {
        bookingPaymentMessage.textContent = "Starting your secure booking...";
    }

    try {
        const idToken = await auth.currentUser.getIdToken();

        const response = await fetch("/api/create-appointment-booking", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify({
                slotId: selectedAvailabilitySlot.id,
                phoneNumber
            })
        });

        const result = await response.json();

        if (!response.ok || !result.success || !result.bookingId) {
            throw new Error(result.message || "Unable to start your booking.");
        }

        saveActiveBookingId(result.bookingId);

        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                "Payment request received. Check your phone for the M-Pesa prompt.";
        }

        await monitorAppointmentPayment(result.bookingId, idToken);

    } catch (error) {
        console.error("Appointment booking error:", error);

        if (bookingPaymentMessage) {
            bookingPaymentMessage.textContent =
                error.message || "Unable to start your booking.";
        }

        if (bookAndPayButton) {
            bookAndPayButton.disabled = !selectedAvailabilitySlot;
        }

    } finally {
        bookingPaymentInProgress = false;
    }
}

if (bookAndPayButton) {
    bookAndPayButton.addEventListener("click", submitAppointmentBooking);
}

if (checkExistingPaymentButton) {
    checkExistingPaymentButton.addEventListener(
        "click",
        checkExistingAppointmentPayment
    );
}

if (cancelPendingBookingButton) {
    cancelPendingBookingButton.addEventListener(
        "click",
        cancelPendingAppointmentBooking
    );
}
function closeAvailabilitySelection() {
    if (availabilityModal) {
        availabilityModal.hidden = true;
    }

    selectedAvailabilityLawyer = null;
    selectedAvailabilitySlot = null;
    selectedAvailabilityDate = null;
    availabilitySlots = [];
    availabilityMonth = null;

    if (availabilitySlotList) availabilitySlotList.replaceChildren();
    if (availabilityCalendarGrid) availabilityCalendarGrid.replaceChildren();

    if (selectedSlotSummary) {
        selectedSlotSummary.textContent = "No session selected.";
    if (bookingMpesaPhone) bookingMpesaPhone.value = "";
    if (bookAndPayButton) bookAndPayButton.disabled = true;
    if (bookingPaymentMessage) {
        bookingPaymentMessage.textContent = "Select a session to continue.";
    }

    }

    if (availabilityMessage) {
        availabilityMessage.textContent = "";
    }
}

if (previousAvailabilityMonth) {
    previousAvailabilityMonth.addEventListener("click", () => {
        if (!availabilityMonth) return;

        const currentMonth = getCurrentNairobiMonth();

        const previousMonth = new Date(
            availabilityMonth.getFullYear(),
            availabilityMonth.getMonth() - 1,
            1
        );

        if (previousMonth < currentMonth) return;

        availabilityMonth = previousMonth;
        renderAvailabilityCalendar();
    });
}

if (nextAvailabilityMonth) {
    nextAvailabilityMonth.addEventListener("click", () => {
        if (!availabilityMonth) return;

        availabilityMonth = new Date(
            availabilityMonth.getFullYear(),
            availabilityMonth.getMonth() + 1,
            1
        );

        renderAvailabilityCalendar();
    });
}
if (closeAvailabilityModal) {
    closeAvailabilityModal.addEventListener(
        "click",
        closeAvailabilitySelection
    );
}


if (availabilityModal) {
    availabilityModal.addEventListener("click", (event) => {
        if (event.target === availabilityModal) {
            closeAvailabilitySelection();
        }
    });
}


document.addEventListener("keydown", (event) => {
    if (
        event.key === "Escape" &&
        availabilityModal &&
        !availabilityModal.hidden
    ) {
        closeAvailabilitySelection();
    }
});

// OPEN CONSULTATION REQUEST MODAL
// ============================================

function openConsultationModal(lawyer) {
    if (!currentClient) {
        alert("Please log in to request a consultation.");
        return;
    }

    if (
        !consultationModal ||
        !consultationForm ||
        !selectedLawyerName ||
        !consultationFormMessage ||
        !consultationSubject
    ) {
        console.error(
            "Consultation modal elements are missing from client-dashboard.html."
        );

        alert(
            "The consultation form is not available. Please check the dashboard HTML."
        );

        return;
    }

    // The document ID in publicLawyers must be the lawyer's Auth UID.
    selectedLawyer = {
        ...lawyer,
        uid: lawyer.uid || lawyer.id
    };

    selectedLawyerName.textContent = lawyer.fullName;

    consultationForm.reset();
    consultationFormMessage.textContent = "";

    consultationModal.hidden = false;
    consultationSubject.focus();
}


// ============================================
// CLOSE CONSULTATION REQUEST MODAL
// ============================================

function closeRequestModal() {
    if (!consultationModal) {
        return;
    }

    consultationModal.hidden = true;
    selectedLawyer = null;

    if (consultationFormMessage) {
        consultationFormMessage.textContent = "";
    }
}


if (closeConsultationModal) {
    closeConsultationModal.addEventListener(
        "click",
        closeRequestModal
    );
}


if (consultationModal) {
    consultationModal.addEventListener("click", (event) => {
        if (event.target === consultationModal) {
            closeRequestModal();
        }
    });
}


document.addEventListener("keydown", (event) => {
    if (
        event.key === "Escape" &&
        consultationModal &&
        !consultationModal.hidden
    ) {
        closeRequestModal();
    }
});


// ============================================
// SUBMIT CONSULTATION REQUEST
// ============================================

if (consultationForm) {
    consultationForm.addEventListener(
        "submit",
        async (event) => {
            event.preventDefault();

            if (!currentClient || !selectedLawyer) {
                if (consultationFormMessage) {
                    consultationFormMessage.textContent =
                        "Please sign in and select a lawyer first.";
                }

                return;
            }

            const subject = consultationSubject.value.trim();
            const description =
                consultationDescription.value.trim();

            if (!subject || !description) {
                consultationFormMessage.textContent =
                    "Please complete both fields.";

                return;
            }

            if (subject.length > 120 || description.length > 3000) {
                consultationFormMessage.textContent =
                    "Your subject or description is too long.";

                return;
            }

            submitConsultationRequest.disabled = true;
            submitConsultationRequest.textContent = "Submitting...";

            try {
                const lawyerId = selectedLawyer.uid;

                if (!lawyerId) {
                    throw new Error(
                        "The selected lawyer does not have a valid UID."
                    );
                }

                const requestRef = await addDoc(
                        collection(db, "consultationRequests"),
                        {
                            lawyerId: selectedLawyer.uid,
                            clientId: currentClient.uid,
                            clientName: currentClientName,
                            subject: subject,
                            description: description,
                            status: "pending",
                            requestedAt: serverTimestamp()
                        }
                    );

                    // Notify the assigned lawyer.
                    try {

                        await setDoc(
                            doc(
                                db,
                                "notifications",
                                `${requestRef.id}_consultation_request`
                            ),
                            {
                                recipientId: selectedLawyer.uid,
                                senderId: currentClient.uid,
                                title: "New consultation request",
                                message: `${currentClientName} has sent you a consultation request.`,
                                type: "consultation_request",
                                relatedId: requestRef.id,
                                isRead: false,
                                createdAt: serverTimestamp()
                            }
                        );

                    } catch (notificationError) {

                        console.error(
                            "Consultation was submitted, but notification failed:",
                            notificationError
                        );

                    }

                consultationFormMessage.textContent =
                    "Request submitted successfully!";

                // Refresh the client's request list and statistics.
                await loadClientRequests();

                // Close the form after a successful submission.
                setTimeout(() => {
                    closeRequestModal();
                }, 1000);

            } catch (error) {
                console.error(
                    "Consultation request error:",
                    error
                );

                consultationFormMessage.textContent =
                    error.code === "permission-denied"
                        ? "Permission denied. Please check your Firestore security rules."
                        : "Could not submit your request. Please try again.";
            } finally {
                submitConsultationRequest.disabled = false;
                submitConsultationRequest.textContent =
                    "Submit Request â†’";
            }
        }
    );
}


// ============================================
// LOAD THE CLIENT'S CONSULTATION REQUESTS
// ============================================

async function loadClientRequests() {
    if (!requestsCard || !currentClient) {
        return;
    }

    try {
        const requestsQuery = query(
            collection(db, "consultationRequests"),
            where("clientId", "==", currentClient.uid)
        );

        const snapshot = await getDocs(requestsQuery);

        clientRequests = snapshot.docs.map((item) => ({
            id: item.id,
            ...item.data()
        }));

        clientRequests.sort((a, b) => {
            const dateA = a.requestedAt?.toMillis?.() || 0;
            const dateB = b.requestedAt?.toMillis?.() || 0;

            return dateB - dateA;
        });

        // Update dashboard statistics.
        const activeRequests = clientRequests.filter(
            (request) =>
                ["pending", "accepted"].includes(request.status)
        ).length;

        const activeRequestsElement =
            document.getElementById("activeRequests");

        const consultationsElement =
            document.getElementById("consultations");

        if (activeRequestsElement) {
            activeRequestsElement.textContent = activeRequests;
        }

        if (consultationsElement) {
            consultationsElement.textContent =
                clientRequests.filter(
                    (request) => request.status === "accepted"
                ).length;
        }

        // Render the request cards.
        requestsCard.replaceChildren();

        if (clientRequests.length === 0) {
            const empty = createElement("div", "empty-state");

            const heading = createElement(
                "h3",
                "",
                "No legal requests yet"
            );

            const paragraph = createElement(
                "p",
                "",
                "When you request assistance from a lawyer, your requests will appear here."
            );

            const link = createElement(
                "a",
                "secondary-button",
                "Find a Lawyer"
            );

            link.href = "#find-lawyer";

            empty.append(heading, paragraph, link);
            requestsCard.appendChild(empty);

            return;
        }

        clientRequests.forEach((request) => {
            const card = createElement(
                "article",
                "client-request-card"
            );

            const heading = createElement(
                "h3",
                "",
                request.subject || "Consultation request"
            );

            const status = createElement(
                "span",
                `request-status status-${request.status || "pending"}`,
                formatStatus(request.status)
            );

            const description = createElement(
                "p",
                "request-description",
                request.description || "No description provided."
            );

            const lawyerName = lawyers.find(
                (lawyer) =>
                    lawyer.id === request.lawyerId ||
                    lawyer.uid === request.lawyerId
            )?.fullName;

            const lawyer = createElement(
                "p",
                "request-lawyer",
                `Lawyer: ${lawyerName || "HakiLink legal professional"}`
            );

            const date = createElement(
                "p",
                "request-date",
                `Submitted: ${formatDate(request.requestedAt)}`
            );

            const details = createElement(
                "div",
                "client-request-details"
            );

            details.append(
                status,
                lawyer,
                date
            );

           
            card.append(
                heading,
                description,
                details
            );

            // Show the lawyer's feedback when one has been provided.
            if (
                typeof request.lawyerFeedback === "string" &&
                request.lawyerFeedback.trim()
            ) {
                const feedbackBox = createElement(
                    "div",
                    "lawyer-feedback"
                );

                const feedbackHeading = createElement(
                    "h4",
                    "",
                    "Lawyer's Feedback"
                );

                const feedbackMessage = createElement(
                    "p",
                    "",
                    request.lawyerFeedback
                );

                feedbackBox.append(
                    feedbackHeading,
                    feedbackMessage
                );

                card.appendChild(feedbackBox);
            }

            requestsCard.appendChild(card);

        });

    } catch (error) {
        console.error(
            "Could not load client consultation requests:",
            error
        );

        requestsCard.replaceChildren(
            createElement(
                "p",
                "empty-state",
                "Your requests could not be loaded. Please refresh the page and try again."
            )
        );
    }
}


// ============================================
// SEARCH AND PRACTICE-AREA FILTERS
// ============================================

if (lawyerSearch) {
    lawyerSearch.addEventListener("input", renderLawyers);
}

if (practiceFilter) {
    practiceFilter.addEventListener("change", renderLawyers);
}


// ============================================
// CLIENT DASHBOARD NAVIGATION
// ============================================

document.querySelectorAll(".sidebar-nav a").forEach((link) => {
    link.addEventListener("click", () => {
        document.querySelectorAll(".sidebar-nav a").forEach((item) => {
            item.classList.remove("active");
        });

        link.classList.add("active");

        // Scroll to the selected dashboard section.
        const href = link.getAttribute("href");

        if (href && href.startsWith("#") && href.length > 1) {
            const section = document.querySelector(href);

            if (section) {
                section.scrollIntoView({
                    behavior: "smooth",
                    block: "start"
                });
            }
        }
    });
});


async function loadClientAppointments(user) {
    const appointmentsList = document.getElementById("clientAppointmentsList");
    const appointmentCount = document.getElementById("appointmentNavCount");

    if (!appointmentsList) return;

    appointmentsList.innerHTML = `
        <div class="empty-state">
            <h3>Loading appointments...</h3>
        </div>
    `;

    try {
        const appointmentsQuery = query(
            collection(db, "appointments"),
            where("clientId", "==", user.uid)
        );

        const snapshot = await getDocs(appointmentsQuery);

        const appointments = snapshot.docs.map((appointmentDoc) => ({
            id: appointmentDoc.id,
            ...appointmentDoc.data()
        }));

        appointments.sort((a, b) => {
            const dateA = a.dateTime?.toMillis?.() ?? 0;
            const dateB = b.dateTime?.toMillis?.() ?? 0;
            return dateA - dateB;
        });

        if (appointmentCount) {
            appointmentCount.textContent = appointments.length;
        }

        if (appointments.length === 0) {
            appointmentsList.innerHTML = `
                <div class="empty-state">
                    <h3>No appointments yet</h3>
                    <p>Appointments scheduled by your lawyers will appear here.</p>
                </div>
            `;
            return;
        }

        appointmentsList.innerHTML = "";

        appointments.forEach((appointment) => {
            const lawyer = lawyers.find(
                (item) => item.id === appointment.lawyerId
            );

            const appointmentDate = appointment.dateTime?.toDate
                ? appointment.dateTime.toDate().toLocaleString()
                : "Date not available";

            const card = document.createElement("div");
            card.className = "appointment-card";

            const title = document.createElement("h3");
            title.textContent =
                appointment.title || "Client consultation";

            const lawyerName = document.createElement("p");
            lawyerName.textContent =
                `Lawyer: ${lawyer?.fullName || "Your lawyer"}`;

            const date = document.createElement("p");
            date.textContent = `Date and time: ${appointmentDate}`;

            const status = document.createElement("p");
            status.textContent =
                `Status: ${appointment.status || "Scheduled"}`;

            card.append(title, lawyerName, date, status);

            // Show review confirmation if already reviewed.
            if (appointment.reviewSubmitted === true) {
                const reviewedMessage = document.createElement("p");
                reviewedMessage.className = "review-submitted-message";
                reviewedMessage.textContent =
                    "Thank you! You have already reviewed this lawyer.";

                card.appendChild(reviewedMessage);
            }

            // Only completed and unreviewed appointments can be rated.
            else if (appointment.status === "completed") {
                const reviewHeading = document.createElement("h4");
                reviewHeading.textContent = "Rate your consultation";

                const reviewForm = document.createElement("form");
                reviewForm.className = "lawyer-review-form";

                const ratingLabel = document.createElement("label");
                ratingLabel.textContent = "Your rating";

                const ratingSelect = document.createElement("select");
                ratingSelect.required = true;
                ratingSelect.className = "review-rating";

                const ratingPlaceholder = document.createElement("option");
                ratingPlaceholder.value = "";
                ratingPlaceholder.textContent = "Select a rating";
                ratingPlaceholder.disabled = true;
                ratingPlaceholder.selected = true;

                ratingSelect.appendChild(ratingPlaceholder);

                [5, 4, 3, 2, 1].forEach((value) => {
                    const option = document.createElement("option");
                    option.value = value;
                    option.textContent =
                        `${"\u2605".repeat(value)} (${value}/5)`;
                    ratingSelect.appendChild(option);
                });

                const commentLabel = document.createElement("label");
                commentLabel.textContent = "Your feedback (optional)";

                const commentInput = document.createElement("textarea");
                commentInput.placeholder =
                    "Share your experience with this lawyer...";
                commentInput.maxLength = 1000;
                commentInput.rows = 3;
                commentInput.className = "review-comment";

                const submitButton = document.createElement("button");
                submitButton.type = "submit";
                submitButton.textContent = "Submit Review";
                submitButton.className = "submit-review-button";

                const feedback = document.createElement("p");
                feedback.className = "review-form-feedback";

                reviewForm.append(
                    ratingLabel,
                    ratingSelect,
                    commentLabel,
                    commentInput,
                    submitButton,
                    feedback
                );

                reviewForm.addEventListener("submit", async (event) => {
                    event.preventDefault();

                    const rating = Number(ratingSelect.value);

                    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
                        feedback.textContent = "Please select a rating.";
                        return;
                    }

                    submitButton.disabled = true;
                    submitButton.textContent = "Submitting...";
                    feedback.textContent = "";

                    try {
                        const idToken = await user.getIdToken();

                        const response = await fetch(
                            "/api/submit-lawyer-review",
                            {
                                method: "POST",
                                headers: {
                                    "Content-Type": "application/json",
                                    "Authorization": `Bearer ${idToken}`
                                },
                                body: JSON.stringify({
                                    appointmentId: appointment.id,
                                    rating,
                                    comment: commentInput.value.trim()
                                })
                            }
                        );

                        const result = await response.json();

                        if (!response.ok || !result.success) {
                            throw new Error(
                                result.message || "Review submission failed."
                            );
                        }

                        appointment.reviewSubmitted = true;

                        const reviewedMessage =
                            document.createElement("p");

                        reviewedMessage.className =
                            "review-submitted-message";

                        reviewedMessage.textContent =
                            "Thank you! Your review has been submitted.";

                        reviewForm.replaceWith(reviewedMessage);

                        // Refresh verified lawyer profiles and their ratings.
                        await loadLawyers();

                    } catch (error) {
                        console.error("Review submission error:", error);

                        feedback.textContent =
                            error.message || "Could not submit your review.";

                        submitButton.disabled = false;
                        submitButton.textContent = "Submit Review";
                    }
                });

                card.append(reviewHeading, reviewForm);
            }

            appointmentsList.appendChild(card);
        });

    } catch (error) {
        console.error("Error loading client appointments:", error);

        appointmentsList.innerHTML = `
            <div class="empty-state">
                <h3>Unable to load appointments</h3>
                <p>Please refresh the page and try again.</p>
            </div>
        `;
    }
}

/* ============================================
   CLIENT MESSAGING SYSTEM
============================================ */

// Prevent HTML from being interpreted as markup
function escapeMessageHTML(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}


// Format message/conversation time
function formatMessageTime(timestamp) {
    if (!timestamp || !timestamp.toDate) return "";

    return timestamp.toDate().toLocaleString([], {
        hour: "2-digit",
        minute: "2-digit",
        day: "numeric",
        month: "short"
    });
}


// Listen for conversations belonging to the logged-in client
function listenForClientConversations() {
    if (!currentClient) return;

    if (unsubscribeConversations) {
        unsubscribeConversations();
    }

    const conversationsQuery = query(
        collection(db, "conversations"),
        where("clientId", "==", currentClient.uid)
    );

    unsubscribeConversations = onSnapshot(
        conversationsQuery,
        snapshot => {
            conversations = snapshot.docs.map(document => ({
                id: document.id,
                ...document.data()
            }));

            conversations.sort((a, b) => {
                const timeA = a.updatedAt?.toMillis?.() || 0;
                const timeB = b.updatedAt?.toMillis?.() || 0;

                return timeB - timeA;
            });

            function getClientUnreadCount() {
                return conversations.reduce((total, conversation) => {
                    return total + (Number(conversation.clientUnreadCount) || 0);
                }, 0);
            }
            renderClientConversations();

            const count = document.getElementById("messagesCount");
            const navCount = document.getElementById("messagesNavCount");
            const conversationCount = document.getElementById("conversationCount");

           if (count) {
                count.textContent = conversations.length;
            }

            // Show unread messages, not total conversations.
            if (navCount) {
                navCount.textContent = getClientUnreadCount();
            }

            if (conversationCount) {
                conversationCount.textContent = conversations.length;
            }

            // Refresh the selected conversation header when its details change
            if (selectedConversationId) {
                const selected = conversations.find(
                    conversation => conversation.id === selectedConversationId
                );

                if (selected) {
                    updateClientChatHeader(selected);
                }
            }
        },
        error => {
            console.error("Error loading conversations:", error);
        }
    );
}


// Display conversations in the sidebar
function renderClientConversations() {
    const list = document.getElementById("conversationsList");

    if (!list) return;

    const searchInput = document.getElementById("conversationSearch");
    const searchTerm = searchInput?.value.toLowerCase().trim() || "";

    const filtered = conversations.filter(conversation =>
        (conversation.lawyerName || "Lawyer")
            .toLowerCase()
            .includes(searchTerm)
    );

    if (filtered.length === 0) {
        list.innerHTML = `
            <div class="messages-empty">
                <span>\u2696\uFE0F</span>
                <h4>No conversations found</h4>
                <p>Your conversations with lawyers will appear here.</p>
            </div>
        `;
        return;
    }

    list.innerHTML = filtered.map(conversation => {
        const lawyerName = escapeMessageHTML(
            conversation.lawyerName || "Lawyer"
        );

        const lastMessage = escapeMessageHTML(
            conversation.lastMessage || "Start a conversation"
        );

        const active = conversation.id === selectedConversationId
            ? "active"
            : "";
            const unread = Number(conversation.clientUnreadCount) || 0;

            const unreadBadge = unread > 0
                ? `<span class="conversation-unread-count">
                    ${unread > 99 ? "99+" : unread}
                </span>`
                : "";

            const unreadClass = unread > 0 ? "has-unread" : "";

        return `
            <div class="conversation-item ${active} ${unreadClass}"
                 data-conversation-id="${escapeMessageHTML(conversation.id)}">

                <div class="conversation-avatar">
                    ${lawyerName.charAt(0).toUpperCase()}
                </div>

                <div class="conversation-details">
                    <h4>${lawyerName}</h4>
                    <p>${lastMessage}</p>
                </div>
                ${unreadBadge}
            </div>
        `;
    }).join("");
}


// Update the chat header
function updateClientChatHeader(conversation) {
    const header = document.getElementById("chatHeader");

    if (!header) return;

    const lawyerName = escapeMessageHTML(
        conversation.lawyerName || "Lawyer"
    );

    header.innerHTML = `
        <div class="chat-placeholder">
            <span>\u2696\uFE0F</span>
            <div>
                <h3>${lawyerName}</h3>
                <p>Secure conversation with your legal professional</p>
            </div>
        </div>
    `;
}


// Open a selected conversation
async function selectClientConversation(conversation) {
    selectedConversationId = conversation.id;

    // Reset the client's unread message count.
    conversation.clientUnreadCount = 0;

    renderClientConversations();

    try {
        await updateDoc(
            doc(db, "conversations", conversation.id),
            {
                clientUnreadCount: 0
            }
        );
    } catch (error) {
        console.error(
            "Could not reset client unread count:",
            error
        );
    }

    renderClientConversations();
    updateClientChatHeader(conversation);

    const input = document.getElementById("messageInput");
    const button = document.getElementById("sendMessageButton");

    if (input) {
        input.disabled = false;
        input.placeholder = "Type your message...";
    }

    if (button) button.disabled = false;

    // Stop listening to the previously selected conversation
    if (unsubscribeMessages) {
        unsubscribeMessages();
    }

    const messagesQuery = query(
        collection(db, "conversations", conversation.id, "messages"),
        orderBy("createdAt", "asc")
    );

    unsubscribeMessages = onSnapshot(
        messagesQuery,
        snapshot => {
            renderClientMessages(snapshot.docs);
        },
        error => {
            console.error("Error loading messages:", error);
        }
    );
}


// Display messages
function renderClientMessages(messageDocs) {
    const messagesList = document.getElementById("messagesList");

    if (!messagesList) return;

    if (messageDocs.length === 0) {
        messagesList.innerHTML = `
            <div class="messages-empty">
                <span>\u2709\uFE0F</span>
                <h4>No messages yet</h4>
                <p>Send a message to start the conversation.</p>
            </div>
        `;
        return;
    }

    messagesList.innerHTML = messageDocs.map(document => {
        const message = document.data();

        const mine = message.senderId === currentClient.uid;
        const messageClass = mine ? "mine" : "";

        return `
            <div class="message-bubble ${messageClass}">
                <p>${escapeMessageHTML(message.text || "")}</p>
                <small>${formatMessageTime(message.createdAt)}</small>
            </div>
        `;
    }).join("");

    messagesList.scrollTop = messagesList.scrollHeight;
}


// Start a conversation with a lawyer
async function startConversationWithLawyer(lawyer) {
    if (!currentClient || !lawyer) return;

    const lawyerId = lawyer.uid || lawyer.id;

    if (!lawyerId) {
        alert("Unable to identify this lawyer's account.");
        return;
    }

    try {
        let conversation = conversations.find(item =>
            item.lawyerId === lawyerId
        );

        // Check Firestore as well in case the list has not loaded yet
        if (!conversation) {
            const existingQuery = query(
                collection(db, "conversations"),
                where("clientId", "==", currentClient.uid),
                where("lawyerId", "==", lawyerId)
            );

            const existingSnapshot = await getDocs(existingQuery);

            if (!existingSnapshot.empty) {
                const existingDoc = existingSnapshot.docs[0];

                conversation = {
                    id: existingDoc.id,
                    ...existingDoc.data()
                };
            }
        }

        // Create a conversation if one does not already exist
        if (!conversation) {
            const lawyerName =
                lawyer.fullName ||
                lawyer.name ||
                lawyer.firmName ||
                lawyer.lawFirmName ||
                "Lawyer";

            const conversationRef = await addDoc(
                collection(db, "conversations"),
                {
                    lawyerId: lawyerId,
                    clientId: currentClient.uid,
                    clientName: currentClientName || "Client",
                    lawyerName: lawyerName,
                    lastMessage: "",
                    updatedAt: serverTimestamp()
                }
            );

            conversation = {
                id: conversationRef.id,
                lawyerId: lawyerId,
                clientId: currentClient.uid,
                clientName: currentClientName || "Client",
                lawyerName: lawyerName
            };
        }

        // Open the Messages section
        const messagesSection = document.getElementById("messages");

        if (messagesSection) {
            messagesSection.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }

        selectClientConversation(conversation);

    } catch (error) {
        console.error("Error starting conversation:", error);
        alert("Unable to start conversation. Please try again.");
    }
}


// Send a message
async function sendClientMessage(event) {
    event.preventDefault();

    if (!currentClient || !selectedConversationId) return;

    const input = document.getElementById("messageInput");
    const button = document.getElementById("sendMessageButton");

    const text = input.value.trim();

    if (!text) return;

    button.disabled = true;

    try {
        const conversationRef = doc(
            db,
            "conversations",
            selectedConversationId
        );

        // Save the message in the conversation's messages subcollection
        await addDoc(
            collection(
                db,
                "conversations",
                selectedConversationId,
                "messages"
            ),
            {
                senderId: currentClient.uid,
                text: text,
                createdAt: serverTimestamp()
            }
        );

        // Update the conversation preview and activity time
        await updateDoc(conversationRef, {
            lastMessage: text,
            updatedAt: serverTimestamp(),
            lawyerUnreadCount: increment(1)
        });

        input.value = "";

    } catch (error) {
        console.error("Error sending message:", error);
        alert("Message could not be sent. Please try again.");
    } finally {
        button.disabled = false;
        input.focus();
    }
}


// Connect messaging interface events

function initializeClientMessaging() {
    const conversationsList =
        document.getElementById("conversationsList");

    const messageForm =
        document.getElementById("messageForm");

    const conversationSearch =
        document.getElementById("conversationSearch");

    // Handle conversation selection
    conversationsList?.addEventListener("click", event => {

        const clickedElement = event.target.closest(
            ".conversation-item"
        );

        if (!clickedElement) return;

        const conversationId =
            clickedElement.dataset.conversationId;

        const selectedConversation = conversations.find(
            conversation => conversation.id === conversationId
        );

        if (selectedConversation) {
            selectClientConversation(selectedConversation);
        }
    });

    // Handle message submission
    messageForm?.addEventListener(
        "submit",
        sendClientMessage
    );

    // Search conversations
    conversationSearch?.addEventListener(
        "input",
        renderClientConversations
    );

    // Start listening for conversations
    listenForClientConversations();
}


// ============================================
// AUTHENTICATION STATE
// ============================================

onAuthStateChanged(auth, async (user) => {
    if (!user) {
        currentClient = null;
        window.location.href = "../pages/login.html";
        return;
    }

    await loadClientProfile(user);
    restoreActiveBookingId(user);
    listenForClientNotifications(user);

    if (!currentClient) {
        return;
    }
    await loadAiChatHistory(user);

    // Start the client messaging system
    initializeClientMessaging();
    // Load the lawyer directory and the client's requests.
    await Promise.all([
        loadLawyers(),
        loadClientRequests(),
        loadClientAppointments(user)
    ]);
});


// ============================================
// LOGOUT
// ============================================

if (logoutButton) {
    logoutButton.addEventListener("click", async () => {
        try {
            await signOut(auth);
            window.location.href = "../pages/login.html";
        } catch (error) {
            console.error("Logout error:", error);

            alert("Unable to log out. Please try again.");
        }
    });
}
// ============================================
// MOBILE HAMBURGER MENU
// ============================================


// ============================================
// MOBILE HAMBURGER MENU
// ============================================

const menuButton = document.getElementById("menuButton");
const sidebar = document.getElementById("sidebar");

function closeSidebar() {
    if (!sidebar || !menuButton) return;

    sidebar.classList.remove("open");
    menuButton.setAttribute("aria-expanded", "false");
}

function toggleSidebar() {
    if (!sidebar || !menuButton) return;

    const isOpen = sidebar.classList.toggle("open");

    menuButton.setAttribute(
        "aria-expanded",
        String(isOpen)
    );
}

if (menuButton && sidebar) {

    // Open and close using the hamburger button
    menuButton.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleSidebar();
    });

    // Close when clicking outside the sidebar
    document.addEventListener("click", (event) => {
        if (
            sidebar.classList.contains("open") &&
            !sidebar.contains(event.target) &&
            !menuButton.contains(event.target)
        ) {
            closeSidebar();
        }
    });

    // Close when a navigation link is selected
    sidebar.querySelectorAll(".sidebar-nav a").forEach((link) => {
        link.addEventListener("click", () => {
            closeSidebar();
        });
    });

    // Close when Escape is pressed
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            closeSidebar();
        }
    });

}

// ============================================
// HAKILINK AI LEGAL ASSISTANT
// ============================================

const aiChatForm = document.getElementById("aiChatForm");
const aiChatInput = document.getElementById("aiChatInput");
const aiChatMessages = document.getElementById("aiChatMessages");
const aiChatStatus = document.getElementById("aiChatStatus");
const aiSendButton = document.getElementById("aiSendButton");
const clearAiChatButton = document.getElementById("clearAiChat");

function addAiChatMessage(message, sender) {
    if (!aiChatMessages) return;

    const messageElement = document.createElement("div");
    messageElement.className = `ai-message ${sender === "user" ? "user-message" : "assistant-message"}`;

    const avatar = document.createElement("div");
    avatar.className = "ai-message-avatar";
    avatar.textContent = sender === "user" ? "YOU" : "AI";

    const content = document.createElement("div");
    content.className = "ai-message-content";

    const name = document.createElement("strong");
    name.textContent = sender === "user" ? "You" : "HakiLink AI";

    const responseBody = document.createElement("div");
    responseBody.className = "ai-message-body";
    renderAiMarkdown(responseBody, message);

    content.appendChild(name);
    content.appendChild(responseBody);

    messageElement.appendChild(avatar);
    messageElement.appendChild(content);

    aiChatMessages.appendChild(messageElement);
    aiChatMessages.scrollTop = aiChatMessages.scrollHeight;

    return messageElement;
}

let aiChatHistoryLoadedFor = null;

async function loadAiChatHistory(user) {
    if (!user || !aiChatMessages) return;
    if (aiChatHistoryLoadedFor === user.uid) return;

    try {
        const idToken = await user.getIdToken();

        const response = await fetch("/api/get-ai-chat-history", {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${idToken}`
            }
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Unable to load chat history.");
        }

        if (Array.isArray(data.messages) && data.messages.length > 0) {
            aiChatMessages.replaceChildren();

            data.messages.forEach((message) => {
                if (typeof message.text !== "string") return;

                const sender = message.role === "user" ? "user" : "assistant";
                addAiChatMessage(message.text, sender);
            });
        }

        aiChatHistoryLoadedFor = user.uid;
        aiChatStatus.textContent = "";

    } catch (error) {
        console.error("AI chat history loading error:", error);
        aiChatStatus.textContent = "Previous chat history could not be loaded.";
    }
}
if (aiChatForm && aiChatInput && aiChatMessages && aiSendButton) {

    aiChatForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const message = aiChatInput.value.trim();

        if (!message) return;

        if (message.length > 4000) {
            aiChatStatus.textContent = "Your question must not exceed 4,000 characters.";
            return;
        }

        const user = auth.currentUser;

        if (!user) {
            aiChatStatus.textContent = "Please sign in again to use the AI assistant.";
            return;
        }

        addAiChatMessage(message, "user");

        aiChatInput.value = "";
        aiChatStatus.textContent = "HakiLink AI is preparing your response...";
        aiSendButton.disabled = true;

        let loadingMessage = null;

        try {
            loadingMessage = addAiChatMessage("Thinking... please wait.", "assistant");

            const idToken = await user.getIdToken();

            const response = await fetch("/api/ai-legal-assistant", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${idToken}`
                },
                body: JSON.stringify({ message })
            });

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(
                    data.message || "Unable to get a response from the AI assistant."
                );
            }

            if (loadingMessage) {
                loadingMessage.remove();
            }

            addAiChatMessage(
                data.answer || "I could not generate a response. Please try again.",
                "assistant"
            );

            aiChatStatus.textContent = "";

        } catch (error) {
            console.error("HakiLink AI Assistant Error:", error);

            if (loadingMessage) {
                loadingMessage.remove();
            }

            aiChatStatus.textContent =
                error.message || "Something went wrong. Please try again.";

        } finally {
            aiSendButton.disabled = false;
            aiChatInput.focus();
        }
    });

    // Enter sends the message; Shift + Enter creates a new line.
    aiChatInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            aiChatForm.requestSubmit();
        }
    });

    // Clear the conversation.
    if (clearAiChatButton) {
        clearAiChatButton.addEventListener("click", async () => {
            const user = auth.currentUser;

            if (!user) {
                aiChatStatus.textContent = "Please sign in again to clear your history.";
                return;
            }

            clearAiChatButton.disabled = true;
            aiSendButton.disabled = true;
            aiChatStatus.textContent = "Clearing your saved conversation...";

            try {
                const idToken = await user.getIdToken();

                const response = await fetch("/api/get-ai-chat-history", {
                    method: "DELETE",
                    headers: {
                        "Authorization": `Bearer ${idToken}`
                    }
                });

                const data = await response.json();

                if (!response.ok || !data.success) {
                    throw new Error(data.message || "Unable to clear chat history.");
                }

                aiChatMessages.replaceChildren();

                addAiChatMessage(
                    "Hello! I'm your HakiLink AI Legal Assistant. I can help you understand Kenyan laws, legal procedures, contracts, and general legal concepts. What would you like to know?",
                    "assistant"
                );

                aiChatHistoryLoadedFor = user.uid;
                aiChatStatus.textContent = "Your chat history has been cleared.";
                aiChatInput.value = "";

            } catch (error) {
                console.error("AI chat history clearing error:", error);
                aiChatStatus.textContent =
                    error.message || "Unable to clear your chat history.";
            } finally {
                clearAiChatButton.disabled = false;
                aiSendButton.disabled = false;
                aiChatInput.focus();
            }
        });
    }
}


// ============================================
// SAFE MARKDOWN RENDERER FOR HAKILINK AI
// ============================================

function normalizeAiText(value) {
    let text = String(value || "");

    const namedEntities = {
        amp: "&",
        lt: "<",
        gt: ">",
        quot: '"',
        apos: "'",
        nbsp: " "
    };

    // Decode numeric and common named HTML entities.
    for (let pass = 0; pass < 2; pass++) {
        text = text.replace(
            /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,
            (match, entity) => {
                if (entity[0] !== "#") {
                    return namedEntities[entity.toLowerCase()] ?? match;
                }

                const isHex = entity[1].toLowerCase() === "x";
                const number = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);

                if (
                    !Number.isFinite(number) ||
                    number < 0 ||
                    number > 0x10FFFF ||
                    (number >= 0xD800 && number <= 0xDFFF)
                ) {
                    return match;
                }

                return String.fromCodePoint(number);
            }
        );
    }

    // Repair common UTF-8 text decoded using the wrong character encoding.
    const replacements = {
        "Ã¢Å¡â€“Ã¯Â¸Â": "âš–ï¸",
        "Ã¢â‚¬â„¢": "â€™",
        "Ã¢â‚¬Å“": "â€œ",
        "Ã¢â‚¬Â": "â€",
        "Ã¢â‚¬â€œ": "â€“",
        "Ã¢â‚¬â€": "â€”",
        "Ã¢â‚¬Â¦": "â€¦",
        "Ã‚Â©": "Â©",
        "Ã‚Â®": "Â®",
        "Ã‚ ": " "
    };

    for (const [broken, corrected] of Object.entries(replacements)) {
        text = text.split(broken).join(corrected);
    }

    // Repair the scales-of-justice emoji, including a possible
    // trailing invisible control character from UTF-8 misdecoding.
    text = text.replace(
        /\u00e2\u0161\u2013\u00ef\u00b8[\u0080-\u009f]?/g,
        "\u2696\uFE0F"
    );
    return text;
}
function appendAiInlineMarkdown(parent, text) {
    const pattern = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*]+\*|_[^_]+_)/g;
    const parts = text.split(pattern);

    parts.forEach(part => {
        if (!part) return;

        let element = null;
        let value = part;

        if (/^\*\*.+\*\*$/.test(part) || /^__.+__$/.test(part)) {
            element = document.createElement("strong");
            value = part.slice(2, -2);
        } else if (/^\*.+\*$/.test(part) || /^_.+_$/.test(part)) {
            element = document.createElement("em");
            value = part.slice(1, -1);
        } else if (/^`.+`$/.test(part)) {
            element = document.createElement("code");
            value = part.slice(1, -1);
        }

        if (element) {
            element.textContent = value;
            parent.appendChild(element);
        } else {
            parent.appendChild(document.createTextNode(part));
        }
    });
}

function renderAiMarkdown(container, markdown) {
    container.replaceChildren();

    const lines = normalizeAiText(markdown)
        .replace(/\r\n?/g, "\n")
        .replace(/\\([\\`*_{}\[\]()#+\-.!|>])/g, "$1")
        .split("\n");

    let paragraphLines = [];
    let currentList = null;

    function flushParagraph() {
        if (!paragraphLines.length) return;

        const paragraph = document.createElement("p");
        appendAiInlineMarkdown(paragraph, paragraphLines.join(" "));
        container.appendChild(paragraph);
        paragraphLines = [];
    }

    function closeList() {
        currentList = null;
    }

    lines.forEach(line => {
        const trimmed = line.trim();

        if (!trimmed) {
            flushParagraph();
            closeList();
            return;
        }

        const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);

        if (heading) {
            flushParagraph();
            closeList();

            const level = Math.min(heading[1].length + 1, 6);
            const element = document.createElement(`h${level}`);
            appendAiInlineMarkdown(element, heading[2]);
            container.appendChild(element);
            return;
        }

        if (/^(---+|___+|\*\*\*+)$/.test(trimmed)) {
            flushParagraph();
            closeList();
            container.appendChild(document.createElement("hr"));
            return;
        }

        const unordered = trimmed.match(/^[-*+]\s+(.+)$/);
        const ordered = trimmed.match(/^\d+[.)]\s+(.+)$/);

        if (unordered || ordered) {
            flushParagraph();

            const listType = unordered ? "ul" : "ol";

            if (!currentList || currentList.tagName.toLowerCase() !== listType) {
                closeList();
                currentList = document.createElement(listType);
                container.appendChild(currentList);
            }

            const item = document.createElement("li");
            appendAiInlineMarkdown(item, (unordered || ordered)[1]);
            currentList.appendChild(item);
            return;
        }

        closeList();
        paragraphLines.push(trimmed);
    });

    flushParagraph();
}



