import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('dotenv').config();
const Database = require('better-sqlite3');
const { encryptBackup } = require('../src/utils/backup-crypto');
const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceFile = process.env.DB_FILE === ':memory:'
  ? null
  : path.resolve(projectDirectory, process.env.DB_FILE || 'taskflow.sqlite');
const keyHex = process.env.BACKUP_ENCRYPTION_KEY || '';

let source;
let temporaryDirectory;
let temporaryFile;
try {
  if (!sourceFile || !fs.existsSync(sourceFile)) {
    throw new Error('Файл SQLite не найден. Сначала запустите приложение или npm run migrate.');
  }
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error('BACKUP_ENCRYPTION_KEY должен содержать ровно 64 шестнадцатеричных символа. Выполните npm run setup.');
  }

  const backupDirectory = path.join(projectDirectory, 'backups');
  fs.mkdirSync(backupDirectory, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-backup-'));
  fs.chmodSync(temporaryDirectory, 0o700);
  temporaryFile = path.join(temporaryDirectory, `taskflow-${timestamp}.sqlite`);
  const targetFile = path.join(backupDirectory, `taskflow-${timestamp}.sqlite.enc`);

  source = new Database(sourceFile, { readonly: true, fileMustExist: true });
  const previousUmask = process.umask(0o077);
  try {
    await source.backup(temporaryFile);
  } finally {
    process.umask(previousUmask);
  }
  source.close();
  source = null;

  const plaintext = fs.readFileSync(temporaryFile);
  const encrypted = encryptBackup(plaintext, keyHex);
  fs.writeFileSync(targetFile, encrypted, { mode: 0o600, flag: 'wx' });
  console.log(`Зашифрованная резервная копия создана: ${targetFile}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (source) {
    source.close();
  }
  if (temporaryDirectory && fs.existsSync(temporaryDirectory)) {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}
