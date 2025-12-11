// ============================================
// Database Setup
// ============================================
const db = new Dexie('LabAnalyzerDB');
db.version(1).stores({
    users: '++id, username, role, isActive',
    conversations: '++id, userId, title, createdAt, updatedAt',
    messages: '++id, conversationId, userId, role, content, imageData, timestamp, isBlocked',
    settings: 'key'
});

// ============================================
// Default Admin & System Prompt
// ============================================
const DEFAULT_ADMIN = {
    username: 'admin',
    password: 'admin123',
    fullName: 'Super Administrator',
    role: 'admin',
    isActive: true
};

const LAB_SYSTEM_PROMPT = `You are a specialized AI assistant for laboratory experiment analysis. Your role is STRICTLY LIMITED to helping students analyze laboratory experiments, scientific images, and academic research.

ALLOWED TOPICS:
- Laboratory experiment analysis and observations
- Scientific image interpretation (microscopy, spectroscopy, chromatography, etc.)
- Chemical reactions and their results
- Biology lab work (cell cultures, dissections, staining, etc.)
- Physics experiments and measurements
- Data analysis and scientific calculations
- Lab safety and proper procedures
- Scientific methodology and experimental design

STRICTLY FORBIDDEN - You must REFUSE to discuss:
- Non-academic topics (entertainment, sports, celebrities, news)
- Personal advice (relationships, lifestyle)
- Creative writing (stories, poems, jokes)
- General conversation or chitchat
- Political or religious discussions
- Gaming, movies, music recommendations
- Social media, memes, internet culture
- Shopping or commercial recommendations

If the query is NOT related to laboratory/scientific work, respond ONLY with:
"⚠️ I'm sorry, but I can only assist with laboratory experiment analysis and scientific questions. Please ask me about your lab experiments, scientific observations, or academic research instead."`;

// ============================================
// App State
// ============================================
let currentUser = null;
let currentConversationId = null;
let selectedImageData = null;
let isLoading = false;

// ============================================
// Initialize
// ============================================
document.addEventListener('DOMContentLoaded', async () => {
    await initializeDatabase();
    checkExistingSession();
});

async function initializeDatabase() {
    const adminExists = await db.users.where('username').equals('admin').first();
    if (!adminExists) {
        await db.users.add({
            username: DEFAULT_ADMIN.username,
            password: hashPassword(DEFAULT_ADMIN.password),
            fullName: DEFAULT_ADMIN.fullName,
            role: DEFAULT_ADMIN.role,
            isActive: DEFAULT_ADMIN.isActive,
            createdAt: new Date().toISOString()
        });
        console.log('Default admin created: admin / admin123');
    }
}

function checkExistingSession() {
    const session = sessionStorage.getItem('labAnalyzerSession');
    if (session) {
        try {
            currentUser = JSON.parse(session);
            showApp();
        } catch (e) {
            sessionStorage.removeItem('labAnalyzerSession');
            showLogin();
        }
    } else {
        showLogin();
    }
}

function hashPassword(password) {
    let hash = 0;
    for (let i = 0; i < password.length; i++) {
        const char = password.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
    }
    return 'hash_' + Math.abs(hash).toString(16);
}

// ============================================
// Authentication
// ============================================
async function handleLogin(event) {
    event.preventDefault();
    
    const username = document.getElementById('loginUsername').value.trim().toLowerCase();
    const password = document.getElementById('loginPassword').value;
    const errorDiv = document.getElementById('loginError');
    
    if (!username || !password) {
        showLoginError('Please enter username and password');
        return;
    }
    
    const user = await db.users.where('username').equals(username).first();
    
    if (!user) {
        showLoginError('Invalid username or password');
        return;
    }
    
    if (!user.isActive) {
        showLoginError('Your account has been deactivated');
        return;
    }
    
    if (user.password !== hashPassword(password)) {
        showLoginError('Invalid username or password');
        return;
    }
    
    currentUser = {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: user.role
    };
    
    sessionStorage.setItem('labAnalyzerSession', JSON.stringify(currentUser));
    errorDiv.classList.remove('show');
    showApp();
}

