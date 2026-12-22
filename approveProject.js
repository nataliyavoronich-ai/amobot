// ============================================================
// Сценарий «Согласовать проект» для бота инженеров.
// Задачи amoCRM «Согласуй проект» → выбор сделки → карточка «Отправить клиенту проект?» →
// результат (согласован / вернуться к отправке / думает / правки / отказ) →
// закрытие задачи через Sensei → снова список.
// Вариант «Вернуться к отправке»: после закрытия ждём задачу «Отправить проект»
// и предлагаем способ отправки (как в сценарии «Отправить проект»).
// Список, карточка и поиск — общие с «Проверить проект» (projectCheck.js).
// ============================================================

const projectCheck = require("./projectCheck");

const { createFormat, formatLine, formatCard, findItems, dealLink, SEND_BUTTONS, SEND_RESULTS } = projectCheck.shared;

const TASK_TYPE_APPROVE = 702715; // «Согласуй проект»
const TASK_TYPE_SEND_PROJECT = projectCheck.TASK_TYPE_SEND_PROJECT;

const BTN = {
  APPROVED: "Проект согласован",
  BACK_TO_SEND: "Вернуться к отправке",
  THINKING: "Думает",
  FIX: "Нужны правки в проект",
  REFUSE: "Категорический отказ"
};

const CARD_BUTTONS = [BTN.APPROVED, BTN.BACK_TO_SEND, BTN.THINKING, BTN.FIX, BTN.REFUSE];

// Результаты задачи в Sensei (result_caption) — совпадают с названиями кнопок.
// Если в Sensei они названы иначе, поправить здесь.
const RESULT = {
  [BTN.APPROVED]: "Проект согласован",
  [BTN.BACK_TO_SEND]: "Вернуться к отправке",
  [BTN.THINKING]: "Думает",
  [BTN.FIX]: "Нужны правки в проект",
  [BTN.REFUSE]: "Категорический отказ"
};

// Кому адресован комментарий при выборе кнопки.
const COMMENT_PROMPT = {
  [BTN.FIX]: "Укажите комментарий для проектировщика",
  [BTN.REFUSE]: "Укажите комментарий для менеджера"
};

// Поле сделки «Дата и время задачи» (тип «дата и время»): время следующего касания клиента.
const FIELD_NEXT_TOUCH = 557362;
const MOSCOW_OFFSET_HOURS = 3; // Москва без перехода на летнее время

const TOUCH_PROMPT =
  "Укажите дату и время следующего касания клиента в формате дд.мм.гггг чч.мм (например, 25.12.2026 14.30)";

// Разбирает «дд.мм.гггг чч.мм» (время можно и через двоеточие) по московскому времени.
// Возвращает { ok: true, unix } или { ok: false, message }. Время должно быть позже nowMs.
function parseNextTouch(input, nowMs) {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2})[.:](\d{2})$/.exec(String(input || "").trim());
  const formatError = { ok: false, message: `Неверный формат. ${TOUCH_PROMPT}` };

  if (!match) {
    return formatError;
  }

  const [day, month, year, hour, minute] = match.slice(1).map(Number);
  const utc = Date.UTC(year, month - 1, day, hour - MOSCOW_OFFSET_HOURS, minute);
  const check = new Date(utc + MOSCOW_OFFSET_HOURS * 3600 * 1000);

  if (
    month < 1 || month > 12 || hour > 23 || minute > 59 ||
    check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day ||
    check.getUTCHours() !== hour || check.getUTCMinutes() !== minute
  ) {
    return formatError;
  }

  if (utc <= nowMs) {
    return { ok: false, message: `Время должно быть позже текущего. ${TOUCH_PROMPT}` };
  }

  return { ok: true, unix: Math.floor(utc / 1000) };
}

const CARD_QUESTION = "Согласовать проект?"; // карточка выбранной сделки
const SEND_QUESTION = "Отправить клиенту проект?"; // после «Вернуться к отправке»

const states = new Map();

function isActive(userKey) {
  return states.has(userKey);
}

function reset(userKey) {
  states.delete(userKey);
}

function listButtons(items) {
  return items.map((item) => item.contract_number || `Задача ${item.task_id}`);
}

