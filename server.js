const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 1111;

// Состояние банка (в памяти для нулевых задержек)
let bankState = {
  balance: 150000,
  cardNumber: '4276 •••• •••• 8891',
  history: [
    { id: 1, title: 'Пополнение счета', amount: '+150 000 ₽', date: 'Сегодня' }
  ]
};

const server = http.createServer((req, res) => {
  // API для получения данных
  if (req.url === '/api/data' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(bankState));
  }

  // API для перевода средств
  if (req.url === '/api/transfer' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { to, amount } = JSON.parse(body);
        const numAmount = Number(amount);

        if (numAmount > 0 && numAmount <= bankState.balance) {
          bankState.balance -= numAmount;
          bankState.history.unshift({
            id: Date.now(),
            title: `Перевод: ${to || 'Клиент банка'}`,
            amount: `-${numAmount.toLocaleString('ru-RU')} ₽`,
            date: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, state: bankState }));
        }
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Недостаточно средств или неверная сумма' }));
      } catch (e) {
        res.writeHead(400);
        res.end();
      }
    });
    return;
  }

  // Раздача статики (index.html)
  const filePath = path.join(__dirname, 'public', 'index.html');
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(500);
      return res.end('Server Error');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(content);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Онлайн-банк запущен на порту ${PORT}`);
});
