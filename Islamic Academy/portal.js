import { auth, db } from "./firebase.js";

import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signOut,
    sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";

import {
    doc,
    getDoc,
    setDoc,
    serverTimestamp,
    collection,
    getCountFromServer,
    getDocs,
    updateDoc,
    deleteDoc,
    arrayUnion,
    addDoc,
    query,
    where
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";


// =====================================
// GENERAL HELPERS
// =====================================

function getElement(id) {
    return document.getElementById(id);
}

function getParentStudentIds(parent) {
    const ids = parent["student Ids"] || parent.studentIds || [];
    return Array.isArray(ids) ? ids.map(String) : [];
}

function getParentName(parent) {
    return parent.parentName ||
        parent["Parent name"] ||
        parent.name ||
        "Name not available";
}

function escapeText(value) {
    return String(value ?? "");
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function showMessage(id, message) {
    const element = getElement(id);
    if (element) element.textContent = message;
}

function createAcademicPanel(parent, id, heading) {
    if (!parent || getElement(id)) return;

    const panel = document.createElement("div");
    panel.className = "info-card";
    panel.id = id;

    const title = document.createElement("h3");
    title.textContent = heading;

    const content = document.createElement("div");
    content.id = id + "Content";
    content.textContent = "Loading academic records...";

    panel.append(title, content);
    parent.appendChild(panel);
}


// =====================================
// KEEP STUDENT/PARENT LOGOUT AT BOTTOM
// =====================================

function moveLogoutToBottom(dashboardId, logoutId) {
    const dashboard = getElement(dashboardId);
    const logoutButton = getElement(logoutId);

    if (!dashboard || !logoutButton) return;

    // Move the complete wrapper so its styling remains intact.
    const logoutSection = logoutButton.closest(".dashboard-logout-section")
        || logoutButton.parentElement;

    if (logoutSection && logoutSection.parentElement === dashboard) {
        dashboard.appendChild(logoutSection);
    }
}

function keepLogoutAtBottom(dashboardId, logoutId) {
    const dashboard = getElement(dashboardId);
    const logoutButton = getElement(logoutId);

    if (!dashboard || !logoutButton) return;

    moveLogoutToBottom(dashboardId, logoutId);

    // Dashboard panels may be inserted asynchronously by other portal code.
    // Keep the logout wrapper as the last direct child when that happens.
    if (dashboard.dataset.logoutObserverAttached === "true") return;

    const observer = new MutationObserver(() => {
        const logoutSection = logoutButton.closest(".dashboard-logout-section")
            || logoutButton.parentElement;

        if (logoutSection && logoutSection.parentElement === dashboard
            && dashboard.lastElementChild !== logoutSection) {
            dashboard.appendChild(logoutSection);
        }
    });

    observer.observe(dashboard, { childList: true });
    dashboard.dataset.logoutObserverAttached = "true";
}


// =====================================
// SCHOOL LOGO
// =====================================

function getSchoolLogoUrl() {
    return new URL("./logo.png", window.location.href).href;
}


// =====================================
// AUTOMATIC GRADING SYSTEM
// =====================================

function calculateGrade(score) {
    if (score >= 80) return "A";
    if (score >= 70) return "B";
    if (score >= 60) return "C";
    if (score >= 50) return "D";
    if (score >= 45) return "E";
    return "F";
}



// =====================================
// PRINCIPAL'S REMARKS
// =====================================

function getPrincipalRemarkId(studentUid, term, session) {
    return encodeURIComponent(
        `${studentUid}_${term}_${session}`
    );
}

async function getPrincipalRemark(studentUid, term, session) {
    try {
        const remarksQuery = query(
            collection(db, "PrincipalRemarks"),
            where("studentUid", "==", studentUid),
            where("term", "==", term),
            where("session", "==", session)
        );

        const remarksSnapshot = await getDocs(remarksQuery);

        if (remarksSnapshot.empty) {
            return "";
        }

        return remarksSnapshot.docs[0].data().remark || "";

    } catch (error) {
        console.error("Principal's remark loading error:", error);
        return "";
    }
}
// =====================================
// TERMLY REPORT CARD CALCULATIONS
// =====================================

function getRecordTime(record) {
    return record.createdAt?.toMillis?.() ||
        record.updatedAt?.toMillis?.() ||
        0;
}

function buildTermlyReports(records) {
    const reportGroups = new Map();

    records.forEach(record => {
        const studentUid = record.studentUid || "";
        const term = record.term || "Term not specified";
        const session = record.session || "Session not specified";

        const groupKey = JSON.stringify([
            studentUid,
            term,
            session
        ]);

        if (!reportGroups.has(groupKey)) {
            reportGroups.set(groupKey, {
                studentUid,
                studentName: record.studentName || "Student",
                studentId: record.studentId || "Not available",
                term,
                session,
                subjects: new Map()
            });
        }

        const report = reportGroups.get(groupKey);
        const subjectName = record.subject || "Subject not specified";
        const subjectKey = subjectName.trim().toLowerCase();
        const existingRecord = report.subjects.get(subjectKey);

        if (
            !existingRecord ||
            getRecordTime(record) >= getRecordTime(existingRecord)
        ) {
            report.subjects.set(subjectKey, record);
        }
    });

    const reports = [];

    reportGroups.forEach(report => {
        const subjects = Array.from(report.subjects.values());

        subjects.sort((a, b) =>
            String(a.subject || "").localeCompare(
                String(b.subject || "")
            )
        );

        const total = subjects.reduce(
            (sum, subject) => sum + Number(subject.score || 0),
            0
        );

        const subjectCount = subjects.length;

        const average = subjectCount > 0
            ? total / subjectCount
            : 0;

        reports.push({
            ...report,
            subjects,
            total,
            subjectCount,
            maximumTotal: subjectCount * 100,
            average,
            overallGrade: calculateGrade(average),
            principalRemark: ""
        });
    });

    reports.sort((a, b) => {
        const comparison =
            String(b.session).localeCompare(String(a.session));

        if (comparison !== 0) return comparison;

        return String(a.term).localeCompare(b.term);
    });

    return reports;
}


// =====================================
// PRINT TERMLY REPORT CARD
// =====================================

function printReportCard(report) {
    const printWindow = window.open("", "_blank");

    if (!printWindow) {
        alert(
            "The report card could not open. Please allow pop-ups for this website and try again."
        );
        return;
    }

    const logoUrl = getSchoolLogoUrl();

    const subjectRows = report.subjects.map(subject => `
        <tr>
            <td>${escapeHtml(subject.subject || "Not specified")}</td>
            <td>${escapeHtml(subject.score ?? "Not entered")}</td>
            <td>${escapeHtml(subject.grade || calculateGrade(Number(subject.score || 0)))}</td>
            <td>${escapeHtml(subject.comment || "No comment")}</td>
        </tr>
    `).join("");

    const html = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>An-Nibrās Online Madrasah - Report Card</title>

            <style>
                * {
                    box-sizing: border-box;
                }

                body {
                    font-family: Arial, Helvetica, sans-serif;
                    color: #243247;
                    padding: 25px;
                    max-width: 950px;
                    margin: auto;
                    background: #fff;
                }

                .report-container {
                    width: 100%;
                    border: 1px solid #d7e3f4;
                    padding: 25px;
                }

                .school-header {
                    text-align: center;
                    padding: 12px 10px 22px;
                    border-bottom: 4px solid #174ea6;
                    margin-bottom: 24px;
                }

                .school-logo {
                    width: 115px;
                    height: 115px;
                    object-fit: contain;
                    display: block;
                    margin: 0 auto 10px;
                }

                .school-header h1 {
                    margin: 5px 0;
                    color: #174ea6;
                    font-size: 27px;
                    letter-spacing: 0.4px;
                }

                .school-motto {
                    font-size: 13px;
                    font-weight: bold;
                    color: #3976b9;
                    margin: 8px 0;
                }

                .school-description {
                    font-size: 12px;
                    color: #64748b;
                    margin: 6px 0;
                }

                .arabic-name {
                    font-size: 21px;
                    color: #174ea6;
                    margin: 10px 0;
                }

                .report-title {
                    text-align: center;
                    margin: 24px 0;
                }

                .report-title h2 {
                    color: #174ea6;
                    font-size: 22px;
                    letter-spacing: 1.5px;
                    margin: 0 0 7px;
                }

                .report-title p {
                    color: #64748b;
                    font-size: 12px;
                    margin: 0;
                }

                .section-title {
                    color: #174ea6;
                    font-size: 15px;
                    margin: 22px 0 10px;
                    padding-bottom: 7px;
                    border-bottom: 1px solid #d7e3f4;
                }

                .student-details {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 0;
                    border: 1px solid #d7e3f4;
                    border-radius: 5px;
                    overflow: hidden;
                    margin-bottom: 22px;
                }

                .detail-item {
                    padding: 12px;
                    border-bottom: 1px solid #e5edf8;
                    font-size: 12px;
                }

                .detail-item:nth-child(odd) {
                    border-right: 1px solid #e5edf8;
                }

                .detail-label {
                    display: block;
                    color: #64748b;
                    font-size: 10px;
                    text-transform: uppercase;
                    margin-bottom: 5px;
                    font-weight: bold;
                }

                .detail-value {
                    color: #243247;
                    font-weight: bold;
                }

                table {
                    width: 100%;
                    border-collapse: collapse;
                    margin-top: 12px;
                }

                th, td {
                    border: 1px solid #d7e3f4;
                    padding: 10px;
                    text-align: left;
                    font-size: 11px;
                    line-height: 1.5;
                }

                th {
                    background: #174ea6;
                    color: white;
                    font-weight: bold;
                }

                tr:nth-child(even) {
                    background: #f3f7fd;
                }

                .summary {
                    display: grid;
                    grid-template-columns: repeat(2, 1fr);
                    gap: 10px;
                    margin-top: 15px;
                }

                .summary-item {
                    border: 1px solid #d7e3f4;
                    border-radius: 5px;
                    padding: 13px;
                    background: #f5f8fe;
                }

                .summary-label {
                    display: block;
                    color: #64748b;
                    font-size: 10px;
                    margin-bottom: 6px;
                    text-transform: uppercase;
                    font-weight: bold;
                }

                .summary-value {
                    color: #174ea6;
                    font-size: 18px;
                    font-weight: bold;
                }

                .grade-value {
                    color: #3976b9;
                }

                .principal-remark {
                    margin-top: 22px;
                    border: 1px solid #d7e3f4;
                    border-left: 4px solid #174ea6;
                    padding: 16px;
                    background: #f5f8fe;
                    border-radius: 4px;
                }

                .principal-remark h3 {
                    margin: 0 0 10px;
                    color: #174ea6;
                    font-size: 15px;
                }

                .principal-remark p {
                    line-height: 1.8;
                    white-space: pre-wrap;
                    min-height: 45px;
                    margin: 0;
                    font-size: 12px;
                }

                .signatures {
                    display: flex;
                    justify-content: space-between;
                    gap: 50px;
                    margin-top: 75px;
                }

                .signature {
                    width: 42%;
                    border-top: 1px solid #243247;
                    padding-top: 9px;
                    text-align: center;
                    font-size: 11px;
                    color: #536276;
                }

                .footer {
                    text-align: center;
                    margin-top: 35px;
                    padding-top: 15px;
                    border-top: 1px solid #d7e3f4;
                    font-size: 10px;
                    color: #64748b;
                    line-height: 1.7;
                }

                .footer strong {
                    color: #174ea6;
                }

                .print-button {
                    display: block;
                    margin: 25px auto;
                    padding: 12px 25px;
                    background: #174ea6;
                    color: white;
                    border: none;
                    border-radius: 5px;
                    font-size: 14px;
                    cursor: pointer;
                }

                .logo-warning {
                    color: #a33;
                    text-align: center;
                    font-size: 11px;
                    margin-top: 5px;
                }

                @media print {
                    body {
                        padding: 0;
                        max-width: 100%;
                    }

                    .report-container {
                        border: none;
                        padding: 0;
                    }

                    .no-print {
                        display: none !important;
                    }

                    .school-header,
                    .student-details,
                    .summary,
                    .principal-remark,
                    .signatures {
                        break-inside: avoid;
                    }

                    table {
                        page-break-inside: auto;
                    }

                    tr {
                        page-break-inside: avoid;
                        page-break-after: auto;
                    }

                    thead {
                        display: table-header-group;
                    }

                    @page {
                        size: A4;
                        margin: 13mm;
                    }
                }

                @media screen and (max-width: 600px) {
                    body {
                        padding: 8px;
                    }

                    .report-container {
                        padding: 12px;
                    }

                    .student-details,
                    .summary {
                        grid-template-columns: 1fr;
                    }

                    .detail-item:nth-child(odd) {
                        border-right: none;
                    }

                    .school-header h1 {
                        font-size: 21px;
                    }

                    th, td {
                        padding: 6px;
                        font-size: 10px;
                    }

                    .signatures {
                        gap: 20px;
                    }
                }
            </style>
        </head>

        <body>

            <div class="report-container">

                <div class="school-header">

                    <img
                        src="${logoUrl}"
                        alt="An-Nibrās Online Madrasah Logo"
                        class="school-logo"
                        id="schoolLogo"
                    >

                    <p id="logoWarning" class="logo-warning" style="display:none;">
                        School logo could not be loaded. Please check the logo filename and location.
                    </p>

                    <h1>An-Nibrās Online Madrasah</h1>

                    <p class="school-motto">
                        Learn • Memorise • Practice • Excel
                    </p>

                    <p class="school-description">
                        An-Nibrās (النِّبْرَاس) — A Lamp of Guidance
                    </p>

                    <p class="arabic-name" dir="rtl">
                        النِّبْرَاس
                    </p>

                    <p class="school-description">
                        Academic Performance Report
                    </p>

                </div>

                <div class="report-title">
                    <h2>TERM REPORT CARD</h2>
                    <p>Official Student Academic Performance Record</p>
                </div>

                <h3 class="section-title">Student Information</h3>

                <div class="student-details">

                    <div class="detail-item">
                        <span class="detail-label">Student Name</span>
                        <span class="detail-value">
                            ${escapeHtml(report.studentName)}
                        </span>
                    </div>

                    <div class="detail-item">
                        <span class="detail-label">Student ID</span>
                        <span class="detail-value">
                            ${escapeHtml(report.studentId)}
                        </span>
                    </div>

                    <div class="detail-item">
                        <span class="detail-label">Academic Session</span>
                        <span class="detail-value">
                            ${escapeHtml(report.session)}
                        </span>
                    </div>

                    <div class="detail-item">
                        <span class="detail-label">Term</span>
                        <span class="detail-value">
                            ${escapeHtml(report.term)}
                        </span>
                    </div>

                </div>

                <h3 class="section-title">Subject Performance</h3>

                <table>
                    <thead>
                        <tr>
                            <th>Subject</th>
                            <th>Score</th>
                            <th>Grade</th>
                            <th>Teacher's Comment</th>
                        </tr>
                    </thead>

                    <tbody>
                        ${subjectRows}
                    </tbody>
                </table>

                <h3 class="section-title">Academic Summary</h3>

                <div class="summary">

                    <div class="summary-item">
                        <span class="summary-label">Number of Subjects</span>
                        <span class="summary-value">
                            ${report.subjectCount}
                        </span>
                    </div>

                    <div class="summary-item">
                        <span class="summary-label">Total Score</span>
                        <span class="summary-value">
                            ${report.total.toFixed(2)} / ${report.maximumTotal}
                        </span>
                    </div>

                    <div class="summary-item">
                        <span class="summary-label">Average Score</span>
                        <span class="summary-value">
                            ${report.average.toFixed(2)}%
                        </span>
                    </div>

                    <div class="summary-item">
                        <span class="summary-label">Overall Grade</span>
                        <span class="summary-value grade-value">
                            ${escapeHtml(report.overallGrade)}
                        </span>
                    </div>

                </div>

                <div class="principal-remark">
                    <h3>Principal's Remark</h3>

                    <p>${escapeHtml(
                        report.principalRemark ||
                        "No Principal's Remark has been added."
                    )}</p>
                </div>

                <div class="signatures">

                    <div class="signature">
                        Class Teacher's Signature
                    </div>

                    <div class="signature">
                        Principal's Signature
                    </div>

                </div>

                <div class="footer">
                    <p><strong>An-Nibrās Online Madrasah</strong></p>
                    <p>Learn • Memorise • Practice • Excel</p>
                    <p>An-Nibrās (النِّبْرَاس) — A Lamp of Guidance</p>
                    <p>Generated by the An-Nibrās Academic Portal</p>
                </div>

            </div>

            <button
                class="print-button no-print"
                onclick="window.print()"
            >
                Print / Save as PDF
            </button>

            <script>
                const schoolLogo = document.getElementById("schoolLogo");
                const logoWarning = document.getElementById("logoWarning");

                function startPrinting() {
                    setTimeout(() => {
                        window.print();
                    }, 500);
                }

                if (schoolLogo.complete && schoolLogo.naturalWidth > 0) {
                    startPrinting();
                } else {
                    schoolLogo.onload = startPrinting;

                    schoolLogo.onerror = function () {
                        logoWarning.style.display = "block";
                        schoolLogo.style.display = "none";
                        startPrinting();
                    };

                    setTimeout(() => {
                        if (!schoolLogo.complete || schoolLogo.naturalWidth === 0) {
                            logoWarning.style.display = "block";
                            schoolLogo.style.display = "none";
                            startPrinting();
                        }
                    }, 3000);
                }
            <\/script>

        </body>
        </html>
    `;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
}


// =====================================
// ACADEMIC REPORT CARD DISPLAY
// =====================================

async function displayAcademicRecords(container, records, emptyMessage) {
    if (!container) return;

    container.innerHTML = "";

    if (!records.length) {
        const message = document.createElement("p");
        message.textContent = emptyMessage;
        container.appendChild(message);
        return;
    }

    const reports = buildTermlyReports(records);

    if (!reports.length) {
        container.textContent = emptyMessage;
        return;
    }

    for (const report of reports) {
        report.principalRemark = await getPrincipalRemark(
            report.studentUid,
            report.term,
            report.session
        );

        const card = document.createElement("div");
        card.className = "academic-record-card";

        card.style.cssText = `
            padding: 22px;
            margin: 22px 0;
            border: 1px solid #d7e3f4;
            border-radius: 12px;
            background: #fff;
            box-shadow: 0 3px 12px rgba(0,0,0,0.05);
            overflow: hidden;
        `;

        // School report header
        const schoolHeader = document.createElement("div");

        schoolHeader.style.cssText = `
            text-align: center;
            padding: 10px 10px 18px;
            border-bottom: 3px solid #174ea6;
            margin-bottom: 20px;
        `;

        const logo = document.createElement("img");
        logo.src = getSchoolLogoUrl();
        logo.alt = "An-Nibrās Online Madrasah Logo";

        logo.style.cssText = `
            width: 105px;
            height: 105px;
            object-fit: contain;
            display: block;
            margin: 0 auto 10px;
        `;

        logo.onerror = function () {
            this.style.display = "none";
            console.error(
                "School logo could not be loaded. Check the image filename and location."
            );
        };

        const schoolName = document.createElement("h2");
        schoolName.textContent = "An-Nibrās Online Madrasah";

        schoolName.style.cssText = `
            color: #174ea6;
            font-size: 23px;
            margin: 5px 0;
        `;

        const motto = document.createElement("p");
        motto.textContent = "Learn • Memorise • Practice • Excel";

        motto.style.cssText = `
            color: #3976b9;
            font-size: 13px;
            font-weight: bold;
            margin: 7px 0;
        `;

        const schoolDescription = document.createElement("p");
        schoolDescription.textContent =
            "An-Nibrās (النِّبْرَاس) — A Lamp of Guidance";

        schoolDescription.style.cssText = `
            color: #64748b;
            font-size: 12px;
            margin: 6px 0;
        `;

        const arabicName = document.createElement("p");
        arabicName.textContent = "النِّبْرَاس";
        arabicName.dir = "rtl";

        arabicName.style.cssText = `
            color: #174ea6;
            font-size: 20px;
            margin: 8px 0;
        `;

        const reportLabel = document.createElement("p");
        reportLabel.textContent = "ACADEMIC PERFORMANCE REPORT";

        reportLabel.style.cssText = `
            color: #64748b;
            font-size: 11px;
            font-weight: bold;
            letter-spacing: 1px;
            margin: 8px 0 0;
        `;

        schoolHeader.append(
            logo,
            schoolName,
            motto,
            schoolDescription,
            arabicName,
            reportLabel
        );

        // Report heading
        const heading = document.createElement("h3");
        heading.textContent =
            `${report.term.toUpperCase()} REPORT CARD`;

        heading.style.cssText = `
            text-align: center;
            color: #174ea6;
            font-size: 19px;
            margin: 20px 0;
            letter-spacing: 1px;
        `;

        // Student details
        const detailsBox = document.createElement("div");

        detailsBox.style.cssText = `
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
            gap: 12px;
            padding: 16px;
            background: #f5f8fe;
            border: 1px solid #d7e3f4;
            border-radius: 8px;
            margin-bottom: 20px;
        `;

        const studentDetails = [
            ["Student Name", report.studentName],
            ["Student ID", report.studentId],
            ["Academic Session", report.session],
            ["Term", report.term]
        ];

        studentDetails.forEach(([label, value]) => {
            const detail = document.createElement("div");

            const detailLabel = document.createElement("small");
            detailLabel.textContent = label.toUpperCase();

            detailLabel.style.cssText = `
                display: block;
                color: #64748b;
                font-size: 10px;
                font-weight: bold;
                margin-bottom: 5px;
            `;

            const detailValue = document.createElement("strong");
            detailValue.textContent = value || "Not available";

            detailValue.style.cssText = `
                display: block;
                color: #243247;
                font-size: 13px;
            `;

            detail.append(detailLabel, detailValue);
            detailsBox.appendChild(detail);
        });

        const subjectHeading = document.createElement("h4");
        subjectHeading.textContent = "Subject Performance";

        subjectHeading.style.cssText = `
            color: #174ea6;
            margin: 20px 0 10px;
            font-size: 15px;
        `;

        const tableWrapper = document.createElement("div");
        tableWrapper.style.cssText = `
            width: 100%;
            overflow-x: auto;
        `;

        const table = document.createElement("table");

        table.style.cssText = `
            width: 100%;
            min-width: 520px;
            border-collapse: collapse;
            margin: 12px 0;
        `;

        const tableHead = document.createElement("thead");
        const headerRow = document.createElement("tr");

        ["Subject", "Score", "Grade", "Teacher's Comment"].forEach(label => {
            const th = document.createElement("th");
            th.textContent = label;

            th.style.cssText = `
                border: 1px solid #d7e3f4;
                padding: 11px;
                text-align: left;
                background: #174ea6;
                color: white;
                font-size: 12px;
            `;

            headerRow.appendChild(th);
        });

        tableHead.appendChild(headerRow);

        const tableBody = document.createElement("tbody");

        report.subjects.forEach((subject, index) => {
            const row = document.createElement("tr");

            if (index % 2 === 1) {
                row.style.background = "#f3f7fd";
            }

            const values = [
                subject.subject || "Not specified",
                `${subject.score ?? "Not entered"} / 100`,
                subject.grade || calculateGrade(Number(subject.score || 0)),
                subject.comment || "No comment"
            ];

            values.forEach(value => {
                const cell = document.createElement("td");
                cell.textContent = value;

                cell.style.cssText = `
                    border: 1px solid #d7e3f4;
                    padding: 10px;
                    font-size: 12px;
                    color: #243247;
                `;

                row.appendChild(cell);
            });

            tableBody.appendChild(row);
        });

        table.append(tableHead, tableBody);
        tableWrapper.appendChild(table);

        // Academic summary
        const summaryHeading = document.createElement("h4");
        summaryHeading.textContent = "Academic Summary";

        summaryHeading.style.cssText = `
            color: #174ea6;
            margin: 22px 0 10px;
            font-size: 15px;
        `;

        const summary = document.createElement("div");

        summary.style.cssText = `
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
            gap: 10px;
        `;

        const summaryItems = [
            ["Number of Subjects", report.subjectCount],
            ["Total Score", `${report.total.toFixed(2)} / ${report.maximumTotal}`],
            ["Average Score", `${report.average.toFixed(2)}%`],
            ["Overall Grade", report.overallGrade]
        ];

        summaryItems.forEach(([label, value]) => {
            const item = document.createElement("div");

            item.style.cssText = `
                padding: 14px;
                border: 1px solid #d7e3f4;
                border-radius: 7px;
                background: #f5f8fe;
            `;

            const itemLabel = document.createElement("small");
            itemLabel.textContent = label.toUpperCase();

            itemLabel.style.cssText = `
                display: block;
                color: #64748b;
                font-size: 10px;
                font-weight: bold;
                margin-bottom: 7px;
            `;

            const itemValue = document.createElement("strong");
            itemValue.textContent = value;

            itemValue.style.cssText = `
                display: block;
                color: #174ea6;
                font-size: 17px;
            `;

            item.append(itemLabel, itemValue);
            summary.appendChild(item);
        });

        // Principal's remark
        const remarkSection = document.createElement("div");

        remarkSection.style.cssText = `
            margin-top: 22px;
            padding: 17px;
            background: #f5f8fe;
            border: 1px solid #d7e3f4;
            border-left: 4px solid #174ea6;
            border-radius: 7px;
        `;

        const remarkHeading = document.createElement("h4");
        remarkHeading.textContent = "Principal's Remark";

        remarkHeading.style.cssText = `
            color: #174ea6;
            margin: 0 0 10px;
            font-size: 15px;
        `;

        const remarkText = document.createElement("p");
        remarkText.textContent =
            report.principalRemark ||
            "No Principal's Remark has been added yet.";

        remarkText.style.cssText = `
            white-space: pre-wrap;
            line-height: 1.8;
            color: #3f4b44;
            margin: 0;
            font-size: 13px;
        `;

        remarkSection.append(remarkHeading, remarkText);

        // Signature spaces
        const signatures = document.createElement("div");

        signatures.style.cssText = `
            display: flex;
            justify-content: space-between;
            gap: 35px;
            margin: 55px 10px 25px;
        `;

        ["Class Teacher's Signature", "Principal's Signature"].forEach(label => {
            const signature = document.createElement("div");

            signature.textContent = label;

            signature.style.cssText = `
                width: 45%;
                border-top: 1px solid #64748b;
                padding-top: 9px;
                text-align: center;
                font-size: 11px;
                color: #64748b;
            `;

            signatures.appendChild(signature);
        });

        // Footer
        const footer = document.createElement("div");

        footer.style.cssText = `
            text-align: center;
            border-top: 1px solid #d7e3f4;
            padding-top: 14px;
            margin-top: 25px;
            color: #64748b;
            font-size: 11px;
            line-height: 1.7;
        `;

        footer.textContent =
            "An-Nibrās Online Madrasah | Learn • Memorise • Practice • Excel";

        // Print button
        const printButton = document.createElement("button");
        printButton.type = "button";
        printButton.textContent = "Print Report Card";
        printButton.className = "primary-btn";

        printButton.style.cssText = `
            margin-top: 20px;
            padding: 11px 22px;
            background: #174ea6;
            color: #fff;
            border: none;
            border-radius: 5px;
            cursor: pointer;
        `;

        printButton.addEventListener("click", () => {
            printReportCard(report);
        });

        card.append(
            schoolHeader,
            heading,
            detailsBox,
            subjectHeading,
            tableWrapper,
            summaryHeading,
            summary,
            remarkSection,
            signatures,
            footer,
            printButton
        );

        container.appendChild(card);
    }
}


// =====================================
// LOAD STUDENT ACADEMIC RECORDS
// =====================================

async function loadStudentAcademicRecords(studentUid) {
    const dashboard = getElement("studentDashboard");
    if (!dashboard) return;

    createAcademicPanel(
        dashboard,
        "studentAcademicRecordsPanel",
        "My Academic Reports"
    );

    const container = getElement("studentAcademicRecordsPanelContent");

    try {
        const recordsQuery = query(
            collection(db, "AcademicRecords"),
            where("studentUid", "==", studentUid)
        );

        const snapshot = await getDocs(recordsQuery);

        const records = snapshot.docs.map(item => ({
            id: item.id,
            ...item.data()
        }));

        await displayAcademicRecords(
            container,
            records,
            "No academic reports have been published yet."
        );

    } catch (error) {
        console.error("Student academic records error:", error);

        if (container) {
            container.textContent =
                "Unable to load academic records. Please contact the administrator.";
        }
    }
}



// =====================================
// LOAD PARENT ACADEMIC RECORDS
// =====================================

async function loadParentAcademicRecords(studentIds) {

    const dashboard = getElement("parentDashboard");

    if (!dashboard) {
        console.error("Parent dashboard not found.");
        return;
    }

    // Find or create the academic progress panel.

    let panel = getElement("parentAcademicRecordsPanel");

    if (!panel) {

        panel = document.createElement("div");

        panel.id = "parentAcademicRecordsPanel";
        panel.className = "info-card";

        panel.style.cssText = `
            margin-top:25px;
            padding:22px;
            border:1px solid #d5e3f5;
            border-radius:12px;
            background:#ffffff;
        `;

        const attendance = getElement("parentAttendanceContainer");

        if (attendance && attendance.parentNode === dashboard) {
            dashboard.insertBefore(panel, attendance);
        } else {
            dashboard.appendChild(panel);
        }
    }

    // Find or create the results container.

    let container = getElement("parentAcademicRecordsPanelContent");

    if (!container) {

        const heading = document.createElement("h3");

        heading.textContent = "Children's Academic Progress";

        const description = document.createElement("p");

        description.textContent =
            "View your children's academic results and teachers' comments.";

        container = document.createElement("div");

        container.id = "parentAcademicRecordsPanelContent";

        panel.replaceChildren(
            heading,
            description,
            container
        );
    } else {
        container.innerHTML = "";
    }

    container.textContent = "Loading academic results...";

    try {

        const linkedIds = Array.isArray(studentIds)
            ? [...new Set(studentIds.filter(Boolean))]
            : [];

        if (!linkedIds.length) {
            container.textContent =
                "No children are linked to this parent account.";
            return;
        }

        container.innerHTML = "";

        for (const studentUid of linkedIds) {

            // Retrieve the child's profile and academic records.

            const [studentDoc, recordsSnapshot] = await Promise.all([

                getDoc(
                    doc(db, "users", studentUid)
                ),

                getDocs(
                    query(
                        collection(db, "AcademicRecords"),
                        where("studentUid", "==", studentUid)
                    )
                )

            ]);

            const student = studentDoc.exists()
                ? studentDoc.data()
                : {};

            const records = recordsSnapshot.docs.map(item => ({
                id: item.id,
                ...item.data()
            }));

            const studentName =
                student.name ||
                student.fullName ||
                student.studentName ||
                records[0]?.studentName ||
                "Student";

            const childCard = document.createElement("div");

            childCard.style.cssText = `
                margin-top:18px;
                padding:16px;
                border:1px solid #d5e3f5;
                border-radius:10px;
                background:#f8fbff;
            `;

            const childHeading = document.createElement("h4");

            childHeading.textContent = studentName;

            const studentId = document.createElement("p");

            studentId.textContent =
                "Student ID: " +
                (student.studentId ||
                 records[0]?.studentId ||
                 "Not available");

            const resultsHeading = document.createElement("h4");

            resultsHeading.textContent = "Academic Results";

            childCard.append(
                childHeading,
                studentId,
                resultsHeading
            );

            if (!records.length) {

                const emptyMessage = document.createElement("p");

                emptyMessage.textContent =
                    "No academic results have been published for this child yet.";

                childCard.appendChild(emptyMessage);

            } else {

                // Sort academic records by session, term and subject.

                records.sort((a, b) => {

                    const sessionOrder =
                        String(b.session || "").localeCompare(
                            String(a.session || "")
                        );

                    if (sessionOrder !== 0) return sessionOrder;

                    const termOrder =
                        String(a.term || "").localeCompare(
                            String(b.term || "")
                        );

                    if (termOrder !== 0) return termOrder;

                    return String(a.subject || "").localeCompare(
                        String(b.subject || "")
                    );
                });

                const tableWrapper = document.createElement("div");

                tableWrapper.style.overflowX = "auto";

                const table = document.createElement("table");

                table.style.cssText = `
                    width:100%;
                    min-width:650px;
                    border-collapse:collapse;
                    margin-top:12px;
                    background:#ffffff;
                `;

                const header = document.createElement("thead");

                const headerRow = document.createElement("tr");

                [
                    "Subject",
                    "Term",
                    "Session",
                    "Score",
                    "Grade",
                    "Teacher's Comment"
                ].forEach(label => {

                    const th = document.createElement("th");

                    th.textContent = label;

                    th.style.cssText = `
                        padding:10px;
                        border:1px solid #b8cce8;
                        background:#eaf2ff;
                        text-align:left;
                    `;

                    headerRow.appendChild(th);
                });

                header.appendChild(headerRow);

                const body = document.createElement("tbody");

                records.forEach(record => {

                    const row = document.createElement("tr");

                    const score =
                        record.score !== undefined &&
                        record.score !== null
                            ? Number(record.score)
                            : null;

                    const grade =
                        record.grade ||
                        (
                            score !== null
                                ? calculateGrade(score)
                                : "Not available"
                        );

                    const values = [
                        record.subject || "Not available",
                        record.term || "Not available",
                        record.session || "Not available",
                        score !== null ? `${score}/100` : "Not available",
                        grade,
                        record.comment || "No comment"
                    ];

                    values.forEach(value => {

                        const cell = document.createElement("td");

                        cell.textContent = String(value);

                        cell.style.cssText = `
                            padding:10px;
                            border:1px solid #b8cce8;
                            vertical-align:top;
                        `;

                        row.appendChild(cell);
                    });

                    body.appendChild(row);
                });

                table.append(header, body);

                tableWrapper.appendChild(table);

                childCard.appendChild(tableWrapper);
            }

            container.appendChild(childCard);
        }

    } catch (error) {

        console.error("Parent academic records error:", error);

        container.textContent =
            error.code === "permission-denied"
                ? "Access denied. Your parent account is not authorised to view these academic records. Check Firestore security rules."
                : "Unable to load academic results: " + error.message;
    }
}


// =====================================
// STUDENT REGISTRATION
// =====================================

const registrationForm = getElement("studentRegistrationForm");
const registrationMessage = getElement("registrationMessage");

if (registrationForm) {
    registrationForm.addEventListener("submit", async function (e) {
        e.preventDefault();

        const name = getElement("studentName").value.trim();
        const email = getElement("registrationEmail").value.trim();
        const password = getElement("registrationPassword").value;
        const age = getElement("studentAge").value;
        const gender = getElement("studentGender").value;
        const parentName = getElement("parentName").value.trim();
        const phone = getElement("studentPhone").value.trim();
        const programme = getElement("studentProgramme").value;
        const schedule = getElement("studentSchedule").value;

        try {
            registrationMessage.textContent = "Creating your account...";

            const credential = await createUserWithEmailAndPassword(
                auth, email, password
            );

            const user = credential.user;

            const studentId =
                "ANM-" + user.uid.substring(0, 8).toUpperCase();

            await setDoc(doc(db, "users", user.uid), {
                uid: user.uid,
                name,
                email,
                studentId,
                age,
                gender,
                parentName,
                phone,
                programme,
                schedule,
                role: "Student",
                createdAt: serverTimestamp()
            });

            registrationForm.reset();

            registrationMessage.textContent =
                "Registration successful! Your Student ID is " +
                studentId +
                ". You can now log in through the Student Portal.";

            await signOut(auth);

        } catch (error) {
            console.error("Student registration error:", error);

            if (error.code === "auth/email-already-in-use") {
                registrationMessage.textContent =
                    "This email address is already registered.";
            } else if (error.code === "auth/weak-password") {
                registrationMessage.textContent =
                    "Your password is too weak. Use at least 6 characters.";
            } else {
                registrationMessage.textContent = error.message;
            }
        }
    });
}


// =====================================
// STUDENT FORGOT PASSWORD
// =====================================

const studentForgotPassword = getElement("studentForgotPassword");

if (studentForgotPassword) {
    studentForgotPassword.addEventListener("click", async function (e) {
        e.preventDefault();

        const emailInput = getElement("loginStudentEmail");
        const message = getElement("loginMessage");

        const email = emailInput.value.trim();

        if (!email) {
            message.textContent =
                "Please enter your registered email address first.";
            emailInput.focus();
            return;
        }

        try {
            message.textContent = "Sending password reset email...";

            await sendPasswordResetEmail(auth, email);

            message.textContent =
                "If an account exists for this email address, a password reset link will be sent. Please check your inbox and spam folder.";

        } catch (error) {
            console.error("Password reset error:", error);

            if (error.code === "auth/invalid-email") {
                message.textContent =
                    "Please enter a valid email address.";
            } else if (error.code === "auth/too-many-requests") {
                message.textContent =
                    "Too many attempts. Please wait a while and try again.";
            } else if (error.code === "auth/network-request-failed") {
                message.textContent =
                    "Network error. Check your internet connection and try again.";
            } else {
                message.textContent =
                    "Unable to send the password reset email. Please try again or contact the madrasah.";
            }
        }
    });
}



 // =====================================
 // STUDENT ATTENDANCE
 // =====================================

async function loadStudentAttendance(studentUid) {
    const totalElement = getElement("studentTotalLessons");
    const presentElement = getElement("studentPresentLessons");
    const absentElement = getElement("studentAbsentLessons");
    const percentageElement = getElement("studentAttendancePercentage");
    const historyElement = getElement("studentAttendanceHistory");

    if (!historyElement) return;

    historyElement.textContent = "Loading attendance records...";

    try {
        const attendanceQuery = query(
            collection(db, "Attendance"),
            where("studentUid", "==", studentUid)
        );

        const snapshot = await getDocs(attendanceQuery);

        const records = [];

        snapshot.forEach((attendanceDoc) => {
            records.push(attendanceDoc.data());
        });

        // Arrange records from newest to oldest
        records.sort((a, b) =>
            String(b.date || "").localeCompare(String(a.date || ""))
        );

        const totalLessons = records.length;

        const presentLessons = records.filter(record =>
            ["present", "late"].includes(
                String(record.status || "").toLowerCase()
            )
        ).length;

        const absentLessons = records.filter(record =>
            String(record.status || "").toLowerCase() === "absent"
        ).length;

        const excusedLessons = records.filter(record =>
            String(record.status || "").toLowerCase() === "excused"
        ).length;

        // Excused lessons are excluded from the percentage calculation
        const eligibleLessons = totalLessons - excusedLessons;

        const percentage = eligibleLessons > 0
            ? Math.round((presentLessons / eligibleLessons) * 100)
            : 0;

        if (totalElement) {
            totalElement.textContent = totalLessons;
        }

        if (presentElement) {
            presentElement.textContent = presentLessons;
        }

        if (absentElement) {
            absentElement.textContent = absentLessons;
        }

        if (percentageElement) {
            percentageElement.textContent = percentage + "%";
        }

        historyElement.replaceChildren();

        if (records.length === 0) {
            historyElement.textContent =
                "No attendance records found yet.";
            return;
        }

        records.forEach(record => {
            const card = document.createElement("div");
            card.className = "info-card";

            const date = document.createElement("h4");
            date.textContent = record.date || "Date unavailable";

            const lesson = document.createElement("p");
            lesson.textContent =
                "Lesson: " + (record.session || "Not specified");

            const status = document.createElement("p");
            status.textContent =
                "Status: " + (record.status || "Not specified");

            const note = document.createElement("p");
            note.textContent =
                "Note: " + (record.note || "No additional note");

            card.appendChild(date);
            card.appendChild(lesson);
            card.appendChild(status);
            card.appendChild(note);

            historyElement.appendChild(card);
        });

    } catch (error) {
        console.error("Student attendance error:", error);

        historyElement.textContent =
            "Unable to load attendance records. Please try again later.";
    }
}


// =====================================
// STUDENT PORTAL LOGIN
// =====================================

const studentLoginForm = getElement("studentLoginForm");
const studentLoginArea = getElement("studentLoginArea");
const studentDashboard = getElement("studentDashboard");
const studentLoginMessage = getElement("loginMessage");

if (studentLoginForm) {
    studentLoginForm.addEventListener("submit", async function (e) {
        e.preventDefault();

        const email = getElement("loginStudentEmail").value.trim();
        const password = getElement("loginStudentPassword").value;

        try {
            studentLoginMessage.textContent = "Logging in...";

            const credential = await signInWithEmailAndPassword(
                auth, email, password
            );

            const user = credential.user;

            const userDoc = await getDoc(
                doc(db, "users", user.uid)
            );

            if (!userDoc.exists()) {
                throw new Error(
                    "Student profile not found. Contact the administrator."
                );
            }

            const data = userDoc.data();

            if (data.role && data.role !== "Student") {
                throw new Error(
                    "This account is not registered as a student."
                );
            }

            getElement("studentWelcome").textContent =
                `Welcome, ${data.name || "Student"}`;

            getElement("profileName").textContent =
                data.name || "Not available";

            getElement("profileEmail").textContent =
                user.email || "Not available";

            getElement("profileStudentId").textContent =
                data.studentId || "Not available";

            getElement("profileProgramme").textContent =
                data.programme || "Not available";


            // STUDENT LEARNING PROGRAMME

            const studentProgrammeCardElement =
                getElement("learningProgrammeCard");

            const studentProgrammeDetailsElement =
                getElement("learningProgrammeDetails");

            const studentProgrammeNameElement =
                getElement("learningProgrammeName");

            if (studentProgrammeNameElement) {
                studentProgrammeNameElement.textContent =
                    data.programme || "No programme registered.";
            }

            if (
                studentProgrammeCardElement &&
                studentProgrammeDetailsElement
            ) {
                studentProgrammeCardElement.style.cursor = "pointer";

                studentProgrammeDetailsElement.dataset.open = "false";

                studentProgrammeCardElement.onclick = function () {
                    const isOpen =
                        studentProgrammeDetailsElement.dataset.open === "true";

                    studentProgrammeDetailsElement.style.setProperty(
                        "display",
                        isOpen ? "none" : "block",
                        "important"
                    );

                    studentProgrammeDetailsElement.dataset.open =
                        isOpen ? "false" : "true";

                    studentProgrammeCardElement.setAttribute(
                        "aria-expanded",
                        String(!isOpen)
                    );
                };
            }


            // SHOW STUDENT DASHBOARD

            studentLoginArea.style.display = "none";
            studentDashboard.style.display = "block";
            window.currentAuthenticatedPortal = "student-portal";
            studentLoginMessage.textContent = "";


            // LOAD STUDENT ATTENDANCE

            await loadStudentAttendance(user.uid);

            await loadStudentAcademicRecords(user.uid);

            keepLogoutAtBottom("studentDashboard", "studentLogout");

        } catch (error) {
            console.error("Student login error:", error);

            studentLoginMessage.textContent =
                error.code === "auth/invalid-credential" ||
                error.code === "auth/user-not-found" ||
                error.code === "auth/wrong-password"
                    ? "Incorrect email address or password."
                    : error.message;
        }
    });
}


// =====================================
// STUDENT LOGOUT
// =====================================

const studentLogout = getElement("studentLogout");

if (studentLogout) {
    studentLogout.addEventListener("click", async function () {
        try {
            await signOut(auth);
            window.currentAuthenticatedPortal = null;

            studentDashboard.style.display = "none";
            studentLoginArea.style.display = "block";

            studentLoginForm.reset();

            const panel = getElement("studentAcademicRecordsPanel");
            if (panel) panel.remove();

            // Reset attendance information

            const total = getElement("studentTotalLessons");
            const present = getElement("studentPresentLessons");
            const absent = getElement("studentAbsentLessons");
            const percentage = getElement("studentAttendancePercentage");
            const history = getElement("studentAttendanceHistory");

            if (total) total.textContent = "0";
            if (present) present.textContent = "0";
            if (absent) absent.textContent = "0";
            if (percentage) percentage.textContent = "0%";

            if (history) {
                history.textContent =
                    "Your attendance history will appear here.";
            }

        } catch (error) {
            console.error("Student logout error:", error);
        }
    });
}




// =====================================
// PARENT ATTENDANCE
// =====================================

async function loadParentAttendance(linkedStudentIds) {
    const container = getElement("parentAttendanceContainer");

    if (!container) {
        console.error("Parent attendance HTML container not found.");
        return;
    }

    container.replaceChildren();

    const heading = document.createElement("h3");
    heading.textContent = "Children's Attendance";
    container.appendChild(heading);

    const loading = document.createElement("p");
    loading.textContent = "Loading attendance records...";
    container.appendChild(loading);

    try {
        for (const studentUid of linkedStudentIds) {

            // Get the linked student's profile
            const studentDoc = await getDoc(
                doc(db, "users", studentUid)
            );

            if (!studentDoc.exists()) continue;

            const studentData = studentDoc.data();

            // Retrieve only this child's attendance
            const attendanceQuery = query(
                collection(db, "Attendance"),
                where("studentUid", "==", studentUid)
            );

            const snapshot = await getDocs(attendanceQuery);

            const records = [];

            snapshot.forEach(attendanceDoc => {
                records.push(attendanceDoc.data());
            });

            // Sort newest attendance first
            records.sort((a, b) =>
                String(b.date || "").localeCompare(
                    String(a.date || "")
                )
            );

            // Calculate attendance summary
            const total = records.length;

            const attended = records.filter(record =>
                ["present", "late"].includes(
                    String(record.status || "").toLowerCase()
                )
            ).length;

            const absent = records.filter(record =>
                String(record.status || "").toLowerCase() === "absent"
            ).length;

            const excused = records.filter(record =>
                String(record.status || "").toLowerCase() === "excused"
            ).length;

            const eligible = total - excused;

            const percentage = eligible > 0
                ? Math.round((attended / eligible) * 100)
                : 0;

            // CHILD ATTENDANCE CARD
            const childCard = document.createElement("div");
            childCard.className = "info-card";

            const childHeading = document.createElement("h4");
            childHeading.textContent =
                studentData.name ||
                studentData.fullName ||
                studentData.studentName ||
                "Student";

            childCard.appendChild(childHeading);

            const studentId = document.createElement("p");
            studentId.textContent =
                "Student ID: " +
                (studentData.studentId || "Not available");

            childCard.appendChild(studentId);

            // ATTENDANCE SUMMARY
            const summary = document.createElement("div");
            summary.className = "dashboard-grid";

            const summaryItems = [
                ["Total Lessons", total],
                ["Present / Late", attended],
                ["Absent", absent],
                ["Attendance Percentage", percentage + "%"]
            ];

            summaryItems.forEach(item => {
                const box = document.createElement("div");
                box.className = "info-card";

                const label = document.createElement("h4");
                label.textContent = item[0];

                const value = document.createElement("p");
                value.textContent = String(item[1]);

                box.appendChild(label);
                box.appendChild(value);
                summary.appendChild(box);
            });

            childCard.appendChild(summary);

            // ATTENDANCE HISTORY
            const historyHeading = document.createElement("h4");
            historyHeading.textContent = "Attendance History";

            childCard.appendChild(historyHeading);

            if (records.length === 0) {
                const empty = document.createElement("p");
                empty.textContent =
                    "No attendance records found yet.";

                childCard.appendChild(empty);
            } else {
                records.forEach(record => {
                    const entry = document.createElement("div");
                    entry.className = "info-card";

                    const date = document.createElement("h4");
                    date.textContent =
                        record.date || "Date unavailable";

                    const lesson = document.createElement("p");
                    lesson.textContent =
                        "Lesson: " +
                        (record.session || "Not specified");

                    const status = document.createElement("p");
                    status.textContent =
                        "Status: " +
                        (record.status || "Not specified");

                    const note = document.createElement("p");
                    note.textContent =
                        "Note: " +
                        (record.note || "No additional note");

                    entry.appendChild(date);
                    entry.appendChild(lesson);
                    entry.appendChild(status);
                    entry.appendChild(note);

                    childCard.appendChild(entry);
                });
            }

            container.appendChild(childCard);
        }

        loading.remove();

        if (container.children.length === 1) {
            const empty = document.createElement("p");
            empty.textContent =
                "No linked student attendance records are available.";

            container.appendChild(empty);
        }

    } catch (error) {
        console.error("Parent attendance error:", error);

        container.replaceChildren();

        const errorHeading = document.createElement("h3");
        errorHeading.textContent = "Children's Attendance";

        const errorMessage = document.createElement("p");
        errorMessage.textContent =
            "Unable to load attendance records. Please try again later.";

        container.appendChild(errorHeading);
        container.appendChild(errorMessage);
    }
}


// =====================================
// PARENT REGISTRATION AND PORTAL LOGIN
// =====================================

const parentLoginForm = getElement("parentLoginForm");
const parentLoginArea = getElement("parentLoginArea");
const parentDashboard = getElement("parentDashboard");
const parentLoginMessage = getElement("parentLoginMessage");

const parentRegistrationArea = getElement("parentRegistrationArea");
const parentRegistrationForm = getElement("parentRegistrationForm");
const parentRegistrationMessage = getElement("parentRegistrationMessage");
const showParentRegistration = getElement("showParentRegistration");
const backToParentLogin = getElement("backToParentLogin");

function showParentLoginView() {
    const parentLoginView = getElement("parentLoginView");
    if (parentLoginView) parentLoginView.style.display = "block";
    if (parentRegistrationArea) parentRegistrationArea.style.display = "none";
    if (parentLoginMessage) parentLoginMessage.textContent = "";
    if (parentRegistrationMessage) parentRegistrationMessage.textContent = "";
}

function showParentRegistrationView() {
    const parentLoginView = getElement("parentLoginView");
    if (parentLoginView) parentLoginView.style.display = "none";
    if (parentRegistrationArea) parentRegistrationArea.style.display = "block";
    if (parentLoginMessage) parentLoginMessage.textContent = "";
    if (parentRegistrationMessage) parentRegistrationMessage.textContent = "";
}

if (showParentRegistration) {
    showParentRegistration.addEventListener("click", showParentRegistrationView);
}

if (backToParentLogin) {
    backToParentLogin.addEventListener("click", showParentLoginView);
}

// PARENT SELF-REGISTRATION
if (parentRegistrationForm) {
    parentRegistrationForm.addEventListener("submit", async function (e) {
        e.preventDefault();

        const parentName = getElement("parentRegistrationName")?.value.trim() || "";
        const email = getElement("parentRegistrationEmail")?.value.trim() || "";
        const phone = getElement("parentRegistrationPhone")?.value.trim() || "";
        const password = getElement("parentRegistrationPassword")?.value || "";
        const confirmPassword = getElement("parentRegistrationConfirmPassword")?.value || "";

        if (!parentName || !email || !phone || !password || !confirmPassword) {
            showMessage("parentRegistrationMessage", "Please complete all the fields.");
            return;
        }
        if (password.length < 6) {
            showMessage("parentRegistrationMessage", "Your password must contain at least 6 characters.");
            return;
        }
        if (password !== confirmPassword) {
            showMessage("parentRegistrationMessage", "The passwords do not match.");
            return;
        }

        let accountCreated = false;
        try {
            showMessage("parentRegistrationMessage", "Creating your parent account...");
            const credential = await createUserWithEmailAndPassword(auth, email, password);
            const user = credential.user;
            accountCreated = true;

            await setDoc(doc(db, "parentsAccounts", user.uid), {
                uid: user.uid,
                parentName,
                email: user.email || email,
                phone,
                "student Ids": [],
                createdAt: serverTimestamp()
            });

            await signOut(auth);
            parentRegistrationForm.reset();
            showParentLoginView();
            showMessage(
                "parentLoginMessage",
                "Your parent account has been created successfully. You can now log in. Your child's profile and records will become available after the administrator links your child to your account."
            );
        } catch (error) {
            console.error("Parent registration error:", error);
            if (accountCreated && auth.currentUser) {
                try {
                    await signOut(auth);
                } catch (signOutError) {
                    console.error("Parent registration sign-out error:", signOutError);
                }
            }

            let message = error.message || "Unable to create your parent account.";
            if (error.code === "auth/email-already-in-use") {
                message = "This email address is already registered. Please log in instead.";
            } else if (error.code === "auth/weak-password") {
                message = "Your password is too weak. Use at least 6 characters.";
            } else if (error.code === "auth/invalid-email") {
                message = "Please enter a valid email address.";
            } else if (error.code === "permission-denied") {
                message = "Your account was created, but the parent profile could not be saved. Please contact the madrasah administrator before trying again.";
            }
            showMessage("parentRegistrationMessage", message);
        }
    });
}

// PARENT LOGIN
if (parentLoginForm) {
    parentLoginForm.addEventListener("submit", async function (e) {
        e.preventDefault();
        const email = getElement("parentEmail")?.value.trim() || "";
        const password = getElement("parentPassword")?.value || "";

        try {
            showMessage("parentLoginMessage", "Logging in...");
            const credential = await signInWithEmailAndPassword(auth, email, password);
            const user = credential.user;
            const parentDoc = await getDoc(doc(db, "parentsAccounts", user.uid));

            if (!parentDoc.exists()) {
                await signOut(auth);
                throw new Error("Parent account not found. Contact the administrator.");
            }

            const parentData = parentDoc.data();
            const linkedStudentIds = getParentStudentIds(parentData);
            const parentName = getParentName(parentData);

            if (getElement("parentWelcome")) {
                getElement("parentWelcome").textContent = `Welcome, ${parentName}`;
            }
            if (getElement("parentProfileName")) {
                getElement("parentProfileName").textContent = parentName;
            }
            if (getElement("parentProfileEmail")) {
                getElement("parentProfileEmail").textContent = user.email || "Not available";
            }

            if (parentLoginArea) parentLoginArea.style.display = "none";
            if (parentDashboard) parentDashboard.style.display = "block";
            window.currentAuthenticatedPortal = "parent-portal";
            showMessage("parentLoginMessage", "");

            const pendingApproval = getElement("parentPendingApproval");
            const childProfileSection = getElement("parentChildProfileSection");

            if (linkedStudentIds.length === 0) {
                if (pendingApproval) pendingApproval.style.display = "block";
                if (childProfileSection) childProfileSection.style.display = "none";

                const academicPanel = getElement("parentAcademicRecordsPanel");
                if (academicPanel) academicPanel.remove();

                const attendanceContainer = getElement("parentAttendanceContainer");
                if (attendanceContainer) {
                    attendanceContainer.replaceChildren();
                    const heading = document.createElement("h3");
                    heading.textContent = "Children's Attendance";
                    const message = document.createElement("p");
                    message.textContent = "Attendance records will appear here after the administrator links your child to your account.";
                    attendanceContainer.append(heading, message);
                }

                keepLogoutAtBottom("parentDashboard", "parentLogout");
                return;
            }

            if (pendingApproval) pendingApproval.style.display = "none";
            if (childProfileSection) childProfileSection.style.display = "block";

            let firstChildData = null;
            for (const linkedUid of linkedStudentIds) {
                const studentDoc = await getDoc(doc(db, "users", linkedUid));
                if (studentDoc.exists()) {
                    firstChildData = studentDoc.data();
                    break;
                }
            }
            if (!firstChildData) {
                throw new Error("The linked student profile could not be found. Please contact the administrator.");
            }

            if (getElement("childProfileName")) {
                getElement("childProfileName").textContent =
                    firstChildData.name || firstChildData.fullName ||
                    firstChildData.studentName || "Not available";
            }
            if (getElement("childProfileId")) {
                getElement("childProfileId").textContent = firstChildData.studentId || "Not available";
            }
            if (getElement("childProfileProgramme")) {
                getElement("childProfileProgramme").textContent = firstChildData.programme || "Not available";
            }

            await loadParentAcademicRecords(linkedStudentIds);
            await loadParentAttendance(linkedStudentIds);
            keepLogoutAtBottom("parentDashboard", "parentLogout");
        } catch (error) {
            console.error("Parent login error:", error);
            if (auth.currentUser) {
                try {
                    await signOut(auth);
                } catch (signOutError) {
                    console.error("Parent login cleanup error:", signOutError);
                }
            }

            showMessage(
                "parentLoginMessage",
                error.code === "auth/invalid-credential" ||
                error.code === "auth/user-not-found" ||
                error.code === "auth/wrong-password"
                    ? "Incorrect email address or password."
                    : error.code === "permission-denied"
                        ? "Access denied. Please check the Firestore security rules."
                        : error.message
            );
        }
    });
}


// =====================================
// PARENT LOGOUT
// =====================================

const parentLogout = getElement("parentLogout");

if (parentLogout) {
    parentLogout.addEventListener("click", async function () {
        try {
            await signOut(auth);
            window.currentAuthenticatedPortal = null;

            parentDashboard.style.display = "none";
            parentLoginArea.style.display = "block";

            parentLoginForm.reset();

            // Remove academic reports
            const panel = getElement("parentAcademicRecordsPanel");

            if (panel) {
                panel.remove();
            }

            // Reset attendance section
            const attendance = getElement(
                "parentAttendanceContainer"
            );

            if (attendance) {
                attendance.replaceChildren();

                const heading = document.createElement("h3");
                heading.textContent = "Children's Attendance";

                const message = document.createElement("p");
                message.textContent =
                    "Your children's attendance records will appear here.";

                attendance.appendChild(heading);
                attendance.appendChild(message);
            }

        } catch (error) {
            console.error("Parent logout error:", error);
        }
    });
}


// =====================================
// ADMIN DASHBOARD STATISTICS
// =====================================

async function loadAdminStatistics() {
    const studentsElement = getElement("totalStudents");
    const parentsElement = getElement("totalParents");
    const recordsElement = getElement("totalAcademicRecords");

    if (!studentsElement || !parentsElement || !recordsElement) return;

    studentsElement.textContent = "Loading...";
    parentsElement.textContent = "Loading...";
    recordsElement.textContent = "Loading...";

    try {
        const [studentsCount, parentsCount, recordsCount] =
            await Promise.all([
                getCountFromServer(collection(db, "users")),
                getCountFromServer(collection(db, "parentsAccounts")),
                getCountFromServer(collection(db, "AcademicRecords"))
            ]);

        studentsElement.textContent =
            studentsCount.data().count.toLocaleString();

        parentsElement.textContent =
            parentsCount.data().count.toLocaleString();

        recordsElement.textContent =
            recordsCount.data().count.toLocaleString();

    } catch (error) {
        console.error("Dashboard statistics error:", error);

        studentsElement.textContent = "Unavailable";
        parentsElement.textContent = "Unavailable";
        recordsElement.textContent = "Unavailable";
    }
}


// =====================================
// STUDENT MANAGEMENT
// =====================================

const studentsTableBody = getElement("studentsTableBody");
const studentSearch = getElement("studentSearch");
const studentManagementMessage = getElement("studentManagementMessage");

let allStudents = [];

async function loadStudents() {
    if (!studentsTableBody) return;

    studentsTableBody.innerHTML =
        `<tr><td colspan="5">Loading students...</td></tr>`;

    if (studentManagementMessage) {
        studentManagementMessage.textContent = "";
    }

    try {
        const snapshot = await getDocs(collection(db, "users"));

        allStudents = snapshot.docs.map(studentDoc => ({
            uid: studentDoc.id,
            ...studentDoc.data()
        }));

        displayStudents(allStudents);

    } catch (error) {
        console.error("Student loading error:", error);

        studentsTableBody.innerHTML =
            `<tr><td colspan="5">Unable to load students.</td></tr>`;

        if (studentManagementMessage) {
            studentManagementMessage.textContent =
                error.code === "permission-denied"
                    ? "Access denied. Only an authorised administrator can view all student records."
                    : error.message;
        }
    }
}

function displayStudents(students) {
    if (!studentsTableBody) return;

    studentsTableBody.innerHTML = "";

    if (!students.length) {
        studentsTableBody.innerHTML =
            `<tr><td colspan="5">No students found.</td></tr>`;
        return;
    }

    students.forEach(student => {
        const row = document.createElement("tr");

        [
            student.name || "Not available",
            student.email || "Not available",
            student.studentId || "Not available",
            student.programme || "Not available"
        ].forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
        });

        const actionCell = document.createElement("td");

        const viewButton = document.createElement("button");
        viewButton.type = "button";
        viewButton.textContent = "View";
        viewButton.className = "primary-btn";
        viewButton.addEventListener("click", () => viewStudent(student));

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.textContent = "Edit";
        editButton.className = "primary-btn";
        editButton.style.marginLeft = "5px";
        editButton.addEventListener("click", () => editStudent(student));

        actionCell.append(viewButton, editButton);
        row.appendChild(actionCell);
        studentsTableBody.appendChild(row);
    });
}

if (studentSearch) {
    studentSearch.addEventListener("input", function () {
        const term = studentSearch.value.trim().toLowerCase();

        displayStudents(allStudents.filter(student =>
            (student.name || "").toLowerCase().includes(term) ||
            (student.email || "").toLowerCase().includes(term) ||
            (student.studentId || "").toLowerCase().includes(term)
        ));
    });
}

function viewStudent(student) {
    alert([
        "STUDENT INFORMATION",
        "",
        "Name: " + (student.name || "Not available"),
        "Email: " + (student.email || "Not available"),
        "Student ID: " + (student.studentId || "Not available"),
        "Age: " + (student.age || "Not available"),
        "Gender: " + (student.gender || "Not available"),
        "Parent/Guardian: " + (student.parentName || "Not available"),
        "Phone: " + (student.phone || "Not available"),
        "Programme: " + (student.programme || "Not available"),
        "Schedule: " + (student.schedule || "Not available")
    ].join("\n"));
}

async function editStudent(student) {
    const name = prompt("Edit student name:", student.name || "");
    if (name === null) return;
    if (!name.trim()) return alert("Student name cannot be empty.");

    const studentId = prompt("Edit Student ID:", student.studentId || "");
    if (studentId === null) return;
    if (!studentId.trim()) return alert("Student ID cannot be empty.");

    const age = prompt("Edit student age:", student.age || "");
    if (age === null) return;

    const gender = prompt("Edit student gender:", student.gender || "");
    if (gender === null) return;

    const parentName = prompt(
        "Edit parent/guardian name:", student.parentName || ""
    );
    if (parentName === null) return;

    const phone = prompt("Edit phone number:", student.phone || "");
    if (phone === null) return;

    const programme = prompt(
        "Edit student's programme:", student.programme || ""
    );
    if (programme === null) return;

    const schedule = prompt(
        "Edit student's class schedule:", student.schedule || ""
    );
    if (schedule === null) return;

    if (!confirm("Save the changes made to " + student.name + "?")) return;

    try {
        studentManagementMessage.textContent =
            "Saving student information...";

        await updateDoc(doc(db, "users", student.uid), {
            name: name.trim(),
            studentId: studentId.trim(),
            age: age.trim(),
            gender: gender.trim(),
            parentName: parentName.trim(),
            phone: phone.trim(),
            programme: programme.trim(),
            schedule: schedule.trim(),
            updatedAt: serverTimestamp()
        });

        studentManagementMessage.textContent =
            "Student information updated successfully.";

        await loadStudents();
        await loadAdminStatistics();
        populateLinkingOptions();
        populateAcademicStudentOptions();
        populatePrincipalRemarkStudentOptions();

        alert("Student information updated successfully.");

    } catch (error) {
        console.error("Student editing error:", error);

        studentManagementMessage.textContent =
            error.code === "permission-denied"
                ? "You are not authorised to edit this student."
                : "Unable to update student: " + error.message;
    }
}


// =====================================
// PARENT MANAGEMENT
// =====================================

const parentsTableBody = getElement("parentsTableBody");
const parentSearch = getElement("parentSearch");
const parentManagementMessage = getElement("parentManagementMessage");

let allParents = [];

function getLinkedStudentNames(parent) {
    const linkedIds = getParentStudentIds(parent);

    if (!linkedIds.length) return "No linked students";

    return linkedIds.map(uid => {
        const student = allStudents.find(item => item.uid === uid);
        return student ? (student.name || student.studentId || uid) : uid;
    }).join(", ");
}

async function loadParents() {
    if (!parentsTableBody) return;

    parentsTableBody.innerHTML =
        `<tr><td colspan="4">Loading parents...</td></tr>`;

    if (parentManagementMessage) {
        parentManagementMessage.textContent = "";
    }

    try {
        const snapshot = await getDocs(collection(db, "parentsAccounts"));

        allParents = snapshot.docs.map(parentDoc => ({
            uid: parentDoc.id,
            ...parentDoc.data()
        }));

        displayParents(allParents);
        populateLinkingOptions();

    } catch (error) {
        console.error("Parent loading error:", error);

        parentsTableBody.innerHTML =
            `<tr><td colspan="4">Unable to load parents.</td></tr>`;

        if (parentManagementMessage) {
            parentManagementMessage.textContent =
                error.code === "permission-denied"
                    ? "Access denied. Only an authorised administrator can view parent records."
                    : error.message;
        }
    }
}

function displayParents(parents) {
    if (!parentsTableBody) return;

    parentsTableBody.innerHTML = "";

    if (!parents.length) {
        parentsTableBody.innerHTML =
            `<tr><td colspan="4">No parent accounts found.</td></tr>`;
        return;
    }

    parents.forEach(parent => {
        const row = document.createElement("tr");

        const nameCell = document.createElement("td");
        nameCell.textContent = getParentName(parent);

        const emailCell = document.createElement("td");
        emailCell.textContent = parent.email || "Not stored in Firestore";

        const studentsCell = document.createElement("td");
        studentsCell.textContent = getLinkedStudentNames(parent);

        const actionCell = document.createElement("td");

        const viewButton = document.createElement("button");
        viewButton.type = "button";
        viewButton.textContent = "View";
        viewButton.className = "primary-btn";
        viewButton.addEventListener("click", () => viewParent(parent));

        const editButton = document.createElement("button");
        editButton.type = "button";
        editButton.textContent = "Edit";
        editButton.className = "primary-btn";
        editButton.style.marginLeft = "5px";
        editButton.addEventListener("click", () => editParent(parent));

        actionCell.append(viewButton, editButton);
        row.append(nameCell, emailCell, studentsCell, actionCell);
        parentsTableBody.appendChild(row);
    });
}

if (parentSearch) {
    parentSearch.addEventListener("input", function () {
        const term = parentSearch.value.trim().toLowerCase();

        displayParents(allParents.filter(parent =>
            getParentName(parent).toLowerCase().includes(term) ||
            (parent.email || "").toLowerCase().includes(term)
        ));
    });
}

function viewParent(parent) {
    const linkedIds = getParentStudentIds(parent);

    alert([
        "PARENT INFORMATION",
        "",
        "Name: " + getParentName(parent),
        "Email: " + (parent.email || "Not stored in Firestore"),
        "Phone: " + (parent.phone || "Not available"),
        "Parent Account UID: " + parent.uid,
        "",
        "LINKED STUDENTS",
        linkedIds.length ? getLinkedStudentNames(parent) : "No students linked"
    ].join("\n"));
}

async function editParent(parent) {
    const currentName = getParentName(parent);

    const newName = prompt(
        "Edit parent/guardian name:",
        currentName === "Name not available" ? "" : currentName
    );

    if (newName === null) return;
    if (!newName.trim()) return alert("Parent name cannot be empty.");

    const newPhone = prompt(
        "Edit parent phone number:", parent.phone || ""
    );

    if (newPhone === null) return;

    if (!confirm("Save the changes made to " + currentName + "?")) return;

    try {
        parentManagementMessage.textContent =
            "Updating parent information...";

        const updates = {
            parentName: newName.trim(),
            "Parent name": newName.trim(),
            phone: newPhone.trim(),
            updatedAt: serverTimestamp()
        };

        if (Object.prototype.hasOwnProperty.call(parent, "name")) {
            updates.name = newName.trim();
        }

        await updateDoc(doc(db, "parentsAccounts", parent.uid), updates);

        parentManagementMessage.textContent =
            "Parent information updated successfully.";

        await loadParents();
        await loadAdminStatistics();

        alert("Parent information updated successfully.");

    } catch (error) {
        console.error("Parent editing error:", error);

        parentManagementMessage.textContent =
            error.code === "permission-denied"
                ? "You are not authorised to edit this parent account."
                : "Unable to update parent: " + error.message;
    }
}


// =====================================
// STUDENT-PARENT LINKING
// =====================================

const studentParentLinkMessage = getElement("studentParentLinkMessage");

function createStudentParentLinkingForm() {
    if (!studentParentLinkMessage) return;

    if (getElement("studentParentLinkForm")) {
        populateLinkingOptions();
        return;
    }

    const formContainer = document.createElement("div");
    formContainer.id = "studentParentLinkForm";

    const heading = document.createElement("h4");
    heading.textContent = "Connect a Student to a Parent";

    const description = document.createElement("p");
    description.textContent =
        "Select the student and the parent whose account should monitor the student.";

    const studentLabel = document.createElement("label");
    studentLabel.textContent = "Select Student";
    studentLabel.htmlFor = "linkStudentSelect";

    const studentSelect = document.createElement("select");
    studentSelect.id = "linkStudentSelect";

    const parentLabel = document.createElement("label");
    parentLabel.textContent = "Select Parent";
    parentLabel.htmlFor = "linkParentSelect";

    const parentSelect = document.createElement("select");
    parentSelect.id = "linkParentSelect";

    const button = document.createElement("button");
    button.type = "button";
    button.id = "linkStudentButton";
    button.className = "primary-btn";
    button.textContent = "Link Student to Parent";

    const status = document.createElement("p");
    status.id = "studentParentLinkStatus";
    status.setAttribute("role", "status");

    formContainer.append(
        heading, description, studentLabel, studentSelect,
        parentLabel, parentSelect, button, status
    );

    studentParentLinkMessage.parentElement.insertBefore(
        formContainer, studentParentLinkMessage
    );

    button.addEventListener("click", linkStudentToParent);
    populateLinkingOptions();
}

function populateLinkingOptions() {
    const studentSelect = getElement("linkStudentSelect");
    const parentSelect = getElement("linkParentSelect");

    if (!studentSelect || !parentSelect) return;

    const previousStudent = studentSelect.value;
    const previousParent = parentSelect.value;

    studentSelect.innerHTML =
        '<option value="">Select a student</option>';

    parentSelect.innerHTML =
        '<option value="">Select a parent</option>';

    allStudents.forEach(student => {
        const option = document.createElement("option");
        option.value = student.uid;
        option.textContent =
            `${student.name || "Unnamed Student"} (${student.studentId || student.uid})`;
        studentSelect.appendChild(option);
    });

    allParents.forEach(parent => {
        const option = document.createElement("option");
        option.value = parent.uid;
        option.textContent =
            `${getParentName(parent)} (${parent.email || parent.uid})`;
        parentSelect.appendChild(option);
    });

    if (allStudents.some(student => student.uid === previousStudent)) {
        studentSelect.value = previousStudent;
    }

    if (allParents.some(parent => parent.uid === previousParent)) {
        parentSelect.value = previousParent;
    }
}

async function linkStudentToParent() {
    const studentSelect = getElement("linkStudentSelect");
    const parentSelect = getElement("linkParentSelect");
    const status = getElement("studentParentLinkStatus");
    const linkButton = getElement("linkStudentButton");

    if (!studentSelect || !parentSelect || !status || !linkButton) return;

    const studentUid = studentSelect.value;
    const parentUid = parentSelect.value;

    if (!studentUid || !parentUid) {
        status.textContent = "Please select both a student and a parent.";
        return;
    }

    const student = allStudents.find(item => item.uid === studentUid);
    const parent = allParents.find(item => item.uid === parentUid);

    if (!student || !parent) {
        status.textContent =
            "Student or parent record could not be found. Refresh the page and try again.";
        return;
    }

    const existingLinks = getParentStudentIds(parent);

    if (existingLinks.includes(studentUid)) {
        status.textContent =
            "This student is already linked to this parent.";
        return;
    }

    if (!confirm(
        `Are you sure you want to link ${student.name || "this student"} to ${getParentName(parent)}?`
    )) return;

    try {
        linkButton.disabled = true;
        status.textContent = "Saving student-parent relationship...";

        await updateDoc(doc(db, "parentsAccounts", parentUid), {
            "student Ids": arrayUnion(studentUid),
            updatedAt: serverTimestamp()
        });

        parent["student Ids"] = [...existingLinks, studentUid];

        await loadParents();
        await loadAdminStatistics();

        status.textContent =
            `${student.name || "Student"} has been successfully linked to ${getParentName(parent)}.`;

        studentSelect.value = "";
        parentSelect.value = "";

    } catch (error) {
        console.error("Student-parent linking error:", error);

        status.textContent =
            error.code === "permission-denied"
                ? "Access denied. Your Firestore rules do not permit this update."
                : "Unable to link student: " + error.message;

    } finally {
        linkButton.disabled = false;
    }
}


// =====================================
// ACADEMIC RECORDS MANAGEMENT
// =====================================

function createAcademicRecordsManager() {
    const linkMessage = getElement("studentParentLinkMessage");

    if (!linkMessage) return;

    if (getElement("academicRecordsManager")) {
        populateAcademicStudentOptions();
        loadAllAcademicRecords();
        return;
    }

    const manager = document.createElement("div");
    manager.className = "info-card";
    manager.id = "academicRecordsManager";

    manager.innerHTML = `
        <h3>Academic Records Management</h3>
        <p>Record and manage students' academic performance.</p>

        <form id="academicRecordForm">

            <label for="academicStudentSelect">Select Student</label>
            <select id="academicStudentSelect" required>
                <option value="">Select a student</option>
            </select>

            <label for="academicSubject">Subject</label>
            <select id="academicSubject" required>
                <option value="">Select subject</option>
                <option value="Qur'an">Qur'an</option>
                <option value="Tajwid">Tajwīd</option>
                <option value="Memorisation">Qur'an Memorisation</option>
                <option value="Arabic">Arabic</option>
                <option value="Hadith">Hadith</option>
                <option value="Fiqh">Fiqh</option>
                <option value="Tawhid">Tawḥīd</option>
                <option value="Nahw">Nahw</option>
                <option value="Sarf">Sarf</option>
                <option value="Tafsir">Tafsīr</option>
                <option value="Islamic Studies">Islamic Studies</option>
                <option value="Other">Other</option>
            </select>

            <label for="academicTerm">Term</label>
            <select id="academicTerm" required>
                <option value="">Select term</option>
                <option value="First Term">First Term</option>
                <option value="Second Term">Second Term</option>
                <option value="Third Term">Third Term</option>
            </select>

            <label for="academicSession">Academic Session</label>
            <input type="text" id="academicSession"
                placeholder="e.g. 2026/2027" required>

            <label for="academicScore">Score (out of 100)</label>
            <input type="number" id="academicScore"
                min="0" max="100" step="0.01" required>

            <label for="academicGrade">Automatically Calculated Grade</label>
            <input type="text" id="academicGrade"
                placeholder="Grade appears automatically" readonly>

            <label for="academicComment">Teacher's Comment</label>
            <textarea id="academicComment" rows="4"
                placeholder="Enter the student's performance or progress..."></textarea>

            <button type="submit" class="primary-btn"
                id="saveAcademicRecordButton">
                Save Academic Record
            </button>
        </form>

        <p id="academicRecordMessage" role="status"></p>

        <hr>

        <h3>Saved Academic Records</h3>
        <div id="adminAcademicRecordsList">
            Loading records...
        </div>
    `;

    linkMessage.parentElement.insertAdjacentElement("afterend", manager);

    getElement("academicRecordForm").addEventListener(
        "submit",
        saveAcademicRecord
    );

    const scoreInput = getElement("academicScore");
    const gradeInput = getElement("academicGrade");

    scoreInput.addEventListener("input", function () {
        const rawScore = scoreInput.value;

        if (rawScore === "") {
            gradeInput.value = "";
            return;
        }

        const score = Number(rawScore);

        if (
            Number.isFinite(score) &&
            score >= 0 &&
            score <= 100
        ) {
            gradeInput.value = calculateGrade(score);
        } else {
            gradeInput.value = "";
        }
    });

    populateAcademicStudentOptions();
    loadAllAcademicRecords();
}

function populateAcademicStudentOptions() {
    const select = getElement("academicStudentSelect");
    if (!select) return;

    const previous = select.value;

    select.innerHTML = '<option value="">Select a student</option>';

    allStudents.forEach(student => {
        const option = document.createElement("option");
        option.value = student.uid;
        option.textContent =
            `${student.name || "Unnamed Student"} (${student.studentId || student.uid})`;
        select.appendChild(option);
    });

    if (allStudents.some(student => student.uid === previous)) {
        select.value = previous;
    }
}

async function saveAcademicRecord(e) {
    e.preventDefault();

    const button = getElement("saveAcademicRecordButton");
    const studentUid = getElement("academicStudentSelect").value;
    const student = allStudents.find(item => item.uid === studentUid);

    if (!student) {
        showMessage("academicRecordMessage", "Please select a valid student.");
        return;
    }

    const score = Number(getElement("academicScore").value);

    if (!Number.isFinite(score) || score < 0 || score > 100) {
        showMessage("academicRecordMessage", "Enter a score between 0 and 100.");
        return;
    }

    const record = {
        studentUid,
        studentName: student.name || "Unnamed Student",
        studentId: student.studentId || "",
        subject: getElement("academicSubject").value,
        term: getElement("academicTerm").value,
        session: getElement("academicSession").value.trim(),
        score,
        grade: calculateGrade(score),
        comment: getElement("academicComment").value.trim(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: auth.currentUser?.uid || ""
    };

    try {
        button.disabled = true;
        button.textContent = "Saving...";

        await addDoc(collection(db, "AcademicRecords"), record);

        showMessage(
            "academicRecordMessage",
            "Academic record saved successfully."
        );

        getElement("academicRecordForm").reset();

        await loadAllAcademicRecords();
        await loadAdminStatistics();

    } catch (error) {
        console.error("Saving academic record error:", error);

        showMessage(
            "academicRecordMessage",
            error.code === "permission-denied"
                ? "Access denied. Check your Firestore security rules."
                : "Unable to save record: " + error.message
        );

    } finally {
        button.disabled = false;
        button.textContent = "Save Academic Record";
    }
}

async function loadAllAcademicRecords() {
    const container = getElement("adminAcademicRecordsList");
    if (!container) return;

    container.textContent = "Loading records...";

    try {
        const snapshot = await getDocs(
            collection(db, "AcademicRecords")
        );

        const records = snapshot.docs.map(item => ({
            id: item.id,
            ...item.data()
        }));

        container.innerHTML = "";

        if (!records.length) {
            container.textContent = "No academic records have been saved yet.";
            return;
        }

        records.sort((a, b) => {
            const dateA = a.createdAt?.toMillis?.() || 0;
            const dateB = b.createdAt?.toMillis?.() || 0;
            return dateB - dateA;
        });

        records.forEach(record => {
            const item = document.createElement("div");
            item.className = "academic-record-card";
            item.style.cssText =
                "padding:14px;margin:12px 0;border:1px solid #ddd;border-radius:10px;background:#fff;";

            const heading = document.createElement("h4");
            heading.textContent =
                `${record.studentName || "Student"} — ${record.subject || "Subject"}`;

            const details = document.createElement("p");
            details.textContent =
                `Student ID: ${record.studentId || "Not available"} | ` +
                `${record.term || ""} | ${record.session || ""}`;

            const result = document.createElement("p");
            result.textContent =
                `Score: ${record.score ?? ""}/100 | Grade: ${record.grade || ""}`;

            const comment = document.createElement("p");
            comment.textContent =
                `Comment: ${record.comment || "No comment"}`;

            item.append(heading, details, result, comment);
            container.appendChild(item);
        });

    } catch (error) {
        console.error("Loading academic records error:", error);

        container.textContent =
            error.code === "permission-denied"
                ? "Access denied. Check Firestore security rules."
                : "Unable to load academic records: " + error.message;
    }
}


// =====================================
// PRINCIPAL'S REMARKS MANAGEMENT
// =====================================

function createPrincipalRemarksManager() {
    const academicManager = getElement("academicRecordsManager");

    if (!academicManager) return;

    if (getElement("principalRemarksManager")) {
        populatePrincipalRemarkStudentOptions();
        loadPrincipalRemarks();
        return;
    }

    const manager = document.createElement("div");
    manager.className = "info-card";
    manager.id = "principalRemarksManager";

    manager.style.cssText =
        "margin-top:25px;padding:20px;border:1px solid #ddd;border-radius:10px;";

    manager.innerHTML = `
        <h3>Principal's Remarks Management</h3>

        <p>
            Add a separate Principal's Remark for each student's
            academic session and term.
        </p>

        <form id="principalRemarkForm">

            <label for="principalRemarkStudent">
                Select Student
            </label>

            <select id="principalRemarkStudent" required>
                <option value="">Select a student</option>
            </select>

            <label for="principalRemarkTerm">
                Select Term
            </label>

            <select id="principalRemarkTerm" required>
                <option value="">Select term</option>
                <option value="First Term">First Term</option>
                <option value="Second Term">Second Term</option>
                <option value="Third Term">Third Term</option>
            </select>

            <label for="principalRemarkSession">
                Academic Session
            </label>

            <input
                type="text"
                id="principalRemarkSession"
                placeholder="e.g. 2026/2027"
                required
            >

            <label for="principalRemarkText">
                Principal's Remark
            </label>

            <textarea
                id="principalRemarkText"
                rows="5"
                placeholder="Write the Principal's remark for this student..."
                required
            ></textarea>

            <button
                type="submit"
                class="primary-btn"
                id="savePrincipalRemarkButton"
            >
                Save Principal's Remark
            </button>

            <button
                type="button"
                class="primary-btn"
                id="cancelPrincipalRemarkEdit"
                style="display:none;margin-left:5px;"
            >
                Cancel Editing
            </button>

        </form>

        <p id="principalRemarkMessage" role="status"></p>

        <hr>

        <h3>Saved Principal's Remarks</h3>

        <div id="principalRemarksList">
            Loading remarks...
        </div>
    `;

    academicManager.insertAdjacentElement("afterend", manager);

    getElement("principalRemarkForm").addEventListener(
        "submit",
        savePrincipalRemark
    );

    getElement("cancelPrincipalRemarkEdit").addEventListener(
        "click",
        resetPrincipalRemarkForm
    );

    populatePrincipalRemarkStudentOptions();
    loadPrincipalRemarks();
}

let editingPrincipalRemarkId = null;

function populatePrincipalRemarkStudentOptions() {
    const select = getElement("principalRemarkStudent");
    if (!select) return;

    const previous = select.value;

    select.innerHTML =
        '<option value="">Select a student</option>';

    allStudents.forEach(student => {
        const option = document.createElement("option");
        option.value = student.uid;
        option.textContent =
            `${student.name || "Unnamed Student"} (${student.studentId || student.uid})`;

        select.appendChild(option);
    });

    if (allStudents.some(student => student.uid === previous)) {
        select.value = previous;
    }
}

async function savePrincipalRemark(e) {
    e.preventDefault();

    const button = getElement("savePrincipalRemarkButton");

    const studentUid = getElement("principalRemarkStudent").value;
    const term = getElement("principalRemarkTerm").value;
    const session = getElement("principalRemarkSession").value.trim();
    const remark = getElement("principalRemarkText").value.trim();

    const student = allStudents.find(item => item.uid === studentUid);

    if (!student) {
        showMessage(
            "principalRemarkMessage",
            "Please select a valid student."
        );
        return;
    }

    if (!term || !session || !remark) {
        showMessage(
            "principalRemarkMessage",
            "Please complete all fields."
        );
        return;
    }

    const remarkId = editingPrincipalRemarkId ||
        getPrincipalRemarkId(studentUid, term, session);

    const remarkData = {
        studentUid,
        studentName: student.name || "Unnamed Student",
        studentId: student.studentId || "",
        term,
        session,
        remark,
        updatedAt: serverTimestamp(),
        updatedBy: auth.currentUser?.uid || ""
    };

    try {
        button.disabled = true;
        button.textContent = "Saving...";

        const remarkRef = doc(db, "PrincipalRemarks", remarkId);

        if (editingPrincipalRemarkId) {
            await updateDoc(remarkRef, remarkData);
        } else {
            await setDoc(remarkRef, {
                ...remarkData,
                createdAt: serverTimestamp()
            });
        }

        showMessage(
            "principalRemarkMessage",
            "Principal's Remark saved successfully."
        );

        resetPrincipalRemarkForm();
        await loadPrincipalRemarks();

    } catch (error) {
        console.error("Principal's remark saving error:", error);

        showMessage(
            "principalRemarkMessage",
            error.code === "permission-denied"
                ? "Access denied. Check your Firestore security rules."
                : "Unable to save Principal's Remark: " + error.message
        );

    } finally {
        button.disabled = false;
        button.textContent = "Save Principal's Remark";
    }
}

async function loadPrincipalRemarks() {
    const container = getElement("principalRemarksList");
    if (!container) return;

    container.textContent = "Loading remarks...";

    try {
        const snapshot = await getDocs(
            collection(db, "PrincipalRemarks")
        );

        const remarks = snapshot.docs.map(item => ({
            id: item.id,
            ...item.data()
        }));

        remarks.sort((a, b) => {
            const sessionComparison =
                String(b.session || "").localeCompare(String(a.session || ""));

            if (sessionComparison !== 0) return sessionComparison;

            return String(a.term || "").localeCompare(String(b.term || ""));
        });

        container.innerHTML = "";

        if (!remarks.length) {
            container.textContent =
                "No Principal's Remarks have been added yet.";
            return;
        }

        remarks.forEach(remark => {
            const card = document.createElement("div");

            card.className = "academic-record-card";
            card.style.cssText = `
                padding:15px;
                margin:12px 0;
                border:1px solid #ddd;
                border-radius:10px;
                background:#fff;
            `;

            const heading = document.createElement("h4");
            heading.textContent =
                `${remark.studentName || "Student"} — ${remark.term || ""}`;

            const details = document.createElement("p");
            details.textContent =
                `Student ID: ${remark.studentId || "Not available"} | Session: ${remark.session || "Not available"}`;

            const text = document.createElement("p");
            text.textContent = remark.remark || "";
            text.style.whiteSpace = "pre-wrap";
            text.style.lineHeight = "1.6";

            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.textContent = "Edit Remark";
            editButton.className = "primary-btn";

            editButton.addEventListener("click", () => {
                editPrincipalRemark(remark);
            });

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.textContent = "Delete Remark";
            deleteButton.className = "primary-btn";
            deleteButton.style.marginLeft = "6px";

            deleteButton.addEventListener("click", () => {
                deletePrincipalRemark(remark);
            });

            card.append(
                heading,
                details,
                text,
                editButton,
                deleteButton
            );

            container.appendChild(card);
        });

    } catch (error) {
        console.error("Loading Principal's remarks error:", error);

        container.textContent =
            error.code === "permission-denied"
                ? "Access denied. Check Firestore security rules."
                : "Unable to load remarks: " + error.message;
    }
}

function editPrincipalRemark(remark) {
    editingPrincipalRemarkId = remark.id;

    getElement("principalRemarkStudent").value = remark.studentUid;
    getElement("principalRemarkTerm").value = remark.term;
    getElement("principalRemarkSession").value = remark.session;
    getElement("principalRemarkText").value = remark.remark;

    // Preserve the original student, term and session during editing.
    getElement("principalRemarkStudent").disabled = true;
    getElement("principalRemarkTerm").disabled = true;
    getElement("principalRemarkSession").readOnly = true;

    getElement("savePrincipalRemarkButton").textContent =
        "Update Principal's Remark";

    getElement("cancelPrincipalRemarkEdit").style.display =
        "inline-block";

    getElement("principalRemarkMessage").textContent =
        "You are editing an existing remark.";

    getElement("principalRemarkForm").scrollIntoView({
        behavior: "smooth",
        block: "center"
    });
}

async function deletePrincipalRemark(remark) {
    const confirmed = confirm(
        `Are you sure you want to delete the Principal's Remark for ${remark.studentName || "this student"} (${remark.term}, ${remark.session})?`
    );

    if (!confirmed) return;

    try {
        await deleteDoc(
            doc(db, "PrincipalRemarks", remark.id)
        );

        showMessage(
            "principalRemarkMessage",
            "Principal's Remark deleted successfully."
        );

        if (editingPrincipalRemarkId === remark.id) {
            resetPrincipalRemarkForm();
        }

        await loadPrincipalRemarks();

    } catch (error) {
        console.error("Deleting Principal's remark error:", error);

        showMessage(
            "principalRemarkMessage",
            error.code === "permission-denied"
                ? "You are not authorised to delete this remark."
                : "Unable to delete remark: " + error.message
        );
    }
}

function resetPrincipalRemarkForm() {
    const form = getElement("principalRemarkForm");

    if (form) form.reset();

    editingPrincipalRemarkId = null;

    const studentSelect = getElement("principalRemarkStudent");
    const termSelect = getElement("principalRemarkTerm");
    const sessionInput = getElement("principalRemarkSession");

    if (studentSelect) studentSelect.disabled = false;
    if (termSelect) termSelect.disabled = false;
    if (sessionInput) sessionInput.readOnly = false;

    const saveButton = getElement("savePrincipalRemarkButton");

    if (saveButton) {
        saveButton.textContent = "Save Principal's Remark";
    }

    const cancelButton = getElement("cancelPrincipalRemarkEdit");

    if (cancelButton) {
        cancelButton.style.display = "none";
    }
}






// =====================================
// ATTENDANCE MANAGEMENT
// =====================================

let editingAttendanceId = null;
let currentAttendanceRecords = [];
let currentAcademicReportCard = null;

function createAttendanceManager() {
    const anchor = getElement("principalRemarksManager") || getElement("academicRecordsManager");
    if (!anchor) return;

    if (getElement("attendanceManager")) {
        populateAttendanceStudentOptions();
        loadAllAttendanceRecords();
        return;
    }

    const manager = document.createElement("section");
    manager.className = "info-card";
    manager.id = "attendanceManager";
    manager.style.cssText = "margin-top:25px;padding:22px;border:1px solid #d7e3f4;border-radius:12px;background:#fff;";
    manager.innerHTML = `
        <h3>Attendance Management</h3>
        <p>Record, update and review students' attendance.</p>
        <form id="attendanceForm">
            <label for="attendanceStudent">Student</label>
            <select id="attendanceStudent" required><option value="">Select a student</option></select>
            <label for="attendanceDate">Date</label>
            <input id="attendanceDate" type="date" required>
            <label for="attendanceSession">Lesson / Session</label>
            <input id="attendanceSession" type="text" placeholder="e.g. Morning Class" required>
            <label for="attendanceStatus">Attendance Status</label>
            <select id="attendanceStatus" required>
                <option value="">Select status</option>
                <option value="Present">Present</option>
                <option value="Absent">Absent</option>
                <option value="Late">Late</option>
                <option value="Excused">Excused</option>
            </select>
            <label for="attendanceNote">Note (optional)</label>
            <textarea id="attendanceNote" rows="3" placeholder="Additional information"></textarea>
            <button type="submit" class="primary-btn" id="saveAttendanceButton">Save Attendance</button>
            <button type="button" class="primary-btn" id="cancelAttendanceEdit" style="display:none;margin-left:6px;">Cancel Editing</button>
        </form>
        <p id="attendanceMessage" role="status"></p>
        <hr>
        <h3>Attendance Records</h3>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-bottom:12px;">
            <div><label for="attendanceReportMonth">Month</label><input type="month" id="attendanceReportMonth"></div>
            <div><label for="attendanceReportStudent">Student filter</label><select id="attendanceReportStudent"><option value="">All students</option></select></div>
            <button type="button" class="primary-btn" id="printAttendanceReport">Print Attendance Report</button>
            <button type="button" class="primary-btn" id="refreshAttendanceRecords">Refresh</button>
        </div>
        <div id="adminAttendanceList">Loading attendance records...</div>
    `;
    anchor.insertAdjacentElement("afterend", manager);

    const dateInput = getElement("attendanceDate");
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    const monthInput = getElement("attendanceReportMonth");
    if (monthInput) monthInput.value = new Date().toISOString().slice(0, 7);

    getElement("attendanceForm").addEventListener("submit", saveAttendanceRecord);
    getElement("cancelAttendanceEdit").addEventListener("click", resetAttendanceForm);
    getElement("printAttendanceReport").addEventListener("click", printAttendanceReport);
    getElement("refreshAttendanceRecords").addEventListener("click", loadAllAttendanceRecords);
    getElement("attendanceReportMonth").addEventListener("change", displayAttendanceRecords);
    getElement("attendanceReportStudent").addEventListener("change", displayAttendanceRecords);

    populateAttendanceStudentOptions();
    loadAllAttendanceRecords();
}

function populateAttendanceStudentOptions() {
    const formSelect = getElement("attendanceStudent");
    const filterSelect = getElement("attendanceReportStudent");
    if (formSelect) {
        const old = formSelect.value;
        formSelect.innerHTML = '<option value="">Select a student</option>';
        allStudents.forEach(student => {
            const option = document.createElement("option");
            option.value = student.uid;
            option.textContent = `${student.name || "Unnamed Student"} (${student.studentId || student.uid})`;
            formSelect.appendChild(option);
        });
        if (allStudents.some(student => student.uid === old)) formSelect.value = old;
    }
    if (filterSelect) {
        const old = filterSelect.value;
        filterSelect.innerHTML = '<option value="">All students</option>';
        allStudents.forEach(student => {
            const option = document.createElement("option");
            option.value = student.uid;
            option.textContent = `${student.name || "Unnamed Student"} (${student.studentId || student.uid})`;
            filterSelect.appendChild(option);
        });
        if (allStudents.some(student => student.uid === old)) filterSelect.value = old;
    }
}

async function saveAttendanceRecord(event) {
    event.preventDefault();
    const studentUid = getElement("attendanceStudent").value;
    const student = allStudents.find(item => item.uid === studentUid);
    const date = getElement("attendanceDate").value;
    const session = getElement("attendanceSession").value.trim();
    const status = getElement("attendanceStatus").value;
    const note = getElement("attendanceNote").value.trim();
    const button = getElement("saveAttendanceButton");
    if (!student || !date || !session || !status) {
        showMessage("attendanceMessage", "Please complete all required attendance fields.");
        return;
    }
    const data = {
        studentUid,
        studentName: student.name || student.fullName || student.studentName || "Student",
        studentId: student.studentId || "",
        programme: student.programme || student.studentProgramme || "",
        date,
        session,
        status,
        note,
        markedBy: auth.currentUser?.uid || "",
        updatedAt: serverTimestamp()
    };
    try {
        button.disabled = true;
        button.textContent = editingAttendanceId ? "Updating..." : "Saving...";
        if (editingAttendanceId) {
            await updateDoc(doc(db, "Attendance", editingAttendanceId), data);
            showMessage("attendanceMessage", "Attendance record updated successfully.");
        } else {
            data.createdAt = serverTimestamp();
            await addDoc(collection(db, "Attendance"), data);
            showMessage("attendanceMessage", "Attendance recorded successfully.");
        }
        resetAttendanceForm(false);
        await loadAllAttendanceRecords();
    } catch (error) {
        console.error("Saving attendance error:", error);
        showMessage("attendanceMessage", error.code === "permission-denied" ? "Access denied. Check your Firestore security rules." : "Unable to save attendance: " + error.message);
    } finally {
        button.disabled = false;
        button.textContent = "Save Attendance";
    }
}

async function loadAllAttendanceRecords() {
    const container = getElement("adminAttendanceList");
    if (!container) return;
    container.textContent = "Loading attendance records...";
    try {
        const snapshot = await getDocs(collection(db, "Attendance"));
        currentAttendanceRecords = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
        currentAttendanceRecords.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
        populateAttendanceStudentOptions();
        displayAttendanceRecords();
    } catch (error) {
        console.error("Loading attendance records error:", error);
        container.textContent = error.code === "permission-denied" ? "Access denied. Check your Firestore security rules." : "Unable to load attendance records: " + error.message;
    }
}

function displayAttendanceRecords() {
    const container = getElement("adminAttendanceList");
    if (!container) return;
    const month = getElement("attendanceReportMonth")?.value || "";
    const studentUid = getElement("attendanceReportStudent")?.value || "";
    const filtered = currentAttendanceRecords.filter(record =>
        (!month || String(record.date || "").startsWith(month)) &&
        (!studentUid || record.studentUid === studentUid)
    );
    container.replaceChildren();
    if (!filtered.length) {
        container.textContent = "No attendance records match the selected filters.";
        return;
    }
    const table = document.createElement("table");
    table.style.cssText = "width:100%;border-collapse:collapse;";
    table.innerHTML = `<thead><tr><th>Date</th><th>Student</th><th>Student ID</th><th>Session</th><th>Status</th><th>Note</th><th>Actions</th></tr></thead>`;
    const tbody = document.createElement("tbody");
    filtered.forEach(record => {
        const row = document.createElement("tr");
        [record.date, record.studentName, record.studentId, record.session, record.status, record.note || "—"].forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = value || "—";
            cell.style.cssText = "border:1px solid #d7e3f4;padding:9px;";
            row.appendChild(cell);
        });
        const actions = document.createElement("td");
        actions.style.cssText = "border:1px solid #d7e3f4;padding:9px;white-space:nowrap;";
        const edit = document.createElement("button");
        edit.type = "button"; edit.className = "primary-btn"; edit.textContent = "Edit";
        edit.addEventListener("click", () => editAttendanceRecord(record));
        const remove = document.createElement("button");
        remove.type = "button"; remove.className = "primary-btn"; remove.textContent = "Delete"; remove.style.marginLeft = "5px";
        remove.addEventListener("click", () => deleteAttendanceRecord(record));
        actions.append(edit, remove); row.appendChild(actions); tbody.appendChild(row);
    });
    table.appendChild(tbody);
    const wrapper = document.createElement("div");
    wrapper.style.overflowX = "auto";
    wrapper.appendChild(table);
    container.appendChild(wrapper);
}

