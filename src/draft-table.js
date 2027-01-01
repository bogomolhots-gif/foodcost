import { readSpreadsheet } from './invoice.js';

// Keep the File only after a failed device read, within this station's
// in-memory draft. A malformed table instead needs a corrected file.
export async function readDraftTable(source, options) {
  let bytes;
  try {
    bytes = await source.arrayBuffer();
  } catch {
    return { retry: source, error: 'Устройство не смогло прочитать файл. Выберите локальную копию. Если файл в облаке, проверьте связь и повторите чтение.' };
  }
  try {
    return { table: await readSpreadsheet(bytes, source.name, options) };
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { retry: source, error: 'Не удалось разобрать таблицу без сети. Проверьте формат, выберите CSV или повторите чтение при наличии связи.' };
    }
    return { error: 'Не удалось прочитать таблицу. Сохраните её заново в Excel или CSV.' };
  }
}
