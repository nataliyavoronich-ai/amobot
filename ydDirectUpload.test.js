// Проверка запасной загрузки на Яндекс.Диск на заглушках:  node ydDirectUpload.test.js
const assert = require("assert");
const { Readable } = require("stream");
const { uploadDirect } = require("./ydDirectUpload");

const withRetry = (doRequest) => doRequest();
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

function makeHttp({ sourceStatus = 200, sourceLength = "5", targetStatus = 200, putStatus = 201 } = {}) {
  const calls = [];

  return {
    calls,
    get: async (url, options) => {
      calls.push(["get", url, options]);

      if (url.startsWith("https://files.test/")) {
        return {
          status: sourceStatus,
          headers: sourceLength === null ? {} : { "content-length": sourceLength },
          data: Readable.from([Buffer.from("hello")])
        };
      }

      return targetStatus === 200
        ? { status: 200, data: { href: "https://uploader.test/put/1" } }
        : { status: targetStatus, data: {} };
    },
    put: async (url, body, options) => {
      calls.push(["put", url, body, options]);

      return { status: putStatus };
    }
  };
}

async function main() {
  await check("успешная загрузка: файл скачан и отправлен на Диск с overwrite", async () => {
    const http = makeHttp();

    assert.strictEqual(await uploadDirect({ http, headers: { Authorization: "OAuth x" }, path: "amoCRM/a.jpg", fileUrl: "https://files.test/a", withRetry }), true);

    const uploadGet = http.calls.find((c) => c[1].includes("resources/upload"));

    assert.deepStrictEqual(uploadGet[2].params, { path: "amoCRM/a.jpg", overwrite: "true" });

    const put = http.calls.find((c) => c[0] === "put");

    assert.strictEqual(put[1], "https://uploader.test/put/1");
    assert.strictEqual(put[3].headers["Content-Length"], "5");
  });

  await check("нет длины у источника: файл читается целиком, длина считается сама", async () => {
    const http = makeHttp({ sourceLength: null });

    await uploadDirect({ http, headers: {}, path: "p", fileUrl: "https://files.test/a", withRetry });

    const put = http.calls.find((c) => c[0] === "put");

    assert.ok(Buffer.isBuffer(put[2]));
    assert.strictEqual(put[2].toString(), "hello");
    assert.strictEqual(put[3].headers["Content-Length"], "5");
  });

  await check("источник недоступен — понятная ошибка", async () => {
    await assert.rejects(
      uploadDirect({ http: makeHttp({ sourceStatus: 403 }), headers: {}, path: "p", fileUrl: "https://files.test/a", withRetry }),
      /не удалось скачать исходный файл: HTTP 403/
    );
  });

  await check("Диск не выдал адрес загрузки — ошибка", async () => {
    await assert.rejects(
      uploadDirect({ http: makeHttp({ targetStatus: 507 }), headers: {}, path: "p", fileUrl: "https://files.test/a", withRetry }),
      /не выдал адрес загрузки \(HTTP 507\)/
    );
  });

  await check("Диск не принял файл — ошибка", async () => {
    await assert.rejects(
      uploadDirect({ http: makeHttp({ putStatus: 500 }), headers: {}, path: "p", fileUrl: "https://files.test/a", withRetry }),
      /не принял файл \(HTTP 500\)/
    );
  });

  console.log(`\nПройдено проверок: ${passed}${process.exitCode ? " — ЕСТЬ ОШИБКИ" : " — всё хорошо"}`);
}

main();
