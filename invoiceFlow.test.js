// Проверка сценария «Создать счет» на заглушках (без реального PayKeeper):  node invoiceFlow.test.js
const assert = require("assert");
const path = require("path");

const calls = [];
let nextId = 1000;
let failCreate = false;

require.cache[require.resolve("./paykeeper")] = {
  id: path.resolve("./paykeeper.js"),
  filename: path.resolve("./paykeeper.js"),
  loaded: true,
  exports: {
    createInvoice: async (data) => {
      if (failCreate) throw new Error("PayKeeper /change/invoice/preview/: тест-ошибка");
      const id = String(nextId++);
      calls.push(["create", { ...data }]);
      return { id, url: `https://pk.test/bill/${id}/` };
    },
    sendInvoice: async (id) => calls.push(["send", id]),
    revokeInvoice: async (id) => calls.push(["revoke", id])
  }
};

const mails = [];
let failMail = false;

require.cache[require.resolve("./mailer")] = {
  id: path.resolve("./mailer.js"),
  filename: path.resolve("./mailer.js"),
  loaded: true,
  exports: {
    sendMail: async (mail) => {
      if (failMail) throw new Error("SMTP тест-ошибка");
      mails.push(mail);
    }
  }
};

const flow = require("./invoiceFlow");
const published = [];
let failPublish = false;

function makeEnv() {
  const out = [];
  const images = [];
  return {
    out,
    images,
    send: async (text, buttons) => out.push({ text, buttons }),
    sendImage: async (buf, name) => images.push({ size: buf.length, name }),
    exited: false
  };
}

async function say(env, text) {
  const exit = { done: false };
  await flow.handle({
    userKey: "u1",
    text,
    send: env.send,
    sendImage: env.sendImage,
    publishQr: async (buf, contract) => {
      if (failPublish) throw new Error("Диск тест-ошибка");
      published.push({ size: buf.length, contract });
      return `https://disk.test/qr/${published.length}`;
    },
    onExit: async () => (env.exited = true)
  });
  return env.out[env.out.length - 1];
}

