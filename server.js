const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'kay-messenger-secret-2024';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Uploads folder ──
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname)),
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// ── In-memory DB (replace with real DB in production) ──
const db = {
  users: {},        // id -> user
  usersByName: {},  // username -> id
  messages: {},     // conversationId -> [messages]
  groups: {},       // groupId -> group
  notifications: {},// userId -> [notifications]
};

// ── Helpers ──
function saveDB() {
  try {
    fs.writeFileSync(path.join(__dirname, 'db.json'), JSON.stringify(db, null, 2));
  } catch {}
}

function loadDB() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'db.json'), 'utf8');
    const loaded = JSON.parse(raw);
    Object.assign(db, loaded);
  } catch {}
}
loadDB();

function convId(a, b) {
  return [a, b].sort().join('__');
}

function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ── Delete account route ──
app.delete('/api/me', authMiddleware, (req, res) => {
  const uid = req.user.id;
  const user = db.users[uid];
  if (!user) return res.status(404).json({ error: 'Not found' });
  Object.values(db.groups).forEach(g => { g.members = g.members.filter(id => id !== uid); });
  Object.keys(db.messages).forEach(cid => { if (cid.includes(uid)) delete db.messages[cid]; });
  delete db.usersByName[user.username];
  delete db.users[uid];
  saveDB();
  io.emit('user-deleted', uid);
  res.json({ success: true });
});

