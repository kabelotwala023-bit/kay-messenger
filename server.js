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
const MONGODB_URI = process.env.MONGODB_URI || null;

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
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// ══════════════════════════════════════════
// ── Database Layer (JSON fallback / MongoDB)
// ══════════════════════════════════════════

// ── In-memory + JSON fallback DB ──
const db = {
  users: {},
  usersByName: {},
  messages: {},
  groups: {},
  notifications: {},
};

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

// MongoDB collections (set when connected)
let mongoDb = null;
let usersCol = null;
let messagesCol = null;
let groupsCol = null;
let usingMongo = false;

async function initMongo() {
  if (!MONGODB_URI) return false;
  try {
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(MONGODB_URI);
    await client.connect();
    mongoDb = client.db();
    usersCol = mongoDb.collection('users');
    messagesCol = mongoDb.collection('messages');
    groupsCol = mongoDb.collection('groups');
    // indexes
    await usersCol.createIndex({ username: 1 }, { unique: true });
    await messagesCol.createIndex({ conversationId: 1 });
    await groupsCol.createIndex({ id: 1 }, { unique: true });
    usingMongo = true;
    console.log('MongoDB connected');
    return true;
  } catch (e) {
    console.error('MongoDB connection failed, falling back to JSON file db:', e.message);
    return false;
  }
}

// ── Unified DB API ──
// Each function abstracts over JSON or Mongo.
// For simplicity, when using Mongo, messages are stored as { conversationId, ...msgFields }

async function dbGetUser(id) {
  if (usingMongo) {
    const u = await usersCol.findOne({ id });
    return u || null;
  }
  return db.users[id] || null;
}

async function dbGetUserByName(username) {
  if (usingMongo) {
    return await usersCol.findOne({ username: username.toLowerCase() });
  }
  const id = db.usersByName[username.toLowerCase()];
  return id ? db.users[id] : null;
}

async function dbSaveUser(user) {
  if (usingMongo) {
    await usersCol.replaceOne({ id: user.id }, user, { upsert: true });
  } else {
    db.users[user.id] = user;
    db.usersByName[user.username] = user.id;
    saveDB();
  }
}

async function dbDeleteUser(id) {
  if (usingMongo) {
    const u = await usersCol.findOne({ id });
    if (u) await usersCol.deleteOne({ id });
  } else {
    const u = db.users[id];
    if (u) {
      delete db.usersByName[u.username];
      delete db.users[id];
      saveDB();
    }
  }
}

async function dbSearchUsers(q, excludeId) {
  if (usingMongo) {
    return await usersCol.find({
      id: { $ne: excludeId },
      $or: [
        { username: { $regex: q, $options: 'i' } },
        { displayName: { $regex: q, $options: 'i' } },
      ]
    }).limit(10).toArray();
  }
  return Object.values(db.users)
    .filter(u => u.id !== excludeId && (u.username.includes(q) || u.displayName.toLowerCase().includes(q)))
    .slice(0, 10);
}

async function dbGetMessages(cid) {
  if (usingMongo) {
    return await messagesCol.find({ conversationId: cid }).sort({ timestamp: 1 }).toArray();
  }
  return db.messages[cid] || [];
}

async function dbSaveMessage(cid, msg) {
  if (usingMongo) {
    await messagesCol.insertOne({ conversationId: cid, ...msg });
  } else {
    if (!db.messages[cid]) db.messages[cid] = [];
    db.messages[cid].push(msg);
    saveDB();
  }
}

async function dbUpdateMessage(cid, msgId, update) {
  if (usingMongo) {
    await messagesCol.updateOne({ conversationId: cid, id: msgId }, { $set: update });
  } else {
    const msgs = db.messages[cid] || [];
    const m = msgs.find(x => x.id === msgId);
    if (m) Object.assign(m, update);
    saveDB();
  }
}

