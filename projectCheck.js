// ============================================================
// Сценарий «Проверить проект» для бота инженеров.
// Задачи amoCRM «Контроль пр-ка» → выбор сделки → карточка со ссылкой на проект →
// результат (верно / субподряд / правки / отказ) → закрытие задачи через Sensei →
// (если сделка в статусе «Отправлено на проектирование») ожидание задачи
// «Отправить проект» и выбор способа отправки клиенту.
//
// Все обращения к amoCRM/Sensei идут через переданный ctx (функции server.js),
// поэтому модуль проверяется на заглушках (projectCheck.test.js).
// ============================================================

const TASK_TYPE_CONTROL = 1874556; // «Контроль пр-ка»
const TASK_TYPE_SEND_PROJECT = 1227333; // «Отправить проект»
const PROJECT_LINK_FIELD_ID = 543250; // «Проект для согласования pdf» (текст)
// «Отправлено на проектирование»: воронка металл / воронка дерево
const SENT_TO_DESIGN_STATUS_IDS = [11870326, 14750986];
// «Инженер отправил проект»: два статуса. В них, как и в «Отправлено на проектирование»,
// показывается кнопка «Проект верный, субподряд».
const ENGINEER_SENT_STATUS_IDS = [11363691, 29294016];
const SUBCONTRACT_STATUS_IDS = [...SENT_TO_DESIGN_STATUS_IDS, ...ENGINEER_SENT_STATUS_IDS];

const BTN = {
  OK: "Проект сделан верно",
  SUBCONTRACT: "Проект верный, субподряд",
  FIX: "Нужны правки в проект",
  REFUSE: "Категорический отказ",
  MANUAL: "Отправлю вручную",
  WHATSAPP: "Отправить шаблон WhatsApp",
  EMAIL: "Отправить шаблон e-mail"
};

// Результаты задач в Sensei (result_caption). Должны совпадать с названиями
// результатов в настройках задач Sensei.
const RESULT = {
  OK: "Проект сделан верно",
  SUBCONTRACT: "Проект сделан верно, отправить на субподряд",
  FIX: "Нужны правки в проект",
  REFUSE: "Категорический отказ",
  MANUAL: "Отправлю вручную",
  WHATSAPP: "Отправить шаблон WhatsApp",
  EMAIL: "Отправить шаблон e-mail"
};

// Кнопки, после которых сначала запрашивается комментарий (он сохраняется в сделке
// обычным примечанием), и только потом закрывается задача с этим результатом.
const COMMENT_PROMPT = {
  [BTN.FIX]: "Укажите комментарий для проектировщика",
  [BTN.REFUSE]: "Укажите комментарий для менеджера"
};

const SEND_BUTTONS = [BTN.MANUAL, BTN.WHATSAPP, BTN.EMAIL, BTN.REFUSE];
const SEND_RESULTS = {
  [BTN.MANUAL]: RESULT.MANUAL,
  [BTN.WHATSAPP]: RESULT.WHATSAPP,
  [BTN.EMAIL]: RESULT.EMAIL,
  [BTN.REFUSE]: RESULT.REFUSE
};

// Состояние по пользователям (в памяти процесса, как у остальных сценариев бота).
const states = new Map();

function isActive(userKey) {
  return states.has(userKey);
}

function reset(userKey) {
  states.delete(userKey);
}

function isSentToDesign(statusId) {
  return SENT_TO_DESIGN_STATUS_IDS.includes(Number(statusId));
}

// Нужна ли кнопка «Проект верный, субподряд» для сделки в этом статусе.
function canSubcontract(statusId) {
  return SUBCONTRACT_STATUS_IDS.includes(Number(statusId));
}

// ---------- форматирование (сообщения отправляются с markdown: true) ----------

function createFormat(ctx) {
  const safe = (value) => ctx.sanitizeForMarkdown(value || "—");

  return {
    value: safe,
    address: (value) => `\`${safe(value)}\``,
    field: (label, value) => `*${label}:* **${safe(value)}**`,
    monoField: (label, value) => `*${label}:* \`${safe(value)}\``,
    // Ссылка — «сырым» адресом: amoMessenger сам делает её кликабельной.
    linkField: (label, url) => `*${label}:* ${url || "—"}`
  };
}

