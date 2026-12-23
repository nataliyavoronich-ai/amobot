// Запасная загрузка файла на Яндекс.Диск: бот сам скачивает файл по ссылке (из мессенджера)
// и отправляет его на Диск. Нужна, когда Яндекс.Диск не смог сам скопировать файл по ссылке
// (операция «загрузка по URL» не завершилась). Зависимости передаются снаружи — проверяется
// тестом (ydDirectUpload.test.js) без сети.

async function readAll(stream) {
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

// http — axios-подобный объект (get/put); headers — заголовки авторизации Яндекс.Диска;
// withRetry(doRequest, label) — повтор при сбоях (ydRequestWithRetry).
async function uploadDirect({ http, headers, path, fileUrl, withRetry, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  // Просим источник не сжимать файл: иначе Content-Length относится к сжатым данным, а бот получает
  // уже распакованные — файл на Диске получался обрезанным и не открывался.
  const source = await http.get(fileUrl, {
    responseType: "stream",
    headers: { "Accept-Encoding": "identity" },
    timeout: 60000,
    maxRedirects: 5,
    validateStatus: () => true
  });

  if (source.status !== 200) {
    if (source.data && typeof source.data.destroy === "function") {
      source.data.destroy();
    }

    throw new Error(`не удалось скачать исходный файл: HTTP ${source.status}`);
  }

  const target = await withRetry(
    () =>
      http.get("https://cloud-api.yandex.net/v1/disk/resources/upload", {
        params: { path, overwrite: "true" },
        headers,
        timeout: 30000,
        validateStatus: () => true
      }),
    `адрес загрузки "${path}"`
  );

  if (target.status !== 200 || !target.data || !target.data.href) {
    if (source.data && typeof source.data.destroy === "function") {
      source.data.destroy();
    }

    throw new Error(`Яндекс.Диск не выдал адрес загрузки (HTTP ${target.status})`);
  }

  // Яндекс.Диск принимает файл с известной длиной: берём её из ответа источника,
  // а если её нет — сначала читаем файл целиком.
  // Длине из заголовка верим только если источник отдаёт файл без сжатия; иначе читаем файл целиком.
  const encoding = String((source.headers && source.headers["content-encoding"]) || "").toLowerCase();
  const length = Number(source.headers && source.headers["content-length"]);
  let body = source.data;
  let expectedSize;
  const putHeaders = { "Content-Type": "application/octet-stream" };

  if (Number.isFinite(length) && length > 0 && (!encoding || encoding === "identity")) {
    putHeaders["Content-Length"] = String(length);
    expectedSize = length;
  } else {
    body = await readAll(source.data);
    putHeaders["Content-Length"] = String(body.length);
    expectedSize = body.length;
  }

  const put = await http.put(target.data.href, body, {
    headers: putHeaders,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 300000,
    validateStatus: () => true
  });

  if (put.status !== 200 && put.status !== 201 && put.status !== 202) {
    throw new Error(`Яндекс.Диск не принял файл (HTTP ${put.status})`);
  }

  // Проверяем размер файла на Диске: обрезанный файл не должен остаться незамеченным.
  let actualSize = null;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const info = await http.get("https://cloud-api.yandex.net/v1/disk/resources", {
      params: { path, fields: "size" },
      headers,
      timeout: 30000,
      validateStatus: () => true
    });

    if (info.status === 200 && info.data && info.data.size !== undefined) {
      actualSize = Number(info.data.size);

      if (actualSize === expectedSize) {
        return true;
      }
    }

    if (attempt < 3) {
      await sleep(1500);
    }
  }

  if (actualSize !== null) {
    throw new Error(`размер файла на Диске (${actualSize}) не совпал с исходным (${expectedSize})`);
  }

  // Размер проверить не удалось (Диск не ответил) — файл принят, считаем загрузку выполненной.
  return true;
}

module.exports = { uploadDirect };
