// ══ Kay-Messenger Frontend ══

const EMOJIS = ['😀','😂','😍','🥰','😎','🤩','😭','😡','🤔','😴','👍','👎','❤️','🔥','✨','🎉','😊','🙏','💪','🤣','😅','😇','🤗','😏','🥳','😬','🤯','😤','🤭','😈','👀','💀','🫡','🫠','🤌','💯','🚀','🌈','🎵','🏆','😆','🫶','💙','💜','🖤','🤍','💛','💚','❤️‍🔥','🫂'];

// ── State ──
let token = localStorage.getItem('km_token');
let me = null;
let socket = null;
let currentChat = null;
let onlineUsers = new Set();
let selectedGroupMembers = {};
let unread = {};
let bannerDismissed = false;
let lastRenderedSender = null;
let lastRenderedDate = null;
let typingEmitted = false;
let typingTimer2 = null;

// ── API ──
async function api(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (token) opts.headers['Authorization'] = 'Bearer ' + token;
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(path, opts);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Error');
  return data;
}

// ── Elements ──
const authScreen    = document.getElementById('auth-screen');
const appEl         = document.getElementById('app');
const loginForm     = document.getElementById('login-form');
const registerForm  = document.getElementById('register-form');
const loginErr      = document.getElementById('login-error');
const regErr        = document.getElementById('reg-error');
const sidebar       = document.getElementById('sidebar');
const chatWindow    = document.getElementById('chat-window');
const emptyState    = document.getElementById('empty-state');
const activeChat    = document.getElementById('active-chat');
const chatList      = document.getElementById('chat-list');
const groupList     = document.getElementById('group-list');
const searchInput   = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');
const messagesEl    = document.getElementById('messages');
const msgInput      = document.getElementById('msg-input');
const sendBtn       = document.getElementById('send-btn');
const typingIndicator = document.getElementById('typing-indicator');
const typingText    = document.getElementById('typing-text');
const chatName      = document.getElementById('chat-name');
const chatStatus    = document.getElementById('chat-status');
const chatAv        = document.getElementById('chat-av');
const backBtn       = document.getElementById('back-btn');
const overlay       = document.getElementById('overlay');
const profileDrawer = document.getElementById('profile-drawer');
const groupDrawer   = document.getElementById('group-drawer');
const infoDrawer    = document.getElementById('info-drawer');
const emojiPicker   = document.getElementById('emoji-picker');
const unreadBanner      = document.getElementById('unread-banner');
const unreadBannerText  = document.getElementById('unread-banner-text');
const unreadBannerClose = document.getElementById('unread-banner-close');
const unreadBannerView  = document.getElementById('unread-banner-view');

