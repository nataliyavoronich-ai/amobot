// Проверка сценария «Согласовать проект» на заглушках:  node approveProject.test.js
const assert = require("assert");
const ap = require("./approveProject");

const closed = [];
const notes = [];
let tasks;
let failSensei = false;
let failFieldWrite = false;
const fieldWrites = [];
let waitResult = { id: 888 };
const leads = {
  301: { id: 301, status_id: 1, price: 90000, owner: "Иван Инженеров", contract: "А/1", address: "Минск, Логойский тракт_9" },
  302: { id: 302, status_id: 1, price: 10000, owner: "Иван Инженеров", contract: "А/2", address: "Тула" },
  303: { id: 303, status_id: 1, price: 1, owner: "Другой", contract: "А/3", address: "Омск" }
};

function resetWorld() {
  closed.length = 0;
  notes.length = 0;
  fieldWrites.length = 0;
  failFieldWrite = false;
  failSensei = false;
  waitResult = { id: 888 };
  tasks = [
    { id: 21, entity_id: 301, entity_type: "leads", task_type_id: 702715, is_completed: false, responsible_user_id: 1, complete_till: 1 },
    { id: 22, entity_id: 302, entity_type: "leads", task_type_id: 702715, is_completed: false, responsible_user_id: 1, complete_till: 4102444800 },
    { id: 23, entity_id: 303, entity_type: "leads", task_type_id: 702715, is_completed: false, responsible_user_id: 1, complete_till: 1 },
    { id: 24, entity_id: 301, entity_type: "leads", task_type_id: 1227333, is_completed: false, responsible_user_id: 1, complete_till: 1 } // другой тип
  ];
}

const ctx = {
  AMOCRM_SUBDOMAIN: "zlmk",
  FIELD: { MEASURE_DATE: 1, ADDRESS: 2, DISCOUNT: 3, PRODUCT: 4, CONTRACT_NUMBER: 5 },
  getLead: async (id) => leads[id] || null,
  getContact: async () => ({ name: "Клиент Клиентов" }),
  getMainContactId: () => 9,
  getContactPhones: () => ["+79990000000"],
  getFieldValueJoined: (lead, fieldId) => {
    if (fieldId === 5) return lead.contract;
    if (fieldId === 2) return lead.address;
    if (fieldId === 543250) return `https://disk.test/project-${lead.id}.pdf`;
    return "";
  },
  formatDateFieldValue: () => "01.12.2026",
  getUserName: async (id) => (id === 1 ? "Инженеров Иван" : id === 2 ? "Субботин Дмитрий" : "Менеджер М."),
  leadBelongsToEngineer: (lead, name) => lead.owner === name,
  loadAllTasksPaginated: async (filter) => {
    assert.strictEqual(filter["filter[task_type][0]"], 702715);
    assert.strictEqual(filter["filter[is_completed]"], 0);
    assert.ok(!Object.keys(filter).some((key) => key.includes("complete_till")));
    return tasks;
  },
  senseiCompleteTask: async (leadId, taskId, caption) => {
    if (failSensei) throw new Error("Sensei тест-ошибка");
    closed.push([leadId, taskId, caption]);
    tasks = tasks.filter((t) => t.id !== taskId);
  },
  addLeadNote: async (leadId, text, options) => notes.push([leadId, text, options]),
  now: () => Date.UTC(2026, 11, 22, 9, 0), // 22.12.2026 12:00 по Москве
  updateLeadCustomFields: async (leadId, fields) => {
    if (failFieldWrite) throw new Error("поле тест-ошибка");
    fieldWrites.push([leadId, fields]);
  },
  waitForTaskOfType: async (leadId, type) => {
    assert.strictEqual(type, 1227333);
    return waitResult;
  },
  sanitizeForMarkdown: (v) => String(v).replace(/_/g, "＿"),
  showMainMenu: async (send) => send("MAIN_MENU", ["Согласовать проект"])
};

function makeEnv() {
  const out = [];
  return { out, send: async (text, buttons, options) => out.push({ text, buttons, options }) };
}

async function say(env, text) {
  await ap.handle({ ctx, userKey: "u1", text, send: env.send });
  return env.out[env.out.length - 1];
}

async function open(env) {
  await ap.start({ ctx, userKey: "u1", engineerName: "Иван Инженеров", send: env.send });
}

const CLOSED = (result, id) => `Задача amoCRM закрыта с результатом "${result}". Ссылка на сделку: https://zlmk.amocrm.ru/leads/detail/${id}`;

