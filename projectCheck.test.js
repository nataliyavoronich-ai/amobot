// Проверка сценария «Проверить проект» на заглушках:  node projectCheck.test.js
const assert = require("assert");
const pc = require("./projectCheck");

const closed = [];
const notes = [];
let waitResult = { id: 777 };
let failSensei = false;
let tasks;
let leads;
let contactCalls = 0;

function resetWorld() {
  closed.length = 0;
  notes.length = 0;
  tasks = [
    { id: 1, entity_id: 101, entity_type: "leads", task_type_id: 1874556, is_completed: false, responsible_user_id: 1, complete_till: 1 },
    { id: 2, entity_id: 102, entity_type: "leads", task_type_id: 1874556, is_completed: false, responsible_user_id: 1, complete_till: 4102444800 }, // срок в 2100 году
    { id: 4, entity_id: 104, entity_type: "leads", task_type_id: 1874556, is_completed: false, responsible_user_id: 2, complete_till: 1 }, // сделка инженера, но задача на другого сотрудника
    { id: 3, entity_id: 103, entity_type: "leads", task_type_id: 1874556, is_completed: false, responsible_user_id: 1, complete_till: 1 } // чужая сделка
  ];
  leads = {
    101: { id: 101, status_id: 11870326, price: 50000, owner: "Иван Инженеров", contract: "М/1", address: "Москва, ул. Ленина_5" },
    102: { id: 102, status_id: 555, price: 70000, owner: "Иван Инженеров", contract: "Д/2", address: "Тула" },
    104: { id: 104, status_id: 555, price: 5, owner: "Иван Инженеров", contract: "З/4", address: "Сочи" },
    103: { id: 103, status_id: 555, price: 1, owner: "Другой Инженер", contract: "Х/3", address: "Омск" }
  };
}

const ctx = {
  AMOCRM_SUBDOMAIN: "zlmk",
  FIELD: { MEASURE_DATE: 1, ADDRESS: 2, DISCOUNT: 3, PRODUCT: 4, CONTRACT_NUMBER: 5 },
  getLead: async (id) => leads[id] || null,
  getContact: async () => {
    contactCalls++;
    return { name: "Клиент Клиентов" };
  },
  getMainContactId: () => 9,
  getContactPhones: () => ["+79990000000"],
  getFieldValueJoined: (lead, fieldId) => {
    if (fieldId === 5) return lead.contract;
    if (fieldId === 2) return lead.address;
    if (fieldId === 543250) return `https://disk.test/project-${lead.id}.pdf`;
    if (fieldId === 4) return "Лестница";
    if (fieldId === 3) return "5%";
    return "";
  },
  formatDateFieldValue: () => "01.12.2026",
  getUserName: async (id) => (id === 1 ? "Инженеров Иван" : id === 2 ? "Субботин Дмитрий" : "Менеджер М."),
  leadBelongsToEngineer: (lead, name) => lead.owner === name,
  loadAllTasksPaginated: async (filter) => {
    assert.strictEqual(filter["filter[task_type][0]"], 1874556);
    assert.strictEqual(filter["filter[is_completed]"], 0);
    assert.ok(!Object.keys(filter).some((key) => key.includes("complete_till")), "срок задачи не ограничивается");
    return tasks;
  },
  senseiCompleteTask: async (leadId, taskId, caption) => {
    if (failSensei) throw new Error("Sensei тест-ошибка");
    closed.push([leadId, taskId, caption]);
    // закрытая задача пропадает из поиска
    tasks = tasks.filter((t) => t.id !== taskId);
  },
  addLeadNote: async (leadId, text, options) => notes.push([leadId, text, options]),
  waitForTaskOfType: async (leadId, type) => {
    assert.strictEqual(type, 1227333);
    return waitResult;
  },
  sanitizeForMarkdown: (v) => String(v).replace(/_/g, "＿"),
  showMainMenu: async (send) => send("MAIN_MENU", ["Проверить проект"])
};

function makeEnv() {
  const out = [];
  return { out, send: async (text, buttons, options) => out.push({ text, buttons, options }) };
}

async function say(env, text) {
  await pc.handle({ ctx, userKey: "u1", text, send: env.send });
  return env.out[env.out.length - 1];
}

async function open(env) {
  await pc.start({ ctx, userKey: "u1", engineerName: "Иван Инженеров", send: env.send });
}

