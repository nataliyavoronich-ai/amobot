// ============================================================
// БОТ МОНТАЖНИКОВ — запуск процессов Sensei
// POST https://api.sensei.plus/v1/process/start/{ID процесса}
// Заголовок X-Auth-Sensei-Token, тело {"data":[{"entity_id":<сделка>,"entity_type":1}]}
// Токен — переменная окружения SENSEI_TOKEN (в код не записывается).
// ============================================================

const axios = require("axios");

const PROCESS = {
  WISHES: 72111, // «Доп. хотелки»
  CUSTOMER_ABSENT: 78045 // «Заказчик отсутствует»
};

// true — процесс запущен; false — не запущен (нет токена или ошибка), причина в логе.
async function startProcess(processId, leadId) {
  const token = process.env.SENSEI_TOKEN || "";

  if (!token) {
    console.warn(`[Бот монтажников] SENSEI_TOKEN не задан — процесс ${processId} не запущен.`);
    return false;
  }

  try {
    const response = await axios.post(
      `https://api.sensei.plus/v1/process/start/${processId}`,
      { data: [{ entity_id: Number(leadId), entity_type: 1 }] },
      {
        headers: { "X-Auth-Sensei-Token": token, "Content-Type": "application/json" },
        timeout: 30000,
        validateStatus: () => true
      }
    );

    if (response.status >= 400) {
      console.error(
        `[Бот монтажников] Sensei: процесс ${processId}, сделка ${leadId}: HTTP ${response.status} ` +
          JSON.stringify(response.data).slice(0, 200)
      );
      return false;
    }

    console.log(`[Бот монтажников] Sensei: процесс ${processId} запущен для сделки ${leadId}.`);
    return true;
  } catch (error) {
    console.error(`[Бот монтажников] Sensei: процесс ${processId}: ${error.message}`);
    return false;
  }
}


// ID аккаунта amoCRM (нужен Sensei в заголовке X-Account), кэшируем.
let accountId = null;

async function getAccountId(ctx) {
  if (accountId) {
    return accountId;
  }

  try {
    const response = await ctx.amoCrmGet(`https://${ctx.AMOCRM_SUBDOMAIN}.amocrm.ru/api/v4/account`, {});

    if (response.status === 200 && response.data && response.data.id) {
      accountId = response.data.id;
    }
  } catch (error) {
    console.error("[Бот монтажников] Не удалось получить ID аккаунта amoCRM:", error.message);
  }

  return accountId;
}

// Закрыть задачу через API Sensei (так закрывают задачи боты инженеров и
// проектировщиков): POST /v1/element/task/complete. true — Sensei принял
// закрытие; false — не принял (нет токена/ошибка), причина в логе — тогда
// вызывающий код закрывает задачу напрямую в amoCRM.
async function completeTask(ctx, { leadId, taskId, resultCaption }) {
  const token = process.env.SENSEI_TOKEN || "";

  if (!token) {
    console.warn("[Бот монтажников] SENSEI_TOKEN не задан — задачу закрою напрямую в amoCRM.");
    return false;
  }

  try {
    const headers = { "Content-Type": "application/json", "X-Auth-Sensei-Token": token };
    const account = await getAccountId(ctx);

    if (account) {
      headers["X-Account"] = account;
    }

    const response = await axios.post(
      "https://api.sensei.plus/v1/element/task/complete",
      { entity_id: Number(leadId), entity_type: 1, result_caption: resultCaption, task_id: Number(taskId) },
      { headers, timeout: 30000, validateStatus: () => true }
    );
    const status = response.data && response.data.status;

    if (response.status !== 200 || (status && status !== "success" && status !== 200)) {
      console.error(
        `[Бот монтажников] Sensei не закрыл задачу ${taskId}: HTTP ${response.status} ` +
          JSON.stringify(response.data).slice(0, 200)
      );
      return false;
    }

    console.log(`[Бот монтажников] Sensei: задача ${taskId} закрыта с результатом «${resultCaption}».`);
    return true;
  } catch (error) {
    console.error(`[Бот монтажников] Sensei: задача ${taskId}: ${error.message}`);
    return false;
  }
}

module.exports = { PROCESS, startProcess, completeTask };