// ── Helpers ──
function esc(str) {
  return String(str||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function formatDate(ts) {
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  const yesterday = new Date(today); yesterday.setDate(today.getDate()-1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}
function avatarEl(name, url) {
  if (url) return `<img src="${url}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>`;
  return esc((name||'?')[0].toUpperCase());
}
function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return Math.floor(diff/60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff/3600000) + 'h ago';
  return new Date(ts).toLocaleDateString();
}
function convId(a, b) { return [a,b].sort().join('__'); }

// ── Navigation (simple, no width checks) ──
function goToChat() {
  sidebar.setAttribute('data-view', 'hidden');
  chatWindow.setAttribute('data-view', 'active');
  document.body.classList.add('in-chat');
}
function goToList() {
  sidebar.setAttribute('data-view', 'active');
  chatWindow.setAttribute('data-view', 'hidden');
  document.body.classList.remove('in-chat');
  currentChat = null;
  emptyState.classList.remove('hidden');
  activeChat.classList.add('hidden');
}

// ── Password toggle ──
document.querySelectorAll('.pw-toggle').forEach(btn => {
  btn.addEventListener('click', () => {
    const inp = document.getElementById(btn.dataset.target);
    inp.type = inp.type === 'password' ? 'text' : 'password';
    btn.textContent = inp.type === 'password' ? '👁' : '🙈';
  });
});

// ── Auth switch ──
document.getElementById('go-register').addEventListener('click', e => {
  e.preventDefault();
  loginForm.classList.add('hidden');
  registerForm.classList.remove('hidden');
});
document.getElementById('go-login').addEventListener('click', e => {
  e.preventDefault();
  registerForm.classList.add('hidden');
  loginForm.classList.remove('hidden');
});

// ── Login ──
document.getElementById('login-btn').addEventListener('click', async () => {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  if (!username || !password) return showErr(loginErr, 'Fill in all fields');
  try {
    const data = await api('POST', '/api/login', { username, password });
    token = data.token;
    localStorage.setItem('km_token', token);
    me = data.user;
    enterApp();
  } catch(e) { showErr(loginErr, e.message); }
});

// ── Register ──
document.getElementById('register-btn').addEventListener('click', async () => {
  const displayName = document.getElementById('reg-display').value.trim();
  const username = document.getElementById('reg-username').value.trim();
  const password = document.getElementById('reg-password').value;
  if (!username || !password) return showErr(regErr, 'Fill in all fields');
  try {
    const data = await api('POST', '/api/register', { username, password, displayName });
    token = data.token;
    localStorage.setItem('km_token', token);
    me = data.user;
    enterApp();
  } catch(e) { showErr(regErr, e.message); }
});

function showErr(el, msg) {
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 4000);
}

// ── Enter App ──
async function enterApp() {
  authScreen.classList.add('hidden');
  appEl.classList.remove('hidden');
  // start on list view
  sidebar.setAttribute('data-view', 'active');
  chatWindow.setAttribute('data-view', 'hidden');
  updateProfileDisplay();
  buildEmojiPicker();
  connectSocket();
  await loadConversations();
  await loadGroups();
}

// ── Auto-login ──
(async () => {
  if (token) {
    try {
      me = await api('GET', '/api/me');
      enterApp();
    } catch {
      localStorage.removeItem('km_token');
      token = null;
    }
  }
})();

// ── Socket ──
function connectSocket() {
  socket = io({ auth: { token } });

  socket.on('connect', () => console.log('connected'));

  socket.on('dm', ({ from, msg }) => {
    if (currentChat?.type === 'dm' && currentChat.id === from) {
      appendMessage(msg, false);
      socket.emit('read', { cid: convId(me.id, from) });
    } else {
      unread[from] = (unread[from] || 0) + 1;
      updateUnreadBanner();
    }
    refreshConversations();
    if (currentChat?.type !== 'dm' || currentChat.id !== from) showNotification(msg.text);
  });

  socket.on('dm-sent', ({ toId, msg }) => {
    if (currentChat?.type === 'dm' && currentChat.id === toId) appendMessage(msg, true);
    refreshConversations();
  });

  socket.on('group-msg', ({ gid, msg }) => {
    if (currentChat?.type === 'group' && currentChat.id === gid) {
      appendMessage(msg, msg.senderId === me.id);
      socket.emit('read', { cid: gid });
    } else {
      unread[gid] = (unread[gid] || 0) + 1;
      updateUnreadBanner();
    }
    refreshGroups();
    if (!(currentChat?.type === 'group' && currentChat.id === gid)) showNotification(msg.text);
  });

  socket.on('read', () => {
    document.querySelectorAll('.tick').forEach(t => t.classList.add('read'));
  });

  socket.on('user-online', (uid) => {
    onlineUsers.add(uid);
    if (currentChat?.type === 'dm' && currentChat.id === uid) {
      chatStatus.textContent = 'online';
      chatStatus.className = 'chat-status';
    }
    updateOnlineDots();
  });

  socket.on('user-offline', ({ userId, lastSeen }) => {
    onlineUsers.delete(userId);
    if (currentChat?.type === 'dm' && currentChat.id === userId) {
      chatStatus.textContent = lastSeen ? 'last seen ' + timeAgo(lastSeen) : 'offline';
      chatStatus.className = 'chat-status offline';
    }
    updateOnlineDots();
  });

  socket.on('typing', ({ fromId, gid }) => {
    if (gid && currentChat?.id === gid) showTyping();
    else if (!gid && currentChat?.type === 'dm' && currentChat.id === fromId) showTyping();
  });

  socket.on('stop-typing', ({ fromId, gid }) => {
    if (gid && currentChat?.id === gid) hideTyping();
    else if (!gid && currentChat?.type === 'dm' && currentChat.id === fromId) hideTyping();
  });
}

function showTyping() { typingIndicator.classList.remove('hidden'); }
function hideTyping() { typingIndicator.classList.add('hidden'); }

function updateOnlineDots() {
  document.querySelectorAll('.conv-item[data-uid]').forEach(el => {
    const dot = el.querySelector('.online-dot');
    if (dot) dot.style.display = onlineUsers.has(el.dataset.uid) ? '' : 'none';
  });
}

function showNotification(text) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  new Notification('Kay-Messenger', { body: text, icon: '/icon.svg' });
}

if ('Notification' in window && Notification.permission === 'default') {
  Notification.requestPermission();
}

// ── Conversations ──
async function loadConversations() {
  try { renderConvList(await api('GET', '/api/conversations')); } catch {}
}
async function refreshConversations() { await loadConversations(); }

function renderConvList(convs) {
  chatList.innerHTML = '';
  if (!convs.length) {
    chatList.innerHTML = '<div style="padding:24px;text-align:center;color:#aaa;font-size:14px">No chats yet.<br/>Search for someone to start.</div>';
    return;
  }
  convs.forEach(c => {
    const div = document.createElement('div');
    div.className = 'conv-item';
    div.dataset.uid = c.user.id;
    if (currentChat?.type === 'dm' && currentChat.id === c.user.id) div.classList.add('active');
    div.innerHTML = `
      <div class="conv-av">
        ${avatarEl(c.user.displayName, c.user.avatar)}
        <div class="online-dot" style="${onlineUsers.has(c.user.id)?'':'display:none'}"></div>
      </div>
      <div class="conv-body">
        <div class="conv-top">
          <span class="conv-name">${esc(c.user.displayName)}</span>
          <span class="conv-time">${c.lastMessage ? formatTime(c.lastMessage.timestamp) : ''}</span>
        </div>
        <div class="conv-preview">${c.lastMessage ? esc(c.lastMessage.text) : 'No messages yet'}</div>
      </div>
      ${c.unread > 0 ? `<div class="unread-badge">${c.unread}</div>` : ''}
    `;
    div.addEventListener('pointerup', () => openDM(c.user));
    chatList.appendChild(div);
  });
}

