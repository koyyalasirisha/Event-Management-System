const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
const { MongoClient } = require("mongodb");

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT) || 3000;
const SECRET = process.env.APP_SECRET || "campus-event-portal-secret";
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017";
const MONGODB_DB_NAME = process.env.MONGODB_DB_NAME || "campus_event_portal";
const LEGACY_STORE_FILE = path.join(__dirname, "data", "store.json");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

let mongoClient;
let db;
let collections;

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization"
  });
  res.end(JSON.stringify(payload));
}

function sendFile(res, filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[extension] || "application/octet-stream";
  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendJson(res, 500, { error: "Unable to read file" });
      return;
    }
    res.writeHead(200, {
      "Content-Type": contentType,
      "Access-Control-Allow-Origin": "*"
    });
    res.end(content);
  });
}

function sanitizeText(value) {
  return String(value || "").trim();
}

function normalizeEmail(value) {
  return sanitizeText(value).toLowerCase();
}

function createId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, originalHash] = storedHash.split(":");
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, "sha512").toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(originalHash));
}

function createToken(role, userId) {
  const issuedAt = Date.now();
  const nonce = crypto.randomBytes(12).toString("hex");
  const payload = `${role}.${userId}.${issuedAt}.${nonce}`;
  const signature = crypto.createHmac("sha256", SECRET).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

function parseToken(token) {
  if (!token) return null;
  const parts = String(token).split(".");
  if (parts.length !== 5) return null;
  const [role, userId, issuedAt, nonce, signature] = parts;
  const payload = `${role}.${userId}.${issuedAt}.${nonce}`;
  const expected = crypto.createHmac("sha256", SECRET).update(payload).digest("hex");
  if (signature !== expected) return null;
  return { role, userId, token, issuedAt: Number(issuedAt) };
}

function getAuthToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

async function getSession(req) {
  const parsed = parseToken(getAuthToken(req));
  if (!parsed) return null;
  return collections.sessions.findOne({ token: parsed.token }, { projection: { _id: 0 } });
}

async function requireRole(req, role) {
  const session = await getSession(req);
  if (!session) return { error: "Unauthorized", status: 401 };
  if (session.role !== role) return { error: "Forbidden", status: 403 };
  return { session };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
      if (body.length > 1000000) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function titleCase(value) {
  return sanitizeText(value).replace(/\w\S*/g, (word) => {
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });
}

function normalizeTopic(prompt) {
  const cleaned = sanitizeText(prompt)
    .replace(/\b(create|generate|make)\b/gi, "")
    .replace(/\b(event|quiz|contest|coding)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "General Knowledge";
}

function shuffle(values) {
  const items = [...values];
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function createQuestion(question, answer, distractors) {
  return {
    q: question,
    a: answer,
    o: shuffle([answer, ...distractors.slice(0, 3)])
  };
}

function createQuizQuestions(topic, difficulty, count) {
  const topicName = titleCase(topic);
  const level =
    difficulty === "advanced" ? "advanced" : difficulty === "intermediate" ? "practical" : "basic";

  const bank = [
    createQuestion(
      `What is the main purpose of ${topicName}?`,
      `To understand the ${level} ideas of ${topicName}`,
      [
        `To avoid using ${topicName}`,
        "To replace all academic practice",
        `To use ${topicName} only for attendance`
      ]
    ),
    createQuestion(
      `Why should students participate in a ${topicName} quiz?`,
      "To improve knowledge, confidence, and problem-solving skills",
      [
        "To skip practice completely",
        "To avoid learning outcomes",
        "To reduce engagement in the topic"
      ]
    ),
    createQuestion(
      `Which learning outcome best matches ${topicName}?`,
      `Building strong conceptual understanding in ${topicName}`,
      [
        `Removing all practical work in ${topicName}`,
        `Avoiding all teamwork in ${topicName}`,
        "Limiting students to unrelated content"
      ]
    ),
    createQuestion(
      `What should a student be able to do after studying ${topicName}?`,
      "Explain key concepts and apply them correctly",
      [
        "Memorize unrelated facts only",
        "Ignore the objectives of the event",
        "Avoid every topic-based problem"
      ]
    ),
    createQuestion(
      `Which statement is most relevant to ${topicName}?`,
      `${topicName} supports academic and practical skill development`,
      [
        `${topicName} has no role in learning`,
        `${topicName} is only useful for registration`,
        `${topicName} should be excluded from the curriculum`
      ]
    ),
    createQuestion(
      `How does practice help in ${topicName}?`,
      "It strengthens understanding and application ability",
      [
        "It makes the topic less useful",
        "It removes the need for reasoning",
        "It prevents students from learning properly"
      ]
    )
  ];

  return bank.slice(0, Math.max(1, Math.min(count || 5, bank.length)));
}

function createCodingTask(topic, difficulty, mode) {
  const topicName = titleCase(topic);
  const challengeType = mode === "bug" ? "debugging" : "coding";
  return [
    `Build a ${difficulty} ${challengeType} solution based on ${topicName}.`,
    "Requirements:",
    "1. Read the problem statement carefully and explain the approach briefly.",
    `2. Write clean logic that solves the ${topicName} task correctly.`,
    "3. Consider edge cases and show sample input/output.",
    "4. Keep the solution readable and ready for student evaluation."
  ].join("\n");
}

function createGeneratedEvent(prompt, mode, difficulty, questionCount) {
  const topic = normalizeTopic(prompt);
  const normalizedMode = mode === "bug" || mode === "code" ? mode : "quiz";
  return {
    id: createId("evt"),
    name: `${titleCase(topic)} ${normalizedMode === "quiz" ? "Quiz Challenge" : "Coding Contest"}`,
    type: normalizedMode,
    code: String(Math.floor(1000 + Math.random() * 9000)),
    desc: `A ${difficulty} ${normalizedMode === "quiz" ? "quiz" : "coding contest"} on ${titleCase(topic)} designed for student practice and academic engagement.`,
    department: "Department of AI & ML",
    externalLink: "",
    questions: normalizedMode === "quiz" ? createQuizQuestions(topic, difficulty, questionCount) : [],
    codingTask: normalizedMode === "quiz" ? "" : createCodingTask(topic, difficulty, normalizedMode),
    preview: `Generated ${normalizedMode} content for ${titleCase(topic)} at ${difficulty} difficulty.`
  };
}

function parseEventType(value) {
  const type = sanitizeText(value).toLowerCase();
  return type === "code" || type === "bug" ? type : "quiz";
}

function sanitizeQuestions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => ({
      q: sanitizeText(item && item.q),
      a: sanitizeText(item && item.a),
      o: Array.isArray(item && item.o) ? item.o.map((option) => sanitizeText(option)).filter(Boolean) : []
    }))
    .filter((item) => item.q && item.a && item.o.length >= 2);
}

function sanitizeEvent(record) {
  return {
    id: record.id,
    name: sanitizeText(record.name),
    date: sanitizeText(record.date),
    type: parseEventType(record.type),
    code: sanitizeText(record.code),
    desc: sanitizeText(record.desc),
    department: sanitizeText(record.department) || "Department of AI & ML",
    externalLink: sanitizeText(record.externalLink),
    questions: sanitizeQuestions(record.questions),
    codingTask: sanitizeText(record.codingTask),
    createdAt: record.createdAt,
    createdBy: record.createdBy
  };
}

function sanitizeCertificate(record) {
  return {
    id: record.id,
    studentId: record.studentId,
    name: sanitizeText(record.name),
    eventId: record.eventId,
    eventName: sanitizeText(record.eventName),
    type: parseEventType(record.type),
    department: sanitizeText(record.department) || "Department of AI & ML",
    date: record.date
  };
}

function serveStatic(res, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const resolved = path.normalize(path.join(__dirname, requestedPath));
  if (!resolved.startsWith(__dirname)) {
    sendJson(res, 403, { error: "Forbidden" });
    return true;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    return false;
  }
  sendFile(res, resolved);
  return true;
}

async function ensureIndexes() {
  await Promise.all([
    collections.students.createIndex({ id: 1 }, { unique: true }),
    collections.students.createIndex({ email: 1 }, { unique: true }),
    collections.admins.createIndex({ id: 1 }, { unique: true }),
    collections.admins.createIndex({ email: 1 }, { unique: true }),
    collections.events.createIndex({ id: 1 }, { unique: true }),
    collections.certificates.createIndex({ id: 1 }, { unique: true }),
    collections.certificates.createIndex({ studentId: 1, eventId: 1 }, { unique: true }),
    collections.sessions.createIndex({ token: 1 }, { unique: true }),
    collections.sessions.createIndex({ userId: 1, role: 1 })
  ]);
}

function readLegacyStore() {
  if (!fs.existsSync(LEGACY_STORE_FILE)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(LEGACY_STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      students: Array.isArray(parsed.students) ? parsed.students : [],
      admins: Array.isArray(parsed.admins) ? parsed.admins : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      certificates: Array.isArray(parsed.certificates) ? parsed.certificates : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : []
    };
  } catch (error) {
    console.warn("Unable to read legacy store.json:", error.message);
    return null;
  }
}

async function seedFromLegacyStoreIfNeeded() {
  const [studentCount, adminCount, eventCount, certificateCount, sessionCount] = await Promise.all([
    collections.students.countDocuments(),
    collections.admins.countDocuments(),
    collections.events.countDocuments(),
    collections.certificates.countDocuments(),
    collections.sessions.countDocuments()
  ]);

  if (studentCount || adminCount || eventCount || certificateCount || sessionCount) {
    return;
  }

  const legacy = readLegacyStore();
  if (!legacy) {
    return;
  }

  if (legacy.students.length) await collections.students.insertMany(legacy.students);
  if (legacy.admins.length) await collections.admins.insertMany(legacy.admins);
  if (legacy.events.length) await collections.events.insertMany(legacy.events.map(sanitizeEvent));
  if (legacy.certificates.length) {
    await collections.certificates.insertMany(legacy.certificates.map(sanitizeCertificate));
  }
  if (legacy.sessions.length) await collections.sessions.insertMany(legacy.sessions);

  console.log("Seeded MongoDB from data/store.json");
}

async function connectMongo() {
  mongoClient = new MongoClient(MONGODB_URI);
  await mongoClient.connect();
  db = mongoClient.db(MONGODB_DB_NAME);
  collections = {
    students: db.collection("students"),
    admins: db.collection("admins"),
    events: db.collection("events"),
    certificates: db.collection("certificates"),
    sessions: db.collection("sessions")
  };

  await ensureIndexes();
  await seedFromLegacyStoreIfNeeded();
}

async function handleStudentSignup(req, res) {
  const body = await readBody(req);
  const name = sanitizeText(body.name);
  const email = normalizeEmail(body.email);
  const password = sanitizeText(body.password);
  if (!name || !email || !password) {
    sendJson(res, 400, { error: "Name, email, and password are required" });
    return;
  }

  const existingStudent = await collections.students.findOne({ email }, { projection: { _id: 1 } });
  if (existingStudent) {
    sendJson(res, 409, { error: "Student already exists" });
    return;
  }

  await collections.students.insertOne({
    id: createId("stu"),
    name,
    email,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });

  sendJson(res, 201, { message: "Student account created successfully" });
}

async function handleStudentLogin(req, res) {
  const body = await readBody(req);
  const email = normalizeEmail(body.email);
  const password = sanitizeText(body.password);
  const student = await collections.students.findOne({ email }, { projection: { _id: 0 } });

  if (!student || !verifyPassword(password, student.passwordHash)) {
    sendJson(res, 401, { error: "Invalid student credentials" });
    return;
  }

  const token = createToken("student", student.id);
  await collections.sessions.deleteMany({ userId: student.id, role: "student" });
  await collections.sessions.insertOne({
    token,
    role: "student",
    userId: student.id,
    createdAt: new Date().toISOString()
  });

  sendJson(res, 200, {
    token,
    student: { id: student.id, name: student.name, email: student.email }
  });
}

async function handleAdminSignup(req, res) {
  const body = await readBody(req);
  const name = sanitizeText(body.name);
  const email = normalizeEmail(body.email);
  const password = sanitizeText(body.password);
  if (!name || !email || !password) {
    sendJson(res, 400, { error: "Name, email, and password are required" });
    return;
  }

  const existingAdmin = await collections.admins.findOne({ email }, { projection: { _id: 1 } });
  if (existingAdmin) {
    sendJson(res, 409, { error: "Admin already exists" });
    return;
  }

  await collections.admins.insertOne({
    id: createId("adm"),
    name,
    email,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString()
  });

  sendJson(res, 201, { message: "Admin account created successfully" });
}

async function handleAdminLogin(req, res) {
  const body = await readBody(req);
  const email = normalizeEmail(body.email);
  const password = sanitizeText(body.password);
  const admin = await collections.admins.findOne({ email }, { projection: { _id: 0 } });

  if (!admin || !verifyPassword(password, admin.passwordHash)) {
    sendJson(res, 401, { error: "Invalid admin credentials" });
    return;
  }

  const token = createToken("admin", admin.id);
  await collections.sessions.deleteMany({ userId: admin.id, role: "admin" });
  await collections.sessions.insertOne({
    token,
    role: "admin",
    userId: admin.id,
    createdAt: new Date().toISOString()
  });

  sendJson(res, 200, {
    token,
    admin: { id: admin.id, name: admin.name, email: admin.email }
  });
}

async function handleLogout(req, res) {
  const token = getAuthToken(req);
  if (token) {
    await collections.sessions.deleteOne({ token });
  }
  sendJson(res, 200, { message: "Logged out successfully" });
}

async function handleGetEvents(res) {
  const events = await collections.events.find({}, { projection: { _id: 0 } }).sort({ createdAt: 1 }).toArray();
  sendJson(res, 200, { events: events.map(sanitizeEvent) });
}

async function handleCreateEvent(req, res) {
  const auth = await requireRole(req, "admin");
  if (auth.error) {
    sendJson(res, auth.status, { error: auth.error });
    return;
  }

  const body = await readBody(req);
  const name = sanitizeText(body.name);
  const date = sanitizeText(body.date);
  const code = sanitizeText(body.code);
  if (!name || !date || !code) {
    sendJson(res, 400, { error: "Event name, date, and class code are required" });
    return;
  }

  const event = sanitizeEvent({
    id: createId("evt"),
    name,
    date,
    type: body.type,
    code,
    desc: body.desc,
    department: body.department,
    externalLink: body.externalLink,
    questions: body.questions,
    codingTask: body.codingTask,
    createdAt: new Date().toISOString(),
    createdBy: auth.session.userId
  });

  await collections.events.insertOne(event);
  sendJson(res, 201, { event });
}

async function handleDeleteEvent(req, res, eventId) {
  const auth = await requireRole(req, "admin");
  if (auth.error) {
    sendJson(res, auth.status, { error: auth.error });
    return;
  }

  const result = await collections.events.deleteOne({ id: eventId });
  if (!result.deletedCount) {
    sendJson(res, 404, { error: "Event not found" });
    return;
  }

  await collections.certificates.deleteMany({ eventId });
  sendJson(res, 200, { message: "Event deleted successfully" });
}

async function handleGenerateAI(req, res) {
  const auth = await requireRole(req, "admin");
  if (auth.error) {
    sendJson(res, auth.status, { error: auth.error });
    return;
  }

  const body = await readBody(req);
  const prompt = sanitizeText(body.prompt);
  if (!prompt) {
    sendJson(res, 400, { error: "Prompt is required" });
    return;
  }

  const generated = createGeneratedEvent(
    prompt,
    sanitizeText(body.mode).toLowerCase(),
    sanitizeText(body.difficulty).toLowerCase() || "beginner",
    Number(body.questionCount) || 5
  );

  sendJson(res, 200, { generated });
}

async function handleGetCertificates(req, res) {
  const auth = await requireRole(req, "student");
  if (auth.error) {
    sendJson(res, auth.status, { error: auth.error });
    return;
  }

  const certificates = await collections.certificates
    .find({ studentId: auth.session.userId }, { projection: { _id: 0 } })
    .sort({ date: -1 })
    .toArray();

  sendJson(res, 200, { certificates: certificates.map(sanitizeCertificate) });
}

async function handleCreateCertificate(req, res) {
  const auth = await requireRole(req, "student");
  if (auth.error) {
    sendJson(res, auth.status, { error: auth.error });
    return;
  }

  const body = await readBody(req);
  const eventId = sanitizeText(body.eventId);
  const [student, event, existing] = await Promise.all([
    collections.students.findOne({ id: auth.session.userId }, { projection: { _id: 0 } }),
    collections.events.findOne({ id: eventId }, { projection: { _id: 0 } }),
    collections.certificates.findOne({ studentId: auth.session.userId, eventId }, { projection: { _id: 0 } })
  ]);

  if (!student) {
    sendJson(res, 404, { error: "Student not found" });
    return;
  }
  if (!event) {
    sendJson(res, 404, { error: "Event not found" });
    return;
  }
  if (existing) {
    sendJson(res, 200, { certificate: sanitizeCertificate(existing) });
    return;
  }

  const certificate = sanitizeCertificate({
    id: createId("cert"),
    studentId: student.id,
    name: student.name,
    eventId: event.id,
    eventName: event.name,
    type: event.type,
    department: event.department || "Department of AI & ML",
    date: new Date().toISOString()
  });

  await collections.certificates.insertOne(certificate);
  sendJson(res, 201, { certificate });
}

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
    const { pathname } = requestUrl;

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization"
      });
      res.end();
      return;
    }

    if (req.method === "GET" && pathname === "/api/events") {
      await handleGetEvents(res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/students/signup") {
      await handleStudentSignup(req, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/students/login") {
      await handleStudentLogin(req, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/admins/signup") {
      await handleAdminSignup(req, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/admins/login") {
      await handleAdminLogin(req, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/logout") {
      await handleLogout(req, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/events") {
      await handleCreateEvent(req, res);
      return;
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/events/")) {
      const eventId = decodeURIComponent(pathname.slice("/api/events/".length));
      await handleDeleteEvent(req, res, eventId);
      return;
    }

    if (req.method === "POST" && pathname === "/api/ai/generate") {
      await handleGenerateAI(req, res);
      return;
    }

    if (req.method === "GET" && pathname === "/api/certificates") {
      await handleGetCertificates(req, res);
      return;
    }

    if (req.method === "POST" && pathname === "/api/certificates") {
      await handleCreateCertificate(req, res);
      return;
    }

    if (req.method === "GET" && serveStatic(res, pathname)) {
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    sendJson(res, 500, { error: "Internal server error", details: error.message });
  }
});

async function startServer() {
  await connectMongo();
  server.listen(PORT, HOST, () => {
    console.log(`MongoDB connected to ${MONGODB_URI}/${MONGODB_DB_NAME}`);
    console.log(`Server running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start server:", error.message);
  process.exit(1);
});
