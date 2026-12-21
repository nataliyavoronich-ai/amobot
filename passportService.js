// Электронный паспорт объекта: создаётся один раз (при «Замер подтвержден»), дальше берётся
// уже созданный. Зависимости передаются снаружи, поэтому логика проверяется тестом
// (passportService.test.js) без настоящего сайта и amoCRM.
//
// ensure(send, leadId) — ссылка на паспорт по сделке:
//   1) из памяти бота;
//   2) из примечания сделки «Ссылка на электронный паспорт объекта: …» (если бот перезапускался);
//   3) если паспорта нет — создаёт его на сайте и пишет примечание (НЕ закреплённое).
// Возвращает ссылку либо "" (отправка выключена или не удалась).

function createPassportService({ isEnabled, findPassportInNotes, importMeasurement, addNote, describeSiteError, logError }) {
  const store = {};
  const inFlight = new Map(); // сделка → идущее сейчас создание паспорта

  async function create(send, leadId) {
    let link = "";

    try {
      link = (await importMeasurement(leadId)).link;
    } catch (error) {
      logError("[Замер → сайт] ошибка отправки:", error.message);

      const reasonText = describeSiteError(error);

      await send(
        "⚠️ Не удалось создать электронный паспорт объекта на сайте.\n" +
          (reasonText
            ? `${reasonText}\nПопробуйте ещё раз чуть позже или обратитесь к администратору.\n`
            : "Подробности есть в логах.\n") +
          "Сценарий продолжается без ссылки."
      );

      return "";
    }

    // Примечание добавляем БЕЗ закрепления: закрепится после «Отчет загружен 2.0».
    let noteId = null;

    try {
      const noteResponse = await addNote(leadId, `Ссылка на электронный паспорт объекта: ${link}`, { pin: false });
      const created =
        noteResponse && noteResponse._embedded && Array.isArray(noteResponse._embedded.notes)
          ? noteResponse._embedded.notes
          : [];

      noteId = created[0] && created[0].id ? created[0].id : null;
    } catch (error) {
      logError("[Замер → сайт] не удалось добавить примечание со ссылкой:", error.message);
    }

    store[leadId] = { url: link, noteId };

    return link;
  }

  // Если по сделке паспорт уже создаётся (например, инженер несколько раз нажал кнопку),
  // повторные вызовы ждут тот же запрос, а не шлют сайту новые.
  function ensure(send, leadId) {
    if (!isEnabled()) {
      return Promise.resolve("");
    }

    if (inFlight.has(leadId)) {
      return inFlight.get(leadId);
    }

    const task = ensureOnce(send, leadId).finally(() => inFlight.delete(leadId));

    inFlight.set(leadId, task);

    return task;
  }

  async function ensureOnce(send, leadId) {
    const known = store[leadId];

    if (known && known.url) {
      return known.url;
    }

    try {
      const fromNotes = await findPassportInNotes(leadId);

      if (fromNotes && fromNotes.url) {
        store[leadId] = fromNotes;

        return fromNotes.url;
      }
    } catch (error) {
      logError("[Замер → сайт] не удалось проверить примечания сделки на наличие паспорта:", error.message);
    }

    return create(send, leadId);
  }

  return { store, ensure, create };
}

module.exports = { createPassportService };
