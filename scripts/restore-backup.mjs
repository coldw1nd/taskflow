import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('dotenv').config();
const Database = require('better-sqlite3');
const { decryptBackup } = require('../src/utils/backup-crypto');
const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inputArgument = process.argv[2];
const keyHex = process.env.BACKUP_ENCRYPTION_KEY || '';

try {
  if (!inputArgument) {
    throw new Error('Укажите файл: npm run db:restore -- backups/taskflow-....sqlite.enc');
  }
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error('BACKUP_ENCRYPTION_KEY должен содержать 64 hex-символа.');
  }

  const encryptedFile = path.resolve(projectDirectory, inputArgument);
  const backupDirectory = path.join(projectDirectory, 'backups');
  if (!encryptedFile.startsWith(`${backupDirectory}${path.sep}`)) {
    throw new Error('Для безопасности укажите файл резервной копии внутри папки backups.');
  }
  if (!fs.existsSync(encryptedFile)) {
    throw new Error('Файл резервной копии не найден.');
  }

  const payload = fs.readFileSync(encryptedFile);
  const plaintext = decryptBackup(payload, keyHex);

  const restoredFile = path.join(backupDirectory, 'taskflow-restored.sqlite');
  fs.writeFileSync(restoredFile, plaintext, { mode: 0o600 });
  const restored = new Database(restoredFile, { readonly: true, fileMustExist: true });
  const integrity = restored.pragma('integrity_check')[0].integrity_check;
  const foreignKeys = restored.pragma('foreign_key_check');
  restored.close();
  if (integrity !== 'ok' || foreignKeys.length) {
    fs.rmSync(restoredFile, { force: true });
    throw new Error('Проверка восстановленной БД не прошла; файл удалён.');
  }
  console.log(`Копия расшифрована и проверена: ${restoredFile}`);
  console.log('Остановите сервер, сохраните текущую БД отдельно и только после этого заменяйте файл БД восстановленной копией.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