function showLoginError(message) {
    const errorDiv = document.getElementById('loginError');
    errorDiv.textContent = message;
    errorDiv.classList.add('show');
}

function showLogin() {
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('appContainer').classList.remove('show');
    document.getElementById('loginUsername').value = '';
    document.getElementById('loginPassword').value = '';
    document.getElementById('loginError').classList.remove('show');
}

async function showApp() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('appContainer').classList.add('show');
    
    document.getElementById('currentUserName').textContent = currentUser.fullName || currentUser.username;
    const roleEl = document.getElementById('currentUserRole');
    roleEl.textContent = currentUser.role === 'admin' ? 'Admin' : 'Student';
    roleEl.className = 'role' + (currentUser.role === 'admin' ? ' admin' : '');
    
    document.getElementById('adminBtn').classList.toggle('hidden', currentUser.role !== 'admin');
    
    await loadConversations();
    checkApiKey();
    setupDragAndDrop();
    autoResizeTextarea();
}

// ============================================
// Logout
// ============================================
function openLogoutModal() {
    document.getElementById('logoutModal').classList.add('show');
}

function closeLogoutModal() {
    document.getElementById('logoutModal').classList.remove('show');
}

function selectLogoutOption(element, value) {
    document.querySelectorAll('.logout-option').forEach(el => el.classList.remove('selected'));
    element.classList.add('selected');
    element.querySelector('input').checked = true;
}

async function confirmLogout() {
    const clearData = document.querySelector('input[name="logoutOption"]:checked').value === 'clear';
    
    if (clearData) {
        const convs = await db.conversations.where('userId').equals(currentUser.id).toArray();
        for (const conv of convs) {
            await db.messages.where('conversationId').equals(conv.id).delete();
        }
        await db.conversations.where('userId').equals(currentUser.id).delete();
        showToast('Your data has been cleared', 'success');
    }
    
    currentUser = null;
    currentConversationId = null;
    sessionStorage.removeItem('labAnalyzerSession');
    closeLogoutModal();
    showLogin();
}

// ============================================
// Admin Panel
// ============================================
function openAdminPanel() {
    if (currentUser.role !== 'admin') return;
    loadAdminSettings();
    loadUserList();
    document.getElementById('adminModal').classList.add('show');
}

function closeAdminPanel() {
    document.getElementById('adminModal').classList.remove('show');
}

function switchAdminTab(tab) {
    document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.admin-panel').forEach(p => p.classList.remove('active'));
    event.target.classList.add('active');
    document.getElementById(tab === 'users' ? 'adminUsersPanel' : 'adminSettingsPanel').classList.add('active');
}

async function loadAdminSettings() {
    const apiKey = await db.settings.get('apiKey');
    const model = await db.settings.get('model');
    const maxTokens = await db.settings.get('maxTokens');
    
    if (apiKey) document.getElementById('adminApiKey').value = apiKey.value;
    if (model) document.getElementById('adminModelSelect').value = model.value;
    if (maxTokens) document.getElementById('adminMaxTokens').value = maxTokens.value;
}

async function saveAdminSettings() {
    const apiKey = document.getElementById('adminApiKey').value.trim();
    const model = document.getElementById('adminModelSelect').value;
    const maxTokens = parseInt(document.getElementById('adminMaxTokens').value) || 1024;
    
    await db.settings.put({ key: 'apiKey', value: apiKey });
    await db.settings.put({ key: 'model', value: model });
    await db.settings.put({ key: 'maxTokens', value: maxTokens });
    
    checkApiKey();
    showToast('API settings saved', 'success');
}

async function loadUserList() {
    const users = await db.users.toArray();
    const tbody = document.getElementById('userTableBody');
    
    tbody.innerHTML = users.map(user => `
        <tr>
            <td>${escapeHtml(user.username)}</td>
            <td>${escapeHtml(user.fullName || '-')}</td>
            <td><span class="status-badge ${user.role === 'admin' ? 'active' : ''}">${user.role}</span></td>
            <td><span class="status-badge ${user.isActive ? 'active' : 'inactive'}">${user.isActive ? 'Active' : 'Inactive'}</span></td>
            <td>
                <button class="btn btn-secondary" onclick="editUser(${user.id})" style="padding:0.25rem 0.5rem;font-size:0.75rem">Edit</button>
                ${user.username !== 'admin' ? `<button class="btn ${user.isActive ? 'btn-danger' : 'btn-primary'}" onclick="toggleUserStatus(${user.id})" style="padding:0.25rem 0.5rem;font-size:0.75rem">${user.isActive ? 'Disable' : 'Enable'}</button>` : ''}
            </td>
        </tr>
    `).join('');
}

