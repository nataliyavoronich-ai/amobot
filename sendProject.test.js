// Проверка сценария «Отправить проект» на заглушках:  node sendProject.test.js
const assert = require("assert");
const sp = require("./sendProject");

const closed = [];
const notes = [];
let tasks;
let failSensei = false;
const leads = {
  201: { id: 201, status_id: 1, price: 90000, owner: "Иван Инженеров", contract: "П/1", address: "Минск, Логойский тракт_9" },
  202: { id: 202, status_id: 1, price: 10000, owner: "Иван Инженеров", contract: "П/2", address: "Тула" },
  203: { id: 203, status_id: 1, price: 1, owner: "Другой", contract: "П/3", address: "Омск" }
};

function resetWorld() {
  closed.length = 0;
  notes.length = 0;
  failSensei = false;
  tasks = [
    { id: 11, entity_id: 201, entity_type: "leads", task_type_id: 1227333, is_completed: false, responsible_user_id: 1, complete_till: 1 },
    { id: 12, entity_id: 202, entity_type: "leads", task_type_id: 1227333, is_completed: false, responsible_user_id: 1, complete_till: 4102444800 },
    { id: 13, entity_id: 203, entity_type: "leads", task_type_id: 1227333, is_completed: false, responsible_user_id: 1, complete_till: 1 },
    { id: 14, entity_id: 201, entity_type: "leads", task_type_id: 1874556, is_completed: false, responsible_user_id: 1, complete_till: 1 } // другой тип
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
    assert.strictEqual(filter["filter[task_type][0]"], 1227333);
    assert.strictEqual(filter["filter[is_completed]"], 0);
    assert.ok(!Object.keys(filter).some((key) => key.includes("complete_till")));
    return tasks.filter((t) => Number(t.task_type_id) === 1227333 || true);
  },
  addLeadNote: async (leadId, text, options) => notes.push([leadId, text, options]),
  senseiCompleteTask: async (leadId, taskId, caption) => {
    if (failSensei) throw new Error("Sensei тест-ошибка");
    closed.push([leadId, taskId, caption]);
    tasks = tasks.filter((t) => t.id !== taskId);
  },
  sanitizeForMarkdown: (v) => String(v).replace(/_/g, "＿"),
  showMainMenu: async (send) => send("MAIN_MENU", ["Отправить проект"])
};

function makeEnv() {
  const out = [];
  return { out, send: async (text, buttons, options) => out.push({ text, buttons, options }) };
}

async function say(env, text) {
  await sp.handle({ ctx, userKey: "u1", text, send: env.send });
  return env.out[env.out.length - 1];
}

(async () => {
  resetWorld();
  let env = makeEnv();
  await sp.start({ ctx, userKey: "u1", engineerName: "Иван Инженеров", send: env.send });

  // список: свои задачи нужного типа (срок любой), чужие и других типов не попадают
  let r = env.out[0];
  assert.ok(r.text.startsWith("📋 Найдены задачи на отправку проекта:"));
  assert.ok(r.text.includes("1. Дата замера: 01.12.2026; Адрес замера: `Минск, Логойский тракт＿9`;"));
  assert.ok(r.text.includes("Ссылка на сделку: https://zlmk.amocrm.ru/leads/detail/201; Ссылка на проект: https://disk.test/project-201.pdf"));
  assert.ok(r.text.includes("2. ") && !r.text.includes("Омск"));
  assert.deepStrictEqual(r.buttons, ["П/1", "П/2"]);
  assert.deepStrictEqual(r.options, { markdown: true });

  // выбор сделки: карточка с вопросом
  r = await say(env, "не то");
  assert.strictEqual(r.text, "Выберите сделку кнопкой.");
  r = await say(env, "П/1");
  assert.ok(r.text.startsWith("Отправить клиенту проект?\n"));
  assert.ok(r.text.includes("*Ссылка на проект:* https://disk.test/project-201.pdf"));
  assert.deepStrictEqual(r.buttons, ["Отправлю вручную", "Отправить шаблон WhatsApp", "Отправить шаблон e-mail", "Категорический отказ"]);

  // ошибка Sensei: остаёмся на карточке
  failSensei = true;
  r = await say(env, "Отправлю вручную");
  assert.ok(r.text.startsWith("❌ Не удалось завершить задачу в Sensei"));
  failSensei = false;

  // успех: закрытие с результатом, сообщение со ссылкой, затем снова список (п.9 → п.2)
  r = await say(env, "Отправить шаблон e-mail");
  assert.deepStrictEqual(closed[0], [201, 11, "Отправить шаблон e-mail"]);
  assert.ok(env.out.some((m) => m.text === 'Задача amoCRM закрыта с результатом "Отправить шаблон e-mail". Ссылка на сделку: https://zlmk.amocrm.ru/leads/detail/201'));
  assert.ok(r.text.startsWith("📋 Найдены задачи на отправку проекта:"));
  assert.deepStrictEqual(r.buttons, ["П/2"]);

  // последняя задача: «Категорический отказ» → задач больше нет → меню
  await say(env, "П/2");
  r = await say(env, "Категорический отказ");
  // комментарий запрашивается ДО закрытия задачи
  assert.strictEqual(r.text, "Укажите комментарий для менеджера");
  assert.strictEqual(closed.length, 1, "до комментария задача не закрывается");
  r = await say(env, "  ");
  assert.ok(r.text.startsWith("Комментарий не может быть пустым"));
  failSensei = true;
  r = await say(env, "Клиент отказался");
  assert.ok(r.text.startsWith("❌ Не удалось завершить задачу в Sensei"));
  failSensei = false;
  r = await say(env, "повтор");
  assert.strictEqual(notes.length, 1, "примечание при повторе не дублируется");
  assert.deepStrictEqual(notes[0], [202, "Клиент отказался", { pin: false }]);
  assert.deepStrictEqual(closed[1], [202, 12, "Категорический отказ"]);
  assert.strictEqual(env.out[env.out.length - 2].text, "Задач на отправку проекта не найдено");
  assert.strictEqual(r.text, "MAIN_MENU");
  assert.strictEqual(sp.isActive("u1"), false);

  // «Отправлю вручную» и «Отправить шаблон WhatsApp»
  resetWorld();
  env = makeEnv();
  await sp.start({ ctx, userKey: "u1", engineerName: "Иван Инженеров", send: env.send });
  await say(env, "П/1");
  await say(env, "Отправлю вручную");
  await say(env, "П/2");
  await say(env, "Отправить шаблон WhatsApp");
  assert.deepStrictEqual(closed.map((c) => c[2]), ["Отправлю вручную", "Отправить шаблон WhatsApp"]);

  // нет задач
  resetWorld();
  tasks = [];
  env = makeEnv();
  await sp.start({ ctx, userKey: "u1", engineerName: "Иван Инженеров", send: env.send });
  assert.strictEqual(env.out[0].text, "Задач на отправку проекта не найдено");
  assert.strictEqual(env.out[1].text, "MAIN_MENU");

  console.log("OK: все проверки сценария «Отправить проект» пройдены");
})().catch((error) => {
  console.error("ПРОВАЛ:", error);
  process.exit(1);
});
