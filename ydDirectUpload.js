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
async function uploadDirect({ http, headers, path, fileUrl, withRetry }) {
  const source = await http.get(fileUrl, {
    responseType: "stream",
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
  const length = Number(source.headers && source.headers["content-length"]);
  let body = source.data;
  const putHeaders = { "Content-Type": "application/octet-stream" };

  if (Number.isFinite(length) && length > 0) {
    putHeaders["Content-Length"] = String(length);
  } else {
    body = await readAll(source.data);
    putHeaders["Content-Length"] = String(body.length);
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

  return true;
}

module.exports = { uploadDirect };