// Шаги 2–3 и 9: найти задачи и показать список. true — список показан.
async function showList(ctx, userKey, engineerName, send) {
  let items;

  try {
    items = await findItems(ctx, engineerName, TASK_TYPE_APPROVE);
  } catch (error) {
    console.error("[Согласование проекта] ошибка поиска задач:", error.message);
    states.delete(userKey);
    await send("❌ Произошла ошибка при обращении к amoCRM. Попробуйте нажать кнопку ещё раз через несколько секунд.");
    await ctx.showMainMenu(send);
    return false;
  }

  if (items.length === 0) {
    states.delete(userKey);
    await send("Задач на согласование проекта не найдено");
    await ctx.showMainMenu(send);
    return false;
  }

  const f = createFormat(ctx);
  let message = "📋 Найдены задачи на согласование проекта:\n\n";

  items.forEach((item, index) => {
    message += formatLine(f, item, index);
  });

  states.set(userKey, { step: "list", items, engineerName });
  await send(message, listButtons(items), { markdown: true });

  return true;
}

async function start({ ctx, userKey, engineerName, send }) {
  states.delete(userKey);

  return showList(ctx, userKey, engineerName, send);
}

// Шаг 7: закрыть задачу в Sensei. true — закрыта; false — ошибка (сообщение отправлено).
async function closeTask(ctx, item, taskId, result, send, buttons) {
  try {
    await ctx.senseiCompleteTask(item.lead_id, taskId, result);
    return true;
  } catch (error) {
    console.error(`[Согласование проекта] ошибка закрытия задачи (${result}):`, error.message);
    await send(
      "❌ Не удалось завершить задачу в Sensei. Подробности есть в логах. " +
        "Попробуйте ещё раз или обратитесь к администратору.",
      buttons
    );
    return false;
  }
}

// Шаг 8–9: сообщение о закрытии и возврат к списку.
async function finish(ctx, userKey, state, result, send) {
  await send(`Задача amoCRM закрыта с результатом "${result}". Ссылка на сделку: ${dealLink(ctx, state.selected)}`);
  await showList(ctx, userKey, state.engineerName, send);
}

// Шаг 6.2: закрыть задачу, дождаться «Отправить проект» и спросить способ отправки.
async function backToSend(ctx, userKey, state, send) {
  const item = state.selected;
  const result = RESULT[BTN.BACK_TO_SEND];

  if (!(await closeTask(ctx, item, item.task_id, result, send, CARD_BUTTONS))) {
    return;
  }

  await send(`Задача amoCRM закрыта с результатом "${result}". Ссылка на сделку: ${dealLink(ctx, item)}`);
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
  await send(SEND_QUESTION, SEND_BUTTONS);
}

async function handleTouchClose(ctx, userKey, state, send) {
  const item = state.selected;
  const result = RESULT[BTN.THINKING];

  if (await closeTask(ctx, item, item.task_id, result, send)) {
    await finish(ctx, userKey, state, result, send);
  } else {
    await send("Время касания записано. Отправьте любое сообщение, чтобы повторить закрытие задачи.");
  }

  return true;
}