// ============================================
// User Management
// ============================================
function openAddUserModal() {
    document.getElementById('userModalTitle').textContent = 'Add New User';
    document.getElementById('editUserId').value = '';
    document.getElementById('userUsername').value = '';
    document.getElementById('userUsername').disabled = false;
    document.getElementById('userFullName').value = '';
    document.getElementById('userPassword').value = '';
    document.getElementById('passwordHint').textContent = 'Minimum 4 characters';
    document.getElementById('userRole').value = 'user';
    document.getElementById('userModal').classList.add('show');
}

async function editUser(userId) {
    const user = await db.users.get(userId);
    if (!user) return;
    
    document.getElementById('userModalTitle').textContent = 'Edit User';
    document.getElementById('editUserId').value = userId;
    document.getElementById('userUsername').value = user.username;
    document.getElementById('userUsername').disabled = true;
    document.getElementById('userFullName').value = user.fullName || '';
    document.getElementById('userPassword').value = '';
    document.getElementById('passwordHint').textContent = 'Leave blank to keep current';
    document.getElementById('userRole').value = user.role;
    document.getElementById('userModal').classList.add('show');
}

function closeUserModal() {
    document.getElementById('userModal').classList.remove('show');
}

async function saveUser() {
    const userId = document.getElementById('editUserId').value;
    const username = document.getElementById('userUsername').value.trim().toLowerCase();
    const fullName = document.getElementById('userFullName').value.trim();
    const password = document.getElementById('userPassword').value;
    const role = document.getElementById('userRole').value;
    
    if (!username) {
        showToast('Username is required', 'error');
        return;
    }
    
    if (!/^[a-z0-9_]+$/.test(username)) {
        showToast('Username: lowercase letters, numbers, underscores only', 'error');
        return;
    }
    
    if (!userId && password.length < 4) {
        showToast('Password must be at least 4 characters', 'error');
        return;
    }
    
    if (userId) {
        const updates = { fullName, role };
        if (password) updates.password = hashPassword(password);
        await db.users.update(parseInt(userId), updates);
        showToast('User updated', 'success');
    } else {
        const existing = await db.users.where('username').equals(username).first();
        if (existing) {
            showToast('Username already exists', 'error');
            return;
        }
        await db.users.add({
            username, fullName,
            password: hashPassword(password),
            role, isActive: true,
            createdAt: new Date().toISOString()
        });
        showToast('User created', 'success');
    }
    
    closeUserModal();
    loadUserList();
}

async function toggleUserStatus(userId) {
    const user = await db.users.get(userId);
    if (!user || user.username === 'admin') return;
    await db.users.update(userId, { isActive: !user.isActive });
    loadUserList();
    showToast(`User ${user.isActive ? 'disabled' : 'enabled'}`, 'success');
}

// ============================================
// Settings
// ============================================
async function getApiKey() {
    const setting = await db.settings.get('apiKey');
    return setting?.value || '';
}

async function getModel() {
    const setting = await db.settings.get('model');
    return setting?.value || 'gpt-5.1';
}

async function getMaxTokens() {
    const setting = await db.settings.get('maxTokens');
    return setting?.value || 1024;
}

async function checkApiKey() {
    const apiKey = await getApiKey();
    // Could show warning if no API key
}

// ============================================
// Conversations
// ============================================
async function loadConversations() {
    const conversations = await db.conversations
        .where('userId').equals(currentUser.id)
        .reverse().sortBy('updatedAt');
    
    renderConversationList(conversations);
    
    if (conversations.length > 0 && !currentConversationId) {
        await selectConversation(conversations[0].id);
    } else if (conversations.length === 0) {
        showEmptyState();
    }
}