function editAttendanceRecord(record) {
    editingAttendanceId = record.id;
    getElement("attendanceStudent").value = record.studentUid || "";
    getElement("attendanceDate").value = record.date || "";
    getElement("attendanceSession").value = record.session || "";
    getElement("attendanceStatus").value = record.status || "";
    getElement("attendanceNote").value = record.note || "";
    getElement("saveAttendanceButton").textContent = "Update Attendance";
    getElement("cancelAttendanceEdit").style.display = "inline-block";
    showMessage("attendanceMessage", "You are editing an attendance record.");
    getElement("attendanceForm").scrollIntoView({ behavior: "smooth", block: "center" });
}

async function deleteAttendanceRecord(record) {
    if (!confirm(`Delete the attendance record for ${record.studentName || "this student"} dated ${record.date || "this date"}?`)) return;
    try {
        await deleteDoc(doc(db, "Attendance", record.id));
        showMessage("attendanceMessage", "Attendance record deleted successfully.");
        if (editingAttendanceId === record.id) resetAttendanceForm();
        await loadAllAttendanceRecords();
    } catch (error) {
        console.error("Deleting attendance error:", error);
        showMessage("attendanceMessage", error.code === "permission-denied" ? "You are not authorised to delete this record." : "Unable to delete attendance: " + error.message);
    }
}

