// ============================================================
// Сценарий «Создать счет» (PayKeeper) для бота инженеров.
// Шаги: сумма → фамилия и имя клиента → телефон → e-mail → номер договора →
// действие (отправить счёт на e-mail / QR / QR на e-mail). На каждом шаге есть кнопка «Назад».
// Счёт в PayKeeper создаётся при выборе действия, а не раньше: так при
// возврате «Назад» и правке данных не остаётся лишних счетов. E-mail клиента
// спрашивается всегда, поэтому счёт создаётся один раз сразу с почтой.
// ============================================================

const paykeeper = require("./paykeeper");
const mailer = require("./mailer");

const BACK = "Назад";
const BTN_EMAIL = "Отправить счет на e-mail";
const BTN_QR = "Создать QR";
const BTN_QR_LINK = "Создать ссылку на QR";
const BTN_QR_EMAIL = "Отправить QR на e-mail";
const ACTION_BUTTONS = [BTN_EMAIL, BTN_QR, BTN_QR_LINK, BTN_QR_EMAIL, BACK];

const STEPS = ["amount", "name", "phone", "email", "contract", "actions"];

// Состояние по пользователям (в памяти процесса, как и у остальных сценариев бота).
const flows = new Map();

function isActive(userKey) {
  return flows.has(userKey);
}

function reset(userKey) {
  flows.delete(userKey);
}

function money(amount) {
  return `${Number(amount).toLocaleString("ru-RU")} ₽`;
}

// ---------- проверка ввода ----------

function parseAmount(text) {
  if (!/^\d+$/.test(text)) {
    return null;
  }

  const value = Number(text);

  return value > 0 && value <= 99999999 ? value : null;
}

// 8XXXXXXXXXX или +7XXXXXXXXXX (допустимы пробелы, скобки, дефисы) → +7XXXXXXXXXX
function parsePhone(text) {
  const compact = text.replace(/[\s()\-]/g, "");
  const match = /^(?:\+7|8)(\d{10})$/.exec(compact);

  return match ? `+7${match[1]}` : null;
}

// Буквы (любые), цифры и «/».
function parseContract(text) {
  return /^[\p{L}\d/]+$/u.test(text) && text.length <= 50 ? text : null;
}

function parseEmail(text) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text) && text.length <= 100 ? text : null;
}

// ---------- вопросы шагов ----------

const PROMPTS = {
  amount: "Сумма к оплате:",
  name: "Фамилия Имя клиента:",
  phone: "Телефон:",
  contract: "Номер договора:",
  email: "E-mail клиента:"
};

const PREVIOUS = { name: "amount", phone: "name", email: "phone", contract: "email", actions: "contract" };

async function ask(send, flow, step) {
  flow.step = step;

  if (step === "actions") {
    const d = flow.data;

    await send(
      "Данные для счёта:\n" +
        `Сумма: ${money(d.amount)}\n` +
        `Клиент: ${d.clientName}\n` +
        `Телефон: ${d.phone}\n` +
        `Договор: ${d.contract}\n` +
        `E-mail: ${d.email}\n` +
        `Услуга: Оплата по договору ${d.contract}\n\n` +
        "Выберите действие:",
      ACTION_BUTTONS
    );
    return;
  }

  await send(PROMPTS[step], [BACK]);
}

// ---------- счёт ----------

// Возвращает счёт; создаёт его при первом обращении (e-mail клиента уже известен).
async function ensureInvoice(flow) {
  const d = flow.data;

  if (d.invoice) {
    return d.invoice;
  }

  const created = await paykeeper.createInvoice({
    amount: d.amount,
    clientName: d.clientName,
    phone: d.phone,
    contract: d.contract,
    email: d.email
  });

  d.invoice = { id: created.id, url: created.url };
  console.log(`[Счёт] создан счёт ${created.id} на ${d.amount} ₽, договор ${d.contract}`);

  return d.invoice;
}

