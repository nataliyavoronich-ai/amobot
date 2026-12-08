// Проверка отправки замера на сайт на заглушках:  node measureImport.test.js
const assert = require("assert");
const mi = require("./measureImport");

const leads = {
  1: { id: 1, responsible_user_id: 10, owner: "Сергей Сидоров", contract: "М 26 11 26 04", address: "г. Москва, ул. Примерная, д. 10" },
  2: { id: 2, responsible_user_id: 11, owner: "Анна Петрова", contract: "Д/1", address: "Тула" }
};
const contacts = {
  1: { name: "Иванов Иван Иванович", phones: ["+79990001234", "+79990005678"], email: "ivan@mail.ru" },
  2: { name: "Без почты", phones: ["+79991112233"], email: "не-почта" }
};

const ctx = {
  FIELD: { CONTRACT_NUMBER: 5, ADDRESS: 2, ENGINEER: 3, CONTACT_EMAIL: 4 },
  getLead: async (id) => leads[id] || null,
  getMainContactId: (lead) => lead.id,
  getContact: async (id) => contacts[id],
  getContactPhones: (contact) => contact.phones,
  getFieldValueJoined: (entity, fieldId) => {
    if (fieldId === 5) return entity.contract;
    if (fieldId === 2) return entity.address;
    if (fieldId === 3) return entity.owner;
    if (fieldId === 4) return entity.email;
    return "";
  },
  getUserName: async (id) => (id === 10 ? "Анна Петрова" : "Анна Петрова") // ответственный
};

(async () => {
  // состав JSON
  let payload = await mi.buildPayload(ctx, 1);
  assert.deepStrictEqual(payload, {
    contractNo: "М 26 11 26 04",
    address: "г. Москва, ул. Примерная, д. 10",
    client: "Иванов Иван Иванович",
    phone: "+79990001234, +79990005678",
    email: "ivan@mail.ru",
    assignedEmployees: ["Анна Петрова", "Сергей Сидоров"]
  });

  // e-mail без «@» не отправляем; ответственный = инженер → без повтора
  payload = await mi.buildPayload(ctx, 2);
  assert.strictEqual(payload.email, "");
  assert.deepStrictEqual(payload.assignedEmployees, ["Анна Петрова"]);

  assert.strictEqual(mi.pickEmail("a b, x@y.ru"), "x@y.ru");
  assert.strictEqual(mi.pickEmail(""), "");

  // разбор ответа
  assert.strictEqual(mi.extractLink("https://nzlmk.ru/m/abc"), "https://nzlmk.ru/m/abc");
  assert.strictEqual(mi.extractLink({ ok: true, url: "https://nzlmk.ru/m/1" }), "https://nzlmk.ru/m/1");
  assert.strictEqual(mi.extractLink({ result: { data: { x: "https://nzlmk.ru/m/2" } } }), "https://nzlmk.ru/m/2");
  assert.strictEqual(mi.extractLink({ ok: false }), "");

  // отправка: адрес, заголовок, тело; успех
  const calls = [];
  const http = {
    post: async (url, body, options) => {
      calls.push({ url, body, options });
      return { status: 200, data: { url: "https://nzlmk.ru/m/ok" } };
    }
  };
  const result = await mi.importMeasurement({ ctx, leadId: 1, http });
  assert.strictEqual(result.link, "https://nzlmk.ru/m/ok");
  assert.strictEqual(calls[0].url, "https://nzlmk.ru/local/measurement/workspace.php/api/integrations/amo/passports");
  assert.strictEqual(calls[0].options.headers.Authorization, undefined, "без токена заголовка нет");
  await mi.importMeasurement({ ctx, leadId: 1, http, token: "T0KEN" });
  assert.strictEqual(calls[1].options.headers.Authorization, "Bearer T0KEN");
  assert.strictEqual(calls[0].options.headers["Content-Type"], "application/json");
  assert.strictEqual(calls[0].body.contractNo, "М 26 11 26 04");

  // ошибка HTTP и ответ без ссылки
  await assert.rejects(
    mi.importMeasurement({ ctx, leadId: 1, http: { post: async () => ({ status: 500, data: "err" }) } }),
    /HTTP 500/
  );
  await assert.rejects(
    mi.importMeasurement({ ctx, leadId: 1, http: { post: async () => ({ status: 200, data: { ok: true } }) } }),
    /нет ссылки/
  );
  await assert.rejects(mi.importMeasurement({ ctx, leadId: 99, http }), /Не удалось получить сделку/);

  console.log("OK: все проверки отправки замера на сайт пройдены");
})().catch((error) => {
  console.error("ПРОВАЛ:", error);
  process.exit(1);
});