(async () => {
  resetWorld();
  let env = makeEnv();
  await open(env);

  // список
  let r = env.out[0];
  assert.ok(r.text.startsWith("📋 Найдены задачи на согласование проекта:"));
  assert.ok(r.text.includes("1. Дата замера: 01.12.2026; Адрес замера: `Минск, Логойский тракт＿9`;"));
  assert.ok(r.text.includes("Ссылка на сделку: https://zlmk.amocrm.ru/leads/detail/301; Ссылка на проект: https://disk.test/project-301.pdf"));
  assert.ok(!r.text.includes("Омск"));
  assert.deepStrictEqual(r.buttons, ["А/1", "А/2"]);
  assert.deepStrictEqual(r.options, { markdown: true });

  // карточка
  r = await say(env, "не то");
  assert.strictEqual(r.text, "Выберите сделку кнопкой.");
  r = await say(env, "А/1");
  assert.ok(r.text.startsWith("Согласовать проект?\n"));
  assert.ok(r.text.includes("*Ссылка на проект:* https://disk.test/project-301.pdf"));
  const CARD = ["Проект согласован", "Вернуться к отправке", "Думает", "Нужны правки в проект", "Категорический отказ"];
  assert.deepStrictEqual(r.buttons, CARD);
  r = await say(env, "что-то");
  assert.strictEqual(r.text, "Выберите действие кнопкой.");

  // 6.1 «Проект согласован»: ошибка Sensei → остаёмся; потом успех → сообщение со ссылкой → список
  failSensei = true;
  r = await say(env, "Проект согласован");
  assert.ok(r.text.startsWith("❌ Не удалось завершить задачу в Sensei"));
  failSensei = false;
  r = await say(env, "Проект согласован");
  assert.deepStrictEqual(closed[0], [301, 21, "Проект согласован"]);
  assert.ok(env.out.some((m) => m.text === CLOSED("Проект согласован", 301)));
  assert.ok(r.text.startsWith("📋 Найдены задачи на согласование проекта:"));
  assert.deepStrictEqual(r.buttons, ["А/2"]);

  // 6.3 «Думает»: время следующего касания → поле 557362 → только потом закрытие задачи
  await say(env, "А/2");
  r = await say(env, "Думает");
  assert.ok(r.text.startsWith("Укажите дату и время следующего касания клиента в формате дд.мм.гггг чч.мм"));
  assert.strictEqual(closed.length, 1, "до ввода времени задача не закрывается");
  for (const bad of ["завтра", "25.12.2026", "31.02.2027 10.00", "25.13.2026 10.00", "25.12.2026 25.00", "25.12.2026 10.75"]) {
    r = await say(env, bad);
    assert.ok(r.text.startsWith("Неверный формат."), bad);
  }
  for (const past of ["22.12.2026 12.00", "21.12.2026 18.30", "01.01.2020 10:00"]) {
    r = await say(env, past);
    assert.ok(r.text.startsWith("Время должно быть позже текущего."), past);
  }
  assert.strictEqual(closed.length, 1);
  assert.strictEqual(fieldWrites.length, 0);
  failFieldWrite = true;
  r = await say(env, "25.12.2026 14.30");
  assert.ok(r.text.startsWith("❌ Не удалось сохранить время касания"));
  assert.strictEqual(closed.length, 1, "при сбое записи задача не закрывается");
  failFieldWrite = false;
  failSensei = true;
  r = await say(env, "25.12.2026 14:30");
  assert.ok(r.text.includes("Отправьте любое сообщение, чтобы повторить закрытие"));
  assert.deepStrictEqual(fieldWrites, [[302, { 557362: Date.UTC(2026, 11, 25, 11, 30) / 1000 }]]);
  failSensei = false;
  r = await say(env, "повтор");
  assert.strictEqual(fieldWrites.length, 1, "время не записывается повторно");
  assert.deepStrictEqual(closed[1], [302, 22, "Думает"]);
  assert.ok(env.out.some((m) => m.text === CLOSED("Думает", 302)));
  assert.strictEqual(env.out[env.out.length - 2].text, "Задач на согласование проекта не найдено");
  assert.strictEqual(r.text, "MAIN_MENU");
  assert.strictEqual(ap.isActive("u1"), false);

  // 6.4 «Нужны правки» → комментарий для проектировщика → примечание без закрепления
  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "А/1");
  r = await say(env, "Нужны правки в проект");
  assert.strictEqual(r.text, "Укажите комментарий для проектировщика");
  r = await say(env, "   ");
  assert.ok(r.text.startsWith("Комментарий не может быть пустым"));
  failSensei = true;
  r = await say(env, "Поправьте размеры");
  assert.ok(r.text.includes("Отправьте любое сообщение, чтобы повторить"));
  failSensei = false;
  r = await say(env, "повтор");
  assert.strictEqual(notes.length, 1, "примечание не дублируется");
  assert.deepStrictEqual(notes[0], [301, "Поправьте размеры", { pin: false }]);
  assert.deepStrictEqual(closed[0], [301, 21, "Нужны правки в проект"]);
  assert.ok(env.out.some((m) => m.text === CLOSED("Нужны правки в проект", 301)));

  // 6.5 «Категорический отказ» → комментарий для менеджера
  r = await say(env, "А/2");
  r = await say(env, "Категорический отказ");
  assert.strictEqual(r.text, "Укажите комментарий для менеджера");
  r = await say(env, "Клиент отказался");
  assert.deepStrictEqual(notes[1], [302, "Клиент отказался", { pin: false }]);
  assert.deepStrictEqual(closed[1], [302, 22, "Категорический отказ"]);
  assert.ok(env.out.some((m) => m.text === CLOSED("Категорический отказ", 302)));

  // 6.2 «Вернуться к отправке»: закрытие → ожидание → вопрос → способ → закрытие → список
  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "А/1");
  r = await say(env, "Вернуться к отправке");
  assert.deepStrictEqual(closed[0], [301, 21, "Вернуться к отправке"]);
  const texts = env.out.map((m) => m.text);
  assert.ok(texts.includes(CLOSED("Вернуться к отправке", 301)));
  assert.ok(texts.includes("⌛ Ожидаю следующую задачу в сделке..."));
  assert.ok(texts.indexOf(CLOSED("Вернуться к отправке", 301)) < texts.indexOf("⌛ Ожидаю следующую задачу в сделке..."));
  assert.strictEqual(r.text, "Отправить клиенту проект?");
  assert.deepStrictEqual(r.buttons, ["Отправлю вручную", "Отправить шаблон WhatsApp", "Отправить шаблон e-mail", "Категорический отказ"]);
  r = await say(env, "что-то другое");
  assert.strictEqual(r.text, "Отправить клиенту проект?");
  r = await say(env, "Отправить шаблон WhatsApp");
  assert.deepStrictEqual(closed[1], [301, 888, "Отправить шаблон WhatsApp"]);
  assert.ok(env.out.some((m) => m.text === CLOSED("Отправить шаблон WhatsApp", 301)));
  assert.ok(r.text.startsWith("📋 Найдены задачи на согласование проекта:"));

  // «Категорический отказ» при выборе способа отправки: комментарий → примечание → закрытие «Отправить проект»
  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "А/1");
  await say(env, "Вернуться к отправке");
  closed.length = 0;
  r = await say(env, "Категорический отказ");
  assert.strictEqual(r.text, "Укажите комментарий для менеджера");
  assert.strictEqual(closed.length, 0, "до комментария задача не закрывается");
  r = await say(env, "Клиент передумал");
  assert.deepStrictEqual(notes[0], [301, "Клиент передумал", { pin: false }]);
  assert.deepStrictEqual(closed[0], [301, 888, "Категорический отказ"]);
  assert.ok(env.out.some((m) => m.text === CLOSED("Категорический отказ", 301)));

  // задача «Отправить проект» не появилась
  resetWorld();
  waitResult = null;
  env = makeEnv();
  await open(env);
  await say(env, "А/1");
  r = await say(env, "Вернуться к отправке");
  assert.strictEqual(r.text, "MAIN_MENU");
  assert.ok(env.out.some((m) => m.text.includes("Не дождался появления задачи «Отправить проект»")));

  // проверка разбора даты
{
  const now = Date.UTC(2026, 11, 22, 9, 0);
  assert.deepStrictEqual(ap.parseNextTouch(" 1.1.2027 0.05 ", now), { ok: true, unix: Date.UTC(2026, 11, 31, 21, 5) / 1000 });
  assert.strictEqual(ap.parseNextTouch("22.12.2026 12.01", now).ok, true);
  assert.strictEqual(ap.parseNextTouch("22.12.2026 12.00", now).ok, false);
}

// нет задач
  resetWorld();
  tasks = [];
  env = makeEnv();
  await open(env);
  assert.strictEqual(env.out[0].text, "Задач на согласование проекта не найдено");
  assert.strictEqual(env.out[1].text, "MAIN_MENU");

  console.log("OK: все проверки сценария «Согласовать проект» пройдены");
})().catch((error) => {
  console.error("ПРОВАЛ:", error);
  process.exit(1);
});