// QR-код со ссылкой на оплату. Библиотека подключается при первом использовании,
// чтобы её отсутствие не мешало запуску бота.
async function makeQr(url) {
  const QRCode = require("qrcode");

  return QRCode.toBuffer(url, { type: "png", width: 600, margin: 2 });
}

// Ссылка на картинку QR: файл публикуется один раз на счёт (ctx.publishQr загружает
// картинку на Яндекс.Диск и возвращает публичную ссылку).
async function ensureQrLink(ctx, flow, png) {
  const d = flow.data;

  if (d.qrLink) {
    return d.qrLink;
  }

  if (typeof ctx.publishQr !== "function") {
    throw new Error("публикация QR не настроена");
  }

  d.qrLink = await ctx.publishQr(png, d.contract);

  return d.qrLink;
}

async function doAction(ctx, flow, text) {
  const { send, sendImage } = ctx;

  if (text === BTN_EMAIL) {
    await sendByEmail(ctx, flow);
    return;
  }

  if (text === BTN_QR) {
    let invoice;

    try {
      invoice = await ensureInvoice(flow);
    } catch (error) {
      console.error("[Счёт] ошибка создания счёта:", error.message);
      await send(`❌ Не удалось создать счёт: ${error.message}\nПопробуйте ещё раз или обратитесь к администратору.`, ACTION_BUTTONS);
      return;
    }

    try {
      const png = await makeQr(invoice.url);

      await sendImage(png, "qr-oplata.png");

      let qrLink = "";

      try {
        qrLink = await ensureQrLink(ctx, flow, png);
      } catch (linkError) {
        console.error("[Счёт] не удалось получить ссылку на QR:", linkError.message);
      }

      if (qrLink) {
        await send(`QR-код для оплаты (${money(flow.data.amount)}). Ссылка на QR:\n${qrLink}`, ACTION_BUTTONS);
      } else {
        // Запасной вариант: ссылку на QR получить не удалось — даём ссылку на оплату.
        await send(`QR-код для оплаты (${money(flow.data.amount)}). Ссылка на оплату:\n${invoice.url}`, ACTION_BUTTONS);
      }
    } catch (error) {
      console.error("[Счёт] не удалось отправить QR:", error.message);
      await send(
        `⚠️ Не удалось отправить QR-код. Ссылка на оплату (${money(flow.data.amount)}):\n${invoice.url}`,
        ACTION_BUTTONS
      );
    }

    return;
  }

  if (text === BTN_QR_LINK) {
    try {
      const invoice = await ensureInvoice(flow);
      const png = await makeQr(invoice.url);
      const qrLink = await ensureQrLink(ctx, flow, png);

      await send(`Ссылка на QR для оплаты (${money(flow.data.amount)}):\n${qrLink}`, ACTION_BUTTONS);
    } catch (error) {
      console.error("[Счёт] ошибка создания ссылки на QR:", error.message);
      await send(`❌ Не удалось создать ссылку на QR: ${error.message}`, ACTION_BUTTONS);
    }

    return;
  }

  if (text === BTN_QR_EMAIL) {
    await sendQrByEmail(ctx, flow);
    return;
  }

  await send("Выберите действие кнопкой.", ACTION_BUTTONS);
}

// Отдельное письмо клиенту: тема «QR на оплату по договору {номер}», во вложении картинка QR.
async function sendQrByEmail(ctx, flow) {
  const { send } = ctx;
  const d = flow.data;

  try {
    const invoice = await ensureInvoice(flow);
    const png = await makeQr(invoice.url);

    await mailer.sendMail({
      to: d.email,
      subject: `QR на оплату по договору ${d.contract}`,
      text:
        `Здравствуйте!\n\nВо вложении QR-код для оплаты по договору ${d.contract} на сумму ${money(d.amount)}.\n` +
        "Наведите камеру телефона на QR-код или отсканируйте его в приложении банка.",
      attachments: [{ filename: "qr-oplata.png", content: png, contentType: "image/png" }]
    });

    console.log(`[Счёт] QR по договору ${d.contract} отправлен на почту клиента`);
    await send(`✅ QR отправлен на ${d.email}.`, ACTION_BUTTONS);
  } catch (error) {
    console.error("[Счёт] ошибка отправки QR на e-mail:", error.message);
    await send(`❌ Не удалось отправить QR на e-mail: ${error.message}`, ACTION_BUTTONS);
  }
}