(async () => {
  // валидаторы
  assert.strictEqual(flow.parseAmount("15000"), 15000);
  for (const bad of ["15 000", "15000р", "0", "-5", "12.5", "", "abc"]) assert.strictEqual(flow.parseAmount(bad), null, bad);
  assert.strictEqual(flow.parsePhone("89991234567"), "+79991234567");
  assert.strictEqual(flow.parsePhone("+7 (999) 123-45-67"), "+79991234567");
  for (const bad of ["79991234567", "8999123456", "+89991234567", "тел 89991234567", "89991234567a"]) assert.strictEqual(flow.parsePhone(bad), null, bad);
  assert.strictEqual(flow.parseContract("12/А-1"), null);
  assert.strictEqual(flow.parseContract("ДГ12/2026"), "ДГ12/2026");
  assert.strictEqual(flow.parseContract("12 3"), null);
  assert.strictEqual(flow.parseEmail("a@b.ru"), "a@b.ru");
  assert.strictEqual(flow.parseEmail("a@b"), null);

  // полный путь
  const env = makeEnv();
  await flow.start("u1", env.send);
  assert.strictEqual(env.out[0].text, "Сумма к оплате:");
  assert.ok(env.out[0].buttons.includes("Назад"));

  let r = await say(env, "15000р");
  assert.ok(/только цифрами/.test(r.text));
  r = await say(env, "15000");
  assert.strictEqual(r.text, "Фамилия Имя клиента:");
  r = await say(env, "Иванов Иван");
  assert.strictEqual(r.text, "Телефон:");
  r = await say(env, "123");
  assert.ok(/номер телефона/.test(r.text));
  r = await say(env, "8 (999) 123-45-67");
  assert.strictEqual(r.text, "E-mail клиента:");
  r = await say(env, "не-почта");
  assert.ok(/корректный адрес/.test(r.text));
  r = await say(env, "client@mail.ru");
  assert.strictEqual(r.text, "Номер договора:");
  r = await say(env, "ДГ-12");
  assert.ok(/только буквы, цифры/.test(r.text));
  r = await say(env, "ДГ12/2026");
  assert.ok(r.text.includes("Оплата по договору ДГ12/2026"));
  assert.ok(r.text.includes("E-mail: client@mail.ru"));
  assert.deepStrictEqual(r.buttons, ["Отправить счет на e-mail", "Создать QR", "Создать ссылку на QR", "Отправить QR на e-mail", "Назад"]);
  assert.strictEqual(calls.length, 0, "счёт создаётся только при выборе действия");

  // отдельной кнопки-ссылки нет
  r = await say(env, "Создать ссылку на оплату");
  assert.strictEqual(r.text, "Выберите действие кнопкой.");
  assert.strictEqual(calls.length, 0);

  // QR — в подписи ссылка на QR (а не на счёт)
  r = await say(env, "Создать QR");
  assert.ok(r.text.includes("Ссылка на QR:\nhttps://disk.test/qr/1"));
  assert.ok(!r.text.includes("pk.test"), "ссылки на счёт в подписи больше нет");
  assert.strictEqual(published.length, 1);
  assert.strictEqual(published[0].contract, "ДГ12/2026");

  // «Создать ссылку на QR»: та же опубликованная картинка, повторно не загружается
  r = await say(env, "Создать ссылку на QR");
  assert.ok(r.text.includes("Ссылка на QR для оплаты"));
  assert.ok(r.text.includes("https://disk.test/qr/1"));
  assert.strictEqual(published.length, 1);
  assert.strictEqual(calls[0][1].amount, 15000);
  assert.strictEqual(calls[0][1].phone, "+79991234567");
  assert.strictEqual(calls[0][1].contract, "ДГ12/2026");
  assert.strictEqual(calls[0][1].clientName, "Иванов Иван");
  assert.strictEqual(calls.filter((c) => c[0] === "create").length, 1);
  assert.strictEqual(env.images.length, 1);
  assert.ok(env.images[0].size > 500);

  // публикация QR не удалась: «Создать QR» даёт запасную ссылку на оплату, «Создать ссылку на QR» — ошибку
  // (для новой проверки сбрасываем кэш ссылки через «Назад» → «Договор» позже; здесь кэш уже есть)
  // QR на e-mail: отдельное письмо, тема и вложение; счёт тот же
  r = await say(env, "Отправить QR на e-mail");
  assert.ok(r.text.includes("✅ QR отправлен на client@mail.ru"));
  assert.strictEqual(mails.length, 1);
  assert.strictEqual(mails[0].to, "client@mail.ru");
  assert.strictEqual(mails[0].subject, "QR на оплату по договору ДГ12/2026");
  assert.strictEqual(mails[0].attachments.length, 1);
  assert.strictEqual(mails[0].attachments[0].contentType, "image/png");
  assert.ok(mails[0].attachments[0].content.length > 500);
  assert.strictEqual(calls.filter((c) => c[0] === "create").length, 1);
  failMail = true;
  r = await say(env, "Отправить QR на e-mail");
  assert.ok(r.text.startsWith("❌ Не удалось отправить QR на e-mail"));
  failMail = false;

  // e-mail: тот же счёт (всегда один), письмо уходит на введённую почту
  r = await say(env, "Отправить счет на e-mail");
  assert.ok(r.text.includes("✅ Счёт отправлен на client@mail.ru"));
  assert.deepStrictEqual(calls.filter((c) => c[0] === "create").map((c) => c[1].email), ["client@mail.ru"]);
  assert.deepStrictEqual(calls.filter((c) => c[0] === "send"), [["send", "1000"]]);
  assert.strictEqual(calls.filter((c) => c[0] === "revoke").length, 0);

  // назад: из «действий» к договору; счёт отзывается и создастся заново
  r = await say(env, "Назад");
  assert.strictEqual(r.text, "Номер договора:");
  assert.ok(calls.some((c) => c[0] === "revoke" && c[1] === "1000"));
  r = await say(env, "55");
  assert.ok(r.text.includes("Договор: 55"));
  failCreate = true;
  r = await say(env, "Создать QR");
  assert.ok(r.text.startsWith("❌ Не удалось создать счёт"));
  failCreate = false;

  // после «Назад» счёт и ссылка на QR создаются заново; сбой публикации
  failPublish = true;
  r = await say(env, "Создать ссылку на QR");
  assert.ok(r.text.startsWith("❌ Не удалось создать ссылку на QR"));
  r = await say(env, "Создать QR");
  assert.ok(r.text.includes("Ссылка на оплату:\nhttps://pk.test/bill/"), "запасной вариант: ссылка на оплату");
  failPublish = false;

  // назад по всем шагам до выхода в меню
  for (const expected of ["Номер договора:", "E-mail клиента:", "Телефон:", "Фамилия Имя клиента:", "Сумма к оплате:"]) {
    r = await say(env, "Назад");
    assert.strictEqual(r.text, expected);
  }
  await say(env, "Назад");
  assert.strictEqual(env.exited, true);
  assert.strictEqual(flow.isActive("u1"), false);

  console.log("OK: все проверки сценария «Создать счет» пройдены");
})().catch((error) => {
  console.error("ПРОВАЛ:", error);
  process.exit(1);
});