async function dbDeleteMessage(cid, msgId) {
  if (usingMongo) {
    await messagesCol.updateOne(
      { conversationId: cid, id: msgId },
      { $set: { deleted: true, text: '', imageUrl: null } }
    );
  } else {
    const msgs = db.messages[cid] || [];
    const m = msgs.find(x => x.id === msgId);
    if (m) { m.deleted = true; m.text = ''; m.imageUrl = null; }
    saveDB();
  }
}

async function dbMarkRead(cid, userId) {
  if (usingMongo) {
    await messagesCol.updateMany(
      { conversationId: cid, readBy: { $ne: userId } },
      { $push: { readBy: userId } }
    );
  } else {
    const msgs = db.messages[cid] || [];
    msgs.forEach(m => {
      if (!m.readBy) m.readBy = [];
      if (!m.readBy.includes(userId)) m.readBy.push(userId);
    });
    saveDB();
  }
}

async function dbGetGroup(gid) {
  if (usingMongo) return await groupsCol.findOne({ id: gid });
  return db.groups[gid] || null;
}

async function dbGetGroupsForUser(userId) {
  if (usingMongo) return await groupsCol.find({ members: userId }).toArray();
  return Object.values(db.groups).filter(g => g.members.includes(userId));
}

async function dbSaveGroup(group) {
  if (usingMongo) {
    await groupsCol.replaceOne({ id: group.id }, group, { upsert: true });
  } else {
    db.groups[group.id] = group;
    saveDB();
  }
}

async function dbGetConversations(myId) {
  if (usingMongo) {
    // find all message docs that belong to DM conversations involving myId
    const cidDocs = await messagesCol.aggregate([
      { $match: { conversationId: { $regex: myId }, $expr: { $not: { $regexMatch: { input: '$conversationId', regex: '^group_' } } } } },
      { $group: { _id: '$conversationId', lastMsg: { $last: '$$ROOT' }, count: { $sum: 1 } } }
    ]).toArray();
    return cidDocs;
  }
  const convs = [];
  Object.keys(db.messages).forEach(cid => {
    if (cid.includes(myId) && !cid.startsWith('group_')) convs.push(cid);
  });
  return convs;
}

// ── Helpers ──
function convId(a, b) { return [a, b].sort().join('__'); }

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

function safeUser(user) {
  if (!user) return null;
  const { password, ...safe } = user;
  return safe;
}

// ══════════════════════════════════════════
// ── Auth Routes
// ══════════════════════════════════════════

app.post('/api/register', async (req, res) => {
  const { username, password, displayName } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  const existing = await dbGetUserByName(username);
  if (existing) return res.status(400).json({ error: 'Username taken' });

  const id = uuidv4();
  const hash = await bcrypt.hash(password, 10);
  const user = {
    id, username: username.toLowerCase(), displayName: displayName || username,
    password: hash, avatar: null,
    status: 'Hey there! I am using Kay-Messenger',
    presenceStatus: 'Available',
    customStatusText: '',
    blockedUsers: [],
    createdAt: Date.now(), online: false, lastSeen: null,
  };
  await dbSaveUser(user);

  const token = jwt.sign({ id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: safeUser(user) });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const user = await dbGetUserByName(username);
  if (!user) return res.status(400).json({ error: 'User not found' });
  const match = await bcrypt.compare(password, user.password);
  if (!match) return res.status(400).json({ error: 'Wrong password' });

  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: safeUser(user) });
});

// ══════════════════════════════════════════
// ── User Routes
// ══════════════════════════════════════════

