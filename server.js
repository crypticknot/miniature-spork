const express = require("express");
const fs = require("fs");
const http = require("http");
const https = require("https");
const WebSocket = require("ws");
const session = require("express-session");
const bcrypt = require("bcrypt");

// ── Config ────────────────────────────────────────────────────────────────────
const SMS_API_KEY = process.env.SMS_API_KEY || "5c4fbd040aa4427fa6cd1734cc5e4b48";
const SESSION_SECRET = process.env.SESSION_SECRET || "n4!X9vQ2#mL7kZ3pR8wY1sN6jH4tC0dF";
const PORT = process.env.PORT || 3000;
// ──────────────────────────────────────────────────────────────────────────────

const app = express();
app.use(express.json({ limit: '5mb' }));

const sessionMiddleware = session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false, httpOnly: true, sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000 }
});
app.use(sessionMiddleware);

const DOCTORS_FILE = "data/doctors.json";
function loadUsers() {
    if (!fs.existsSync(DOCTORS_FILE)) {
        const defaultUsers = [
            { isAdmin: false, canEditPast: false, canSeePhone: false, canSeeHistory: false, firstName: "ლიკა", lastName: "კანდელაკი", email: "likakandelaki@gmail.com", passwordHash: "$2a$12$wELsmTOX7veOF4Z4mol0UOOiaCkVVlWWlgowbup0uve.16rEYxXYy" },
            { isAdmin: true, canEditPast: true, canSeePhone: true, canSeeHistory: true, firstName: "დეველოპერი", lastName: "დეველოპერი", email: "developer@gmail.com", passwordHash: "$2a$12$WoBoM1e0RnA2dGQ5o71pgerAjcc0lvKyy7fuOju7tG5EOz5QAOVc6" }
        ];
        fs.writeFileSync(DOCTORS_FILE, JSON.stringify(defaultUsers, null, 2));
        return defaultUsers;
    }
    try { return JSON.parse(fs.readFileSync(DOCTORS_FILE, "utf8")); } catch(e) { return []; }
}
function saveUsers(users) { fs.writeFileSync(DOCTORS_FILE, JSON.stringify(users, null, 2)); }
let USERS = loadUsers();

const authMiddleware = (req, res, next) => req.session.user ? next() : res.status(401).redirect('/login.html');

// Brute-force protection
const loginAttempts = {};
app.post("/login", async (req, res) => {
    const ip = req.ip;
    const now = Date.now();
    if (!loginAttempts[ip]) loginAttempts[ip] = [];
    loginAttempts[ip] = loginAttempts[ip].filter(t => now - t < 15 * 60 * 1000);
    if (loginAttempts[ip].length >= 10) return res.status(429).send("Too many attempts. Try again in 15 minutes.");
    loginAttempts[ip].push(now);

    const { email, password } = req.body;
    const user = USERS.find(u => u.email === email);
    if (user && await bcrypt.compare(password, user.passwordHash)) {
        loginAttempts[ip] = [];
        req.session.user = { email: user.email, fullName: `${user.firstName} ${user.lastName}` };
        res.sendStatus(200);
    } else res.status(401).send("Invalid credentials");
});

app.get("/me", authMiddleware, (req, res) => {
    const user = USERS.find(u => u.email === req.session.user.email);
    if (!user) return res.status(401).redirect('/login.html');
    res.json({
        fullName: req.session.user.fullName,
        email: user.email,
        avatar: user.avatar || null,
        isAdmin: user.isAdmin,
        canEditPast: user.isAdmin || user.canEditPast,
        canSeePhone: user.isAdmin || user.canSeePhone,
        canSeeHistory: user.isAdmin || !!user.canSeeHistory,
        canSeeTotals: user.isAdmin || !!user.canSeeTotals,
        allUsers: user.isAdmin ? USERS.map(u => ({ email: u.email, fullName: `${u.firstName} ${u.lastName}`, canEditPast: !!u.canEditPast, canSeePhone: !!u.canSeePhone, canSeeHistory: !!u.canSeeHistory, canSeeTotals: !!u.canSeeTotals })) : []
    });
});

const ALLOWED_PERM_FIELDS = ['canEditPast', 'canSeePhone', 'canSeeHistory', 'canSeeTotals'];
app.post("/update-permissions", authMiddleware, (req, res) => {
    const currentUser = USERS.find(u => u.email === req.session.user.email);
    if (!currentUser.isAdmin) return res.sendStatus(403);
    const { targetEmail, field, value } = req.body;
    if (!ALLOWED_PERM_FIELDS.includes(field)) return res.sendStatus(400);
    const target = USERS.find(u => u.email === targetEmail);
    if (target) { target[field] = value; saveUsers(USERS); res.sendStatus(200); }
    else res.sendStatus(404);
});

app.post("/delete-user", authMiddleware, async (req, res) => {
    const currentUser = USERS.find(u => u.email === req.session.user.email);
    if (!currentUser || !currentUser.isAdmin) return res.sendStatus(403);
    const { targetEmail } = req.body;
    if (targetEmail === currentUser.email) return res.status(400).send("Cannot delete yourself");
    USERS = USERS.filter(u => u.email !== targetEmail);
    saveUsers(USERS);
    res.sendStatus(200);
});

