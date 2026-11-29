const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 1111;
const DB_FILE = path.join(__dirname, 'db.json');
const SECRET_FILE = path.join(__dirname, 'secret.json');

let secrets = { adminUser: 'HELM77ZX', adminPass: '' };
if (fs.existsSync(SECRET_FILE)) {
  secrets = JSON.parse(fs.readFileSync(SECRET_FILE, 'utf8'));
}

let db = { users: {}, vouchers: {} };
if (fs.existsSync(DB_FILE)) {
  db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

if (secrets.adminUser && !db.users[secrets.adminUser]) {
  db.users[secrets.adminUser] = {
    username: secrets.adminUser,
    balance: 1000000,
    card: '4276 •••• •••• 0001',
    history: []
  };
  saveDB();
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try { resolve(JSON.parse(body)); } catch { resolve({}); }
    });
  });
}

function checkAdmin(user, pass) {
  return secrets.adminPass && user === secrets.adminUser && pass === secrets.adminPass;
}

function getTime() {
  return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // 1. Вход игрока и проверка админа
  if (url.pathname === '/api/login' && req.method === 'POST') {
    const { username, pass } = await parseBody(req);
    const cleanName = (username || '').trim();
    if (!cleanName) return sendJson(res, 400, { ok: false, error: 'Введите никнейм' });

    if (cleanName === secrets.adminUser && pass !== secrets.adminPass) {
      return sendJson(res, 403, { ok: false, requirePass: true, error: 'Введите пароль администратора' });
    }

    if (!db.users[cleanName]) {
      const last4 = Math.floor(1000 + Math.random() * 9000);
      db.users[cleanName] = {
        username: cleanName,
        balance: 0,
        card: `4276 •••• •••• ${last4}`,
        history: []
      };
      saveDB();
    }

    return sendJson(res, 200, {
      ok: true,
      isAdmin: cleanName === secrets.adminUser,
      user: db.users[cleanName]
    });
  }

  // 2. Получение данных игрока
  if (url.pathname === '/api/user' && req.method === 'GET') {
    const user = db.users[url.searchParams.get('u')];
    if (!user) return sendJson(res, 404, { ok: false });
    return sendJson(res, 200, { ok: true, user });
  }

  // 3. Перевод другому игроку
  if (url.pathname === '/api/transfer' && req.method === 'POST') {
    const { from, to, amount } = await parseBody(req);
    const sum = Number(amount);
    const sender = db.users[from];
    const receiver = db.users[(to || '').trim()];

    if (!sender || !receiver) return sendJson(res, 400, { ok: false, error: 'Получатель не найден' });
    if (from === receiver.username) return sendJson(res, 400, { ok: false, error: 'Нельзя перевести себе' });
    if (sum <= 0 || sender.balance < sum) return sendJson(res, 400, { ok: false, error: 'Недостаточно средств' });

    const time = getTime();
    sender.balance -= sum;
    sender.history.unshift({ title: `Перевод: ${receiver.username}`, amount: `-${sum.toLocaleString('ru-RU')} ₽`, date: time });

    receiver.balance += sum;
    receiver.history.unshift({ title: `От: ${sender.username}`, amount: `+${sum.toLocaleString('ru-RU')} ₽`, date: time });

    saveDB();
    return sendJson(res, 200, { ok: true, user: sender });
  }
  // 4. Активация QR-чека
  if (url.pathname === '/api/redeem' && req.method === 'POST') {
    const { username, code } = await parseBody(req);
    const user = db.users[username];
    const v = db.vouchers[code];

    if (!user) return sendJson(res, 400, { ok: false, error: 'Сначала войдите в аккаунт' });
    if (!v) return sendJson(res, 400, { ok: false, error: 'QR-чек не найден' });
    if (v.usedBy.length >= v.maxUses) return sendJson(res, 400, { ok: false, error: 'Лимит активаций исчерпан' });
    if (v.usedBy.includes(username)) return sendJson(res, 400, { ok: false, error: 'Вы уже активировали этот QR' });
    if (v.targetUser && v.targetUser !== username) {
      return sendJson(res, 403, { ok: false, error: `Чек только для игрока ${v.targetUser}` });
    }

    v.usedBy.push(username);
    const noteText = v.note ? ` (${v.note})` : '';
    user.balance += v.amount;
    user.history.unshift({
      title: `QR от ${v.createdBy}${noteText}`,
      amount: `+${v.amount.toLocaleString('ru-RU')} ₽`,
      date: getTime()
    });

    saveDB();
    return sendJson(res, 200, { ok: true, amount: v.amount, user });
  }

  // 5. Админ API: Получение всех данных
  if (url.pathname === '/api/admin/state' && req.method === 'POST') {
    const { adminUser, adminPass } = await parseBody(req);
    if (!checkAdmin(adminUser, adminPass)) return sendJson(res, 403, { ok: false, error: 'Доступ запрещен' });
    return sendJson(res, 200, { ok: true, users: db.users, vouchers: db.vouchers });
  }

  // 6. Админ API: Изменение баланса игрока
  if (url.pathname === '/api/admin/balance' && req.method === 'POST') {
    const { adminUser, adminPass, targetUser, amount, mode } = await parseBody(req);
    if (!checkAdmin(adminUser, adminPass)) return sendJson(res, 403, { ok: false, error: 'Доступ запрещен' });

    const user = db.users[targetUser];
    const sum = Number(amount);
    if (!user || isNaN(sum)) return sendJson(res, 400, { ok: false, error: 'Неверные данные' });

    const time = getTime();
    if (mode === 'set') {
      user.balance = sum;
      user.history.unshift({ title: 'Коррекция админом', amount: `= ${sum.toLocaleString('ru-RU')} ₽`, date: time });
    } else {
      user.balance += sum;
      const sign = sum >= 0 ? '+' : '';
      user.history.unshift({ title: 'Операция админа', amount: `${sign}${sum.toLocaleString('ru-RU')} ₽`, date: time });
    }

    saveDB();
    return sendJson(res, 200, { ok: true, users: db.users });
  }

  // 7. Админ API: Создание QR-чека
  if (url.pathname === '/api/admin/voucher' && req.method === 'POST') {
    const { adminUser, adminPass, amount, maxUses, targetUser, note } = await parseBody(req);
    if (!checkAdmin(adminUser, adminPass)) return sendJson(res, 403, { ok: false, error: 'Доступ запрещен' });

    const sum = Number(amount);
    const uses = Math.max(1, Number(maxUses) || 1);
    if (sum <= 0) return sendJson(res, 400, { ok: false, error: 'Сумма должна быть больше 0' });

    const code = crypto.randomBytes(5).toString('hex');
    db.vouchers[code] = {
      code,
      amount: sum,
      maxUses: uses,
      usedBy: [],
      targetUser: (targetUser || '').trim() || null,
      createdBy: adminUser,
      note: (note || '').trim(),
      createdAt: Date.now()
    };

    saveDB();
    return sendJson(res, 200, { ok: true, voucher: db.vouchers[code], vouchers: db.vouchers });
  }

  // 8. Админ API: Удаление QR-чека
  if (url.pathname === '/api/admin/delete-voucher' && req.method === 'POST') {
    const { adminUser, adminPass, code } = await parseBody(req);
    if (!checkAdmin(adminUser, adminPass)) return sendJson(res, 403, { ok: false });
    delete db.vouchers[code];
    saveDB();
    return sendJson(res, 200, { ok: true, vouchers: db.vouchers });
  }

  // Раздача HTML страниц
  const page = (url.pathname === '/widget.html' || url.pathname === '/widget') ? 'widget.html' : 'index.html';
  const filePath = path.join(__dirname, 'public', page);

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(content);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Онлайн-банк запущен на порту ${PORT}`);
});
