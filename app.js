const API_BASE =
window.location.protocol === "file:"
? "http://127.0.0.1:3000"
: window.location.origin;
const protectedSections = ["events", "learning", "quiz", "coding", "certificate"];
let studentToken = sessionStorage.getItem("studentToken") || "";
let adminToken = sessionStorage.getItem("adminToken") || "";
let loggedStudent = JSON.parse(sessionStorage.getItem("loggedStudent") || "null");
let loggedAdmin = JSON.parse(sessionStorage.getItem("loggedAdmin") || "null");
let currentEvent = JSON.parse(sessionStorage.getItem("currentEvent") || "null");
let eventsCache = [];
let certificatesCache = [];
let aiGeneratedQuestions = [];
let aiGeneratedCodingTask = "";
let questions = [];
let qIndex = 0;
let score = 0;

let allQuestions = {
quiz: [
{ q: "HTML stands for?", a: "Hyper Text Markup Language", o: ["Hyper Tool", "Hyper Text Markup Language", "Home Tool"] },
{ q: "CSS used for?", a: "Styling", o: ["Logic", "Styling", "Database"] }
],
code: [
{ q: "Which is JS framework?", a: "React", o: ["React", "HTML", "CSS"] },
{ q: "Backend language?", a: "Node.js", o: ["Node.js", "Bootstrap", "Figma"] }
],
bug: [
{ q: "Error in console.logg()?", a: "Extra g", o: ["Missing ;", "Extra g", "Wrong syntax"] },
{ q: "Syntax error?", a: "Missing bracket", o: ["Slow code", "Missing bracket", "Design issue"] }
]
};