// ── Groups ──
async function loadGroups() {
  try { renderGroupList(await api('GET', '/api/groups')); } catch {}
}
async function refreshGroups() { await loadGroups(); }

function renderGroupList(groups) {
  groupList.innerHTML = '';
  if (!groups.length) {
    groupList.innerHTML = '<div style="padding:24px;text-align:center;color:#aaa;font-size:14px">No groups yet.<br/>Tap 👥 to create one.</div>';
    return;
  }
  groups.forEach(g => {
    const div = document.createElement('div');
    div.className = 'conv-item';
    div.dataset.gid = g.id;
    if (currentChat?.type === 'group' && currentChat.id === g.id) div.classList.add('active');
    div.innerHTML = `
      <div class="conv-av" style="background:#007aff;color:#fff;font-size:20px">👥</div>
      <div class="conv-body">
        <div class="conv-top">
          <span class="conv-name">${esc(g.name)}</span>
          <span class="conv-time">${g.lastMessage ? formatTime(g.lastMessage.timestamp) : ''}</span>
        </div>
        <div class="conv-preview">${g.lastMessage ? esc(g.lastMessage.text) : 'No messages yet'}</div>
      </div>
      ${g.unread > 0 ? `<div class="unread-badge">${g.unread}</div>` : ''}
    `;
    div.addEventListener('pointerup', () => openGroup(g));
    groupList.appendChild(div);
  });
}

// ── Open DM ──
async function openDM(user) {
  currentChat = { type: 'dm', id: user.id, name: user.displayName, avatar: user.avatar };
  unread[user.id] = 0;
  bannerDismissed = false;
  updateUnreadBanner();
  chatName.textContent = user.displayName;
  chatAv.innerHTML = avatarEl(user.displayName, user.avatar);
  chatAv.style.fontSize = '';
  if (onlineUsers.has(user.id)) {
    chatStatus.textContent = 'online';
    chatStatus.className = 'chat-status';
  } else {
    chatStatus.textContent = user.lastSeen ? 'last seen ' + timeAgo(user.lastSeen) : 'offline';
    chatStatus.className = 'chat-status offline';
  }
  emptyState.classList.add('hidden');
  activeChat.classList.remove('hidden');
  messagesEl.innerHTML = '';
  hideTyping();
  typingText.textContent = user.displayName + ' is typing…';
  goToChat();
  try {
    const msgs = await api('GET', `/api/messages/${user.id}`);
    renderMessages(msgs);
    socket.emit('read', { cid: convId(me.id, user.id) });
  } catch {}
  refreshConversations();
}

// ── Open Group ──
async function openGroup(group) {
  currentChat = { type: 'group', id: group.id, name: group.name };
  unread[group.id] = 0;
  bannerDismissed = false;
  updateUnreadBanner();
  chatName.textContent = group.name;
  chatAv.innerHTML = '👥';
  chatAv.style.fontSize = '20px';
  chatStatus.textContent = `${group.members?.length || ''} members`;
  chatStatus.className = 'chat-status';
  emptyState.classList.add('hidden');
  activeChat.classList.remove('hidden');
  messagesEl.innerHTML = '';
  hideTyping();
  typingText.textContent = 'Someone is typing…';
  goToChat();
  try {
    const msgs = await api('GET', `/api/groups/${group.id}/messages`);
    renderMessages(msgs);
    socket.emit('read', { cid: group.id });
  } catch {}
  refreshGroups();
}

// ── Render messages ──
function renderMessages(msgs) {
  messagesEl.innerHTML = '';
  lastRenderedSender = null;
  lastRenderedDate = null;
  msgs.forEach(m => appendMessage(m, m.senderId === me.id));
}

function appendMessage(msg, isOut) {
  const dateStr = formatDate(msg.timestamp);
  if (dateStr !== lastRenderedDate) {
    const sep = document.createElement('div');
    sep.className = 'date-sep';
    sep.textContent = dateStr;
    messagesEl.appendChild(sep);
    lastRenderedDate = dateStr;
    lastRenderedSender = null;
  }
  const isCont = lastRenderedSender === msg.senderId;
  lastRenderedSender = msg.senderId;

  const row = document.createElement('div');
  row.className = `msg-row ${isOut ? 'out' : 'in'}${isCont ? ' cont' : ''}`;

  const avEl = document.createElement('div');
  avEl.className = 'msg-av';
  if (!isOut && currentChat?.type === 'group' && !isCont) {
    avEl.textContent = msg.senderId[0].toUpperCase();
    api('GET', `/api/users/${msg.senderId}`).then(u => {
      avEl.innerHTML = avatarEl(u.displayName, u.avatar);
    }).catch(() => {});
  }

  const col = document.createElement('div');
  col.className = 'msg-col';

  if (!isOut && currentChat?.type === 'group' && !isCont) {
    const sn = document.createElement('div');
    sn.className = 'msg-sender';
    sn.textContent = msg.senderId;
    col.appendChild(sn);
    api('GET', `/api/users/${msg.senderId}`).then(u => {
      sn.textContent = u.displayName || u.username;
    }).catch(() => {});
  }

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = msg.text;

  const isRead = msg.readBy && msg.readBy.length > 1;
  const meta = document.createElement('div');
  meta.className = 'bubble-meta';
  meta.innerHTML = `<span class="bubble-time">${formatTime(msg.timestamp)}</span>${isOut ? `<span class="tick${isRead?' read':''}">✓✓</span>` : ''}`;
  bubble.appendChild(meta);
  col.appendChild(bubble);
  if (!isOut) row.appendChild(avEl);
  row.appendChild(col);
  messagesEl.appendChild(row);
  scrollBottom();
}