function resetAttendanceForm(showStatus = true) {
    const form = getElement("attendanceForm");
    if (form) form.reset();
    editingAttendanceId = null;
    const dateInput = getElement("attendanceDate");
    if (dateInput) dateInput.value = new Date().toISOString().slice(0, 10);
    const button = getElement("saveAttendanceButton");
    if (button) button.textContent = "Save Attendance";
    const cancel = getElement("cancelAttendanceEdit");
    if (cancel) cancel.style.display = "none";
    if (showStatus) showMessage("attendanceMessage", "Editing cancelled.");
}

function printAttendanceReport() {
    const month = getElement("attendanceReportMonth")?.value || "";
    const studentUid = getElement("attendanceReportStudent")?.value || "";
    const student = allStudents.find(item => item.uid === studentUid);
    const records = currentAttendanceRecords.filter(record =>
        (!month || String(record.date || "").startsWith(month)) &&
        (!studentUid || record.studentUid === studentUid)
    );
    if (!records.length) {
        alert("There are no attendance records to print for the selected filters.");
        return;
    }
    const printWindow = window.open("", "_blank");
    if (!printWindow) { alert("Please allow pop-ups to print the attendance report."); return; }
    const rows = records.map(record => `<tr><td>${escapeHtml(record.date)}</td><td>${escapeHtml(record.studentName)}</td><td>${escapeHtml(record.studentId)}</td><td>${escapeHtml(record.session)}</td><td>${escapeHtml(record.status)}</td><td>${escapeHtml(record.note || "—")}</td></tr>`).join("");
    const present = records.filter(r => ["present", "late"].includes(String(r.status || "").toLowerCase())).length;
    const absent = records.filter(r => String(r.status || "").toLowerCase() === "absent").length;
    const excused = records.filter(r => String(r.status || "").toLowerCase() === "excused").length;
    const eligible = records.length - excused;
    const percentage = eligible ? Math.round(present / eligible * 100) : 0;
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Attendance Report</title><style>body{font-family:Arial,sans-serif;color:#243247;padding:25px}header{text-align:center;border-bottom:4px solid #174ea6;padding-bottom:16px;margin-bottom:20px}header img{width:95px;height:95px;object-fit:contain}h1,h2{color:#174ea6}table{width:100%;border-collapse:collapse;margin-top:20px}th,td{border:1px solid #d7e3f4;padding:8px;text-align:left;font-size:11px}th{background:#174ea6;color:white}.summary{margin:15px 0;padding:12px;background:#f5f8fe;border:1px solid #d7e3f4}@media print{.noprint{display:none}@page{size:landscape;margin:12mm}}</style></head><body><header><img src="${getSchoolLogoUrl()}" alt="School logo"><h1>An-Nibrās Online Madrasah</h1><p>Learn • Memorise • Practice • Excel</p><p>النِّبْرَاس — A Lamp of Guidance</p></header><h2>Attendance Report</h2><p><strong>Period:</strong> ${escapeHtml(month || "All dates")} &nbsp; <strong>Student:</strong> ${escapeHtml(student?.name || "All students")}</p><div class="summary"><strong>Total records:</strong> ${records.length} &nbsp; <strong>Present/Late:</strong> ${present} &nbsp; <strong>Absent:</strong> ${absent} &nbsp; <strong>Attendance rate:</strong> ${percentage}%</div><table><thead><tr><th>Date</th><th>Student</th><th>Student ID</th><th>Session</th><th>Status</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table><button class="noprint" onclick="window.print()">Print</button><script>const logo=document.querySelector('header img');logo.onload=()=>setTimeout(()=>window.print(),300);logo.onerror=()=>setTimeout(()=>window.print(),300);<\/script></body></html>`);
    printWindow.document.close();
}


// =====================================
// ACADEMIC REPORT CARD MANAGEMENT
// =====================================

function createAcademicReportCardManager() {
    const anchor = getElement("attendanceManager") || getElement("principalRemarksManager") || getElement("academicRecordsManager");
    if (!anchor) return;
    if (getElement("academicReportCardManager")) { populateReportCardStudentOptions(); loadReportCardOptions(); return; }
    const manager = document.createElement("section");
    manager.className = "info-card";
    manager.id = "academicReportCardManager";
    manager.style.cssText = "margin-top:25px;padding:22px;border:1px solid #d7e3f4;border-radius:12px;background:#fff;";
    manager.innerHTML = `
        <h3>Academic Report Card Generator</h3>
        <p>Select a student, academic session and term to generate the official report card.</p>
        <div><label for="reportCardStudent">Student</label><select id="reportCardStudent"><option value="">Select a student</option></select></div>
        <div><label for="reportCardSession">Academic Session</label><select id="reportCardSession"><option value="">Select session</option></select></div>
        <div><label for="reportCardTerm">Term</label><select id="reportCardTerm"><option value="">Select term</option><option>First Term</option><option>Second Term</option><option>Third Term</option></select></div>
        <button type="button" class="primary-btn" id="generateReportCardButton">Generate Report Card</button>
        <p id="reportCardMessage" role="status"></p>
        <div id="reportCardPreview"></div>
    `;
    anchor.insertAdjacentElement("afterend", manager);
    getElement("reportCardStudent").addEventListener("change", loadReportCardOptions);
    getElement("generateReportCardButton").addEventListener("click", generateAcademicReportCard);
    populateReportCardStudentOptions();
    loadReportCardOptions();
}

function populateReportCardStudentOptions() {
    const select = getElement("reportCardStudent");
    if (!select) return;
    const old = select.value;
    select.innerHTML = '<option value="">Select a student</option>';
    allStudents.forEach(student => {
        const option = document.createElement("option");
        option.value = student.uid;
        option.textContent = `${student.name || "Unnamed Student"} (${student.studentId || student.uid})`;
        select.appendChild(option);
    });
    if (allStudents.some(student => student.uid === old)) select.value = old;
}

async function loadReportCardOptions() {
    const studentUid = getElement("reportCardStudent")?.value;
    const sessionSelect = getElement("reportCardSession");
    if (!sessionSelect) return;
    sessionSelect.innerHTML = '<option value="">Select session</option>';
    if (!studentUid) return;
    try {
        const snapshot = await getDocs(query(collection(db, "AcademicRecords"), where("studentUid", "==", studentUid)));
        const sessions = [...new Set(snapshot.docs.map(item => item.data().session).filter(Boolean))].sort().reverse();
        sessions.forEach(session => {
            const option = document.createElement("option");
            option.value = session; option.textContent = session; sessionSelect.appendChild(option);
        });
    } catch (error) {
        console.error("Loading report card sessions error:", error);
        showMessage("reportCardMessage", "Unable to load academic sessions: " + error.message);
    }
}

async function generateAcademicReportCard() {
    const studentUid = getElement("reportCardStudent")?.value;
    const session = getElement("reportCardSession")?.value;
    const term = getElement("reportCardTerm")?.value;
    const preview = getElement("reportCardPreview");
    if (!studentUid || !session || !term) {
        showMessage("reportCardMessage", "Please select a student, session and term.");
        return;
    }
    showMessage("reportCardMessage", "Generating report card...");
    preview.replaceChildren();
    try {
        const snapshot = await getDocs(query(collection(db, "AcademicRecords"), where("studentUid", "==", studentUid)));
        const records = snapshot.docs.map(item => ({ id: item.id, ...item.data() })).filter(record => record.session === session && record.term === term);
        if (!records.length) {
            showMessage("reportCardMessage", "No academic records were found for the selected student, session and term.");
            return;
        }
        const reports = buildTermlyReports(records);
        const report = reports[0];
        report.principalRemark = await getPrincipalRemark(studentUid, term, session);
        currentAcademicReportCard = report;
        const summary = document.createElement("div");
        summary.className = "info-card";
        summary.style.cssText = "margin-top:16px;padding:18px;border:1px solid #d7e3f4;border-radius:10px;background:#f5f8fe;";
        const heading = document.createElement("h4");
        heading.textContent = `${report.studentName} — ${term} (${session})`;
        const details = document.createElement("p");
        details.textContent = `${report.subjectCount} subjects | Total: ${report.total.toFixed(2)}/${report.maximumTotal} | Average: ${report.average.toFixed(2)}% | Overall grade: ${report.overallGrade}`;
        const remark = document.createElement("p");
        remark.textContent = `Principal's Remark: ${report.principalRemark || "No Principal's Remark has been entered."}`;
        const print = document.createElement("button");
        print.type = "button"; print.className = "primary-btn"; print.textContent = "Print Report Card";
        print.addEventListener("click", () => printReportCard(currentAcademicReportCard));
        summary.append(heading, details, remark, print);
        preview.appendChild(summary);
        showMessage("reportCardMessage", "Report card generated successfully.");
    } catch (error) {
        console.error("Generating report card error:", error);
        showMessage("reportCardMessage", error.code === "permission-denied" ? "Access denied. Check your Firestore security rules." : "Unable to generate report card: " + error.message);
    }
}


// =====================================
// ADMIN PORTAL LOGIN
// =====================================

const adminLoginForm = getElement("adminLoginForm");
const adminLoginArea = getElement("adminLoginArea");
const adminDashboard = getElement("adminDashboard");
const adminLoginMessage = getElement("adminLoginMessage");

if (adminLoginForm) {
    adminLoginForm.addEventListener("submit", async function (e) {
        e.preventDefault();

        const email = getElement("adminEmail").value.trim();
        const password = getElement("adminPassword").value;

        try {
            adminLoginMessage.textContent =
                "Verifying administrator account...";

            const credential = await signInWithEmailAndPassword(
                auth,
                email,
                password
            );

            const user = credential.user;

            const adminDoc = await getDoc(
                doc(db, "Admin", user.uid)
            );

            if (!adminDoc.exists()) {
                await signOut(auth);

                throw new Error(
                    "Access denied. This account is not an authorised administrator."
                );
            }

            const adminData = adminDoc.data();

            getElement("adminWelcome").textContent =
                "Welcome, " + (adminData.name || "Administrator");

            getElement("adminProfileEmail").textContent =
                "Email: " + (user.email || "Not available");

            adminLoginArea.style.display = "none";
            adminDashboard.style.display = "block";
            window.currentAuthenticatedPortal = "admin-portal";
            adminLoginMessage.textContent = "";

            // LOAD ADMIN INFORMATION
            await loadAdminStatistics();
            await loadStudents();
            await loadParents();

            // LOAD ADMIN MANAGEMENT SECTIONS
            createStudentParentLinkingForm();
            createAcademicRecordsManager();
            createPrincipalRemarksManager();

            // LOAD REPORTING SECTIONS
            createAttendanceManager();
            createAcademicReportCardManager();

        } catch (error) {
            console.error("Admin login error:", error);

            adminLoginMessage.textContent =
                error.code === "permission-denied"
                    ? "Access denied. Check your Firestore security rules."
                    : error.message;
        }
    });
}


// =====================================
// ADMIN LOGOUT
// =====================================

const adminLogout = getElement("adminLogout");

if (adminLogout) {
    adminLogout.addEventListener("click", async function () {
        try {
            await signOut(auth);
            window.currentAuthenticatedPortal = null;

            adminDashboard.style.display = "none";
            adminLoginArea.style.display = "block";
            adminLoginForm.reset();

            allStudents = [];
            allParents = [];

            if (studentsTableBody) {
                studentsTableBody.innerHTML =
                    `<tr><td colspan="5">Student records will load here.</td></tr>`;
            }

            if (parentsTableBody) {
                parentsTableBody.innerHTML =
                    `<tr><td colspan="4">Parent records will load here.</td></tr>`;
            }

            if (studentManagementMessage) {
                studentManagementMessage.textContent = "";
            }

            if (parentManagementMessage) {
                parentManagementMessage.textContent = "";
            }

            if (studentSearch) studentSearch.value = "";
            if (parentSearch) parentSearch.value = "";

            // REMOVE STUDENT-PARENT LINKING FORM
            const linkingForm = getElement("studentParentLinkForm");
            if (linkingForm) linkingForm.remove();

            // REMOVE ACADEMIC RECORDS MANAGER
            const academicManager = getElement("academicRecordsManager");
            if (academicManager) academicManager.remove();

            // REMOVE PRINCIPAL REMARKS MANAGER
            const remarksManager = getElement("principalRemarksManager");
            if (remarksManager) remarksManager.remove();

            // REMOVE ATTENDANCE MANAGER
            const attendanceManager = getElement("attendanceManager");
            if (attendanceManager) attendanceManager.remove();

            // REMOVE ACADEMIC REPORT CARD MANAGER
            const reportCardManager =
                getElement("academicReportCardManager");

            if (reportCardManager) {
                reportCardManager.remove();
            }

            // RESET REPORT CARD DATA
            if (typeof currentAcademicReportCard !== "undefined") {
                currentAcademicReportCard = null;
            }

            if (studentParentLinkMessage) {
                studentParentLinkMessage.textContent = "";
            }

        } catch (error) {
            console.error("Admin logout error:", error);
        }
    });
}


// =====================================
// =====================================
// AUTOMATIC LOGOUT WHEN SWITCHING PORTALS
// =====================================
// Each successful portal login records its portal here. This avoids relying
// on dashboard visibility or reading unrelated Firestore collections.

function getCurrentlySignedInPortal() {
    if (window.currentAuthenticatedPortal) {
        return window.currentAuthenticatedPortal;
    }

    // Fallback for an already-open session from before this update.
    const dashboards = [
        ["adminDashboard", "admin-portal"],
        ["parentDashboard", "parent-portal"],
        ["studentDashboard", "student-portal"],
        ["teacherDashboard", "teacher-portal"]
    ];
    for (const [dashboardId, portalId] of dashboards) {
        const dashboard = document.getElementById(dashboardId);
        if (dashboard && dashboard.style.display !== "none") return portalId;
    }
    return null;
}

function navigateAfterPortalCheck(pageId) {
    if (typeof window.showPage === "function") {
        window.showPage(pageId);
        return;
    }
    document.querySelectorAll(".page").forEach(page => page.classList.remove("active"));
    document.querySelectorAll(".nav-link").forEach(link => link.classList.remove("active"));
    document.getElementById(pageId)?.classList.add("active");
    document.querySelector(`.nav-link[data-page="${pageId}"]`)?.classList.add("active");
    window.scrollTo(0, 0);
}

// Run during the capture phase, before script.js or other click handlers.
document.addEventListener("click", async event => {
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    const trigger = target?.closest(".nav-link, [data-open]");
    if (!trigger) return;

    const destination = trigger.matches(".nav-link") ? trigger.dataset.page : trigger.dataset.open;
    const portalIds = ["admin-portal", "parent-portal", "student-portal", "teacher-portal"];
    if (!destination || !portalIds.includes(destination)) return;

    const user = auth.currentUser;
    const currentPortal = getCurrentlySignedInPortal();
    if (!user || !currentPortal || destination === currentPortal) return;

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();

    try {
        await signOut(auth);
        window.currentAuthenticatedPortal = null;
        navigateAfterPortalCheck(destination);
    } catch (error) {
        console.error("Automatic portal logout error:", error);
        alert("Unable to sign out before switching portals. Please try again.");
    }
}, true);