app.get('/api/me', authMiddleware, async (req, res) => {
  const user = await dbGetUser(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json(safeUser(user));
});

app.patch('/api/me', authMiddleware, async (req, res) => {
  const user = await dbGetUser(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const { displayName, status, presenceStatus, customStatusText } = req.body;
  if (displayName !== undefined) user.displayName = displayName;
  if (status !== undefined) user.status = status;
  if (presenceStatus !== undefined) user.presenceStatus = presenceStatus;
  if (customStatusText !== undefined) user.customStatusText = customStatusText;
  await dbSaveUser(user);
  res.json(safeUser(user));
});

// ── Password change ──
app.post('/api/me/password', authMiddleware, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Missing fields' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  const user = await dbGetUser(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const match = await bcrypt.compare(currentPassword, user.password);
  if (!match) return res.status(400).json({ error: 'Current password is incorrect' });
  user.password = await bcrypt.hash(newPassword, 10);
  await dbSaveUser(user);
  res.json({ success: true });
});

app.post('/api/me/avatar', authMiddleware, upload.single('avatar'), async (req, res) => {
  const user = await dbGetUser(req.user.id);
  if (!user || !req.file) return res.status(400).json({ error: 'Failed' });
  user.avatar = '/uploads/' + req.file.filename;
  await dbSaveUser(user);
  res.json({ avatar: user.avatar });
});

// ── Block / Unblock ──
app.get('/api/me/blocked', authMiddleware, async (req, res) => {
  const user = await dbGetUser(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const blocked = user.blockedUsers || [];
  const users = await Promise.all(blocked.map(uid => dbGetUser(uid)));
  res.json(users.filter(Boolean).map(safeUser));
});

app.post('/api/me/block/:uid', authMiddleware, async (req, res) => {
  const user = await dbGetUser(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const target = await dbGetUser(req.params.uid);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (!user.blockedUsers) user.blockedUsers = [];
  if (!user.blockedUsers.includes(req.params.uid)) {
    user.blockedUsers.push(req.params.uid);
    await dbSaveUser(user);
  }
  res.json({ success: true });
});

app.delete('/api/me/block/:uid', authMiddleware, async (req, res) => {
  const user = await dbGetUser(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  user.blockedUsers = (user.blockedUsers || []).filter(id => id !== req.params.uid);
  await dbSaveUser(user);
  res.json({ success: true });
});

// ── Delete account ──
app.delete('/api/me', authMiddleware, async (req, res) => {
  const uid = req.user.id;
  const user = await dbGetUser(uid);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const groups = await dbGetGroupsForUser(uid);
  for (const g of groups) {
    g.members = g.members.filter(id => id !== uid);
    await dbSaveGroup(g);
  }
  await dbDeleteUser(uid);
  io.emit('user-deleted', uid);
  res.json({ success: true });
});

app.get('/api/users/search', authMiddleware, async (req, res) => {
  const q = (req.query.q || '').toLowerCase();
  if (!q) return res.json([]);
  const results = await dbSearchUsers(q, req.user.id);
  res.json(results.slice(0, 10).map(safeUser));
});

app.get('/api/users/:id', authMiddleware, async (req, res) => {
  const user = await dbGetUser(req.params.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json(safeUser(user));
});

// ── Image upload ──
app.post('/api/upload-image', authMiddleware, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  const imageUrl = '/uploads/' + req.file.filename;
  res.json({ imageUrl });
});

// ══════════════════════════════════════════
// ── DM Routes
// ══════════════════════════════════════════

app.get('/api/conversations', authMiddleware, async (req, res) => {
  const myId = req.user.id;
  const convs = [];
  if (usingMongo) {
    const cidDocs = await dbGetConversations(myId);
    for (const doc of cidDocs) {
      const cid = doc._id;
      const otherId = cid.split('__').find(id => id !== myId);
      const other = await dbGetUser(otherId);
      if (!other) continue;
      const msgs = await dbGetMessages(cid);
      const last = msgs[msgs.length - 1] || null;
      const unread = msgs.filter(m => !m.readBy?.includes(myId) && m.senderId !== myId).length;
      convs.push({ id: cid, user: safeUser(other), lastMessage: last, unread });
    }
  } else {
    for (const cid of Object.keys(db.messages)) {
      if (!cid.includes(myId) || cid.startsWith('group_')) continue;
      const otherId = cid.split('__').find(id => id !== myId);
      const other = await dbGetUser(otherId);
      if (!other) continue;
      const msgs = await dbGetMessages(cid);
      const last = msgs[msgs.length - 1] || null;
      const unread = msgs.filter(m => !m.readBy?.includes(myId) && m.senderId !== myId).length;
      convs.push({ id: cid, user: safeUser(other), lastMessage: last, unread });
    }
  }
  convs.sort((a, b) => (b.lastMessage?.timestamp || 0) - (a.lastMessage?.timestamp || 0));
  res.json(convs);
});

app.get('/api/messages/:userId', authMiddleware, async (req, res) => {
  const cid = convId(req.user.id, req.params.userId);
  const msgs = await dbGetMessages(cid);
  await dbMarkRead(cid, req.user.id);
  res.json(msgs);
});

app.post('/api/messages/:userId', authMiddleware, async (req, res) => {
  const { text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Empty message' });
  const cid = convId(req.user.id, req.params.userId);
  const msg = {
    id: uuidv4(), senderId: req.user.id, text: text.trim(),
    timestamp: Date.now(), readBy: [req.user.id],
  };
  await dbSaveMessage(cid, msg);
  res.json(msg);
});

// ── Message delete ──
app.delete('/api/messages/:msgId', authMiddleware, async (req, res) => {
  const { cid } = req.query;
  if (!cid) return res.status(400).json({ error: 'cid required' });
  const msgs = await dbGetMessages(cid);
  const msg = msgs.find(m => m.id === req.params.msgId);
  if (!msg) return res.status(404).json({ error: 'Not found' });
  if (msg.senderId !== req.user.id) return res.status(403).json({ error: 'Not your message' });
  await dbDeleteMessage(cid, req.params.msgId);
  io.emit('msg-deleted', { msgId: req.params.msgId, cid });
  res.json({ success: true });
});

// ── Message reaction ──
app.post('/api/messages/:msgId/react', authMiddleware, async (req, res) => {
  const { cid, emoji } = req.body;
  if (!cid || !emoji) return res.status(400).json({ error: 'cid and emoji required' });
  const msgs = await dbGetMessages(cid);
  const msg = msgs.find(m => m.id === req.params.msgId);
  if (!msg) return res.status(404).json({ error: 'Not found' });
  if (!msg.reactions) msg.reactions = {};
  if (!msg.reactions[emoji]) msg.reactions[emoji] = [];
  const uid = req.user.id;
  const idx = msg.reactions[emoji].indexOf(uid);
  if (idx >= 0) {
    msg.reactions[emoji].splice(idx, 1);
    if (msg.reactions[emoji].length === 0) delete msg.reactions[emoji];
  } else {
    msg.reactions[emoji].push(uid);
  }
  await dbUpdateMessage(cid, msg.id, { reactions: msg.reactions });
  io.emit('msg-reaction', { msgId: msg.id, cid, reactions: msg.reactions });
  res.json({ reactions: msg.reactions });
});

// ══════════════════════════════════════════
// ── Group Routes
// ══════════════════════════════════════════

app.post('/api/groups', authMiddleware, async (req, res) => {
  const { name, memberIds } = req.body;
  if (!name) return res.status(400).json({ error: 'Group name required' });
  const gid = 'group_' + uuidv4();
  const members = [...new Set([req.user.id, ...(memberIds || [])])];
  const group = { id: gid, name, createdBy: req.user.id, members, avatar: null, createdAt: Date.now() };
  await dbSaveGroup(group);
  res.json(group);
});

app.get('/api/groups', authMiddleware, async (req, res) => {
  const myId = req.user.id;
  const groups = await dbGetGroupsForUser(myId);
  const result = [];
  for (const g of groups) {
    const msgs = await dbGetMessages(g.id);
    const last = msgs[msgs.length - 1] || null;
    const unread = msgs.filter(m => !m.readBy?.includes(myId) && m.senderId !== myId).length;
    result.push({ ...g, lastMessage: last, unread });
  }
  result.sort((a, b) => (b.lastMessage?.timestamp || 0) - (a.lastMessage?.timestamp || 0));
  res.json(result);
});

app.get('/api/groups/:gid/messages', authMiddleware, async (req, res) => {
  const group = await dbGetGroup(req.params.gid);
  if (!group || !group.members.includes(req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const msgs = await dbGetMessages(req.params.gid);
  await dbMarkRead(req.params.gid, req.user.id);
  res.json(msgs);
});

app.post('/api/groups/:gid/messages', authMiddleware, async (req, res) => {
  const group = await dbGetGroup(req.params.gid);
  if (!group || !group.members.includes(req.user.id)) return res.status(403).json({ error: 'Forbidden' });
  const { text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Empty' });
  const msg = { id: uuidv4(), senderId: req.user.id, text: text.trim(), timestamp: Date.now(), readBy: [req.user.id] };
  await dbSaveMessage(group.id, msg);
  res.json(msg);
});

// ══════════════════════════════════════════
// ── Socket.io
// ══════════════════════════════════════════

const onlineUsers = {};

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

io.on('connection', async (socket) => {
  const userId = socket.user.id;
  onlineUsers[userId] = socket.id;

  const userObj = await dbGetUser(userId);
  if (userObj) {
    userObj.online = true;
    userObj.lastSeen = null;
    await dbSaveUser(userObj);
  }
  io.emit('user-online', userId);

  // Join group rooms
  const groups = await dbGetGroupsForUser(userId);
  groups.forEach(g => socket.join(g.id));

  // DM message
  socket.on('dm', async ({ toId, text, type, imageUrl, replyTo }) => {
    if (!db.users && !usingMongo) return;
    const recipient = await dbGetUser(toId);
    if (!recipient) return;
    // Block check
    if ((recipient.blockedUsers || []).includes(userId)) return;
    const cid = convId(userId, toId);
    const msg = {
      id: uuidv4(), senderId: userId,
      text: (text || '').trim(),
      type: type || 'text',
      imageUrl: imageUrl || null,
      replyTo: replyTo || null,
      timestamp: Date.now(), readBy: [userId],
    };
    await dbSaveMessage(cid, msg);
    const recipientSocket = onlineUsers[toId];
    if (recipientSocket) io.to(recipientSocket).emit('dm', { from: userId, msg, cid });
    socket.emit('dm-sent', { toId, msg, cid });
  });

  // Group message
  socket.on('group-msg', async ({ gid, text, type, imageUrl, replyTo }) => {
    const group = await dbGetGroup(gid);
    if (!group || !group.members.includes(userId)) return;
    if (!(text?.trim()) && type !== 'image') return;
    const msg = {
      id: uuidv4(), senderId: userId,
      text: (text || '').trim(),
      type: type || 'text',
      imageUrl: imageUrl || null,
      replyTo: replyTo || null,
      timestamp: Date.now(), readBy: [userId],
    };
    await dbSaveMessage(gid, msg);
    io.to(gid).emit('group-msg', { gid, msg });
  });

  // Read receipt
  socket.on('read', async ({ cid }) => {
    await dbMarkRead(cid, userId);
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

  socket.on('disconnect', async () => {
    delete onlineUsers[userId];
    const u = await dbGetUser(userId);
    if (u) {
      u.online = false;
      u.lastSeen = Date.now();
      await dbSaveUser(u);
      io.emit('user-offline', { userId, lastSeen: u.lastSeen });
    }
  });
});

// ── Start ──
async function start() {
  await initMongo();
  if (!usingMongo) loadDB();
  server.listen(PORT, () => console.log(`Kay-Messenger running on http://localhost:${PORT}`));
}
start();