function formatLine(f, item, index) {
  return (
    `${index + 1}. ` +
    `Дата замера: ${f.value(item.measure_date)}; ` +
    `Адрес замера: ${f.address(item.address)}; ` +
    `Ответственный менеджер: ${f.value(item.manager_name)}; ` +
    `Бюджет: ${f.value(item.budget)}; ` +
    `Скидка ОП: ${f.value(item.discount)}; ` +
    `Продукт: ${f.value(item.product)}; ` +
    `Имя клиента: ${f.value(item.contact_name)}; ` +
    `№ телефона (-ов) клиента: ${f.value(item.contact_phones)}; ` +
    `№ договора: ${f.value(item.contract_number)}; ` +
    `Ссылка на сделку: ${item.lead_link}; ` +
    `Ссылка на проект: ${item.project_link || "—"}\n\n`
  );
}

function formatCard(f, item) {
  return (
    `${f.field("Дата замера", item.measure_date)}\n` +
    `${f.monoField("Адрес замера", item.address)}\n` +
    `${f.field("Ответственный менеджер", item.manager_name)}\n` +
    `${f.field("Бюджет", item.budget)}\n` +
    `${f.field("Скидка ОП", item.discount)}\n` +
    `${f.field("Продукт", item.product)}\n` +
    `${f.field("Имя клиента", item.contact_name)}\n` +
    `${f.field("№ телефона (-ов) клиента", item.contact_phones)}\n` +
    `${f.field("№ договора", item.contract_number)}\n` +
    `${f.linkField("Ссылка на сделку", item.lead_link)}\n` +
    `${f.linkField("Ссылка на проект", item.project_link)}`
  );
}

// ---------- поиск ----------