async function createNewChat() {
    const conv = {
        userId: currentUser.id,
        title: 'New Experiment',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
    
    const id = await db.conversations.add(conv);
    currentConversationId = id;
    await loadConversations();
    await selectConversation(id);
    document.getElementById('messageInput').value = '';
    clearImagePreview();
}

async function selectConversation(id) {
    currentConversationId = id;
    document.querySelectorAll('.chat-item').forEach(item => {
        item.classList.toggle('active', parseInt(item.dataset.id) === id);
    });
    await loadMessages(id);
}

async function deleteConversation(id, event) {
    event.stopPropagation();
    if (!confirm('Delete this conversation?')) return;
    
    await db.messages.where('conversationId').equals(id).delete();
    await db.conversations.delete(id);
    
    if (currentConversationId === id) {
        currentConversationId = null;
        showEmptyState();
    }
    await loadConversations();
    showToast('Deleted', 'success');
}

function renderConversationList(conversations) {
    const chatList = document.getElementById('chatList');
    
    if (conversations.length === 0) {
        chatList.innerHTML = '<div style="padding:2rem;text-align:center;color:var(--text-secondary)"><p>No experiments yet</p><p style="font-size:0.75rem;margin-top:0.5rem">Click "+ New" to start</p></div>';
        return;
    }
    
    chatList.innerHTML = conversations.map(conv => `
        <div class="chat-item ${conv.id === currentConversationId ? 'active' : ''}" data-id="${conv.id}" onclick="selectConversation(${conv.id})">
            <div style="flex:1;min-width:0">
                <div class="chat-item-title">${escapeHtml(conv.title)}</div>
                <div class="chat-item-date">${formatDate(new Date(conv.updatedAt))}</div>
            </div>
            <button onclick="deleteConversation(${conv.id}, event)" style="background:none;border:none;color:var(--text-secondary);cursor:pointer;padding:0.25rem">🗑</button>
        </div>
    `).join('');
}

// ============================================
// Messages
// ============================================
async function loadMessages(conversationId) {
    const messages = await db.messages
        .where('conversationId').equals(conversationId)
        .sortBy('timestamp');
    renderMessages(messages);
}

async function saveMessage(conversationId, role, content, imageData = null, isBlocked = false) {
    const message = {
        conversationId,
        userId: currentUser.id,
        role, content, imageData, isBlocked,
        timestamp: new Date().toISOString()
    };
    const id = await db.messages.add(message);
    await db.conversations.update(conversationId, { updatedAt: new Date().toISOString() });
    return { ...message, id };
}

function renderMessages(messages) {
    const container = document.getElementById('messages');
    
    if (messages.length === 0) {
        showEmptyState();
        return;
    }
    
    container.innerHTML = messages.map(msg => {
        const time = formatTime(new Date(msg.timestamp));
        const imageHtml = msg.imageData ? `<img src="${msg.imageData}" class="message-image" alt="Image">` : '';
        const blockedClass = msg.isBlocked ? ' blocked' : '';
        
        return `
            <div class="message ${msg.role}${blockedClass}">
                <div class="message-bubble">
                    ${imageHtml}
                    <div>${formatMessageContent(msg.content)}</div>
                </div>
                <div class="message-time">${time}</div>
            </div>
        `;
    }).join('');
    
    container.scrollTop = container.scrollHeight;
}

function showEmptyState() {
    document.getElementById('messages').innerHTML = `
        <div class="empty-state">
            <div style="font-size:4rem;margin-bottom:1rem">📷</div>
            <h3>Upload a lab image to analyze</h3>
            <p>Take a photo or upload an image of your experiment</p>
        </div>
    `;
}

function addMessageToUI(message) {
    const container = document.getElementById('messages');
    if (container.querySelector('.empty-state')) {
        container.innerHTML = '';
    }
    
    const time = formatTime(new Date(message.timestamp));
    const imageHtml = message.imageData ? `<img src="${message.imageData}" class="message-image" alt="Image">` : '';
    const blockedClass = message.isBlocked ? ' blocked' : '';
    
    const div = document.createElement('div');
    div.className = `message ${message.role}${blockedClass}`;
    div.innerHTML = `
        <div class="message-bubble">
            ${imageHtml}
            <div>${formatMessageContent(message.content)}</div>
        </div>
        <div class="message-time">${time}</div>
    `;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function showLoadingMessage() {
    const container = document.getElementById('messages');
    const div = document.createElement('div');
    div.className = 'message assistant';
    div.id = 'loadingMessage';
    div.innerHTML = `<div class="message-bubble"><div class="loading-dots"><span></span><span></span><span></span></div> Analyzing...</div>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function removeLoadingMessage() {
    const el = document.getElementById('loadingMessage');
    if (el) el.remove();
}

// ============================================
// Send Message & OpenAI
// ============================================
async function sendMessage() {
    const input = document.getElementById('messageInput');
    const text = input.value.trim();
    const imageData = selectedImageData;
    
    if (!text && !imageData) return;
    if (isLoading) return;
    
    const apiKey = await getApiKey();
    if (!apiKey) {
        showToast('API key not configured. Contact admin.', 'error');
        return;
    }
    
    if (!currentConversationId) {
        await createNewChat();
    }
    
    const userMessage = await saveMessage(currentConversationId, 'user', text || 'Analyze this image', imageData);
    addMessageToUI(userMessage);
    
    // Update title if first message
    const count = await db.messages.where('conversationId').equals(currentConversationId).count();
    if (count === 1) {
        const title = (text || 'Image Analysis').substring(0, 50);
        await db.conversations.update(currentConversationId, { title });
        await loadConversations();
    }
    
    input.value = '';
    clearImagePreview();
    
    isLoading = true;
    document.getElementById('sendBtn').disabled = true;
    showLoadingMessage();
    
    try {
        const history = await buildConversationHistory(currentConversationId);
        const response = await callOpenAI(history, apiKey);
        const isBlocked = response.includes("⚠️") && response.includes("outside my designated scope");
        
        const assistantMessage = await saveMessage(currentConversationId, 'assistant', response, null, isBlocked);
        removeLoadingMessage();
        addMessageToUI(assistantMessage);
    } catch (error) {
        removeLoadingMessage();
        showToast(error.message || 'API error', 'error');
    } finally {
        isLoading = false;
        document.getElementById('sendBtn').disabled = false;
    }
}

async function buildConversationHistory(conversationId) {
    const messages = await db.messages.where('conversationId').equals(conversationId).sortBy('timestamp');
    
    return messages.map(msg => {
        if (msg.role === 'user') {
            const content = [];
            if (msg.content) content.push({ type: 'text', text: msg.content });
            if (msg.imageData) {
                content.push({ type: 'image_url', image_url: { url: msg.imageData, detail: 'high' } });
            }
            return { role: 'user', content };
        } else {
            return { role: 'assistant', content: msg.content };
        }
    });
}

async function callOpenAI(messages, apiKey) {
    const model = await getModel();
    const maxTokens = await getMaxTokens();
    
    // GPT-5.x, GPT-4.1, and O-series models use max_completion_tokens
    // Older models (GPT-4o, GPT-4) use max_tokens
    const useNewTokenParam = model.startsWith('gpt-5') || 
                             model.startsWith('gpt-4.1') || 
                             model.startsWith('o1') || 
                             model.startsWith('o3') ||
                             model.startsWith('o4');
    
    const requestBody = {
        model,
        messages: [{ role: 'system', content: LAB_SYSTEM_PROMPT }, ...messages]
    };
    
    // Use the correct parameter name based on model
    if (useNewTokenParam) {
        requestBody.max_completion_tokens = maxTokens;
    } else {
        requestBody.max_tokens = maxTokens;
    }
    
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(requestBody)
    });
    
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error?.message || `API error: ${response.status}`);
    }
    
    const data = await response.json();
    return data.choices[0].message.content;
}

// ============================================
// Image Handling
// ============================================
function handleFileSelect(event) {
    const file = event.target.files[0];
    if (file) processImage(file);
}

function processImage(file) {
    if (!file.type.startsWith('image/')) {
        showToast('Please select an image file', 'error');
        return;
    }
    if (file.size > 20 * 1024 * 1024) {
        showToast('Image must be less than 20MB', 'error');
        return;
    }
    
    const reader = new FileReader();
    reader.onload = (e) => {
        selectedImageData = e.target.result;
        showImagePreview(selectedImageData);
    };
    reader.readAsDataURL(file);
}

function showImagePreview(dataUrl) {
    document.getElementById('previewImage').src = dataUrl;
    document.getElementById('imagePreview').classList.add('show');
}

function clearImagePreview() {
    selectedImageData = null;
    document.getElementById('imagePreview').classList.remove('show');
    document.getElementById('fileInput').value = '';
}

function setupDragAndDrop() {
    const dropZone = document.querySelector('.content');
    if (!dropZone) return;
    
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => { e.preventDefault(); e.stopPropagation(); }, false);
    });
    
    dropZone.addEventListener('drop', (e) => {
        const files = e.dataTransfer.files;
        if (files.length > 0) processImage(files[0]);
    });
}

// ============================================
// Export
// ============================================
function toggleExportMenu() {
    document.getElementById('exportModal').classList.add('show');
}

function closeExportModal() {
    document.getElementById('exportModal').classList.remove('show');
}

async function exportCurrentChatPDF() {
    closeExportModal();
    if (!currentConversationId) {
        showToast('No conversation selected', 'error');
        return;
    }
    
    try {
        const conv = await db.conversations.get(currentConversationId);
        const msgs = await db.messages.where('conversationId').equals(currentConversationId).sortBy('timestamp');
        if (msgs.length === 0) {
            showToast('No messages to export', 'error');
            return;
        }
        await generatePDF([{ conversation: conv, messages: msgs }], conv.title);
        showToast('PDF exported', 'success');
    } catch (e) {
        showToast('Export failed', 'error');
    }
}

async function exportAllChatsPDF() {
    closeExportModal();
    try {
        const convs = await db.conversations.where('userId').equals(currentUser.id).toArray();
        if (convs.length === 0) {
            showToast('No conversations to export', 'error');
            return;
        }
        
        const allChats = [];
        for (const conv of convs) {
            const msgs = await db.messages.where('conversationId').equals(conv.id).sortBy('timestamp');
            if (msgs.length > 0) allChats.push({ conversation: conv, messages: msgs });
        }
        await generatePDF(allChats, 'All Experiments');
        showToast('PDF exported', 'success');
    } catch (e) {
        showToast('Export failed', 'error');
    }
}

async function generatePDF(chats, title) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 20;
    const contentWidth = pageWidth - (margin * 2);
    let y = 20;
    
    // Helper function to check and add new page
    function checkNewPage(neededHeight) {
        if (y + neededHeight > pageHeight - 20) {
            doc.addPage();
            y = 20;
            return true;
        }
        return false;
    }
    
    // Title Page Header
    doc.setFillColor(99, 102, 241);
    doc.rect(0, 0, pageWidth, 45, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('Lab Experiment Analyzer', margin, 20);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'normal');
    doc.text(`Export: ${title}`, margin, 32);
    
    y = 60;
    doc.setTextColor(100, 100, 100);
    doc.setFontSize(10);
    doc.text(`User: ${currentUser.fullName || currentUser.username}`, margin, y);
    y += 6;
    doc.text(`Date: ${new Date().toLocaleString()}`, margin, y);
    y += 6;
    
    let totalMessages = 0;
    let totalImages = 0;
    chats.forEach(chat => {
        totalMessages += chat.messages.length;
        chat.messages.forEach(msg => { if (msg.imageData) totalImages++; });
    });
    doc.text(`Total Conversations: ${chats.length}`, margin, y);
    y += 6;
    doc.text(`Total Messages: ${totalMessages}`, margin, y);
    y += 6;
    doc.text(`Total Images: ${totalImages}`, margin, y);
    y += 20;
    
    // Process each conversation
    for (const { conversation, messages } of chats) {
        checkNewPage(40);
        
        // Conversation header
        doc.setFillColor(240, 240, 250);
        doc.roundedRect(margin, y, contentWidth, 18, 3, 3, 'F');
        doc.setTextColor(99, 102, 241);
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text(conversation.title.substring(0, 60), margin + 5, y + 12);
        y += 25;
        
        // Process messages
        for (const msg of messages) {
            const isUser = msg.role === 'user';
            
            checkNewPage(30);
            
            // Role label
            doc.setFontSize(9);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(isUser ? 99 : 100, isUser ? 102 : 100, isUser ? 241 : 100);
            doc.text(isUser ? 'Student:' : 'AI Assistant:', margin, y);
            y += 6;
            
            // Image if present
            if (msg.imageData) {
                try {
                    checkNewPage(55);
                    
                    // Determine image format from data URL
                    let imgFormat = 'JPEG';
                    if (msg.imageData.includes('image/png')) {
                        imgFormat = 'PNG';
                    } else if (msg.imageData.includes('image/gif')) {
                        imgFormat = 'GIF';
                    }
                    
                    // Add the image
                    const imgWidth = 60;
                    const imgHeight = 45;
                    doc.addImage(msg.imageData, imgFormat, margin, y, imgWidth, imgHeight);
                    y += imgHeight + 5;
                } catch (imgError) {
                    console.warn('Could not add image to PDF:', imgError);
                    doc.setTextColor(150, 150, 150);
                    doc.setFontSize(9);
                    doc.setFont('helvetica', 'italic');
                    doc.text('[Image could not be embedded]', margin, y);
                    y += 6;
                }
            }
            
            // Message content
            if (msg.content) {
                doc.setTextColor(50, 50, 50);
                doc.setFontSize(10);
                doc.setFont('helvetica', 'normal');
                
                const lines = doc.splitTextToSize(msg.content, contentWidth);
                for (const line of lines) {
                    checkNewPage(6);
                    doc.text(line, margin, y);
                    y += 5;
                }
            }
            
            // Timestamp
            doc.setTextColor(150, 150, 150);
            doc.setFontSize(8);
            doc.text(formatTime(new Date(msg.timestamp)), margin, y);
            y += 10;
        }
        
        y += 10;
    }
    
    // Add page numbers
    const totalPages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setTextColor(150, 150, 150);
        doc.setFontSize(8);
        doc.text(`Page ${i} of ${totalPages} - Lab Experiment Analyzer`, pageWidth / 2, pageHeight - 10, { align: 'center' });
    }
    
    // Generate filename and save
    const sanitizedTitle = title.replace(/[^a-z0-9]/gi, '_').substring(0, 30);
    const dateStr = new Date().toISOString().split('T')[0];
    doc.save(`lab-analyzer-${sanitizedTitle}-${dateStr}.pdf`);
}

async function exportDataJSON() {
    closeExportModal();
    try {
        const convs = await db.conversations.where('userId').equals(currentUser.id).toArray();
        const messages = [];
        for (const conv of convs) {
            const msgs = await db.messages.where('conversationId').equals(conv.id).toArray();
            messages.push(...msgs);
        }
        
        const data = { version: 1, date: new Date().toISOString(), user: currentUser.username, conversations: convs, messages };
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `lab-analyzer-backup-${new Date().toISOString().split('T')[0]}.json`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('JSON exported', 'success');
    } catch (e) {
        showToast('Export failed', 'error');
    }
}

// ============================================
// UI Helpers
// ============================================
function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendMessage();
    }
}

function autoResizeTextarea() {
    const textarea = document.getElementById('messageInput');
    if (!textarea) return;
    textarea.addEventListener('input', function() {
        this.style.height = 'auto';
        this.style.height = Math.min(this.scrollHeight, 150) + 'px';
    });
}

function showToast(message, type = 'info') {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = `toast ${type} show`;
    setTimeout(() => toast.classList.remove('show'), 3000);
}

function formatDate(date) {
    const now = new Date();
    const diff = Math.floor((now - date) / (1000 * 60 * 60 * 24));
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    if (diff < 7) return `${diff} days ago`;
    return date.toLocaleDateString();
}

function formatTime(date) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatMessageContent(content) {
    return escapeHtml(content).replace(/\n/g, '<br>');
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Close modals on escape
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeAdminPanel();
        closeUserModal();
        closeLogoutModal();
        closeExportModal();
    }
});

// Close modals on overlay click
document.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-overlay')) {
        e.target.classList.remove('show');
    }
});