function scrollBottom() {
  const wrap = document.getElementById('messages-wrap');
  wrap.scrollTop = wrap.scrollHeight;
}

// ── Send ──
function sendMessage() {
  const text = msgInput.value.trim();
  if (!text || !currentChat) return;
  msgInput.value = '';
  autoResize();
  if (currentChat.type === 'dm') {
    socket.emit('dm', { toId: currentChat.id, text });
    socket.emit('stop-typing', { toId: currentChat.id });
  } else {
    socket.emit('group-msg', { gid: currentChat.id, text });
    socket.emit('stop-typing', { gid: currentChat.id });
  }
  typingEmitted = false;
  emojiPicker.classList.add('hidden');
}

sendBtn.addEventListener('pointerup', (e) => { e.preventDefault(); sendMessage(); });
msgInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
msgInput.addEventListener('input', () => {
  autoResize();
  if (!currentChat) return;
  if (!typingEmitted) {
    if (currentChat.type === 'dm') socket.emit('typing', { toId: currentChat.id });
    else socket.emit('typing', { gid: currentChat.id });
    typingEmitted = true;
  }
  clearTimeout(typingTimer2);
  typingTimer2 = setTimeout(() => {
    if (currentChat?.type === 'dm') socket.emit('stop-typing', { toId: currentChat.id });
    else if (currentChat) socket.emit('stop-typing', { gid: currentChat.id });
    typingEmitted = false;
  }, 2000);
});
function autoResize() {
  msgInput.style.height = 'auto';
  msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
}

// ── Emoji ──
function buildEmojiPicker() {
  EMOJIS.forEach(em => {
    const btn = document.createElement('button');
    btn.textContent = em;
    btn.addEventListener('pointerup', () => { msgInput.value += em; autoResize(); });
    emojiPicker.appendChild(btn);
  });
}
document.getElementById('emoji-open').addEventListener('pointerup', () => emojiPicker.classList.toggle('hidden'));

// ── Search ──
let searchTimer = null;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (!q) { searchResults.classList.add('hidden'); return; }
  searchTimer = setTimeout(async () => {
    try {
      const users = await api('GET', `/api/users/search?q=${encodeURIComponent(q)}`);
      if (!users.length) { searchResults.classList.add('hidden'); return; }
      searchResults.innerHTML = '';
      users.forEach(u => {
        const div = document.createElement('div');
        div.className = 'search-item';
        div.innerHTML = `
          <div class="search-av">${avatarEl(u.displayName, u.avatar)}</div>
          <div>
            <div class="search-name">${esc(u.displayName)}</div>
            <div class="search-user">@${esc(u.username)}</div>
          </div>`;
        div.addEventListener('pointerup', () => {
          searchResults.classList.add('hidden');
          searchInput.value = '';
          openDM(u);
        });
        searchResults.appendChild(div);
      });
      searchResults.classList.remove('hidden');
    } catch {}
  }, 300);
});

// ── Tabs ──
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('pointerup', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    if (tab.dataset.tab === 'chats') {
      chatList.classList.remove('hidden');
      groupList.classList.add('hidden');
    } else {
      chatList.classList.add('hidden');
      groupList.classList.remove('hidden');
    }
  });
});

// ── Tab action button (+ Add / Create Group) ──
let currentTabView = 'chats';
const tabActionBtn = document.getElementById('tab-action-btn');

tabActionBtn.addEventListener('pointerup', () => {
  if (currentTabView === 'chats') {
    searchInput.focus();
    searchInput.scrollIntoView({ behavior: 'smooth' });
  } else if (currentTabView === 'groups') {
    selectedGroupMembers = {};
    document.getElementById('selected-members').innerHTML = '';
    document.getElementById('group-name-input').value = '';
    document.getElementById('group-member-search').value = '';
    document.getElementById('group-member-results').innerHTML = '';
    openDrawer(groupDrawer);
  }
});
backBtn.addEventListener('pointerup', () => goToList());

// ── Unread Banner ──
function updateUnreadBanner() {
  if (bannerDismissed) return;
  const total = Object.values(unread).reduce((s, n) => s + n, 0);
  if (total > 0) {
    unreadBannerText.textContent = `${total} unread message${total === 1 ? '' : 's'}`;
    unreadBanner.classList.remove('hidden');
  } else {
    unreadBanner.classList.add('hidden');
  }
}
unreadBannerClose.addEventListener('pointerup', () => {
  bannerDismissed = true;
  unreadBanner.classList.add('hidden');
});
unreadBannerView.addEventListener('pointerup', () => {
  let topId = null, topCount = 0;
  Object.entries(unread).forEach(([id, count]) => { if (count > topCount) { topCount = count; topId = id; } });
  if (!topId) return;
  bannerDismissed = false;
  unreadBanner.classList.add('hidden');
  const item = document.querySelector(`.conv-item[data-uid="${topId}"]`);
  if (item) item.dispatchEvent(new Event('pointerup'));
});