async function handle({ ctx, userKey, text, send }) {
  const state = states.get(userKey);

  if (!state) {
    return false;
  }

  const input = String(text || "").trim();

  // Шаги 4–5: выбор сделки → карточка с вопросом.
  if (state.step === "list") {
    const item = state.items.find((candidate) => String(candidate.contract_number).trim() === input);

    if (!item) {
      await send("Выберите сделку кнопкой.", listButtons(state.items));
      return true;
    }

    state.step = "card";
    state.selected = item;
    state.commentNoteDone = false;
    await send(`${CARD_QUESTION}\n${formatCard(createFormat(ctx), item)}`, CARD_BUTTONS, { markdown: true });
    return true;
  }

  // Шаг 6: выбор результата.
  if (state.step === "card") {
    if (!CARD_BUTTONS.includes(input)) {
      await send("Выберите действие кнопкой.", CARD_BUTTONS);
      return true;
    }

    if (input === BTN.BACK_TO_SEND) {
      await backToSend(ctx, userKey, state, send);
      return true;
    }

    // 6.4 / 6.5: сначала комментарий.
    if (COMMENT_PROMPT[input]) {
      state.step = "comment";
      state.commentButton = input;
      state.commentTaskId = state.selected.task_id;
      state.commentAfter = "list";
      await send(COMMENT_PROMPT[input]);
      return true;
    }

    // «Думает»: сначала время следующего касания (поле сделки), задача закрывается только после него.
    if (input === BTN.THINKING) {
      state.step = "touch";
      state.touchSaved = false;
      await send(TOUCH_PROMPT);
      return true;
    }

    // 6.1: сразу закрываем задачу.
    const result = RESULT[input];

    if (await closeTask(ctx, state.selected, state.selected.task_id, result, send, CARD_BUTTONS)) {
      await finish(ctx, userKey, state, result, send);
    }

    return true;
  }

  // «Думает»: дата и время следующего касания → поле сделки → закрытие задачи.
  if (state.step === "touch") {
    const item = state.selected;
    const parsed = parseNextTouch(input, typeof ctx.now === "function" ? ctx.now() : Date.now());

    if (!parsed.ok) {
      await send(parsed.message);
      return true;
    }

    try {
      await ctx.updateLeadCustomFields(item.lead_id, { [FIELD_NEXT_TOUCH]: parsed.unix });
    } catch (error) {
      console.error("[Согласование проекта] не удалось записать время касания:", error.message);
      await send("❌ Не удалось сохранить время касания в сделке. Отправьте дату и время ещё раз.");
      return true;
    }

    state.step = "touch_close";

    return handleTouchClose(ctx, userKey, state, send);
  }

  // Время касания уже записано; закрытие задачи не удалось — повторяем по любому сообщению.
  if (state.step === "touch_close") {
    return handleTouchClose(ctx, userKey, state, send);
  }

  // 6.4 / 6.5: комментарий → обычное (не закреплённое) примечание → закрытие задачи.
  if (state.step === "comment") {
    const item = state.selected;
    const taskId = state.commentTaskId || item.task_id;
    const prompt = COMMENT_PROMPT[state.commentButton];

    if (!input) {
      await send(`Комментарий не может быть пустым. ${prompt}`);
      return true;
    }

    // При повторе после ошибки Sensei примечание не дублируем.
    if (!state.commentNoteDone) {
      try {
        await ctx.addLeadNote(item.lead_id, input, { pin: false });
        state.commentNoteDone = true;
      } catch (error) {
        console.error("[Согласование проекта] не удалось добавить примечание:", error.message);
        await send("❌ Не удалось сохранить комментарий в сделке. Отправьте комментарий ещё раз.");
        return true;
      }
    }

    const result = RESULT[state.commentButton];

    if (await closeTask(ctx, item, taskId, result, send)) {
      await finish(ctx, userKey, state, result, send);
    } else {
      await send("Отправьте любое сообщение, чтобы повторить закрытие задачи.");
    }

    return true;
  }

  // После «Вернуться к отправке»: способ отправки → закрытие задачи «Отправить проект».
  if (state.step === "send") {
    // «Категорический отказ»: комментарий для менеджера → примечание → закрытие задачи.
    if (input === BTN.REFUSE) {
      state.step = "comment";
      state.commentButton = BTN.REFUSE;
      state.commentTaskId = state.sendTaskId;
      state.commentNoteDone = false;
      await send(COMMENT_PROMPT[BTN.REFUSE]);
      return true;
    }

    const result = SEND_RESULTS[input];

    if (!result) {
      await send(SEND_QUESTION, SEND_BUTTONS);
      return true;
    }

    const item = state.selected;

    if (!(await closeTask(ctx, item, state.sendTaskId, result, send, SEND_BUTTONS))) {
      return true;
    }

    await finish(ctx, userKey, state, result, send);
    return true;
  }

  return false;
}

module.exports = { start, handle, isActive, reset, parseNextTouch, FIELD_NEXT_TOUCH, BUTTON_TEXT: "Согласовать проект", BTN, RESULT, TASK_TYPE_APPROVE };