async function sendByEmail(ctx, flow) {
  const { send } = ctx;
  const email = flow.data.email;

  try {
    const invoice = await ensureInvoice(flow);

    await paykeeper.sendInvoice(invoice.id);
    await send(`✅ Счёт отправлен на ${email}.`, ACTION_BUTTONS);
  } catch (error) {
    console.error("[Счёт] ошибка отправки на e-mail:", error.message);
    await send(`❌ Не удалось отправить счёт на e-mail: ${error.message}`, ACTION_BUTTONS);
  }
}

// ---------- вход ----------

async function start(userKey, send) {
  const flow = { step: "amount", data: {} };

  flows.set(userKey, flow);
  await ask(send, flow, "amount");
}

// Возвращает true, если сообщение обработано сценарием.
// onExit() вызывается при «Назад» с первого шага — вернуть главное меню.
async function handle({ userKey, text, send, sendImage, publishQr, onExit }) {
  const flow = flows.get(userKey);

  if (!flow) {
    return false;
  }

  const input = String(text || "").trim();
  const ctx = { send, sendImage, publishQr };

  if (input === BACK) {
    const previous = PREVIOUS[flow.step];

    if (!previous) {
      flows.delete(userKey);
      await onExit();
      return true;
    }

    // Вернулись из шага действий — данные могут измениться, счёт создадим заново.
    if (flow.step === "actions" && flow.data.invoice) {
      const old = flow.data.invoice;

      flow.data.invoice = null;
      flow.data.qrLink = null;
      paykeeper.revokeInvoice(old.id).catch(() => {});
    }

    await ask(send, flow, previous);
    return true;
  }

  switch (flow.step) {
    case "amount": {
      const amount = parseAmount(input);

      if (!amount) {
        await send("Введите сумму только цифрами, без пробелов, букв и других символов. Например: 15000", [BACK]);
        return true;
      }

      flow.data.amount = amount;
      await ask(send, flow, "name");
      return true;
    }

    case "name": {
      if (!input || input.length > 150) {
        await send("Введите фамилию и имя клиента.", [BACK]);
        return true;
      }

      flow.data.clientName = input;
      await ask(send, flow, "phone");
      return true;
    }

    case "phone": {
      const phone = parsePhone(input);

      if (!phone) {
        await send("Введите только номер телефона в формате 89991234567 или +79991234567.", [BACK]);
        return true;
      }

      flow.data.phone = phone;
      await ask(send, flow, "email");
      return true;
    }

    case "email": {
      const email = parseEmail(input);

      if (!email) {
        await send("Введите корректный адрес электронной почты, например name@mail.ru", [BACK]);
        return true;
      }

      flow.data.email = email;
      await ask(send, flow, "contract");
      return true;
    }

    case "contract": {
      const contract = parseContract(input);

      if (!contract) {
        await send("Номер договора может содержать только буквы, цифры и знак «/». Введите корректное значение.", [BACK]);
        return true;
      }

      flow.data.contract = contract;
      await ask(send, flow, "actions");
      return true;
    }

    case "actions":
      await doAction(ctx, flow, input);
      return true;

    default:
      return false;
  }
}

module.exports = {
  start,
  handle,
  isActive,
  reset,
  BUTTON_TEXT: "Создать счет",
  parseAmount,
  parsePhone,
  parseContract,
  parseEmail,
  STEPS
};