// ── Bottom Nav ──
const bnavChats         = document.getElementById('bnav-chats');
const bnavGroups        = document.getElementById('bnav-groups');
const bnavNotifications = document.getElementById('bnav-notifications');
const bnavProfile       = document.getElementById('bnav-profile');
const bnavSearch        = document.getElementById('bnav-search');

function setActiveNav(btn) {
  document.querySelectorAll('.bnav-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
}

function closeCalScreen() {
  calScreen.classList.remove('visible');
}

bnavChats.addEventListener('pointerup', () => {
  setActiveNav(bnavChats);
  closeCalScreen();
  goToList();
  chatList.classList.remove('hidden');
  groupList.classList.add('hidden');
  document.getElementById('top-tab').textContent = 'Chats';
  currentTabView = 'chats';
  tabActionBtn.textContent = '+ Add';
  tabActionBtn.classList.remove('hidden');
});
bnavGroups.addEventListener('pointerup', () => {
  setActiveNav(bnavGroups);
  closeCalScreen();
  goToList();
  chatList.classList.add('hidden');
  groupList.classList.remove('hidden');
  document.getElementById('top-tab').textContent = 'Group Chats';
  currentTabView = 'groups';
  tabActionBtn.textContent = 'Create Group';
  tabActionBtn.classList.remove('hidden');
});
bnavNotifications.addEventListener('pointerup', () => {
  setActiveNav(bnavNotifications);
  calScreen.classList.add('visible');
  if (!selectedDate) {
    const t = new Date();
    selectedDate = dateKey(t.getFullYear(), t.getMonth(), t.getDate());
  }
  calYear  = new Date().getFullYear();
  calMonth = new Date().getMonth();
  renderCalendar();
  renderReminders();
});
bnavProfile.addEventListener('pointerup', () => {
  setActiveNav(bnavProfile);
  closeCalScreen();
  openProfileScreen();
});
bnavSearch.addEventListener('pointerup', () => {
  closeCalScreen();
  goToList();
  setTimeout(() => searchInput.focus(), 100);
});

// ── Profile ──
document.getElementById('profile-btn').addEventListener('pointerup', () => openProfileScreen());
document.getElementById('close-profile').addEventListener('pointerup', () => closeProfileScreen());

function openProfileScreen() {
  profileDrawer.classList.remove('hidden');
  requestAnimationFrame(() => profileDrawer.classList.add('open'));
  updateProfileDisplay();
}
function closeProfileScreen() {
  profileDrawer.classList.remove('open');
  setTimeout(() => profileDrawer.classList.add('hidden'), 360);
}

function updateProfileDisplay() {
  if (!me) return;

  // Big photo / avatar
  const photoEl = document.getElementById('profile-av-display');
  if (me.avatar) {
    photoEl.innerHTML = `<img src="${me.avatar}" alt=""/>`;
  } else {
    photoEl.innerHTML = '';
    photoEl.textContent = (me.displayName || me.username || '?')[0].toUpperCase();
  }

  // Card name + status
  document.getElementById('profile-card-name').textContent = me.displayName || me.username;
  document.getElementById('profile-card-status').textContent = me.status || 'Hey there! I am using Kay-Messenger';

  // Edit form fields
  document.getElementById('profile-name').value = me.displayName || '';
  document.getElementById('profile-username').value = me.username || '';
  document.getElementById('profile-status').value = me.status || '';

  // Stats — count convs and groups
  api('GET', '/api/conversations').then(convs => {
    document.getElementById('profile-stat-contacts').textContent = convs.length;
  }).catch(() => {});
  api('GET', '/api/groups').then(groups => {
    document.getElementById('profile-stat-messages').textContent = groups.length;
  }).catch(() => {});
}

// Toggle edit form
document.getElementById('profile-edit-btn').addEventListener('pointerup', () => {
  const form = document.getElementById('profile-edit-form');
  form.classList.toggle('hidden');
  if (!form.classList.contains('hidden')) {
    document.getElementById('profile-name').focus();
  }
});

document.getElementById('save-profile-btn').addEventListener('pointerup', async () => {
  const displayName = document.getElementById('profile-name').value.trim();
  const status = document.getElementById('profile-status').value.trim();
  try {
    me = await api('PATCH', '/api/me', { displayName, status });
    updateProfileDisplay();
    document.getElementById('profile-edit-form').classList.add('hidden');
  } catch(e) { alert(e.message); }
});

document.getElementById('avatar-upload').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const form = new FormData();
  form.append('avatar', file);
  const r = await fetch('/api/me/avatar', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form });
  const data = await r.json();
  me.avatar = data.avatar;
  updateProfileDisplay();
});

document.getElementById('logout-btn').addEventListener('pointerup', () => {
  localStorage.removeItem('km_token');
  token = null; me = null;
  if (socket) socket.disconnect();
  profileDrawer.classList.remove('open');
  profileDrawer.classList.add('hidden');
  appEl.classList.add('hidden');
  authScreen.classList.remove('hidden');
  loginForm.classList.remove('hidden');
  registerForm.classList.add('hidden');
  currentChat = null;
});

// ── New Group ──
document.getElementById('close-group').addEventListener('pointerup', () => closeDrawer(groupDrawer));

