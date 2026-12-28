// Проверка ссылок на замерный лист и фотоотчёт в боте проектировщиков:  node designerBot.links.test.js
const assert = require("assert");
const bot = require("./designerBot");

const ctx = { sanitizeForMarkdown: (v) => String(v) };
const SITE = "https://nzlmk.ru/local/measurement/workspace.php/p/1";
const DISK = "https://disk.yandex.ru/d/abc";
const REPORTS = "https://disk.yandex.ru/d/reports";
const base = { task_type_id: 0, lead_link: "https://x/leads/1", payments: [], reports_link: REPORTS };

// новый замерник, фото по-новому
let item = { ...base, measure_sheet_link: SITE, photo_link: SITE };
assert.deepStrictEqual(bot.measureLinks(item).map((l) => [l.label, l.url]), [["Электронный замерный лист и фотоотчет", SITE]]);
let card = bot.formatDesignerDetailCard(ctx, item, false);
assert.ok(card.includes("*Электронный замерный лист и фотоотчет:* " + SITE));
assert.ok(!card.includes("Отчеты и проекты"));
assert.ok(bot.formatDesignerListLine(ctx, item, 0).includes("📌 [Электронный замерный лист и фотоотчет](" + SITE + ")"));
assert.ok(!bot.formatDesignerListLine(ctx, item, 0).includes(REPORTS));

// новый замерник, фото по-старому (ссылка на Диск или пусто)
for (const photo of [DISK, ""]) {
  item = { ...base, measure_sheet_link: SITE, photo_link: photo };
  card = bot.formatDesignerDetailCard(ctx, item, false);
  assert.ok(card.includes("*Электронный замерный лист:* " + SITE));
  assert.ok(card.includes("*Фотоотчет:* " + REPORTS));
  assert.ok(!card.includes("Отчеты и проекты"));
  const line = bot.formatDesignerListLine(ctx, item, 0);
  assert.ok(line.includes("📌 [Электронный замерный лист](" + SITE + ")") && line.includes("📌 [Фотоотчет](" + REPORTS + ")"));
}

// всё по-старому — без изменений
item = { ...base, measure_sheet_link: DISK, photo_link: DISK };
card = bot.formatDesignerDetailCard(ctx, item, false);
assert.ok(card.includes("*Отчеты и проекты:* " + REPORTS));
assert.ok(!card.includes("Электронный"));
assert.ok(bot.formatDesignerListLine(ctx, item, 0).includes("📌 [Отчеты и проекты](" + REPORTS + ")"));
item = { ...base };
assert.ok(bot.formatDesignerDetailCard(ctx, item, false).includes("*Отчеты и проекты:* " + REPORTS));

// уведомление о новой задаче
const note = bot.formatNewTaskNotification(ctx, "Аня", [{ item: { ...base, measure_sheet_link: SITE, photo_link: SITE, contract_number: "А/1" }, label: "Подготовить проект" }]);
assert.ok(note.includes("📌 [Электронный замерный лист и фотоотчет](" + SITE + ")") && !note.includes("Отчеты и проекты"));

console.log("OK: ссылки на замерный лист и фотоотчёт в боте проектировщиков проверены");
