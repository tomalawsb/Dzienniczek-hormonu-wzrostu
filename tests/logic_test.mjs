import { readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = new URL('../', import.meta.url);
const appPath = new URL('../app.js', import.meta.url);
let source = await readFile(appPath, 'utf8');

const hook = `
  globalThis.__GH_TEST__ = {
    parseVoiceEntry,
    keepOneEntryPerDate,
    sanitizeEntry,
    setDraft: (draft) => { quickDraft = draft; },
    applyVoiceEntryToDraft,
    getDraft: () => ({ ...quickDraft }),
    createDefaultDraft,
    createDocxBlob,
    buildPdfFromJpegPages,
    getAmpouleInfo,
    buildAmpouleTimeline,
    buildReportBody,
    ampouleNotificationText,
    localDateISO,
    normalizeStoredData,
    createAmpouleRecord,
    getAmpouleRemainingMl,
    reconcileAmpouleStatuses,
    getActiveAmpoule,
    normalizeOptionalDayLimit,
    setData: (value) => { data = value; },
    getData: () => data,
    setEntries: (entries) => { data.entries = entries; },
    setSettings: (settings) => { data.settings = sanitizeSettings({ ...data.settings, ...settings }); },
    setAmpoules: (ampoules, activeAmpouleId = '') => { data.ampoules = ampoules; data.activeAmpouleId = activeAmpouleId; }
  };
`
const end = source.lastIndexOf('})();');
if (end < 0) throw new Error('Nie znaleziono końca app.js.');
source = `${source.slice(0, end)}${hook}})();\n`;

const tempPath = join(tmpdir(), `dzienniczek-logic-${Date.now()}.mjs`);
await writeFile(tempPath, source, 'utf8');

globalThis.localStorage = { getItem() { return null; }, setItem() {} };
globalThis.document = { addEventListener() {} };
globalThis.window = {};

try {
  await import(`file://${tempPath}`);
  const t = globalThis.__GH_TEST__;
  const assert = (condition, message) => {
    if (!condition) throw new Error(message);
  };

  const placeOnly = t.parseVoiceEntry('lewy brzuch');
  assert(!Object.hasOwn(placeOnly, 'date'), 'Polecenie bez daty nie może nadpisywać daty szkicu.');
  assert(placeOnly.side === 'lewa' && placeOnly.site === 'brzuch', 'Nie rozpoznano miejsca wkłucia.');

  t.setDraft(t.createDefaultDraft({ date: '2026-06-14', time: '20:00' }));
  t.applyVoiceEntryToDraft(placeOnly);
  assert(t.getDraft().date === '2026-06-14', 'Drugie polecenie głosowe nadpisało wcześniej wybraną datę.');

  const entry = (id, updatedAt) => ({
    id,
    date: '2026-06-15',
    time: '21:00',
    dose: '1,1',
    unit: 'mg',
    side: 'lewa',
    site: 'brzuch',
    status: 'given',
    note: '',
    createdAt: '2026-06-15T19:00:00.000Z',
    updatedAt
  });
  const unique = t.keepOneEntryPerDate([
    entry('entry-old', '2026-06-15T20:00:00.000Z'),
    entry('entry-new', '2026-06-15T21:00:00.000Z')
  ]);
  assert(unique.entries.length === 1, 'Nie zablokowano wielu wpisów dla jednego dnia.');
  assert(unique.entries[0].id === 'entry-new', 'Nie zachowano najnowszego wpisu podczas migracji duplikatów.');
  assert(unique.removedDuplicates === 1, 'Nie zliczono usuniętego duplikatu.');

  assert(t.sanitizeEntry({ ...entry('<script>', ''), id: '<script>' }) === null, 'Niebezpieczny identyfikator wpisu nie został odrzucony.');
  assert(t.normalizeOptionalDayLimit('28') === '28', 'Nie zapisano prawidłowego limitu dni od otwarcia.');
  assert(t.normalizeOptionalDayLimit('366') === '', 'Przyjęto nieprawidłowy limit dni od otwarcia.');

  const today = new Date();
  const dateShift = (days) => {
    const date = new Date(today);
    date.setDate(today.getDate() + days);
    return t.localDateISO(date);
  };

  const legacyEntries = [];
  for (let index = 9; index >= 1; index -= 1) {
    legacyEntries.push({
      ...entry(`legacy-${index}`, `2026-06-15T2${index % 4}:00:00.000Z`),
      date: dateShift(-index),
      unit: 'ml',
      dose: '1,0'
    });
  }
  const migrated = t.normalizeStoredData({
    settings: { defaultDose: '1,0', unit: 'ml', ampouleStartDate: dateShift(-9), ampouleStartNumber: 13, ampouleVolumeMl: '10', ampouleDoseMl: '' },
    entries: legacyEntries,
    meta: {}
  });
  t.setData(migrated.data);
  const migratedAmpoule = t.getAmpouleInfo();
  assert(migrated.data.ampoules.length === 1, 'Nie przeniesiono starej ampułki do nowego mechanizmu.');
  assert(migratedAmpoule.configured === true, 'Licznik ampułki nie został skonfigurowany po migracji.');
  assert(migratedAmpoule.todayIsLast === true, 'Nie wykryto planowanej ostatniej dawki z ampułki.');
  assert(t.ampouleNotificationText(migratedAmpoule).includes('ostatni zastrzyk'), 'Powiadomienie nie zawiera ostrzeżenia o końcu ampułki.');

  const oldAmpoule = t.createAmpouleRecord({ number: 20, startDate: dateShift(-20), volumeMl: '10', doseMl: '1', status: 'paused' });
  const newAmpoule = t.createAmpouleRecord({ number: 21, startDate: dateShift(-10), volumeMl: '10', doseMl: '1', status: 'active' });
  const switchedEntries = [];
  for (let index = 0; index < 7; index += 1) {
    switchedEntries.push({
      ...entry(`old-${index}`, `2026-06-15T20:00:00.000Z`),
      date: dateShift(-20 + index),
      unit: 'ml', dose: '1,0', ampouleId: oldAmpoule.id
    });
  }
  for (let index = 0; index < 10; index += 1) {
    switchedEntries.push({
      ...entry(`new-${index}`, `2026-06-15T21:00:00.000Z`),
      date: dateShift(-9 + index),
      unit: 'ml', dose: '1,0', ampouleId: newAmpoule.id
    });
  }
  t.setData({
    version: 6,
    settings: migrated.data.settings,
    meta: migrated.data.meta,
    ampoules: [oldAmpoule, newAmpoule],
    activeAmpouleId: newAmpoule.id,
    entries: switchedEntries
  });
  t.reconcileAmpouleStatuses();
  assert(t.getData().activeAmpouleId === '', 'Zużyta nowa ampułka nadal jest aktywna.');
  assert(Math.abs(t.getAmpouleRemainingMl(oldAmpoule.id) - 3) < 0.000001, 'Odłożona ampułka nie zachowała 3 dawek.');
  const waitingForResume = t.getAmpouleInfo();
  assert(waitingForResume.reason === 'paused', 'Po zużyciu nowej ampułki program nie proponuje wznowienia odłożonej.');

  oldAmpoule.status = 'active';
  t.getData().activeAmpouleId = oldAmpoule.id;
  const resumed = t.getAmpouleInfo();
  assert(resumed.configured === true && resumed.ampouleNumber === 20, 'Nie udało się wznowić starej ampułki.');
  assert(Math.abs(resumed.remainingBeforeToday - 3) < 0.000001, 'Po wznowieniu stara ampułka ma nieprawidłowy stan.');

  t.setEntries([
    { ...entry('report-newer', '2026-06-16T21:00:00.000Z'), date: '2026-06-16' },
    { ...entry('report-older', '2026-06-14T21:00:00.000Z'), date: '2026-06-14' }
  ]);
  const report = t.buildReportBody();
  assert(report.indexOf('14.06.2026') < report.indexOf('16.06.2026'), 'Raport nie sortuje wpisów od najstarszych do najnowszych.');
  assert(report.includes('Data podania'), 'Raport nie zawiera kolumny daty podania.');
  assert(!report.includes('Start ampułki'), 'Raport nadal zawiera kolumnę startu ampułki.');

  t.setEntries([entry('entry-docx', '2026-06-15T21:00:00.000Z')]);
  const docx = new Uint8Array(await t.createDocxBlob().arrayBuffer());
  assert(docx[0] === 0x50 && docx[1] === 0x4b, 'Eksport DOCX nie tworzy prawidłowego kontenera ZIP.');

  const pdf = new Uint8Array(await t.buildPdfFromJpegPages([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 1, 1).arrayBuffer());
  assert(new TextDecoder().decode(pdf.slice(0, 8)).startsWith('%PDF-1.4'), 'Bezpośredni eksport PDF nie tworzy dokumentu PDF.');

  console.log('Testy logiki: OK');
} finally {
  delete globalThis.__GH_TEST__;
  await unlink(tempPath).catch(() => {});
}
