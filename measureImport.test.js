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

  // проверка «замерный лист 2.0 загружен»: distribution = ок, остальное — полный текст ошибки
  const checkCalls = [];
  const makeHttp = (status, data) => ({
    post: async (url, body, options) => {
      checkCalls.push({ url, body, options });
      return { status, data };
    }
  });
  const base = { url: "https://example.test/finish", token: "TKN", passportUrl: "https://nzlmk.ru/p/1", employeeLogin: "eng@example.com" };

  let check = await mi.checkMeasurementDone({
    ...base,
    http: makeHttp(200, { status: "distribution", message: "Замер завершён.", url: "https://nzlmk.ru/p/1" })
  });
  assert.strictEqual(check.ok, true);
  assert.strictEqual(check.message, "Замер завершён.");
  assert.deepStrictEqual(checkCalls[0].body, { passportUrl: "https://nzlmk.ru/p/1", employeeLogin: "eng@example.com" });
  assert.strictEqual(checkCalls[0].options.headers.Authorization, "Bearer TKN");

  // Таймаут сайта: одна повторная попытка, затем понятная ошибка
  {
    let tries = 0;
    const flaky = {
      post: async () => {
        tries += 1;

        if (tries === 1) {
          throw new Error("timeout of 45000ms exceeded");
        }

        return { status: 200, data: { passportUrl: "https://nzlmk.ru/p/ok" } };
      }
    };
    const recovered = await mi.importMeasurement({ ctx, leadId: 1, http: flaky });

    assert.strictEqual(tries, 2);
    assert.strictEqual(recovered.link, "https://nzlmk.ru/p/ok");

    let dead = 0;
    let failure = null;

    try {
      await mi.importMeasurement({ ctx, leadId: 1, http: { post: async () => { dead += 1; throw new Error("timeout"); } } });
    } catch (error) {
      failure = error;
    }

    assert.strictEqual(dead, 2);
    assert.ok(failure && /не ответил вовремя/.test(mi.describeSiteError(failure)));
  }

  // Понятный текст ошибки при неразобранных сотрудниках
  {
    const failure = new Error("x");

    failure.siteData = {
      error: "assignees_not_resolved",
      employees: [{ name: "Борисенков Федор", reason: "not_found" }, { name: "Артур", reason: "ambiguous" }]
    };

    const text = mi.describeSiteError(failure);

    assert.ok(text.includes("• Борисенков Федор — не найден на сайте"));
    assert.ok(text.includes("• Артур — на сайте несколько сотрудников с таким именем"));
    assert.strictEqual(mi.describeSiteError(new Error("y")), "");
  }

  check = await mi.checkMeasurementDone({ ...base, http: makeHttp(422, { error: "missing_measurement_media", message: "Не загружены фото/видео с замера." }) });
  assert.strictEqual(check.ok, false);
  assert.strictEqual(check.error, "missing_measurement_media");
  assert.strictEqual(check.message, "Не загружены фото/видео с замера.");

  check = await mi.checkMeasurementDone({ ...base, http: makeHttp(422, { error: "no_sheets", message: "замерный лист отсутствует" }) });
  assert.strictEqual(check.ok, false);
  assert.strictEqual(check.message, "замерный лист отсутствует");

  const longMessage = "Каркас — Объект: Чистая высота.\nКаркас — Лестница: Проступь, Высота ступени.\nДПК — Данные для монтажа: Высотные работы.";
  check = await mi.checkMeasurementDone({ ...base, http: makeHttp(422, { error: "incomplete_measurement", message: longMessage }) });
  assert.strictEqual(check.ok, false);
  assert.strictEqual(check.message, longMessage, "полный текст ошибки без сокращений");

  // статус 200, но не «distribution» — тоже отказ; сбой сети — отказ с текстом
  check = await mi.checkMeasurementDone({ ...base, http: makeHttp(200, { status: "draft", message: "Ещё не завершён" }) });
  assert.strictEqual(check.ok, false);
  check = await mi.checkMeasurementDone({ ...base, http: { post: async () => { throw new Error("timeout"); } } });
  assert.strictEqual(check.ok, false);
  assert.ok(check.message.includes("timeout"));
  assert.ok(check.message.includes("ещё раз"));

  // таймаут на первой попытке — вторая успешна
  {
    let tries = 0;
    const flaky = {
      post: async () => {
        tries += 1;

        if (tries === 1) {
          throw new Error("timeout of 30000ms exceeded");
        }

        return { status: 200, data: { status: "distribution", message: "ok" } };
      }
    };

    check = await mi.checkMeasurementDone({ ...base, http: flaky });
    assert.strictEqual(tries, 2);
    assert.strictEqual(check.ok, true);
  }

  console.log("OK: все проверки отправки замера на сайт пройдены");
})().catch((error) => {
  console.error("ПРОВАЛ:", error);
  process.exit(1);
});