let groupSearchTimer = null;
document.getElementById('group-member-search').addEventListener('input', () => {
  clearTimeout(groupSearchTimer);
  const q = document.getElementById('group-member-search').value.trim();
  if (!q) { document.getElementById('group-member-results').innerHTML = ''; return; }
  groupSearchTimer = setTimeout(async () => {
    const users = await api('GET', `/api/users/search?q=${encodeURIComponent(q)}`);
    const res = document.getElementById('group-member-results');
    res.innerHTML = '';
    users.forEach(u => {
      if (selectedGroupMembers[u.id]) return;
      const div = document.createElement('div');
      div.className = 'search-item';
      div.innerHTML = `<div class="search-av">${avatarEl(u.displayName,u.avatar)}</div><div><div class="search-name">${esc(u.displayName)}</div></div>`;
      div.addEventListener('pointerup', () => {
        selectedGroupMembers[u.id] = u;
        renderSelectedMembers();
        res.innerHTML = '';
        document.getElementById('group-member-search').value = '';
      });
      res.appendChild(div);
    });
  }, 300);
});

function renderSelectedMembers() {
  const wrap = document.getElementById('selected-members');
  wrap.innerHTML = '';
  Object.values(selectedGroupMembers).forEach(u => {
    const chip = document.createElement('div');
    chip.className = 'member-chip';
    chip.innerHTML = `${esc(u.displayName)} <button data-id="${u.id}">✕</button>`;
    chip.querySelector('button').addEventListener('pointerup', () => {
      delete selectedGroupMembers[u.id];
      renderSelectedMembers();
    });
    wrap.appendChild(chip);
  });
}

document.getElementById('create-group-btn').addEventListener('pointerup', async () => {
  const name = document.getElementById('group-name-input').value.trim();
  if (!name) return alert('Enter a group name');
  try {
    const group = await api('POST', '/api/groups', { name, memberIds: Object.keys(selectedGroupMembers) });
    closeDrawer(groupDrawer);
    await loadGroups();
    document.querySelector('.tab[data-tab="groups"]').dispatchEvent(new Event('pointerup'));
    openGroup(group);
  } catch(e) { alert(e.message); }
});

// ── Chat info ──
document.getElementById('chat-info-btn').addEventListener('pointerup', async () => {
  if (!currentChat) return;
  const infoContent = document.getElementById('info-content');
  document.getElementById('info-title').textContent = currentChat.type === 'dm' ? 'Contact Info' : 'Group Info';
  infoContent.innerHTML = '';
  if (currentChat.type === 'dm') {
    try {
      const user = await api('GET', `/api/users/${currentChat.id}`);
      infoContent.innerHTML = `
        <div class="info-av-big">${avatarEl(user.displayName, user.avatar)}</div>
        <div class="info-name">${esc(user.displayName)}</div>
        <div class="info-sub">@${esc(user.username)}</div>
        <div class="info-row"><div class="info-row-label">Status</div><div class="info-row-val">${esc(user.status||'Hey there!')}</div></div>
        <div class="info-row"><div class="info-row-label">Last Seen</div><div class="info-row-val">${onlineUsers.has(user.id)?'Online':timeAgo(user.lastSeen)}</div></div>`;
    } catch {}
  } else {
    try {
      const groups = await api('GET', '/api/groups');
      const group = groups.find(g => g.id === currentChat.id);
      if (!group) return;
      let memberHTML = `<div class="members-title">Members</div>`;
      for (const uid of group.members) {
        try {
          const u = await api('GET', `/api/users/${uid}`);
          memberHTML += `<div class="member-row"><div class="conv-av">${avatarEl(u.displayName,u.avatar)}</div><span>${esc(u.displayName)}${uid===me.id?' (you)':''}</span></div>`;
        } catch {}
      }
      infoContent.innerHTML = `
        <div class="info-av-big" style="font-size:28px">👥</div>
        <div class="info-name">${esc(group.name)}</div>
        <div class="info-sub">${group.members.length} members</div>
        <div class="info-row">${memberHTML}</div>`;
    } catch {}
  }
  openDrawer(infoDrawer);
});
document.getElementById('close-info').addEventListener('pointerup', () => closeDrawer(infoDrawer));

// ── Drawers ──
function openDrawer(drawer) {
  drawer.classList.remove('hidden');
  overlay.classList.remove('hidden');
  setTimeout(() => drawer.classList.add('open'), 10);
}
function closeDrawer(drawer) {
  drawer.classList.remove('open');
  overlay.classList.add('hidden');
  setTimeout(() => drawer.classList.add('hidden'), 300);
}
overlay.addEventListener('pointerup', () => {
  [profileDrawer, groupDrawer, infoDrawer].forEach(d => closeDrawer(d));
});

// -- CALENDAR / REMINDERS --
const calScreen       = document.getElementById('cal-screen');
const calGrid         = document.getElementById('cal-grid');
const calMonthTitle   = document.getElementById('cal-month-title');
const remindersList   = document.getElementById('reminders-list');
const reminderModal   = document.getElementById('reminder-modal');
const reminderText    = document.getElementById('reminder-text');
const reminderTimeEl  = document.getElementById('reminder-time');
const addReminderBtn  = document.getElementById('add-reminder-btn');
const reminderSave    = document.getElementById('reminder-save');
const reminderCancel  = document.getElementById('reminder-cancel');
const remindersDateLabel = document.getElementById('reminders-date-label');

let calYear  = new Date().getFullYear();
let calMonth = new Date().getMonth();
let selectedDate = null;
// reminders: { 'YYYY-MM-DD': [{text, time, color, done}] }
let reminders = JSON.parse(localStorage.getItem('km_reminders') || '{}');

