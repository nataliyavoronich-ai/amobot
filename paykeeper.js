// ============================================================
// PayKeeper — JSON API (счета на оплату)
// Документация: https://docs.paykeeper.ru/dokumentatsiya-json-api/
// Настройки (переменные окружения, в код не записываются):
//   PAYKEEPER_SERVER   — адрес вашего сервера, например https://company.server.paykeeper.ru
//   PAYKEEPER_USER     — логин пользователя PayKeeper
//   PAYKEEPER_PASSWORD — пароль
// ============================================================

const axios = require("axios");

const TOKEN_TTL_MS = 6 * 60 * 60 * 1000; // PayKeeper меняет токен раз в 24 часа

let cachedToken = null;
let cachedTokenAt = 0;

function settings() {
  const server = String(process.env.PAYKEEPER_SERVER || "").trim().replace(/\/+$/, "");
  const user = process.env.PAYKEEPER_USER || "";
  const password = process.env.PAYKEEPER_PASSWORD || "";

  if (!server || !user || !password) {
    throw new Error("PayKeeper не настроен (PAYKEEPER_SERVER / PAYKEEPER_USER / PAYKEEPER_PASSWORD)");
  }

  return { server, user, password };
}

function authHeader({ user, password }) {
  return "Basic " + Buffer.from(`${user}:${password}`).toString("base64");
}

function failMessage(data) {
  if (data && data.result === "fail") {
    return data.msg || "неизвестная ошибка";
  }

  return null;
}

async function getToken(force) {
  if (!force && cachedToken && Date.now() - cachedTokenAt < TOKEN_TTL_MS) {
    return cachedToken;
  }

  const cfg = settings();
  const response = await axios.get(`${cfg.server}/info/settings/token/`, {
    headers: { Authorization: authHeader(cfg) },
    timeout: 30000,
    validateStatus: () => true
  });

  if (response.status !== 200 || !response.data || !response.data.token) {
    throw new Error(
      `PayKeeper: не получен токен (HTTP ${response.status}). Проверьте адрес сервера, логин и пароль.`
    );
  }

  cachedToken = response.data.token;
  cachedTokenAt = Date.now();

  return cachedToken;
}

// POST-запрос с токеном безопасности; при ошибке токена получаем новый и повторяем один раз.
async function post(path, fields) {
  const cfg = settings();

  async function attempt(force) {
    const token = await getToken(force);
    const body = new URLSearchParams();

    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null && value !== "") {
        body.append(key, String(value));
      }
    }

    body.append("token", token);

    return axios.post(`${cfg.server}${path}`, body.toString(), {
      headers: {
        Authorization: authHeader(cfg),
        "Content-Type": "application/x-www-form-urlencoded"
      },
      timeout: 30000,
      validateStatus: () => true
    });
  }

  let response = await attempt(false);

  if (response.status >= 400 || (failMessage(response.data) || "").toLowerCase().includes("token")) {
    response = await attempt(true);
  }

  const fail = failMessage(response.data);

  if (response.status >= 400 || fail) {
    throw new Error(`PayKeeper ${path}: ${fail || "HTTP " + response.status}`);
  }

  return response.data;
}

// Создать счёт. Срок действия не передаём — счёт без ограничения срока.
// Возвращает { id, url }.
async function createInvoice({ amount, clientName, phone, contract, email }) {
  const serviceName = `Оплата по договору ${contract}`;
  const data = await post("/change/invoice/preview/", {
    pay_amount: Number(amount).toFixed(2),
    clientid: clientName,
    orderid: contract,
    service_name: JSON.stringify({ service_name: serviceName, lang: "ru" }),
    client_phone: phone,
    client_email: email
  });

  if (!data || !data.invoice_id) {
    throw new Error("PayKeeper не вернул номер счёта");
  }

  return { id: String(data.invoice_id), url: billUrl(data.invoice_id) };
}

// Ссылка на оплату: https://<сервер PayKeeper>/bill/<номер счёта>/
function billUrl(invoiceId) {
  return `${settings().server}/bill/${invoiceId}/`;
}

// Отправить счёт на e-mail, указанный при создании.
async function sendInvoice(invoiceId) {
  await post("/change/invoice/send/", { id: invoiceId });
}

// Отозвать счёт (используется, когда счёт пришлось создать заново).
async function revokeInvoice(invoiceId) {
  await post("/change/invoice/revoke/", { id: invoiceId });
}

module.exports = { createInvoice, sendInvoice, revokeInvoice, billUrl };
