import { auth, db } from "./firebase.js";
import { getApp, initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc,
  query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

const $ = id => document.getElementById(id);
const SUBJECTS = [
  ["quran", "Qur'an"], ["tajwid", "Tajwid"], ["arabic", "Arabic"],
  ["fiqh", "Fiqh"], ["hadith", "Hadith"], ["tawhid", "Tawhid"],
  ["nahw", "Nahw"], ["sarf", "Sarf"], ["tafsir", "Tafsir"]
];
const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let activeTeacherAssignments = [];
let adminStudents = [];
let adminTeachers = [];
let verifiedAdminUid = null;

function message(id, text, error = false) {
  const el = $(id);
  if (el) { el.textContent = text; el.style.color = error ? "#b42318" : "#176b45"; }
}
function subjectLabel(key) { return SUBJECTS.find(s => s[0] === key)?.[1] || key; }
function progressId(studentUid, subjectKey) { return `${studentUid}_${subjectKey}`; }

// Student and parent progress panels are populated after the existing portal login succeeds.
async function renderProgress(container, studentUids) {
  if (!container) return;
  container.innerHTML = "<h3>Class-by-Class Learning Progress</h3><p>Loading progress...</p>";
  try {
    const all = [];
    for (const uid of studentUids) {
      const snap = await getDocs(query(collection(db, "ClassProgress"), where("studentUid", "==", uid)));
      snap.forEach(d => all.push({ id: d.id, ...d.data() }));
    }
    container.innerHTML = `<h3>Class-by-Class Learning Progress</h3>`;
    if (!all.length) {
      container.insertAdjacentHTML("beforeend", "<p>No class progress has been recorded yet. Your teachers' updates will appear here.</p>");
      return;
    }
    all.sort((a,b) => String(a.studentName || "").localeCompare(String(b.studentName || "")) || String(a.subject || "").localeCompare(String(b.subject || "")));
    all.forEach(p => {
      const total = Math.max(0, Number(p.totalLessons) || 0);
      const done = Math.max(0, Number(p.completedLessons) || 0);
      const percent = total ? Math.min(100, Math.round(done / total * 100)) : 0;
      const card = document.createElement("article");
      card.className = "class-progress-card";
      card.innerHTML = `
        <div class="class-progress-top"><div><span class="class-progress-kicker">${safe(p.studentName || "Student")}</span><h4>${safe(p.subject || subjectLabel(p.subjectKey))}</h4></div><strong>${percent}%</strong></div>
        <div class="class-progress-track"><span style="width:${percent}%"></span></div>
        <p><strong>Lessons:</strong> ${done} of ${total} completed</p>
        <p><strong>Topics covered:</strong> ${safe(p.topicsCovered || "Not updated")}</p>
        <p><strong>Current topic:</strong> ${safe(p.currentTopic || "Not updated")}</p>
        <p><strong>Upcoming topics:</strong> ${safe(p.upcomingTopics || "Not updated")}</p>
        <p><strong>Last class:</strong> ${safe(p.lastClassDate || "Not recorded")}</p>
        <p><strong>Teacher's comment:</strong> ${safe(p.teacherComment || "No comment yet")}</p>`;
      container.appendChild(card);
    });
  } catch (err) {
    console.error("Class progress load error:", err);
    container.innerHTML = "<h3>Class-by-Class Learning Progress</h3><p>Unable to load class progress. Please contact the madrasah.</p>";
  }
}

function ensureStudentParentPanels() {
  const studentDash = $("studentDashboard");
  if (studentDash && !$("studentClassProgressPanel")) {
    const panel = document.createElement("section");
    panel.id = "studentClassProgressPanel";
    panel.className = "info-card class-progress-panel";
    studentDash.insertBefore(panel, $("studentAttendanceSection"));
  }
  const parentDash = $("parentDashboard");
  if (parentDash && !$("parentClassProgressPanel")) {
    const panel = document.createElement("section");
    panel.id = "parentClassProgressPanel";
    panel.className = "info-card class-progress-panel";
    const attendance = $("parentAttendanceContainer");
    parentDash.insertBefore(panel, attendance || null);
  }
}

// Observe the authenticated role to load progress after the existing student/parent sign-in handlers.
onAuthStateChanged(auth, async user => {
  if (!user) return;
  try {
    ensureStudentParentPanels();
    const parentSnap = await getDoc(doc(db, "parentsAccounts", user.uid));
    if (parentSnap.exists()) {
      const p = parentSnap.data();
      const ids = Array.isArray(p["student Ids"]) ? p["student Ids"] : (Array.isArray(p.studentIds) ? p.studentIds : []);
      if (ids.length) await renderProgress($("parentClassProgressPanel"), ids);
      return;
    }
    const studentSnap = await getDoc(doc(db, "users", user.uid));
    if (studentSnap.exists() && (studentSnap.data().role === "Student" || !studentSnap.data().role)) {
      await renderProgress($("studentClassProgressPanel"), [user.uid]);
    }
  } catch (err) { console.error("Portal progress initialisation:", err); }
});

// ADMIN: dynamically create teacher and assignment management controls.
function mountAdminTeacherManager() {
  const dashboard = $("adminDashboard");
  if (!dashboard || $("adminTeacherManager")) return;
  const section = document.createElement("section");
  section.id = "adminTeacherManager";
  section.className = "info-card teacher-admin-section";
  section.innerHTML = `
    <h3>Teacher Management</h3>
    <p>Create a teacher login and register the teacher's profile.</p>
    <form id="createTeacherForm" class="teacher-form-grid">
      <label>Teacher's full name<input id="newTeacherName" type="text" required></label>
      <label>Teacher's email<input id="newTeacherEmail" type="email" required></label>
      <label>Temporary password<input id="newTeacherPassword" type="password" minlength="6" required></label>
      <button class="primary-btn" type="submit">Create Teacher Account</button>
    </form>
    <p id="teacherCreateMessage" role="status"></p>
    <hr>
    <h3>Assign Teachers to Students and Subjects</h3>
    <form id="teacherAssignmentForm" class="teacher-form-grid">
      <label>Teacher<select id="assignmentTeacher" required><option value="">Load teachers...</option></select></label>
      <label>Student<select id="assignmentStudent" required><option value="">Load students...</option></select></label>
      <label>Subject<select id="assignmentSubject" required>${SUBJECTS.map(s=>`<option value="${s[0]}">${s[1]}</option>`).join("")}</select></label>
      <button class="primary-btn" type="submit">Save Assignment</button>
    </form>
    <p id="teacherAssignmentMessage" role="status"></p>
    <div id="teacherAssignmentsList"><p>Teacher assignments will appear here.</p></div>`;
  const logout = $("adminLogout");
  dashboard.insertBefore(section, logout || null);
  $("createTeacherForm").addEventListener("submit", createTeacherAccount);
  $("teacherAssignmentForm").addEventListener("submit", saveTeacherAssignment);
  loadAdminTeacherData();
}

async function loadAdminTeacherData() {
  try {
    const [teacherSnap, studentSnap, assignmentSnap] = await Promise.all([
      getDocs(collection(db, "Teachers")), getDocs(collection(db, "users")), getDocs(collection(db, "TeacherAssignments"))
    ]);
    adminTeachers = teacherSnap.docs.map(d => ({ uid:d.id, ...d.data() }));
    adminStudents = studentSnap.docs.map(d => ({ uid:d.id, ...d.data() })).filter(s => !s.role || s.role === "Student");
    const teacherSelect = $("assignmentTeacher");
    const studentSelect = $("assignmentStudent");
    if (teacherSelect) teacherSelect.innerHTML = `<option value="">Select teacher</option>` + adminTeachers.map(t=>`<option value="${safe(t.uid)}">${safe(t.name || t.email || t.uid)}</option>`).join("");
    if (studentSelect) studentSelect.innerHTML = `<option value="">Select student</option>` + adminStudents.map(s=>`<option value="${safe(s.uid)}">${safe(s.name || s.fullName || "Student")} (${safe(s.studentId || s.uid.slice(0,8))})</option>`).join("");
    const list = $("teacherAssignmentsList");
    if (list) {
      list.innerHTML = "<h4>Current Assignments</h4>";
      if (!assignmentSnap.size) list.insertAdjacentHTML("beforeend", "<p>No teacher assignments yet.</p>");
      assignmentSnap.forEach(d => {
        const a=d.data(); const teacher=adminTeachers.find(t=>t.uid===a.teacherUid); const student=adminStudents.find(s=>s.uid===a.studentUid);
        const p=document.createElement("p");
        p.textContent=`${teacher?.name || teacher?.email || "Teacher"} — ${student?.name || student?.fullName || a.studentName || "Student"} — ${subjectLabel(a.subjectKey)}`;
        list.appendChild(p);
      });
    }
  } catch (err) {
    console.error("Admin teacher data error:", err);
    message("teacherAssignmentMessage", "Could not load teacher/student lists. Check Firestore rules and collections.", true);
  }
}

async function createTeacherAccount(event) {
  event.preventDefault();
  const name=$("newTeacherName").value.trim();
  const email=$("newTeacherEmail").value.trim();
  const password=$("newTeacherPassword").value;
  const button=$("createTeacherForm").querySelector("button[type=submit]");
  // Capture the verified administrator UID before creating the account in secondary Auth.
  const adminUid = auth.currentUser?.uid || verifiedAdminUid;
  if (!adminUid) {
    message("teacherCreateMessage", "Your administrator session is not available. Please log out, sign in to the Administrator Portal again, and retry.", true);
    return;
  }
  button.disabled=true;
  message("teacherCreateMessage", "Creating teacher account...");
  let secondaryApp;
  try {
    // A separate Firebase app/Auth instance keeps the administrator signed in.
    secondaryApp = initializeApp(getApp().options, `teacher-creator-${Date.now()}`);
    const secondaryAuth = getAuth(secondaryApp);
    const credential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    await setDoc(doc(db, "Teachers", credential.user.uid), {
      uid: credential.user.uid,
      name,
      email,
      role: "Teacher",
      active: true,
      createdAt: serverTimestamp(),
      createdBy: adminUid
    });
    $("createTeacherForm").reset();
    message("teacherCreateMessage", "Teacher account created successfully. Share the temporary password securely and ask the teacher to change it after first login.");
    await loadAdminTeacherData();
  } catch (err) {
    console.error("Teacher creation error:", err);
    const detail = err.code === "auth/email-already-in-use"
      ? "This email address already has a Firebase Authentication account."
      : err.code === "permission-denied"
        ? "Firestore denied creating the teacher profile. Check that your administrator account has permission to create documents in the Teachers collection."
        : `Unable to create teacher: ${err.message}`;
    message("teacherCreateMessage", detail, true);
  } finally {
    if (secondaryApp) {
      try { await signOut(getAuth(secondaryApp)); } catch (_) {}
      try { await deleteApp(secondaryApp); } catch (_) {}
    }
    button.disabled=false;
  }
}

async function saveTeacherAssignment(event) {
  event.preventDefault();
  const teacherUid=$("assignmentTeacher").value, studentUid=$("assignmentStudent").value, subjectKey=$("assignmentSubject").value;
  const teacher=adminTeachers.find(t=>t.uid===teacherUid), student=adminStudents.find(s=>s.uid===studentUid);
  if (!teacher || !student) return message("teacherAssignmentMessage", "Select a valid teacher and student.", true);
  try {
    const id=progressId(studentUid, subjectKey);
    await setDoc(doc(db, "TeacherAssignments", id), {
      teacherUid, studentUid, studentName: student.name || student.fullName || "Student",
      studentId: student.studentId || "", subjectKey, subject: subjectLabel(subjectKey),
      assignedAt: serverTimestamp(), assignedBy: auth.currentUser.uid
    });
    message("teacherAssignmentMessage", "Teacher assignment saved successfully.");
    $("teacherAssignmentForm").reset();
    await loadAdminTeacherData();
  } catch (err) {
    console.error("Assignment save error:", err);
    message("teacherAssignmentMessage", `Unable to save assignment: ${err.message}`, true);
  }
}

// TEACHER ATTENDANCE
// Teachers can record attendance only for the student/subject assignments
// that are loaded from their own TeacherAssignments records.
function ensureTeacherAttendancePanel() {
  const dashboard = $("teacherDashboard");
  if (!dashboard || $("teacherAttendancePanel")) return;
  const panel = document.createElement("section");
  panel.id = "teacherAttendancePanel";
  panel.className = "info-card teacher-admin-section";
  panel.innerHTML = `
    <h3>Attendance</h3>
    <p>Record attendance for students and subjects assigned to your account.</p>
    <form id="teacherAttendanceForm" class="teacher-form-grid">
      <label>Assigned student and subject
        <select id="teacherAttendanceAssignment" required><option value="">Select an assigned class</option></select>
      </label>
      <label>Date <input id="teacherAttendanceDate" type="date" required></label>
      <label>Session <input id="teacherAttendanceSession" type="text" placeholder="e.g. Morning / Evening" required></label>
      <label>Status
        <select id="teacherAttendanceStatus" required>
          <option value="Present">Present</option>
          <option value="Absent">Absent</option>
          <option value="Late">Late</option>
          <option value="Excused">Excused</option>
        </select>
      </label>
      <label>Note (optional) <input id="teacherAttendanceNote" type="text" placeholder="Additional information"></label>
      <button class="primary-btn" id="saveTeacherAttendance" type="submit">Save Attendance</button>
    </form>
    <p id="teacherAttendanceMessage" role="status"></p>
    <hr>
    <h4>Recent Attendance for My Assigned Classes</h4>
    <div id="teacherAttendanceRecords">Attendance records will appear here.</div>`;
  const progressPanel = $("teacherProgressEditor");
  dashboard.insertBefore(panel, progressPanel || null);
  const date = $("teacherAttendanceDate");
  if (date) date.value = new Date().toISOString().slice(0, 10);
  $("teacherAttendanceForm").addEventListener("submit", saveTeacherAttendance);
}

function populateTeacherAttendanceAssignments() {
  const select = $("teacherAttendanceAssignment");
  if (!select) return;
  const previous = select.value;
  select.innerHTML = '<option value="">Select an assigned class</option>';
  activeTeacherAssignments.forEach((a, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `${a.studentName || "Student"} (${a.studentId || "No ID"}) — ${a.subject || subjectLabel(a.subjectKey)}`;
    select.appendChild(option);
  });
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

async function loadTeacherAttendanceRecords() {
  const container = $("teacherAttendanceRecords");
  const uid = auth.currentUser?.uid;
  if (!container || !uid) return;
  container.textContent = "Loading attendance records...";
  try {
    const records = [];
    // Each query is limited to one exact student/subject assignment and the
    // signed-in teacher. This avoids exposing another teacher's records.
    for (const a of activeTeacherAssignments) {
      const snap = await getDocs(query(
        collection(db, "Attendance"),
        where("teacherUid", "==", uid),
        where("studentUid", "==", a.studentUid),
        where("subjectKey", "==", a.subjectKey)
      ));
      snap.forEach(d => records.push({ id: d.id, ...d.data() }));
    }
    records.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    container.innerHTML = "";
    if (!records.length) {
      container.textContent = "No attendance has been recorded for your assigned classes yet.";
      return;
    }
    const table = document.createElement("table");
    table.style.width = "100%";
    table.style.borderCollapse = "collapse";
    table.innerHTML = "<thead><tr><th>Date</th><th>Student</th><th>Subject</th><th>Session</th><th>Status</th><th>Note</th></tr></thead>";
    const body = document.createElement("tbody");
    records.forEach(record => {
      const tr = document.createElement("tr");
      [record.date, record.studentName, record.subject || subjectLabel(record.subjectKey), record.session, record.status, record.note || "—"].forEach(value => {
        const td = document.createElement("td");
        td.textContent = value || "—";
        td.style.padding = "9px";
        td.style.border = "1px solid #d4e1f3";
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    table.querySelectorAll("th").forEach(th => {
      th.style.padding = "9px";
      th.style.background = "#174ea6";
      th.style.color = "white";
      th.style.textAlign = "left";
    });
    table.appendChild(body);
    const wrap = document.createElement("div");
    wrap.style.overflowX = "auto";
    wrap.appendChild(table);
    container.appendChild(wrap);
  } catch (err) {
    console.error("Teacher attendance load error:", err);
    container.textContent = err.code === "permission-denied"
      ? "Access denied. Confirm that the Attendance rules allow assigned teachers to read their own attendance records."
      : `Unable to load attendance: ${err.message}`;
  }
}

async function saveTeacherAttendance(event) {
  event.preventDefault();
  const uid = auth.currentUser?.uid;
  const index = $("teacherAttendanceAssignment").value;
  const assignment = index === "" ? null : activeTeacherAssignments[Number(index)];
  const date = $("teacherAttendanceDate").value;
  const session = $("teacherAttendanceSession").value.trim();
  const status = $("teacherAttendanceStatus").value;
  const note = $("teacherAttendanceNote").value.trim();
  const button = $("saveTeacherAttendance");
  if (!uid || !assignment || !date || !session || !["Present", "Absent", "Late", "Excused"].includes(status)) {
    return message("teacherAttendanceMessage", "Please select an assigned class and complete the date, session and status.", true);
  }
  // Re-check the exact assignment from the in-memory list before writing.
  if (!activeTeacherAssignments.some(a => a.id === assignment.id && a.studentUid === assignment.studentUid && a.subjectKey === assignment.subjectKey && a.teacherUid === uid)) {
    return message("teacherAttendanceMessage", "This class is not assigned to your account. Refresh your portal or contact the administrator.", true);
  }
  const recordId = `teacher_${assignment.studentUid}_${assignment.subjectKey}_${date}_${session.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
  const data = {
    studentUid: assignment.studentUid,
    studentName: assignment.studentName || "Student",
    studentId: assignment.studentId || "",
    date,
    session,
    status,
    note,
    subjectKey: assignment.subjectKey,
    subject: assignment.subject || subjectLabel(assignment.subjectKey),
    teacherUid: uid,
    markedBy: uid,
    updatedAt: serverTimestamp()
  };
  try {
    button.disabled = true;
    button.textContent = "Saving...";
    const ref = doc(db, "Attendance", recordId);
    // A deterministic document ID makes one attendance entry per assigned
    // student, subject, date and session; setDoc creates or updates it.
    await setDoc(ref, { ...data, createdAt: serverTimestamp() });
    message("teacherAttendanceMessage", "Attendance saved successfully.");
    $("teacherAttendanceNote").value = "";
    await loadTeacherAttendanceRecords();
  } catch (err) {
    console.error("Teacher attendance save error:", err);
    message("teacherAttendanceMessage", err.code === "permission-denied"
      ? "Access denied. Check that your Firestore Attendance rules permit assigned teachers to create and update records."
      : `Unable to save attendance: ${err.message}`, true);
  } finally {
    button.disabled = false;
    button.textContent = "Save Attendance";
  }
}

// TEACHER PORTAL
const teacherLoginForm=$("teacherLoginForm");
if (teacherLoginForm) teacherLoginForm.addEventListener("submit", async event => {
  event.preventDefault();
  message("teacherLoginMessage", "Signing in...");
  try {
    const credential=await signInWithEmailAndPassword(auth, $("teacherEmail").value.trim(), $("teacherPassword").value);
    const teacherSnap=await getDoc(doc(db, "Teachers", credential.user.uid));
    if (!teacherSnap.exists() || teacherSnap.data().active === false) {
      await signOut(auth);
      throw new Error("This account is not an active teacher account. Contact the administrator.");
    }
    $("teacherLoginArea").style.display="none";
    $("teacherDashboard").style.display="block";
    window.currentAuthenticatedPortal = "teacher-portal";
    $("teacherWelcome").textContent=`Welcome, ${teacherSnap.data().name || "Teacher"}`;
    ensureTeacherAttendancePanel();
    await loadTeacherAssignments(credential.user.uid);
  } catch(err) {
    console.error("Teacher login error:",err);
    message("teacherLoginMessage", err.code === "auth/invalid-credential" ? "Incorrect email address or password." : err.message, true);
  }
});

async function loadTeacherAssignments(uid) {
  const container=$("teacherAssignedClasses");
  container.textContent="Loading your assigned classes...";
  try {
    const snap=await getDocs(query(collection(db,"TeacherAssignments"),where("teacherUid","==",uid)));
    activeTeacherAssignments=snap.docs.map(d=>({id:d.id,...d.data()}));
    populateTeacherAttendanceAssignments();
    container.innerHTML="";
    if (!activeTeacherAssignments.length) {
      container.textContent="No classes have been assigned to you yet.";
      await loadTeacherAttendanceRecords();
      return;
    }
    activeTeacherAssignments.forEach(a=>{
      const card=document.createElement("div"); card.className="teacher-assignment-card";
      const heading=document.createElement("h4"); heading.textContent=`${a.studentName || "Student"} — ${a.subject || subjectLabel(a.subjectKey)}`;
      const detail=document.createElement("p"); detail.textContent=`Student ID: ${a.studentId || "Not available"}`;
      const button=document.createElement("button"); button.type="button"; button.className="primary-btn"; button.textContent="Update Class Progress";
      button.addEventListener("click",()=>selectTeacherAssignment(a));
      card.append(heading,detail,button); container.appendChild(card);
    });
    await loadTeacherAttendanceRecords();
  } catch(err) { console.error(err); container.textContent="Unable to load assignments. Check your TeacherAssignments security rules."; }
}

async function selectTeacherAssignment(a) {
  $("progressStudentUid").value=a.studentUid;
  $("progressSubjectKey").value=a.subjectKey;
  $("progressStudentName").textContent=a.studentName || "Student";
  $("progressSubjectName").textContent=a.subject || subjectLabel(a.subjectKey);
  const form=$("classProgressForm"); form.style.display="block";
  try {
    const snap=await getDoc(doc(db,"ClassProgress",a.id));
    if (snap.exists()) {
      const p=snap.data();
      $("progressTotalLessons").value=p.totalLessons ?? 0;
      $("progressCompletedLessons").value=p.completedLessons ?? 0;
      $("progressTopicsCovered").value=p.topicsCovered || "";
      $("progressCurrentTopic").value=p.currentTopic || "";
      $("progressUpcomingTopics").value=p.upcomingTopics || "";
      $("progressLastClassDate").value=p.lastClassDate || "";
      $("progressTeacherComment").value=p.teacherComment || "";
    } else form.reset();
    $("progressStudentUid").value=a.studentUid; $("progressSubjectKey").value=a.subjectKey;
  } catch(err) { message("classProgressMessage",`Unable to load saved progress: ${err.message}`,true); }
}

const classProgressForm=$("classProgressForm");
if (classProgressForm) classProgressForm.addEventListener("submit", async event=>{
  event.preventDefault();
  const uid=auth.currentUser?.uid;
  const studentUid=$("progressStudentUid").value, subjectKey=$("progressSubjectKey").value;
  const totalLessons=Number($("progressTotalLessons").value), completedLessons=Number($("progressCompletedLessons").value);
  if (!Number.isInteger(totalLessons) || !Number.isInteger(completedLessons) || totalLessons<0 || completedLessons<0 || completedLessons>totalLessons) {
    return message("classProgressMessage","Completed lessons must be a whole number and cannot exceed total lessons.",true);
  }
  const assignment=activeTeacherAssignments.find(a=>a.studentUid===studentUid && a.subjectKey===subjectKey);
  if (!assignment || !uid) return message("classProgressMessage","Your assignment could not be verified. Please sign in again.",true);
  const data={studentUid,studentName:assignment.studentName || "Student",studentId:assignment.studentId || "",subjectKey,subject:assignment.subject || subjectLabel(subjectKey),totalLessons,completedLessons,progressPercent:totalLessons?Math.round(completedLessons/totalLessons*100):0,topicsCovered:$("progressTopicsCovered").value.trim(),currentTopic:$("progressCurrentTopic").value.trim(),upcomingTopics:$("progressUpcomingTopics").value.trim(),lastClassDate:$("progressLastClassDate").value,teacherComment:$("progressTeacherComment").value.trim(),teacherUid:uid,updatedAt:serverTimestamp()};
  try {
    const ref=doc(db,"ClassProgress",assignment.id), existing=await getDoc(ref);
    if (existing.exists()) await updateDoc(ref,data);
    else await setDoc(ref,{...data,createdAt:serverTimestamp(),createdBy:uid});
    message("classProgressMessage","Class progress saved successfully. The student and linked parent can now view this update.");
  } catch(err) { console.error("Save class progress error:",err); message("classProgressMessage",`Unable to save progress: ${err.message}`,true); }
});

const teacherLogout=$("teacherLogout");
if (teacherLogout) teacherLogout.addEventListener("click",async()=>{
  try { await signOut(auth); window.currentAuthenticatedPortal = null; $("teacherDashboard").style.display="none"; $("teacherLoginArea").style.display="block"; teacherLoginForm.reset(); $("classProgressForm").style.display="none"; activeTeacherAssignments=[]; }
  catch(err) { console.error("Teacher logout error:",err); }
});

// When the existing admin login succeeds, add the teacher management panel.
onAuthStateChanged(auth, async user=>{
  if (!user) {
    verifiedAdminUid = null;
    return;
  }
  try {
    const adminSnap=await getDoc(doc(db,"Admin",user.uid));
    if (adminSnap.exists()) {
      verifiedAdminUid = user.uid;
      if ($("adminDashboard")?.style.display !== "none") mountAdminTeacherManager();
    } else {
      verifiedAdminUid = null;
    }
  } catch(err) {
    verifiedAdminUid = null;
    console.error("Admin teacher manager check:",err);
  }
});

// The existing admin dashboard is revealed by portal.js after its checks finish.
// Observe that change instead of relying on a fixed delay or altering portal.js.
const adminDashboardElement = $("adminDashboard");
if (adminDashboardElement && typeof MutationObserver !== "undefined") {
  const adminDashboardObserver = new MutationObserver(() => {
    if (adminDashboardElement.style.display !== "none" && auth.currentUser) {
      getDoc(doc(db, "Admin", auth.currentUser.uid)).then(snap => {
        if (snap.exists()) mountAdminTeacherManager();
      }).catch(err => console.error("Admin teacher manager mount:", err));
    }
  });
  adminDashboardObserver.observe(adminDashboardElement, { attributes: true, attributeFilter: ["style"] });
}