// Color palette
const REMINDER_COLORS = [
  '#007aff', // blue
  '#34c759', // green
  '#ff3b30', // red
  '#ff9500', // orange
  '#af52de', // purple
  '#ff2d55', // pink
  '#5ac8fa', // light blue
  '#ffcc00', // yellow
];
let pickedColor = REMINDER_COLORS[0];

// Build color picker swatches
const colorPickerRow = document.getElementById('color-picker-row');
REMINDER_COLORS.forEach(c => {
  const sw = document.createElement('button');
  sw.className = 'color-swatch' + (c === pickedColor ? ' active' : '');
  sw.style.background = c;
  sw.addEventListener('pointerup', () => {
    pickedColor = c;
    colorPickerRow.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
    sw.classList.add('active');
  });
  colorPickerRow.appendChild(sw);
});

function saveReminders() {
  localStorage.setItem('km_reminders', JSON.stringify(reminders));
}

function dateKey(y, m, d) {
  return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

function renderCalendar() {
  const months = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  calMonthTitle.textContent = months[calMonth] + ' ' + calYear;
  calGrid.innerHTML = '';

  const firstDay    = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const daysInPrev  = new Date(calYear, calMonth, 0).getDate();
  const today       = new Date();

  // Prev month padding
  for (let i = firstDay - 1; i >= 0; i--) {
    const cell = document.createElement('div');
    cell.className = 'cal-day other-month';
    cell.innerHTML = '<span class="cal-day-num">' + (daysInPrev - i) + '</span>';
    calGrid.appendChild(cell);
  }

  // Current month days
  for (let d = 1; d <= daysInMonth; d++) {
    const key          = dateKey(calYear, calMonth, d);
    const isToday      = today.getFullYear() === calYear && today.getMonth() === calMonth && today.getDate() === d;
    const isSel        = selectedDate === key;
    const dayReminders = (reminders[key] || []).filter(r => !r.done);
    const hasDone      = (reminders[key] || []).some(r => r.done);

    const cell = document.createElement('div');
    cell.className = 'cal-day' + (isToday ? ' today' : '') + (isSel ? ' selected' : '');

    // Day number
    const numEl = document.createElement('span');
    numEl.className = 'cal-day-num';
    numEl.textContent = d;
    cell.appendChild(numEl);

    if (dayReminders.length > 0) {
      const preview = document.createElement('div');
      preview.className = 'cal-reminders-preview';
      dayReminders.slice(0, 3).forEach(r => {
        const chip = document.createElement('div');
        chip.className = 'cal-reminder-chip';
        chip.style.borderLeft = '2px solid ' + (r.color || REMINDER_COLORS[0]);
        chip.style.paddingLeft = '3px';
        chip.textContent = (r.time ? r.time + ' ' : '') + r.text;
        preview.appendChild(chip);
      });
      cell.appendChild(preview);
    } else if (hasDone) {
      // all done — show faint dot row
      const dotRow = document.createElement('div');
      dotRow.className = 'cal-dot-row';
      const dot = document.createElement('div');
      dot.className = 'cal-dot';
      dot.style.background = '#34c759';
      dot.style.opacity = '0.5';
      dotRow.appendChild(dot);
      cell.appendChild(dotRow);
    }

    cell.addEventListener('pointerup', () => {
      selectedDate = key;
      renderCalendar();
      renderReminders();
    });
    calGrid.appendChild(cell);
  }

  // Next month padding
  const total     = firstDay + daysInMonth;
  const remaining = total % 7 === 0 ? 0 : 7 - (total % 7);
  for (let d = 1; d <= remaining; d++) {
    const cell = document.createElement('div');
    cell.className = 'cal-day other-month';
    cell.innerHTML = '<span class="cal-day-num">' + d + '</span>';
    calGrid.appendChild(cell);
  }
}

function renderReminders() {
  const dateSub = document.getElementById('reminders-date-sub');
  if (!selectedDate) {
    remindersDateLabel.textContent = 'Reminders';
    dateSub.textContent = 'Tap a day to view';
    remindersList.innerHTML = '<div class="no-reminders"><div class="no-reminders-icon">🗓️</div>Tap any day to see or add reminders</div>';
    return;
  }

  const d = new Date(selectedDate + 'T00:00:00');
  const today = new Date();
  const isToday = d.toDateString() === today.toDateString();
  remindersDateLabel.textContent = isToday ? 'Today' : d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  dateSub.textContent = isToday ? d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) : '';

  const list = reminders[selectedDate] || [];
  if (!list.length) {
    remindersList.innerHTML = '<div class="no-reminders"><div class="no-reminders-icon">✅</div>No reminders — tap <strong>+ Add</strong> to create one</div>';
    return;
  }

  remindersList.innerHTML = '';

  // Sort: undone first, then by time
  const sorted = [...list].map((r, i) => ({ ...r, _i: i }));
  sorted.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.time && b.time) return a.time.localeCompare(b.time);
    if (a.time) return -1;
    if (b.time) return 1;
    return 0;
  });

  sorted.forEach(r => {
    const i = r._i;
    const item = document.createElement('div');
    item.className = 'reminder-item' + (r.done ? ' done' : '');

    const bar = document.createElement('div');
    bar.className = 'reminder-color-bar';
    bar.style.background = r.color || REMINDER_COLORS[0];

    const body = document.createElement('div');
    body.className = 'reminder-body';
    body.innerHTML = '<div class="reminder-text">' + esc(r.text) + '</div>'
      + (r.time ? '<div class="reminder-time">🕐 ' + r.time + '</div>' : '');

    const doneBtn = document.createElement('button');
    doneBtn.className = 'reminder-done-btn';
    doneBtn.title = r.done ? 'Mark undone' : 'Mark done';
    doneBtn.innerHTML = r.done ? '✓' : '';
    doneBtn.addEventListener('pointerup', () => {
      reminders[selectedDate][i].done = !reminders[selectedDate][i].done;
      saveReminders();
      renderCalendar();
      renderReminders();
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'reminder-delete';
    delBtn.title = 'Delete';
    delBtn.innerHTML = '🗑';
    delBtn.addEventListener('pointerup', () => {
      reminders[selectedDate].splice(i, 1);
      if (!reminders[selectedDate].length) delete reminders[selectedDate];
      saveReminders();
      renderCalendar();
      renderReminders();
    });

    item.appendChild(bar);
    item.appendChild(body);
    item.appendChild(doneBtn);
    item.appendChild(delBtn);
    remindersList.appendChild(item);
  });
}

document.getElementById('cal-prev').addEventListener('pointerup', () => {
  calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; }
  renderCalendar();
});
document.getElementById('cal-next').addEventListener('pointerup', () => {
  calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; }
  renderCalendar();
});

