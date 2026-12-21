// Проверка логики электронного паспорта объекта на заглушках:  node passportService.test.js
// Паспорт создаётся при «Замер подтвержден»; при «Замер состоялся» — только если его ещё нет.
const assert = require("assert");
const { createPassportService } = require("./passportService");

function makeEnv({ enabled = true, notes = [], importError = null, notesError = null } = {}) {
  const env = {
    imports: [],
    addedNotes: [],
    sent: [],
    errors: [],
    notes: notes.map((item) => ({ leadId: 100, ...item })), // примечания сделок: [{leadId, url, noteId}]
    importError,
    notesError,
    send: async (text) => env.sent.push(text)
  };

  env.service = createPassportService({
    isEnabled: () => enabled,
    findPassportInNotes: async (leadId) => {
      if (env.notesError) {
        throw new Error(env.notesError);
      }

      const own = env.notes.filter((item) => item.leadId === leadId);

      return own.length ? { url: own[own.length - 1].url, noteId: own[own.length - 1].noteId } : null;
    },
    importMeasurement: async (leadId) => {
      env.imports.push(leadId);

      if (env.importError) {
        throw env.importError;
      }

      return { link: `https://site.test/passports/${leadId}` };
    },
    addNote: async (leadId, text, options) => {
      env.addedNotes.push({ leadId, text, options });
      env.notes.push({ leadId, url: text.replace("Ссылка на электронный паспорт объекта: ", ""), noteId: 500 + env.addedNotes.length });

      return { _embedded: { notes: [{ id: 500 + env.addedNotes.length }] } };
    },
    describeSiteError: (error) => (error.siteUnavailable ? "Сайт не ответил вовремя." : ""),
    logError: (...args) => env.errors.push(args.join(" "))
  });

  return env;
}

let passed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}\n    ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}