function escapeHTML(value) {
return String(value ?? "")
.replace(/&/g, "&amp;")
.replace(/</g, "&lt;")
.replace(/>/g, "&gt;")
.replace(/\"/g, "&quot;")
.replace(/'/g, "&#39;");
}

async function apiRequest(path, options = {}) {
let config = { ...options };
config.headers = { ...(options.headers || {}) };
if (config.body && !config.headers["Content-Type"]) {
config.headers["Content-Type"] = "application/json";
}
let response;
try {
response = await fetch(API_BASE + path, config);
} catch (error) {
throw new Error(`Unable to connect to backend at ${API_BASE}. Start the server with: node server.js`);
}
let data = {};
try {
data = await response.json();
} catch (error) {
data = {};
}
if (!response.ok) {
throw new Error(data.details || data.error || "Request failed");
}
return data;
}

function getLoggedUser() {
return loggedStudent;
}

function isLoggedIn() {
return !!studentToken && !!loggedStudent;
}

function isAdminAuthenticated() {
return !!adminToken && !!loggedAdmin;
}

function persistStudentSession(token, student) {
studentToken = token;
loggedStudent = student;
sessionStorage.setItem("studentToken", token);
sessionStorage.setItem("loggedStudent", JSON.stringify(student));
}

function clearStudentSession() {
studentToken = "";
loggedStudent = null;
currentEvent = null;
certificatesCache = [];
sessionStorage.removeItem("studentToken");
sessionStorage.removeItem("loggedStudent");
sessionStorage.removeItem("currentEvent");
}

function persistAdminSession(token, admin) {
adminToken = token;
loggedAdmin = admin;
sessionStorage.setItem("adminToken", token);
sessionStorage.setItem("loggedAdmin", JSON.stringify(admin));
}

function clearAdminSession() {
adminToken = "";
loggedAdmin = null;
sessionStorage.removeItem("adminToken");
sessionStorage.removeItem("loggedAdmin");
}

function persistCurrentEvent(event) {
currentEvent = event;
sessionStorage.setItem("currentEvent", JSON.stringify(event));
}

function requireLogin(targetSection) {
if (isLoggedIn()) return true;
alert("Please login first to open this page.");
showSection("login", true);
if (targetSection) {
sessionStorage.setItem("postLoginSection", targetSection);
}
return false;
}

function updateNavigation() {
let loggedIn = isLoggedIn();
loginNavBtn.style.display = loggedIn ? "none" : "inline-block";
signupNavBtn.style.display = loggedIn ? "none" : "inline-block";
logoutNavBtn.style.display = (loggedIn || isAdminAuthenticated()) ? "inline-block" : "none";
eventsNavBtn.disabled = !loggedIn;
learningNavBtn.disabled = !loggedIn;
adminNavBtn.disabled = false;
}

async function logout() {
try {
if (studentToken || adminToken) {
await apiRequest("/api/logout", {
method: "POST",
headers: {
"Authorization": `Bearer ${studentToken || adminToken}`
}
});
}
} catch (error) {}
clearStudentSession();
clearAdminSession();
aiGeneratedQuestions = [];
aiGeneratedCodingTask = "";
if (window.generatedQuestionsEditor) generatedQuestionsEditor.value = "";
if (window.generatedTaskEditor) generatedTaskEditor.value = "";
if (typeof adminPanel !== "undefined") adminPanel.style.display = "none";
updateNavigation();
alert("Logged out successfully");
showSection("home", true);
}

function showSection(id, skipAuthCheck = false) {
if (!skipAuthCheck && protectedSections.includes(id) && !requireLogin(id)) return;
if (id == "admin" && !isAdminAuthenticated() && isLoggedIn()) {
alert("Students do not have access to the admin page. Please logout before opening the admin portal.");
return;
}
document.querySelectorAll(".section").forEach(s => s.classList.remove("active"));
document.getElementById(id).classList.add("active");
if (id == "events") loadEvents();
if (id == "learning") loadLearning();
if (id == "admin" && !isAdminAuthenticated()) {
adminPanel.style.display = "none";
}
if (id == "admin") {
document.querySelector("#admin .auth-shell").style.display = "grid";
adminLoginStatus.innerText = "";
adminSignupStatus.innerText = "";
}
}

async function signup() {
let userName = document.getElementById("name").value.trim();
let userEmail = document.getElementById("email").value.trim().toLowerCase();
let userPassword = document.getElementById("password").value.trim();
if (!userName || !userEmail || !userPassword) {
alert("Please fill all signup fields");
return;
}
try {
await apiRequest("/api/students/signup", {
method: "POST",
body: JSON.stringify({ name: userName, email: userEmail, password: userPassword })
});
alert("Signup successful");
showSection("login");
} catch (error) {
alert(error.message);
}
}

async function login() {
let loginEmailValue = document.getElementById("loginEmail").value.trim().toLowerCase();
let loginPasswordValue = document.getElementById("loginPassword").value.trim();
try {
let data = await apiRequest("/api/students/login", {
method: "POST",
body: JSON.stringify({ email: loginEmailValue, password: loginPasswordValue })
});
loginError.innerText = "";
clearAdminSession();
persistStudentSession(data.token, data.student);
updateNavigation();
alert("Login success");
let nextSection = sessionStorage.getItem("postLoginSection") || "events";
sessionStorage.removeItem("postLoginSection");
showSection(nextSection, true);
} catch (error) {
loginError.innerText = error.message;
}
}

async function loadEvents() {
if (!requireLogin("events")) return;
let container = document.getElementById("eventsList");
container.innerHTML = "";
try {
let data = await apiRequest("/api/events");
eventsCache = data.events || [];
if (eventsCache.length === 0) {
container.innerHTML = `<div class="event-card"><h3>No Events Available</h3><p>There are currently no active events published on the portal.</p></div>`;
return;
}
eventsCache.forEach((e, i) => {
container.innerHTML += `
<div class="event-card">
<h3>${escapeHTML(e.name)}</h3>
<p><b>Type:</b> ${escapeHTML(e.type)}</p>
<p>${escapeHTML(e.date)}</p>
<p><b>Organizer:</b> ${escapeHTML(e.department || "Department of AI & ML")}</p>
<p>${escapeHTML(e.desc)}</p>
${e.externalLink ? `<button onclick="openEventLink(${i})" class="secondary-btn">Open Link</button>` : ""}
<button onclick="registerEvent(${i})">Register</button>
</div>`;
});
} catch (error) {
container.innerHTML = `<div class="event-card"><h3>Unable to Load Events</h3><p>${escapeHTML(error.message)}</p></div>`;
}
}

function registerEvent(index) {
if (!requireLogin("events")) return;
let event = eventsCache[index];
if (!event) {
alert("Event not found");
return;
}
let code = prompt("Enter Class Code");
if (code != event.code) { alert("Invalid Code"); return; }
persistCurrentEvent(event);
startQuiz();
}

function openEventLink(index) {
let event = eventsCache[index];
if (!event || !event.externalLink) {
alert("No external link available for this event");
return;
}
window.open(event.externalLink, "_blank", "noopener,noreferrer");
}

function buildPreviewText() {
let lines = [];
if (aiGeneratedQuestions.length) {
aiGeneratedQuestions.forEach((item, index) => {
lines.push(`Q${index + 1}: ${item.q}`);
lines.push(`A: ${item.a}`);
lines.push(`O: ${item.o.join(" | ")}`);
lines.push("");
});
}
generatedQuestionsEditor.value = lines.join("\n").trim();
generatedTaskEditor.value = aiGeneratedCodingTask;
}

function parseEditedQuestions() {
let raw = generatedQuestionsEditor.value.trim();
if (!raw) return [];

let blocks = raw.split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
let parsed = [];

for (let block of blocks) {
let lines = block.split("\n").map(line => line.trim()).filter(Boolean);
let questionLine = lines.find(line => /^Q\d+:/i.test(line) || /^Q:/i.test(line));
let answerLine = lines.find(line => /^A:/i.test(line));
let optionsLine = lines.find(line => /^O:/i.test(line));

if (!questionLine || !answerLine || !optionsLine) {
throw new Error("Each edited question must contain Q, A, and O lines");
}

let question = questionLine.replace(/^Q\d*:/i, "").trim();
let answer = answerLine.replace(/^A:/i, "").trim();
let options = optionsLine.replace(/^O:/i, "").split("|").map(item => item.trim()).filter(Boolean);

if (!question || !answer || options.length < 2) {
throw new Error("Each question must have text, one answer, and options");
}

if (!options.includes(answer)) {
options.unshift(answer);
}

parsed.push({
q: question,
a: answer,
o: options.slice(0, 4)
});
}

return parsed;
}

function startQuiz() {
if (!requireLogin("quiz")) return;
let event = currentEvent;
if (!event) {
alert("Please register for an event first");
showSection("events", true);
return;
}
questions = (event.questions && event.questions.length) ? event.questions : (allQuestions[event.type] || allQuestions.quiz);
qIndex = 0;
score = 0;
showSection("quiz");
loadQuestion();
}

function loadQuestion() {
let q = questions[qIndex];
questionBox.innerHTML = `<h3>${q.q}</h3>`;
q.o.forEach(o => {
questionBox.innerHTML += `<br><input type="radio" name="opt" value="${o}"> ${o}`;
});
}

function nextQuestion() {
let selected = document.querySelector('input[name="opt"]:checked');
if (selected && selected.value == questions[qIndex].a) score++;
qIndex++;
if (qIndex < questions.length) loadQuestion();
else {
let event = currentEvent;
if (event && event.codingTask && (event.type === "code" || event.type === "bug")) {
showCodingTask();
} else {
finishQuiz();
}
}
}

function showCodingTask() {
if (!requireLogin("coding")) return;
let event = currentEvent;
if (!event) {
alert("Please register for an event first");
showSection("events", true);
return;
}
codingEventTitle.innerText = event.name;
codingTaskText.innerText = event.codingTask;
codingSubmission.value = "";
showSection("coding");
}

function submitCodingTask() {
if (!codingSubmission.value.trim()) {
alert("Please enter your coding solution");
return;
}
finishQuiz();
}

async function finishQuiz() {
let user = getLoggedUser();
let event = currentEvent;
if (!user || !event) {
alert("Your session expired. Please login again.");
logout();
return;
}
certName.innerText = user.name || "Name Not Available";
certEvent.innerText = event.name + " (" + event.type.toUpperCase() + ")";
certOrganizer.innerText = "Organized by " + (event.department || "Department of AI & ML");
certDate.innerText = formatCertificateDate(new Date());
await saveCertificate(event);
showSection("certificate");
}

async function saveCertificate(event) {
if (!studentToken || !event) return;
try {
await apiRequest("/api/certificates", {
method: "POST",
headers: {
"Authorization": `Bearer ${studentToken}`
},
body: JSON.stringify({
eventId: event.id
})
});
} catch (error) {
console.error(error);
}
}

async function loadLearning() {
let user = getLoggedUser();
learningList.innerHTML = "";
if (!isLoggedIn() || !user) {
learningList.innerHTML = `<div class="event-card"><h3>Login Required</h3><p>Please login to view your learning history and certificates.</p></div>`;
return;
}
try {
let data = await apiRequest("/api/certificates", {
headers: {
"Authorization": `Bearer ${studentToken}`
}
});
certificatesCache = data.certificates || [];
if (certificatesCache.length === 0) {
learningList.innerHTML = `<div class="event-card"><h3>No Records Available</h3><p>Your completed events and certificates will appear here after successful participation.</p></div>`;
return;
}
certificatesCache.forEach((item, index) => {
learningList.innerHTML += `
<div class="event-card">
<h3>${escapeHTML(item.eventName)}</h3>
<p><b>Student:</b> ${escapeHTML(item.name || "Student Name")}</p>
<p><b>Activity:</b> ${escapeHTML(item.type)}</p>
<p><b>Issued:</b> ${escapeHTML(formatCertificateDate(item.date))}</p>
<button onclick="openCertificate(${index})">View Certificate</button>
</div>`;
});
} catch (error) {
learningList.innerHTML = `<div class="event-card"><h3>Unable to Load Records</h3><p>${escapeHTML(error.message)}</p></div>`;
}
}

function openCertificate(index) {
if (!requireLogin("certificate")) return;
let user = getLoggedUser();
let cert = certificatesCache[index];
if (!cert) return;
certName.innerText = cert.name || (user && user.name) || "Name Not Available";
certEvent.innerText = cert.eventName + " (" + cert.type.toUpperCase() + ")";
certOrganizer.innerText = "Organized by " + (cert.department || "Department of AI & ML");
certDate.innerText = formatCertificateDate(cert.date);
showSection("certificate");
}

function formatCertificateDate(value) {
let dateObj = value instanceof Date ? value : new Date(value);
if (isNaN(dateObj.getTime())) return "Date";
let day = dateObj.getDate();
let month = dateObj.toLocaleString("en-US", { month: "long" });
let year = dateObj.getFullYear();
return `${day} ${month} ${year}`;
}

function escapeXML(value) {
return String(value ?? "")
.replace(/&/g, "&amp;")
.replace(/</g, "&lt;")
.replace(/>/g, "&gt;")
.replace(/"/g, "&quot;")
.replace(/'/g, "&apos;");
}

function sanitizeFileName(value) {
return String(value || "certificate")
.toLowerCase()
.replace(/[^a-z0-9]+/g, "-")
.replace(/^-+|-+$/g, "") || "certificate";
}

function downloadCertificate() {
if (!requireLogin("certificate")) return;
let certificateSection = document.getElementById("certificate");
if (!certificateSection || !certificateSection.classList.contains("active")) {
showSection("certificate", true);
}
let studentName = escapeXML(certName.innerText || "Student Name");
let eventName = escapeXML(certEvent.innerText || "Event Name");
let organizer = escapeXML(certOrganizer.innerText || "Organized by Department of AI & ML");
let issuedDate = escapeXML(certDate.innerText || "Date");
let fileName = `${sanitizeFileName(certName.innerText)}-certificate.svg`;

let svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1100" viewBox="0 0 1600 1100">
  <defs>
    <linearGradient id="frameBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0d3b76"/>
      <stop offset="8%" stop-color="#d8b15b"/>
      <stop offset="14%" stop-color="#f8f3e7"/>
      <stop offset="86%" stop-color="#f8f3e7"/>
      <stop offset="92%" stop-color="#d8b15b"/>
      <stop offset="100%" stop-color="#0d3b76"/>
    </linearGradient>
    <linearGradient id="paperBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#fffdfa"/>
      <stop offset="50%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#fbfcff"/>
    </linearGradient>
  </defs>

  <rect width="1600" height="1100" fill="#eef3f9"/>
  <rect x="55" y="55" width="1490" height="990" rx="30" fill="url(#frameBg)"/>
  <rect x="90" y="90" width="1420" height="920" rx="22" fill="url(#paperBg)" stroke="rgba(13,59,118,0.12)"/>
  <rect x="120" y="120" width="1360" height="860" rx="14" fill="none" stroke="#d8b15b" stroke-opacity="0.55"/>

  <text x="800" y="170" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="34" fill="#6d8b63" font-style="italic">Academic Distinction Record</text>

  <circle cx="260" cy="205" r="44" fill="none" stroke="#174c97" stroke-width="4"/>
  <circle cx="260" cy="205" r="28" fill="none" stroke="#eb7d17" stroke-width="3"/>
  <text x="260" y="217" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="34" fill="#eb7d17">A</text>

  <text x="800" y="235" text-anchor="middle" font-family="Arial, sans-serif" font-size="64" font-weight="800">
    <tspan fill="#eb7d17">ADITYA </tspan><tspan fill="#174c97">UNIVERSITY</tspan>
  </text>
  <text x="800" y="275" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" fill="#5a6774">Aditya Nagar, ADB Road, Surampalem-533 437, Kakinada Dist, A.P, India.</text>

  <g transform="translate(620 305)">
    <rect x="0" y="0" width="72" height="30" rx="15" fill="#ffffff" stroke="#dde4ef"/>
    <rect x="88" y="0" width="108" height="30" rx="15" fill="#ffffff" stroke="#dde4ef"/>
    <rect x="212" y="0" width="74" height="30" rx="15" fill="#ffffff" stroke="#dde4ef"/>
    <rect x="302" y="0" width="76" height="30" rx="15" fill="#ffffff" stroke="#dde4ef"/>
    <text x="36" y="20" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#6c7a8c">UGC</text>
    <text x="142" y="20" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#6c7a8c">NAAC A+</text>
    <text x="249" y="20" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#6c7a8c">NBA</text>
    <text x="340" y="20" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#6c7a8c">NIRF</text>
  </g>

  <text x="800" y="430" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="36" fill="#0d3b76" font-weight="700">This certificate is presented to</text>
  <text x="800" y="525" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="68" fill="#0d3b76" font-weight="700">${studentName}</text>
  <line x1="420" y1="548" x2="1180" y2="548" stroke="#d8b15b" stroke-width="2"/>
  <text x="800" y="625" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="34" fill="#5a6774">for participating in the</text>
  <text x="800" y="695" text-anchor="middle" font-family="Arial, sans-serif" font-size="42" fill="#174c97" font-weight="800">${eventName}</text>
  <text x="800" y="750" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" fill="#b46f1c" font-weight="700">${organizer}</text>
  <text x="800" y="800" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="30" fill="#5a6774">${issuedDate}</text>

  <g transform="translate(240 900)">
    <text x="0" y="0" font-family="cursive" font-size="46" fill="#3b4450">AWR</text>
    <line x1="-10" y1="18" x2="220" y2="18" stroke="#9aa7b5" stroke-width="2"/>
    <text x="105" y="52" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="28" fill="#0d3b76" font-weight="700">Dr. M. Ramakrishna Reddy</text>
    <text x="105" y="88" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" fill="#6c7a8c" font-weight="700">Exam Officer</text>
  </g>

  <g transform="translate(690 900)">
    <text x="0" y="0" font-family="cursive" font-size="46" fill="#3b4450">M. Subha</text>
    <line x1="-10" y1="18" x2="220" y2="18" stroke="#9aa7b5" stroke-width="2"/>
    <text x="105" y="52" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="28" fill="#0d3b76" font-weight="700">M.F.M. Subrahmanyam</text>
    <text x="105" y="88" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" fill="#6c7a8c" font-weight="700">Controller</text>
  </g>

  <g transform="translate(1140 900)">
    <text x="0" y="0" font-family="cursive" font-size="46" fill="#3b4450">Vivek</text>
    <line x1="-10" y1="18" x2="220" y2="18" stroke="#9aa7b5" stroke-width="2"/>
    <text x="105" y="52" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="28" fill="#0d3b76" font-weight="700">Dr. M.V. Venkatesh</text>
    <text x="105" y="88" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" fill="#6c7a8c" font-weight="700">Head of the Department</text>
  </g>
</svg>`;

let blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
let url = URL.createObjectURL(blob);
let link = document.createElement("a");
link.href = url;
link.download = fileName;
document.body.appendChild(link);
link.click();
document.body.removeChild(link);
setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function adminSignup() {
let adminName = adminSignupName.value.trim();
let adminEmail = adminSignupEmail.value.trim().toLowerCase();
let adminPassword = adminSignupPassword.value.trim();
adminSignupStatus.style.color = "#b42318";
try {
await apiRequest("/api/admins/signup", {
method: "POST",
body: JSON.stringify({
name: adminName,
email: adminEmail,
password: adminPassword
})
});
adminSignupStatus.style.color = "#117a37";
adminSignupStatus.innerText = "Admin account created successfully";
adminSignupName.value = "";
adminSignupEmail.value = "";
adminSignupPassword.value = "";
} catch (error) {
adminSignupStatus.innerText = error.message;
}
}

async function adminLogin() {
if (isLoggedIn() && !isAdminAuthenticated()) {
adminLoginStatus.style.color = "#b42318";
adminLoginStatus.innerText = "Logout from the student account before signing in as admin";
return;
}
let adminEmail = adminLoginEmail.value.trim().toLowerCase();
let adminPassword = adminLoginPassword.value.trim();
adminLoginStatus.style.color = "#b42318";
try {
let data = await apiRequest("/api/admins/login", {
method: "POST",
body: JSON.stringify({
email: adminEmail,
password: adminPassword
})
});
persistAdminSession(data.token, data.admin);
adminPanel.style.display = "block";
document.querySelector("#admin .auth-shell").style.display = "grid";
adminLoginStatus.style.color = "#117a37";
adminLoginStatus.innerText = `Welcome, ${data.admin.name}`;
updateNavigation();
await loadAdminEvents();
} catch (error) {
adminLoginStatus.innerText = error.message;
}
}

async function generateEventWithAI() {
if (!isAdminAuthenticated()) {
alert("Admin login required");
return;
}
let rawPrompt = aiPrompt.value.trim();
let mode = aiMode.value;
let difficulty = aiDifficulty.value;
let questionCount = parseInt(aiQuestionCount.value, 10);
if (!rawPrompt) {
alert("Please enter a prompt for AI event generation");
return;
}
try {
let data = await apiRequest("/api/ai/generate", {
method: "POST",
headers: {
"Authorization": `Bearer ${adminToken}`
},
body: JSON.stringify({
prompt: rawPrompt,
mode,
difficulty,
questionCount
})
});
let generated = data.generated;
aiGeneratedQuestions = generated.questions || [];
aiGeneratedCodingTask = generated.codingTask || "";
eventName.value = generated.name || "";
eventType.value = generated.type || "quiz";
eventCode.value = generated.code || "";
eventDesc.value = generated.desc || "";
eventDepartment.value = generated.department || "Department of AI & ML";
buildPreviewText();
alert("The original AI builder generated topic-based event details, questions, and task content successfully");
} catch (error) {
alert(error.message);
}
}

async function addEvent() {
if (!isAdminAuthenticated()) {
alert("Admin login required");
return;
}
try {
let editedQuestions = parseEditedQuestions();
let editedTask = generatedTaskEditor.value.trim();
await apiRequest("/api/events", {
method: "POST",
headers: {
"Authorization": `Bearer ${adminToken}`
},
body: JSON.stringify({
name: eventName.value,
date: eventDate.value,
type: eventType.value,
code: eventCode.value,
desc: eventDesc.value,
department: eventDepartment.value.trim() || "Department of AI & ML",
externalLink: eventLink.value.trim(),
questions: editedQuestions.length ? editedQuestions : (allQuestions[eventType.value] || allQuestions.quiz),
codingTask: editedTask
})
});
aiGeneratedQuestions = [];
aiGeneratedCodingTask = "";
generatedQuestionsEditor.value = "";
generatedTaskEditor.value = "";
await loadAdminEvents();
clearAdminBuilder(false);
await loadEvents();
alert("Event added successfully");
} catch (error) {
alert(error.message);
}
}

async function loadAdminEvents() {
if (!isAdminAuthenticated()) return;
adminEvents.innerHTML = "";
try {
let data = await apiRequest("/api/events");
eventsCache = data.events || [];
if (eventsCache.length === 0) {
adminEvents.innerHTML = `<p>No events added yet.</p>`;
return;
}
eventsCache.forEach((e, index) => {
adminEvents.innerHTML += `
<div class="admin-event-item">
<h4>${escapeHTML(e.name)}</h4>
<p><b>Type:</b> ${escapeHTML(e.type)}</p>
<p><b>Date:</b> ${escapeHTML(e.date)}</p>
<p><b>Code:</b> ${escapeHTML(e.code)}</p>
<p><b>Organizer:</b> ${escapeHTML(e.department || "Department of AI & ML")}</p>
<p>${escapeHTML(e.desc)}</p>
${e.externalLink ? `<p><b>Link:</b> <a href="${escapeHTML(e.externalLink)}" target="_blank" rel="noopener noreferrer">${escapeHTML(e.externalLink)}</a></p>` : ""}
<button onclick="deleteEvent(${index})" class="secondary-btn">Delete Event</button>
</div>`;
});
} catch (error) {
adminEvents.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
}
}

async function deleteEvent(index) {
if (!isAdminAuthenticated()) {
alert("Admin login required");
return;
}
let event = eventsCache[index];
if (!event) return;
try {
await apiRequest(`/api/events/${event.id}`, {
method: "DELETE",
headers: {
"Authorization": `Bearer ${adminToken}`
}
});
if (currentEvent && currentEvent.id === event.id) {
currentEvent = null;
sessionStorage.removeItem("currentEvent");
}
await loadAdminEvents();
if (isLoggedIn()) await loadEvents();
alert("Event deleted successfully");
} catch (error) {
alert(error.message);
}
}

function clearAdminBuilder(clearGenerated = true) {
eventName.value = "";
eventDate.value = "";
eventCode.value = "";
eventDesc.value = "";
eventLink.value = "";
eventDepartment.value = "";
aiPrompt.value = "";
eventType.value = "quiz";
aiMode.value = "quiz";
aiDifficulty.value = "beginner";
aiQuestionCount.value = "5";
if (clearGenerated) {
aiGeneratedQuestions = [];
aiGeneratedCodingTask = "";
generatedQuestionsEditor.value = "";
generatedTaskEditor.value = "";
}
}

updateNavigation();