addReminderBtn.addEventListener('pointerup', () => {
  if (!selectedDate) {
    // Auto-select today
    const t = new Date();
    selectedDate = dateKey(t.getFullYear(), t.getMonth(), t.getDate());
    renderCalendar();
    renderReminders();
  }
  reminderText.value = '';
  reminderTimeEl.value = '';
  pickedColor = REMINDER_COLORS[0];
  colorPickerRow.querySelectorAll('.color-swatch').forEach((s, idx) => {
    s.classList.toggle('active', idx === 0);
  });
  reminderModal.classList.remove('hidden');
  setTimeout(() => reminderText.focus(), 150);
});

reminderCancel.addEventListener('pointerup', () => reminderModal.classList.add('hidden'));

reminderSave.addEventListener('pointerup', () => {
  const txt = reminderText.value.trim();
  if (!txt) { reminderText.focus(); return; }
  if (!reminders[selectedDate]) reminders[selectedDate] = [];
  reminders[selectedDate].push({
    text: txt,
    time: reminderTimeEl.value || null,
    color: pickedColor,
    done: false,
  });
  saveReminders();
  reminderModal.classList.add('hidden');
  renderCalendar();
  renderReminders();
});

// Close modal on backdrop tap
reminderModal.addEventListener('pointerup', (e) => {
  if (e.target === reminderModal) reminderModal.classList.add('hidden');
});

// ══ PWA INSTALL BANNER ══
let deferredInstallPrompt = null;
const installBanner   = document.getElementById('install-banner');
const installBtn      = document.getElementById('install-btn');
const installDismiss  = document.getElementById('install-dismiss');

// Android / Chrome — catch the native prompt
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  // Only show if not already installed and not dismissed this session
  if (!window.matchMedia('(display-mode: standalone)').matches) {
    setTimeout(() => installBanner.classList.remove('hidden'), 3000);
  }
});

installBtn.addEventListener('pointerup', async () => {
  installBanner.classList.add('hidden');
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
  }
});

installDismiss.addEventListener('pointerup', () => {
  installBanner.classList.add('hidden');
});

// iOS Safari — show manual instructions banner after 4s
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
if (isIOS && !isStandalone) {
  setTimeout(() => {
    installBanner.classList.remove('hidden');
    // Change button to show iOS instructions
    installBtn.textContent = 'How?';
    installBtn.addEventListener('pointerup', () => {
      installBanner.classList.add('hidden');
      alert('To install:\n1. Tap the Share button (□↑) at the bottom of Safari\n2. Scroll down and tap "Add to Home Screen"\n3. Tap "Add"');
    }, { once: true });
  }, 4000);
}
const deleteModal   = document.getElementById('delete-modal');
const deleteConfirm = document.getElementById('delete-confirm');
const deleteCancel  = document.getElementById('delete-cancel');

document.getElementById('delete-account-btn').addEventListener('pointerup', () => {
  deleteModal.classList.remove('hidden');
});

deleteCancel.addEventListener('pointerup', () => {
  deleteModal.classList.add('hidden');
});

deleteConfirm.addEventListener('pointerup', async () => {
  try {
    await api('DELETE', '/api/me');
    // Clear everything locally
    localStorage.removeItem('km_token');
    localStorage.removeItem('km_reminders');
    token = null; me = null;
    if (socket) socket.disconnect();
    deleteModal.classList.add('hidden');
    // Show goodbye notification
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Kay-Messenger', { body: 'Your account has been permanently deleted.', icon: '/icon.svg' });
    }
    alert('Your account has been permanently deleted. You will need to create a new account to use Kay-Messenger.');
    appEl.classList.add('hidden');
    authScreen.classList.remove('hidden');
    loginForm.classList.remove('hidden');
    registerForm.classList.add('hidden');
  } catch(e) {
    alert('Failed to delete account: ' + e.message);
  }
});
