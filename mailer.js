// ============================================================
// Отправка писем через почтовый сервер компании (SMTP).
// Настройки (переменные окружения, в код не записываются):
//   SMTP_HOST      — например mail.nzlmk.ru
//   SMTP_PORT      — например 465 (SSL)
//   SMTP_USER      — логин (адрес почты, с которой уходят письма)
//   SMTP_PASSWORD  — пароль
//   SMTP_FROM      — необязательно: адрес/имя отправителя (по умолчанию SMTP_USER)
//   SMTP_ALLOW_SELF_SIGNED — "1", если у почтового сервера самоподписанный сертификат
// ============================================================

function settings() {
  const host = String(process.env.SMTP_HOST || "").trim();
  const user = process.env.SMTP_USER || "";
  const password = process.env.SMTP_PASSWORD || "";
  const port = Number(process.env.SMTP_PORT || 465);

  if (!host || !user || !password) {
    throw new Error("Почта не настроена (SMTP_HOST / SMTP_USER / SMTP_PASSWORD)");
  }

  return { host, user, password, port, from: process.env.SMTP_FROM || user };
}

function createTransport() {
  const cfg = settings();
  const nodemailer = require("nodemailer");

  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465, // 465 — SSL сразу; иначе STARTTLS
    auth: { user: cfg.user, pass: cfg.password },
    // SMTP_ALLOW_SELF_SIGNED=1 — почтовый сервер с самоподписанным сертификатом
    // (по умолчанию сертификат проверяется строго).
    tls: { rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED !== "1" },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 30000
  });
}

// attachments — как в nodemailer: [{ filename, content: Buffer, contentType }]
// transport можно подменить (для проверок).
async function sendMail({ to, subject, text, attachments }, transport) {
  const cfg = settings();
  const mailer = transport || createTransport();

  return mailer.sendMail({ from: cfg.from, to, subject, text, attachments });
}

module.exports = { sendMail };
