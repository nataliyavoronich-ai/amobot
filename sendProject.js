// ============================================================
// Сценарий «Отправить проект» для бота инженеров.
// Задачи amoCRM «Отправить проект» → выбор сделки → карточка → способ отправки →
// закрытие задачи через Sensei. Сам проект клиенту бот не отправляет — это
// происходит на стороне amoCRM после закрытия задачи.
// Список, карточка и кнопки — общие с «Проверить проект» (projectCheck.js).
// ============================================================

const projectCheck = require("./projectCheck");

const { createFormat, formatLine, formatCard, findItems, dealLink, SEND_BUTTONS, SEND_RESULTS, COMMENT_PROMPT, BTN } = projectCheck.shared;
const TASK_TYPE_SEND_PROJECT = projectCheck.TASK_TYPE_SEND_PROJECT;

const states = new Map();

function isActive(userKey) {
  return states.has(userKey);
}

function reset(userKey) {
  states.delete(userKey);
}

// Шаги 2–3 и 9: найти задачи и показать список. true — список показан.
async function showList(ctx, userKey, engineerName, send) {
  let items;

  try {
    items = await findItems(ctx, engineerName, TASK_TYPE_SEND_PROJECT);
  } catch (error) {
    console.error("[Отправка проекта] ошибка поиска задач:", error.message);
    states.delete(userKey);
    await send("❌ Произошла ошибка при обращении к amoCRM. Попробуйте нажать кнопку ещё раз через несколько секунд.");
    await ctx.showMainMenu(send);
    return false;
  }

  if (items.length === 0) {
    states.delete(userKey);
    await send("Задач на отправку проекта не найдено");
    await ctx.showMainMenu(send);
    return false;
  }

  const f = createFormat(ctx);
  let message = "📋 Найдены задачи на отправку проекта:\n\n";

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

async function start({ ctx, userKey, engineerName, send }) {
  states.delete(userKey);

  return showList(ctx, userKey, engineerName, send);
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
      await send(
        "Выберите сделку кнопкой.",
        state.items.map((candidate) => candidate.contract_number || `Задача ${candidate.task_id}`)
      );
      return true;
    }

    state.step = "card";
    state.selected = item;
    await send(`Отправить клиенту проект?\n${formatCard(createFormat(ctx), item)}`, SEND_BUTTONS, { markdown: true });
    return true;
  }

  // Шаги 6–9: результат → закрытие задачи в Sensei → сообщение → снова список.
  if (state.step === "card") {
    // «Категорический отказ»: комментарий для менеджера → примечание → закрытие задачи.
    if (input === BTN.REFUSE) {
      state.step = "comment";
      state.commentNoteDone = false;
      await send(COMMENT_PROMPT[BTN.REFUSE]);
      return true;
    }

    const result = SEND_RESULTS[input];

    if (!result) {
      await send("Выберите действие кнопкой.", SEND_BUTTONS);
      return true;
    }

    const item = state.selected;

    try {
      await ctx.senseiCompleteTask(item.lead_id, item.task_id, result);
    } catch (error) {
      console.error(`[Отправка проекта] ошибка закрытия задачи (${result}):`, error.message);
      await send(
        "❌ Не удалось завершить задачу в Sensei. Подробности есть в логах. " +
          "Попробуйте ещё раз или обратитесь к администратору.",
        SEND_BUTTONS
      );
      return true;
    }

    await send(`Задача amoCRM закрыта с результатом "${result}". Ссылка на сделку: ${dealLink(ctx, item)}`);
    await showList(ctx, userKey, state.engineerName, send);
    return true;
  }

  // Комментарий к отказу → обычное (не закреплённое) примечание → закрытие задачи.
  if (state.step === "comment") {
    const item = state.selected;
    const result = SEND_RESULTS[BTN.REFUSE];

    if (!input) {
      await send(`Комментарий не может быть пустым. ${COMMENT_PROMPT[BTN.REFUSE]}`);
      return true;
    }

    // При повторе после ошибки Sensei примечание не дублируем.
    if (!state.commentNoteDone) {
      try {
        await ctx.addLeadNote(item.lead_id, input, { pin: false });
        state.commentNoteDone = true;
      } catch (error) {
        console.error("[Отправка проекта] не удалось добавить примечание:", error.message);
        await send("❌ Не удалось сохранить комментарий в сделке. Отправьте комментарий ещё раз.");
        return true;
      }
    }

    try {
      await ctx.senseiCompleteTask(item.lead_id, item.task_id, result);
    } catch (error) {
      console.error(`[Отправка проекта] ошибка закрытия задачи (${result}):`, error.message);
      await send(
        "❌ Не удалось завершить задачу в Sensei. Подробности есть в логах. " +
          "Отправьте любое сообщение, чтобы повторить закрытие задачи."
      );
      return true;
    }

    await send(`Задача amoCRM закрыта с результатом "${result}". Ссылка на сделку: ${dealLink(ctx, item)}`);
    await showList(ctx, userKey, state.engineerName, send);
    return true;
  }

  return false;
}

module.exports = { start, handle, isActive, reset, BUTTON_TEXT: "Отправить проект" };