(async () => {
  // --- список ---
  resetWorld();
  let env = makeEnv();
  await open(env);
  let r = env.out[0];
  assert.ok(r.text.startsWith("📋 Найдены задачи на проверку проекта:"));
  assert.ok(r.text.includes("1. Дата замера: 01.12.2026; Адрес замера: `Москва, ул. Ленина＿5`;"));
  assert.ok(r.text.includes("Ссылка на сделку: https://zlmk.amocrm.ru/leads/detail/101; Ссылка на проект: https://disk.test/project-101.pdf"));
  assert.ok(!r.text.includes("Омск"), "чужие сделки не показываются");
  assert.ok(!r.text.includes("Сочи"), "задачи, поставленные на другого сотрудника, не показываются");
  assert.strictEqual(contactCalls, 2, "контакт запрашивается только для сделок своего инженера");
  assert.deepStrictEqual(r.buttons, ["М/1", "Д/2"]);
  assert.deepStrictEqual(r.options, { markdown: true });

  // --- карточка в статусе «Отправлено на проектирование»: есть кнопка субподряда ---
  r = await say(env, "М/1");
  assert.ok(r.text.includes("*Ссылка на проект:* https://disk.test/project-101.pdf"));
  assert.deepStrictEqual(r.buttons, ["Проект сделан верно", "Проект верный, субподряд", "Нужны правки в проект", "Категорический отказ"]);

  // --- «Проект верный, субподряд» ---
  r = await say(env, "Проект верный, субподряд");
  assert.deepStrictEqual(closed[0], [101, 1, "Проект сделан верно, отправить на субподряд"]);
  assert.ok(env.out.some((m) => m.text === 'Задача amoCRM закрыта с результатом "Проект сделан верно, отправить на субподряд"'));
  assert.ok(!env.out.some((m) => m.text.includes("Ожидаю следующую задачу")), "при субподряде не ждём «Отправить проект»");
  assert.ok(r.text.startsWith("📋 Найдены задачи"), "после закрытия — снова список");
  assert.deepStrictEqual(r.buttons, ["Д/2"]);

  // --- другая сделка (не «на проектировании»): нет кнопки субподряда; правки ---
  r = await say(env, "Д/2");
  assert.deepStrictEqual(r.buttons, ["Проект сделан верно", "Нужны правки в проект", "Категорический отказ"]);
  r = await say(env, "Проект верный, субподряд");
  assert.strictEqual(r.text, "Выберите действие кнопкой.", "субподряда нет вне статуса «Отправлено на проектирование»");
  r = await say(env, "Нужны правки в проект");
  assert.strictEqual(r.text, "Укажите комментарий для проектировщика");
  r = await say(env, "   ");
  assert.ok(r.text.startsWith("Комментарий не может быть пустым"));
  failSensei = true;
  r = await say(env, "Поправьте размеры");
  assert.ok(r.text.includes("Отправьте любое сообщение, чтобы повторить"));
  failSensei = false;
  r = await say(env, "повтор");
  assert.strictEqual(notes.length, 1, "примечание при повторе не дублируется");
  assert.deepStrictEqual(notes[0], [102, "Поправьте размеры", { pin: false }]);
  assert.deepStrictEqual(closed[1], [102, 2, "Нужны правки в проект"]);
  assert.ok(env.out.some((m) => m.text === 'Задача amoCRM закрыта с результатом "Нужны правки в проект"'));
  assert.strictEqual(env.out[env.out.length - 2].text, "Задач на проверку проекта не найдено");
  assert.strictEqual(r.text, "MAIN_MENU");
  assert.strictEqual(pc.isActive("u1"), false);

  // --- «Проект сделан верно» + статус «на проектировании» → ожидание → выбор отправки ---
  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "М/1");
  r = await say(env, "Проект сделан верно");
  assert.deepStrictEqual(closed[0], [101, 1, "Проект сделан верно"]);
  const texts = env.out.map((m) => m.text);
  assert.ok(texts.includes("⌛ Ожидаю следующую задачу в сделке..."));
  assert.strictEqual(r.text, "Отправить клиенту проект?");
  assert.deepStrictEqual(r.buttons, ["Отправлю вручную", "Отправить шаблон WhatsApp", "Отправить шаблон e-mail", "Категорический отказ"]);
  r = await say(env, "что-то другое");
  assert.strictEqual(r.text, "Отправить клиенту проект?");
  r = await say(env, "Отправить шаблон WhatsApp");
  assert.deepStrictEqual(closed[1], [101, 777, "Отправить шаблон WhatsApp"]);
  assert.ok(
    env.out.some((m) => m.text === 'Задача amoCRM закрыта с результатом "Отправить шаблон WhatsApp". Ссылка на сделку: https://zlmk.amocrm.ru/leads/detail/101')
  );
  assert.ok(r.text.startsWith("📋 Найдены задачи"));

  // «Категорический отказ» при выборе способа отправки: комментарий → примечание → закрытие задачи «Отправить проект»
  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "М/1");
  await say(env, "Проект сделан верно");
  closed.length = 0;
  r = await say(env, "Категорический отказ");
  assert.strictEqual(r.text, "Укажите комментарий для менеджера");
  assert.strictEqual(closed.length, 0);
  failSensei = true;
  r = await say(env, "Отказ клиента");
  assert.ok(r.text.includes("Отправьте любое сообщение, чтобы повторить"));
  failSensei = false;
  const notesBefore = notes.length;
  await say(env, "повтор");
  assert.strictEqual(notes.length, notesBefore, "примечание при повторе не дублируется");
  assert.deepStrictEqual(notes[notes.length - 1], [101, "Отказ клиента", { pin: false }]);
  assert.deepStrictEqual(closed[0], [101, 777, "Категорический отказ"]);

  // --- задача «Отправить проект» не появилась ---
  resetWorld();
  waitResult = null;
  env = makeEnv();
  await open(env);
  await say(env, "М/1");
  r = await say(env, "Проект сделан верно");
  assert.strictEqual(r.text, "MAIN_MENU");
  assert.ok(env.out.some((m) => m.text.includes("Не дождался появления задачи «Отправить проект»")));
  waitResult = { id: 777 };

  // --- «Категорический отказ» и «Проект сделан верно» вне статуса: без ожидания ---
  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "Д/2");
  r = await say(env, "Категорический отказ");
  // комментарий запрашивается ДО закрытия задачи
  assert.strictEqual(r.text, "Укажите комментарий для менеджера");
  assert.strictEqual(closed.length, 0, "до комментария задача не закрывается");
  r = await say(env, "   ");
  assert.ok(r.text.startsWith("Комментарий не может быть пустым"));
  await say(env, "Клиент отказался");
  assert.deepStrictEqual(notes[0], [102, "Клиент отказался", { pin: false }]);
  assert.deepStrictEqual(closed[0], [102, 2, "Категорический отказ"]);
  await say(env, "М/1");
  await say(env, "Категорический отказ");
  await say(env, "Не подходит цена");
  assert.deepStrictEqual(notes[1], [101, "Не подходит цена", { pin: false }]);
  assert.deepStrictEqual(closed[1], [101, 1, "Категорический отказ"]);

  resetWorld();
  env = makeEnv();
  await open(env);
  await say(env, "Д/2");
  await say(env, "Проект сделан верно");
  assert.ok(!env.out.some((m) => m.text.includes("Ожидаю следующую задачу")));

  // --- статусы «Инженер отправил проект» (11363691 / 29294016): тоже есть кнопка субподряда ---
  for (const statusId of [11363691, 29294016]) {
    resetWorld();
    leads[102].status_id = statusId;
    env = makeEnv();
    await open(env);
    r = await say(env, "Д/2");
    assert.deepStrictEqual(r.buttons, ["Проект сделан верно", "Проект верный, субподряд", "Нужны правки в проект", "Категорический отказ"]);
    await say(env, "Проект верный, субподряд");
    assert.deepStrictEqual(closed[0], [102, 2, "Проект сделан верно, отправить на субподряд"]);
  }

  // --- «Проект сделан верно» в статусах «Инженер отправил проект»: ждём задачу «Отправить проект» ---
  for (const statusId of [11363691, 29294016]) {
    resetWorld();
    leads[102].status_id = statusId;
    env = makeEnv();
    await open(env);
    await say(env, "Д/2");
    r = await say(env, "Проект сделан верно");
    assert.ok(env.out.some((m) => m.text === "⌛ Ожидаю следующую задачу в сделке..."));
    assert.strictEqual(r.text, "Отправить клиенту проект?");
    assert.deepStrictEqual(closed[0], [102, 2, "Проект сделан верно"]);
  }

  // --- нет задач ---
  resetWorld();
  tasks = [];
  env = makeEnv();
  await open(env);
  assert.strictEqual(env.out[0].text, "Задач на проверку проекта не найдено");
  assert.strictEqual(env.out[1].text, "MAIN_MENU");

  console.log("OK: все проверки сценария «Проверить проект» пройдены");
})().catch((error) => {
  console.error("ПРОВАЛ:", error);
  process.exit(1);
});