app.post("/create-user", authMiddleware, async (req, res) => {
    const currentUser = USERS.find(u => u.email === req.session.user.email);
    if (!currentUser || !currentUser.isAdmin) return res.sendStatus(403);
    const { firstName, lastName, email, password, avatar, role } = req.body;
    if (!firstName || !lastName || !email || !password) return res.status(400).send("შეავსეთ ყველა ველი");
    if (password.length < 4) return res.status(400).send("პაროლი მინიმუმ 4 სიმბოლო");
    if (USERS.find(u => u.email === email)) return res.status(400).send("ეს ელ-ფოსტა უკვე გამოყენებულია");
    const passwordHash = await bcrypt.hash(password, 12);
    const makeAdmin = role === 'manager';
    const newUser = { isAdmin: makeAdmin, canEditPast: makeAdmin, canSeePhone: makeAdmin, canSeeHistory: makeAdmin, firstName, lastName, email, passwordHash, avatar: avatar || null };
    USERS.push(newUser);
    saveUsers(USERS);
    res.json({ email: newUser.email, fullName: `${firstName} ${lastName}` });
});

app.get("/staff", authMiddleware, (req, res) => {
    const showAll = req.query.all === '1';
    const filtered = showAll ? USERS.filter(u => u.email !== 'developer@gmail.com') : USERS.filter(u => !u.isAdmin);
    res.json(filtered.map(u => ({ email: u.email, firstName: u.firstName, lastName: u.lastName, fullName: `${u.firstName} ${u.lastName}`, avatar: u.avatar || null })));
});

app.get("/logout", (req, res) => { req.session.destroy(); res.redirect('/login.html'); });
app.get("/", authMiddleware, (req, res) => res.sendFile(__dirname + "/public/index.html"));
app.get("/index.html", authMiddleware, (_req, res) => res.redirect('/'));
app.use(express.static("public"));

const DB_FILE = "data/appointments.json", CLIENT_FILE = "data/clients.json", HISTORY_FILE = "data/history.json", SCHEDULE_FILE = "data/schedule.json";
function readJSON(file, defaultVal) {
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(defaultVal));
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch(e) { return defaultVal; }
}

app.get("/clients", authMiddleware, (req, res) => res.json(readJSON(CLIENT_FILE, [])));
app.post("/clients", authMiddleware, (req, res) => {
    let clients = readJSON(CLIENT_FILE, []);
    if (!Array.isArray(clients)) clients = [];
    clients.push(req.body);
    fs.writeFileSync(CLIENT_FILE, JSON.stringify(clients, null, 2)); res.json(clients);
});

app.get("/schedule-config", authMiddleware, (req, res) => res.json(readJSON(SCHEDULE_FILE, {})));
app.post("/schedule-config", authMiddleware, (req, res) => {
    const currentUser = USERS.find(u => u.email === req.session.user.email);
    if (!currentUser || !currentUser.isAdmin) return res.sendStatus(403);
    fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(req.body, null, 2));
    res.sendStatus(200);
});

app.post("/db", authMiddleware, (req, res) => {
    fs.writeFileSync(DB_FILE, JSON.stringify(req.body, null, 2));
    broadcast({ type: "update", db: req.body }); res.sendStatus(200);
});

app.post("/history", authMiddleware, (req, res) => {
    let history = readJSON(HISTORY_FILE, []);
    if (!Array.isArray(history)) history = [];
    history.push(req.body);
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 2));
    res.sendStatus(200);
});

app.get("/history/:clientName", authMiddleware, (req, res) => {
    const user = USERS.find(u => u.email === req.session.user.email);
    if (!user || (!user.isAdmin && !user.canSeeHistory)) return res.sendStatus(403);
    let history = readJSON(HISTORY_FILE, []);
    if (!Array.isArray(history)) history = [];
    const clientHistory = history.filter(h => h.client === decodeURIComponent(req.params.clientName));
    res.json(clientHistory);
});

app.post("/send-sms", authMiddleware, (req, res) => {
    const { phone, content } = req.body;
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.length === 9) cleanPhone = "995" + cleanPhone;
    const encodedContent = encodeURIComponent(content);
    const url = `https://smsoffice.ge/api/v2/send/?key=${SMS_API_KEY}&destination=${cleanPhone}&sender=Salon%20N4&content=${encodedContent}`;
    https.get(url, () => res.sendStatus(200)).on("error", () => res.sendStatus(500));
});

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
let locks = {};
function broadcast(msg) { wss.clients.forEach(c => c.readyState === WebSocket.OPEN && c.send(JSON.stringify(msg))); }

wss.on("connection", (ws, req) => {
    const fakeRes = { getHeader: () => null, setHeader: () => {}, on: () => {}, end: () => {} };
    sessionMiddleware(req, fakeRes, () => {
        if (!req.session?.user) { ws.close(1008, "Unauthorized"); return; }

        ws.isAlive = true;
        ws.on("pong", () => { ws.isAlive = true; });

        ws.on("message", m => {
            try {
                const d = JSON.parse(m);
                if (d.type === "lock") { locks[d.key] = true; broadcast({ type: "lock", key: d.key }); }
                if (d.type === "unlock") { delete locks[d.key]; broadcast({ type: "unlock", key: d.key }); }
                if (d.type === "ping") { ws.send(JSON.stringify({ type: "pong" })); }
            } catch(e) { /* ignore malformed */ }
        });
        ws.send(JSON.stringify({ type: "init", db: readJSON(DB_FILE, {}), locks }));
    });
});

// Server-side heartbeat — detect dead connections and clean up locks
const heartbeatInterval = setInterval(() => {
    wss.clients.forEach(ws => {
        if (ws.isAlive === false) return ws.terminate();
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

wss.on("close", () => clearInterval(heartbeatInterval));

server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
