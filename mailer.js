// ============================================================
// Отправка писем через почтовый сервер компании (SMTP) и сохранение копии
// в папке «Отправленные» (IMAP).
//
// SMTP только доставляет письмо получателю — папку «Отправленные» заполняет
// почтовая программа, а у бота её нет. Поэтому после отправки бот сам кладёт
// точную копию письма в «Отправленные» по IMAP.
//
// Настройки (переменные окружения, в код не записываются):
//   SMTP_HOST      — например mail.nzlmk.ru
//   SMTP_PORT      — например 465 (SSL)
//   SMTP_USER      — логин (адрес почты, с которой уходят письма)
//   SMTP_PASSWORD  — пароль
//   SMTP_FROM      — необязательно: адрес/имя отправителя (по умолчанию SMTP_USER)
//   SMTP_ALLOW_SELF_SIGNED — "1", если у почтового сервера самоподписанный сертификат
//   IMAP_HOST      — необязательно (по умолчанию SMTP_HOST)
//   IMAP_PORT      — необязательно (по умолчанию 993, SSL)
//   IMAP_SENT_FOLDER — необязательно: имя папки «Отправленные», если автоопределение не подошло
//   SAVE_SENT_COPY — "0" отключает сохранение копии (по умолчанию включено)
// ============================================================

function settings() {
  const host = String(process.env.SMTP_HOST || "").trim();
  const user = process.env.SMTP_USER || "";
  const password = process.env.SMTP_PASSWORD || "";
  const port = Number(process.env.SMTP_PORT || 465);

  if (!host || !user || !password) {
    throw new Error("Почта не настроена (SMTP_HOST / SMTP_USER / SMTP_PASSWORD)");
  }

  return {
    host,
    user,
    password,
    port,
    from: process.env.SMTP_FROM || user,
    imapHost: String(process.env.IMAP_HOST || host).trim(),
    imapPort: Number(process.env.IMAP_PORT || 993),
    sentFolder: String(process.env.IMAP_SENT_FOLDER || "").trim(),
    rejectUnauthorized: process.env.SMTP_ALLOW_SELF_SIGNED !== "1"
  };
}

function createTransport() {
  const cfg = settings();
  const nodemailer = require("nodemailer");

  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465, // 465 — SSL сразу; иначе STARTTLS
    auth: { user: cfg.user, pass: cfg.password },
    tls: { rejectUnauthorized: cfg.rejectUnauthorized },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 30000
  });
}

// Собирает письмо целиком (заголовки, текст, вложения) — одно и то же письмо
// уходит получателю и сохраняется в «Отправленные».
function buildRaw(mailOptions) {
  const MailComposer = require("nodemailer/lib/mail-composer");

  return new Promise((resolve, reject) => {
    new MailComposer(mailOptions).compile().build((error, message) => (error ? reject(error) : resolve(message)));
  });
}

// Кладёт копию письма в папку «Отправленные». Не бросает исключений: письмо
// уже доставлено, ошибка здесь только логируется.
async function saveToSent(raw, cfg) {
  if (process.env.SAVE_SENT_COPY === "0") {
    return false;
  }

  let client = null;

  try {
    const { ImapFlow } = require("imapflow");

    client = new ImapFlow({
      host: cfg.imapHost,
      port: cfg.imapPort,
      secure: true,
      auth: { user: cfg.user, pass: cfg.password },
      tls: { rejectUnauthorized: cfg.rejectUnauthorized },
      logger: false,
      socketTimeout: 30000
    });
    client.on("error", () => {});

    await client.connect();

    let folder = cfg.sentFolder;

    if (!folder) {
      const boxes = await client.list();
      const byFlag = boxes.find((box) => box.specialUse === "\\Sent");
      const byName = boxes.find((box) => /^(sent|sent items|sent mail|отправленные|исходящие)$/i.test(box.name));

      folder = (byFlag || byName || {}).path || "Sent";
    }

    await client.append(folder, raw, ["\\Seen"]);
    console.log(`[Почта] копия письма сохранена в папке «${folder}»`);

    return true;
  } catch (error) {
    console.error("[Почта] не удалось сохранить копию в «Отправленные»:", error.message);

    return false;
  } finally {
    if (client) {
      try {
        await client.logout();
      } catch (ignored) {
        // соединение уже закрыто
      }
    }
  }
}

// attachments — как в nodemailer: [{ filename, content: Buffer, contentType }]
// transport и saveCopy можно подменить (для проверок).
async function sendMail({ to, subject, text, attachments }, transport, saveCopy) {
  const cfg = settings();
  const mailer = transport || createTransport();
  const raw = await buildRaw({ from: cfg.from, to, subject, text, attachments });

  // Адрес отправителя для конверта: из SMTP_FROM («Имя <адрес>» или просто адрес), иначе логин.
  const fromMatch = /<([^>]+)>/.exec(cfg.from);
  const envelopeFrom = fromMatch ? fromMatch[1] : cfg.from.includes("@") ? cfg.from : cfg.user;

  await mailer.sendMail({ envelope: { from: envelopeFrom, to: [].concat(to) }, raw });

  // Копия в «Отправленные» — после успешной отправки, не мешает результату.
  await (saveCopy || saveToSent)(raw, cfg);
}

module.exports = { sendMail, buildRaw };