async function main() {
  await check("подтверждение замера: паспорт создаётся, ссылка — в примечании (не закреплённом)", async () => {
    const env = makeEnv();
    const link = await env.service.ensure(env.send, 100);

    assert.strictEqual(link, "https://site.test/passports/100");
    assert.deepStrictEqual(env.imports, [100]);
    assert.strictEqual(env.addedNotes.length, 1);
    assert.strictEqual(env.addedNotes[0].text, "Ссылка на электронный паспорт объекта: https://site.test/passports/100");
    assert.deepStrictEqual(env.addedNotes[0].options, { pin: false });
    assert.deepStrictEqual(env.service.store[100], { url: "https://site.test/passports/100", noteId: 501 });
    assert.deepStrictEqual(env.sent, []);
  });

  await check("проведение замера после подтверждения: паспорт НЕ создаётся повторно, ссылка та же", async () => {
    const env = makeEnv();

    await env.service.ensure(env.send, 100); // подтверждение
    const link = await env.service.ensure(env.send, 100); // «Замер состоялся»

    assert.strictEqual(link, "https://site.test/passports/100");
    assert.strictEqual(env.imports.length, 1, "паспорт создан только один раз");
    assert.strictEqual(env.addedNotes.length, 1, "примечание только одно");
  });

  await check("бот перезапускался между подтверждением и проведением: ссылка берётся из примечания", async () => {
    const env = makeEnv({ notes: [{ url: "https://site.test/passports/OLD", noteId: 77 }] });
    const link = await env.service.ensure(env.send, 100);

    assert.strictEqual(link, "https://site.test/passports/OLD");
    assert.strictEqual(env.imports.length, 0);
    assert.strictEqual(env.addedNotes.length, 0);
    assert.deepStrictEqual(env.service.store[100], { url: "https://site.test/passports/OLD", noteId: 77 });
  });

  await check("подтверждение прошло без паспорта (ошибка сайта): при проведении паспорт создаётся", async () => {
    const env = makeEnv({ importError: Object.assign(new Error("timeout of 30000ms exceeded"), { siteUnavailable: true }) });

    // подтверждение: сайт не ответил
    assert.strictEqual(await env.service.ensure(env.send, 100), "");
    assert.strictEqual(env.sent.length, 1);
    assert.match(env.sent[0], /Не удалось создать электронный паспорт объекта/);
    assert.match(env.sent[0], /Сайт не ответил вовремя/);
    assert.strictEqual(env.addedNotes.length, 0, "без паспорта примечания нет");
    assert.strictEqual(env.service.store[100], undefined);

    // проведение: сайт ожил
    env.importError = null;

    assert.strictEqual(await env.service.ensure(env.send, 100), "https://site.test/passports/100");
    assert.strictEqual(env.imports.length, 2);
    assert.strictEqual(env.addedNotes.length, 1);
  });

  await check("не удалось прочитать примечания — создаём паспорт (а не молча без ссылки)", async () => {
    const env = makeEnv({ notesError: "amoCRM notes HTTP 500" });

    assert.strictEqual(await env.service.ensure(env.send, 100), "https://site.test/passports/100");
    assert.ok(env.errors.some((line) => line.includes("amoCRM notes HTTP 500")));
  });

  await check("сайт создал паспорт, но не удалось записать примечание: ссылка всё равно возвращается и запоминается", async () => {
    const env = makeEnv();
    const base = env.service;
    const broken = createPassportService({
      isEnabled: () => true,
      findPassportInNotes: async () => null,
      importMeasurement: async (id) => ({ link: `https://site.test/passports/${id}` }),
      addNote: async () => {
        throw new Error("amoCRM POST notes HTTP 400");
      },
      describeSiteError: () => "",
      logError: (...args) => env.errors.push(args.join(" "))
    });

    assert.ok(base);
    assert.strictEqual(await broken.ensure(env.send, 100), "https://site.test/passports/100");
    assert.deepStrictEqual(broken.store[100], { url: "https://site.test/passports/100", noteId: null });
    assert.strictEqual(await broken.ensure(env.send, 100), "https://site.test/passports/100"); // из памяти
  });

  await check("несколько нажатий подряд: сайту уходит один запрос, остальные ждут его результат", async () => {
    const env = makeEnv();
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    const original = env.service;
    let imports = 0;
    const slow = createPassportService({
      isEnabled: () => true,
      findPassportInNotes: async () => null,
      importMeasurement: async (id) => {
        imports += 1;
        await gate;

        return { link: `https://site.test/passports/${id}` };
      },
      addNote: async () => ({ _embedded: { notes: [{ id: 1 }] } }),
      describeSiteError: () => "",
      logError: () => {}
    });

    assert.ok(original);

    const calls = [slow.ensure(env.send, 100), slow.ensure(env.send, 100), slow.ensure(env.send, 100)];

    release();

    const links = await Promise.all(calls);

    assert.strictEqual(imports, 1, "на сайт ушёл один запрос");
    assert.deepStrictEqual(links, Array(3).fill("https://site.test/passports/100"));
  });

  await check("разные сделки не путаются", async () => {
    const env = makeEnv();

    assert.strictEqual(await env.service.ensure(env.send, 1), "https://site.test/passports/1");
    assert.strictEqual(await env.service.ensure(env.send, 2), "https://site.test/passports/2");
    assert.strictEqual(await env.service.ensure(env.send, 1), "https://site.test/passports/1");
    assert.deepStrictEqual(env.imports, [1, 2]);
  });

  await check("отправка на сайт выключена: ничего не вызывается", async () => {
    const env = makeEnv({ enabled: false });

    assert.strictEqual(await env.service.ensure(env.send, 100), "");
    assert.strictEqual(env.imports.length, 0);
    assert.strictEqual(env.addedNotes.length, 0);
    assert.deepStrictEqual(env.sent, []);
  });

  console.log(`\nПройдено проверок: ${passed}${process.exitCode ? " — ЕСТЬ ОШИБКИ" : " — всё хорошо"}`);
}

main();