// Параллельная обработка списка не более `limit` элементов одновременно, порядок результатов сохраняется.
async function mapLimit(list, limit, fn) {
  const results = new Array(list.length);
  let next = 0;

  async function worker() {
    while (next < list.length) {
      const index = next++;
      results[index] = await fn(list[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));

  return results;
}

// Сколько запросов к amoCRM делаем одновременно (лимит amoCRM — около 7 в секунду).
const AMO_CONCURRENCY = 3; // меньше одновременных запросов — реже ответ 429 от amoCRM

// Карточка по уже загруженной сделке: контакт и ответственный запрашиваются только здесь —
// то есть только для сделок нужного инженера, а не для всех задач подряд.
async function loadItem(ctx, task, lead) {
  let contactName = "";
  let contactPhones = [];
  const contactId = ctx.getMainContactId(lead);

  if (contactId) {
    const contact = await ctx.getContact(contactId);

    if (contact) {
      contactName = contact.name || "";
      contactPhones = ctx.getContactPhones(contact);
    }
  }

  return {
    lead,
    item: {
      task_id: Number(task.id),
      lead_id: Number(task.entity_id),
      status_id: Number(lead.status_id),
      lead_link: `https://${ctx.AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${task.entity_id}`,
      measure_date: ctx.formatDateFieldValue(lead, ctx.FIELD.MEASURE_DATE),
      address: ctx.getFieldValueJoined(lead, ctx.FIELD.ADDRESS),
      manager_name: await ctx.getUserName(lead.responsible_user_id),
      budget: lead.price !== undefined && lead.price !== null ? String(lead.price) : "",
      discount: ctx.getFieldValueJoined(lead, ctx.FIELD.DISCOUNT),
      product: ctx.getFieldValueJoined(lead, ctx.FIELD.PRODUCT),
      contract_number: ctx.getFieldValueJoined(lead, ctx.FIELD.CONTRACT_NUMBER),
      contact_name: contactName,
      contact_phones: contactPhones.join(", "),
      project_link: ctx.getFieldValueJoined(lead, PROJECT_LINK_FIELD_ID)
    }
  };
}

// Совпадение ФИО без учёта регистра и порядка слов («Иван Данилов» = «Данилов Иван»).
function sameName(a, b) {
  const norm = (v) => String(v || "").toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");
  const x = norm(a);

  return x !== "" && x === norm(b);
}

// Задачи «Контроль пр-ка» текущего инженера (сделка закреплена за ним, как и в
// остальных сценариях бота); срок задачи не важен — показываются все открытые.
async function findItems(ctx, engineerName, taskTypeId = TASK_TYPE_CONTROL) {
  const tasks = await ctx.loadAllTasksPaginated(
    {
      "filter[task_type][0]": taskTypeId,
      "filter[is_completed]": 0
    },
    { verbose: false, errorLabel: "project-check" }
  );

  const suitable = tasks.filter(
    (task) =>
      task.entity_id &&
      task.entity_type === "leads" &&
      Number(task.task_type_id) === Number(taskTypeId) &&
      task.is_completed === false
  );

  // 0) Задача должна быть поставлена именно на этого инженера (ответственный задачи),
  // а не просто относиться к его сделке: иначе показываются задачи других сотрудников.
  const responsibleOk = await mapLimit(suitable, AMO_CONCURRENCY, async (task) =>
    sameName(await ctx.getUserName(task.responsible_user_id), engineerName)
  );
  const own = suitable.filter((task, index) => responsibleOk[index]);

  // 1) Сделки грузим параллельно и сразу отбрасываем чужие.
  const leads = await mapLimit(own, AMO_CONCURRENCY, (task) => ctx.getLead(task.entity_id));
  const mine = [];

  own.forEach((task, index) => {
    const lead = leads[index];

    if (lead && ctx.leadBelongsToEngineer(lead, engineerName)) {
      mine.push({ task, lead });
    }
  });

  // 2) Контакт и менеджера запрашиваем только для сделок этого инженера.
  const loaded = await mapLimit(mine, AMO_CONCURRENCY, ({ task, lead }) => loadItem(ctx, task, lead));

  return loaded.map((entry) => entry.item);
}

// ---------- шаги ----------

// Шаги 1–3: найти задачи и показать список. Возвращает true, если список показан.
async function showList(ctx, userKey, engineerName, send) {
  let items;

  try {
    items = await findItems(ctx, engineerName);
  } catch (error) {
    console.error("[Проверка проекта] ошибка поиска задач:", error.message);
    states.delete(userKey);
    await send("❌ Произошла ошибка при обращении к amoCRM. Попробуйте нажать кнопку ещё раз через несколько секунд.");
    await ctx.showMainMenu(send);
    return false;
  }

  if (items.length === 0) {
    states.delete(userKey);
    await send("Задач на проверку проекта не найдено");
    await ctx.showMainMenu(send);
    return false;
  }

  const f = createFormat(ctx);
  let message = "📋 Найдены задачи на проверку проекта:\n\n";

  items.forEach((item, index) => {
    message += formatLine(f, item, index);
  });

  states.set(userKey, { step: "list", items, engineerName });
  await send(
    message,
    items.map((item) => item.contract_number || `Задача ${item.task_id}`),
    { markdown: true }
  );

  return true;
}

// Шаг 4–6: выбранная сделка → актуальный статус → карточка и кнопки результата.
async function selectItem(ctx, state, item, send) {
  let statusId = item.status_id;

  try {
    const lead = await ctx.getLead(item.lead_id);

    if (lead) {
      statusId = Number(lead.status_id);
    }
  } catch (error) {
    console.error("[Проверка проекта] не удалось обновить статус сделки:", error.message);
  }

  item.status_id = statusId;
  state.step = "card";
  state.selected = item;
  state.commentNoteDone = false;

  const buttons = [BTN.OK];

  if (canSubcontract(statusId)) {
    buttons.push(BTN.SUBCONTRACT);
  }

  buttons.push(BTN.FIX, BTN.REFUSE);

  await send(formatCard(createFormat(ctx), item), buttons, { markdown: true });
}

function dealLink(ctx, item) {
  return `https://${ctx.AMOCRM_SUBDOMAIN}.amocrm.ru/leads/detail/${item.lead_id}`;
}

// Закрыть задачу в Sensei. true — закрыта; false — ошибка (сообщение уже отправлено).
async function closeTask(ctx, item, taskId, result, send) {
  try {
    await ctx.senseiCompleteTask(item.lead_id, taskId, result);
    return true;
  } catch (error) {
    console.error(`[Проверка проекта] ошибка закрытия задачи (${result}):`, error.message);
    await send(
      "❌ Не удалось завершить задачу в Sensei. Подробности есть в логах. " +
        "Попробуйте ещё раз или обратитесь к администратору."
    );
    return false;
  }
}

// После закрытия задачи: шаг 9 (если нужен) либо возврат к списку.
async function afterClosed(ctx, userKey, state, result, send) {
  const item = state.selected;

  await send(`Задача amoCRM закрыта с результатом "${result}"`);

  if (result === RESULT.OK && canSubcontract(item.status_id)) {
    await send("⌛ Ожидаю следующую задачу в сделке...");

    const task = await ctx.waitForTaskOfType(item.lead_id, TASK_TYPE_SEND_PROJECT);

    if (!task) {
      states.delete(userKey);
      await send(
        "❌ Не дождался появления задачи «Отправить проект» в сделке (прошло 30 секунд). " +
          "Проверьте сделку в amoCRM вручную или обратитесь к администратору."
      );
      await ctx.showMainMenu(send);
      return;
    }

    state.step = "send";
    state.sendTaskId = Number(task.id);
    await send("Отправить клиенту проект?", SEND_BUTTONS);
    return;
  }

  await showList(ctx, userKey, state.engineerName, send);
}

// ---------- вход ----------

async function start({ ctx, userKey, engineerName, send }) {
  states.delete(userKey);

  return showList(ctx, userKey, engineerName, send);
}

// Возвращает true, если сообщение обработано сценарием.
async function handle({ ctx, userKey, text, send }) {
  const state = states.get(userKey);

  if (!state) {
    return false;
  }

  const input = String(text || "").trim();

  if (state.step === "list") {
    const item = state.items.find((candidate) => String(candidate.contract_number).trim() === input);

    if (!item) {
      await send(
        "Выберите сделку кнопкой.",
        state.items.map((candidate) => candidate.contract_number || `Задача ${candidate.task_id}`)
      );
      return true;
    }

    await selectItem(ctx, state, item, send);
    return true;
  }

  if (state.step === "card") {
    const item = state.selected;
    const allowed = [BTN.OK, BTN.FIX, BTN.REFUSE];

    if (canSubcontract(item.status_id)) {
      allowed.push(BTN.SUBCONTRACT);
    }

    if (!allowed.includes(input)) {
      await send("Выберите действие кнопкой.");
      return true;
    }

    // «Нужны правки» и «Категорический отказ»: комментарий → примечание → закрытие задачи.
    if (COMMENT_PROMPT[input]) {
      state.step = "comment";
      state.commentButton = input;
      state.commentTaskId = item.task_id;
      state.commentAfter = "list";
      state.commentNoteDone = false;
      await send(COMMENT_PROMPT[input]);
      return true;
    }

    const result = { [BTN.OK]: RESULT.OK, [BTN.SUBCONTRACT]: RESULT.SUBCONTRACT }[input];

    if (await closeTask(ctx, item, item.task_id, result, send)) {
      await afterClosed(ctx, userKey, state, result, send);
    }

    return true;
  }

  if (state.step === "comment") {
    const item = state.selected;
    const prompt = COMMENT_PROMPT[state.commentButton];
    const commentResult = RESULT[state.commentButton === BTN.REFUSE ? "REFUSE" : "FIX"];

    if (!input) {
      await send(`Комментарий не может быть пустым. ${prompt}`);
      return true;
    }

    // Обычное (не закреплённое) примечание; при повторе после ошибки Sensei не дублируем.
    if (!state.commentNoteDone) {
      try {
        await ctx.addLeadNote(item.lead_id, input, { pin: false });
        state.commentNoteDone = true;
      } catch (error) {
        console.error("[Проверка проекта] не удалось добавить примечание:", error.message);
        await send("❌ Не удалось сохранить комментарий в сделке. Отправьте комментарий ещё раз.");
        return true;
      }
    }

    if (await closeTask(ctx, item, state.commentTaskId, commentResult, send)) {
      if (state.commentAfter === "sent") {
        await send(`Задача amoCRM закрыта с результатом "${commentResult}". Ссылка на сделку: ${dealLink(ctx, item)}`);
        await showList(ctx, userKey, state.engineerName, send);
      } else {
        await afterClosed(ctx, userKey, state, commentResult, send);
      }
    } else {
      await send("Отправьте любое сообщение, чтобы повторить закрытие задачи.");
    }

    return true;
  }

  if (state.step === "send") {
    // «Категорический отказ» при выборе способа отправки: комментарий → примечание → закрытие.
    if (input === BTN.REFUSE) {
      state.step = "comment";
      state.commentButton = BTN.REFUSE;
      state.commentTaskId = state.sendTaskId;
      state.commentAfter = "sent";
      state.commentNoteDone = false;
      await send(COMMENT_PROMPT[BTN.REFUSE]);
      return true;
    }

    const result = SEND_RESULTS[input];

    if (!result) {
      await send("Отправить клиенту проект?", SEND_BUTTONS);
      return true;
    }

    const item = state.selected;

    if (!(await closeTask(ctx, item, state.sendTaskId, result, send))) {
      return true;
    }

    await send(`Задача amoCRM закрыта с результатом "${result}". Ссылка на сделку: ${dealLink(ctx, item)}`);
    await showList(ctx, userKey, state.engineerName, send);
    return true;
  }

  return false;
}

module.exports = {
  // общие части для сценария «Отправить проект» (sendProject.js)
  shared: { createFormat, formatLine, formatCard, findItems, dealLink, SEND_BUTTONS, SEND_RESULTS, COMMENT_PROMPT, BTN },
  start,
  handle,
  isActive,
  reset,
  BUTTON_TEXT: "Проверить проект",
  BTN,
  RESULT,
  TASK_TYPE_CONTROL,
  TASK_TYPE_SEND_PROJECT,
  PROJECT_LINK_FIELD_ID,
  SENT_TO_DESIGN_STATUS_IDS,
  ENGINEER_SENT_STATUS_IDS
};