// ── Auth Routes ──
app.post('/api/register', async (req, res) => {
  const { username, password, displayName } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (db.usersByName[username.toLowerCase()]) return res.status(400).json({ error: 'Username taken' });

  const id = uuidv4();
  const hash = await bcrypt.hash(password, 10);
  const user = {
    id, username: username.toLowerCase(), displayName: displayName || username,
    password: hash, avatar: null, status: 'Hey there! I am using Kay-Messenger',
    createdAt: Date.now(), online: false, lastSeen: null,
  };
  db.users[id] = user;
  db.usersByName[username.toLowerCase()] = id;
  saveDB();

  const token = jwt.sign({ id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  const { password: _, ...safeUser } = user;
  res.json({ token, user: safeUser });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const uid = db.usersByName[username?.toLowerCase()];
  if (!uid) return res.status(400).json({ error: 'User not found' });
  const user = db.users[uid];
  const match = await bcrypt.compare(password, user.password);
  if (!match) return res.status(400).json({ error: 'Wrong password' });

  const token = jwt.sign({ id: uid, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  const { password: _, ...safeUser } = user;
  res.json({ token, user: safeUser });
});

// ── User Routes ──
app.get('/api/me', authMiddleware, (req, res) => {
  const user = db.users[req.user.id];
  if (!user) return res.status(404).json({ error: 'Not found' });
  const { password, ...safe } = user;
  res.json(safe);
});

app.patch('/api/me', authMiddleware, (req, res) => {
  const user = db.users[req.user.id];
  if (!user) return res.status(404).json({ error: 'Not found' });
  const { displayName, status } = req.body;
  if (displayName) user.displayName = displayName;
  if (status !== undefined) user.status = status;
  saveDB();
  const { password, ...safe } = user;
  res.json(safe);
});

app.post('/api/me/avatar', authMiddleware, upload.single('avatar'), (req, res) => {
  const user = db.users[req.user.id];
  if (!user || !req.file) return res.status(400).json({ error: 'Failed' });
  user.avatar = '/uploads/' + req.file.filename;
  saveDB();
  res.json({ avatar: user.avatar });
});

app.get('/api/users/search', authMiddleware, (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  if (!q) return res.json([]);
  const results = Object.values(db.users)
    .filter(u => u.id !== req.user.id && (u.username.includes(q) || u.displayName.toLowerCase().includes(q)))
    .slice(0, 10)
    .map(({ password, ...u }) => u);
  res.json(results);
});

app.get('/api/users/:id', authMiddleware, (req, res) => {
  const user = db.users[req.params.id];
  if (!user) return res.status(404).json({ error: 'Not found' });
  const { password, ...safe } = user;
  res.json(safe);
});

// ── DM Routes ──
app.get('/api/conversations', authMiddleware, (req, res) => {
  const myId = req.user.id;
  const convs = [];
  Object.keys(db.messages).forEach(cid => {
    if (cid.includes(myId) && !cid.startsWith('group_')) {
      const otherId = cid.split('__').find(id => id !== myId);
      const other = db.users[otherId];
      if (!other) return;
      const msgs = db.messages[cid] || [];
      const last = msgs[msgs.length - 1] || null;
      const unread = msgs.filter(m => !m.readBy?.includes(myId) && m.senderId !== myId).length;
      const { password, ...safeOther } = other;
      convs.push({ id: cid, user: safeOther, lastMessage: last, unread });
    }
  });
  convs.sort((a, b) => (b.lastMessage?.timestamp || 0) - (a.lastMessage?.timestamp || 0));
  res.json(convs);
});

app.get('/api/messages/:userId', authMiddleware, (req, res) => {
  const cid = convId(req.user.id, req.params.userId);
  const msgs = db.messages[cid] || [];
  // mark as read
  msgs.forEach(m => { if (!m.readBy) m.readBy = []; if (!m.readBy.includes(req.user.id)) m.readBy.push(req.user.id); });
  saveDB();
  res.json(msgs);
});

app.post('/api/messages/:userId', authMiddleware, (req, res) => {
  const { text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Empty message' });
  const cid = convId(req.user.id, req.params.userId);
  if (!db.messages[cid]) db.messages[cid] = [];
  const msg = {
    id: uuidv4(), senderId: req.user.id, text: text.trim(),
    timestamp: Date.now(), readBy: [req.user.id],
  };
  db.messages[cid].push(msg);
  saveDB();
  res.json(msg);
});

// ── Group Routes ──
app.post('/api/groups', authMiddleware, (req, res) => {
  const { name, memberIds } = req.body;
  if (!name) return res.status(400).json({ error: 'Group name required' });
  const gid = 'group_' + uuidv4();
  const members = [...new Set([req.user.id, ...(memberIds || [])])];
  const group = { id: gid, name, createdBy: req.user.id, members, avatar: null, createdAt: Date.now() };
  db.groups[gid] = group;
  db.messages[gid] = [];
  saveDB();
  res.json(group);
});

app.get('/api/groups', authMiddleware, (req, res) => {
  const myId = req.user.id;
  const groups = Object.values(db.groups)
    .filter(g => g.members.includes(myId))
    .map(g => {
      const msgs = db.messages[g.id] || [];
      const last = msgs[msgs.length - 1] || null;
      const unread = msgs.filter(m => !m.readBy?.includes(myId) && m.senderId !== myId).length;
      return { ...g, lastMessage: last, unread };
    });
  groups.sort((a, b) => (b.lastMessage?.timestamp || 0) - (a.lastMessage?.timestamp || 0));
  res.json(groups);
});

app.get('/api/groups/:gid/messages', authMiddleware, (req, res) => {
  const group = db.groups[req.params.gid];
  if (!group || !group.members.includes(req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const msgs = db.messages[req.params.gid] || [];
  msgs.forEach(m => { if (!m.readBy) m.readBy = []; if (!m.readBy.includes(req.user.id)) m.readBy.push(req.user.id); });
  saveDB();
  res.json(msgs);
});

app.post('/api/groups/:gid/messages', authMiddleware, (req, res) => {
  const group = db.groups[req.params.gid];
  if (!group || !group.members.includes(req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const { text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Empty' });
  const msg = { id: uuidv4(), senderId: req.user.id, text: text.trim(), timestamp: Date.now(), readBy: [req.user.id] };
  db.messages[group.id].push(msg);
  saveDB();
  res.json(msg);
});

// ── Socket.io ──
const onlineUsers = {}; // userId -> socketId

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('No token'));
  try {
    socket.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  const userId = socket.user.id;
  onlineUsers[userId] = socket.id;
  db.users[userId].online = true;
  db.users[userId].lastSeen = null;
  saveDB();
  io.emit('user-online', userId);

  // Join group rooms
  Object.values(db.groups).forEach(g => {
    if (g.members.includes(userId)) socket.join(g.id);
  });

  // DM message
  socket.on('dm', ({ toId, text }) => {
    if (!text?.trim() || !db.users[toId]) return;
    const cid = convId(userId, toId);
    if (!db.messages[cid]) db.messages[cid] = [];
    const msg = { id: uuidv4(), senderId: userId, text: text.trim(), timestamp: Date.now(), readBy: [userId] };
    db.messages[cid].push(msg);
    saveDB();
    // send to recipient if online
    const recipientSocket = onlineUsers[toId];
    if (recipientSocket) io.to(recipientSocket).emit('dm', { from: userId, msg, cid });
    socket.emit('dm-sent', { toId, msg, cid });
  });

  // Group message
  socket.on('group-msg', ({ gid, text }) => {
    const group = db.groups[gid];
    if (!group || !group.members.includes(userId) || !text?.trim()) return;
    const msg = { id: uuidv4(), senderId: userId, text: text.trim(), timestamp: Date.now(), readBy: [userId] };
    db.messages[gid].push(msg);
    saveDB();
    io.to(gid).emit('group-msg', { gid, msg });
  });

  // Read receipt
  socket.on('read', ({ cid }) => {
    const msgs = db.messages[cid];
    if (!msgs) return;
    msgs.forEach(m => { if (!m.readBy) m.readBy = []; if (!m.readBy.includes(userId)) m.readBy.push(userId); });
    saveDB();
    // notify sender
    const otherUserId = cid.startsWith('group_') ? null : cid.split('__').find(id => id !== userId);
    if (otherUserId && onlineUsers[otherUserId]) {
      io.to(onlineUsers[otherUserId]).emit('read', { cid, by: userId });
    }
  });

  // Typing
  socket.on('typing', ({ toId, gid }) => {
    if (toId && onlineUsers[toId]) io.to(onlineUsers[toId]).emit('typing', { fromId: userId });
    if (gid) socket.to(gid).emit('typing', { fromId: userId, gid });
  });

  socket.on('stop-typing', ({ toId, gid }) => {
    if (toId && onlineUsers[toId]) io.to(onlineUsers[toId]).emit('stop-typing', { fromId: userId });
    if (gid) socket.to(gid).emit('stop-typing', { fromId: userId, gid });
  });

  socket.on('disconnect', () => {
    delete onlineUsers[userId];
    if (db.users[userId]) {
      db.users[userId].online = false;
      db.users[userId].lastSeen = Date.now();
      saveDB();
    }
    io.emit('user-offline', { userId, lastSeen: db.users[userId]?.lastSeen });
  });
});

server.listen(PORT, () => console.log(`Kay-Messenger running on http://localhost:${PORT}`));
