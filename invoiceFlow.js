// ============================================================
// Сценарий «Создать счет» (PayKeeper) для бота инженеров.
// Шаги: сумма → фамилия и имя клиента → телефон → номер договора →
// действие (e-mail / QR / ссылка). На каждом шаге есть кнопка «Назад».
// Счёт в PayKeeper создаётся при выборе действия, а не раньше: так при
// возврате «Назад» и правке данных не остаётся лишних счетов.
// ============================================================

const paykeeper = require("./paykeeper");

const BACK = "Назад";
const BTN_EMAIL = "Отправить на e-mail";
const BTN_QR = "Создать QR";
const BTN_LINK = "Создать ссылку на оплату";
const ACTION_BUTTONS = [BTN_EMAIL, BTN_QR, BTN_LINK, BACK];

const STEPS = ["amount", "name", "phone", "contract", "actions", "email"];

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

const PREVIOUS = { name: "amount", phone: "name", contract: "phone", actions: "contract", email: "actions" };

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
        `Услуга: Оплата по договору ${d.contract}\n\n` +
        "Выберите действие:",
      ACTION_BUTTONS
    );
    return;
  }

  await send(PROMPTS[step], [BACK]);
}

// ---------- счёт ----------

// Возвращает счёт; создаёт новый, если счёта ещё нет или нужен другой e-mail.
async function ensureInvoice(flow, email) {
  const d = flow.data;

  if (d.invoice && (!email || d.invoice.email === email)) {
    return d.invoice;
  }

  const old = d.invoice;
  const created = await paykeeper.createInvoice({
    amount: d.amount,
    clientName: d.clientName,
    phone: d.phone,
    contract: d.contract,
    email: email || ""
  });

  d.invoice = { id: created.id, url: created.url, email: email || "" };
  console.log(`[Счёт] создан счёт ${created.id} на ${d.amount} ₽, договор ${d.contract}`);

  if (old) {
    paykeeper
      .revokeInvoice(old.id)
      .catch((error) => console.error(`[Счёт] не удалось отозвать прежний счёт ${old.id}:`, error.message));
  }

  return d.invoice;
}

// QR-код со ссылкой на оплату. Библиотека подключается при первом использовании,
// чтобы её отсутствие не мешало запуску бота.
async function makeQr(url) {
  const QRCode = require("qrcode");

  return QRCode.toBuffer(url, { type: "png", width: 600, margin: 2 });
}

async function doAction(ctx, flow, text) {
  const { send, sendImage } = ctx;

  if (text === BTN_EMAIL) {
    await ask(send, flow, "email");
    return;
  }

  if (text === BTN_LINK || text === BTN_QR) {
    let invoice;

    try {
      invoice = await ensureInvoice(flow, "");
    } catch (error) {
      console.error("[Счёт] ошибка создания счёта:", error.message);
      await send(`❌ Не удалось создать счёт: ${error.message}\nПопробуйте ещё раз или обратитесь к администратору.`, ACTION_BUTTONS);
      return;
    }

    if (text === BTN_LINK) {
      await send(`Ссылка на оплату (${money(flow.data.amount)}):\n${invoice.url}`, ACTION_BUTTONS);
      return;
    }

    try {
      const png = await makeQr(invoice.url);

      await sendImage(png, "qr-oplata.png");
      await send(`QR-код для оплаты (${money(flow.data.amount)}). Ссылка на оплату:\n${invoice.url}`, ACTION_BUTTONS);
    } catch (error) {
      console.error("[Счёт] не удалось отправить QR:", error.message);
      await send(
        `⚠️ Не удалось отправить QR-код. Ссылка на оплату (${money(flow.data.amount)}):\n${invoice.url}`,
        ACTION_BUTTONS
      );
    }

    return;
  }

  await send("Выберите действие кнопкой.", ACTION_BUTTONS);
}

async function sendByEmail(ctx, flow, email) {
  const { send } = ctx;

  try {
    const invoice = await ensureInvoice(flow, email);

    await paykeeper.sendInvoice(invoice.id);
    flow.step = "actions";
    await send(`✅ Счёт отправлен на ${email}.`, ACTION_BUTTONS);
  } catch (error) {
    console.error("[Счёт] ошибка отправки на e-mail:", error.message);
    flow.step = "actions";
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
async function handle({ userKey, text, send, sendImage, onExit }) {
  const flow = flows.get(userKey);

  if (!flow) {
    return false;
  }

  const input = String(text || "").trim();
  const ctx = { send, sendImage };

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

    case "email": {
      const email = parseEmail(input);

      if (!email) {
        await send("Введите корректный адрес электронной почты, например name@mail.ru", [BACK]);
        return true;
      }

      await sendByEmail(ctx, flow, email);
      return true;
    }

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
