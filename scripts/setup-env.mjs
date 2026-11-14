import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = path.join(projectDirectory, '.env.example');
const envPath = path.join(projectDirectory, '.env');

if (fs.existsSync(envPath)) {
  console.log('.env уже существует — файл оставлен без изменений.');
  process.exit(0);
}

if (!fs.existsSync(templatePath)) {
  console.error('Не найден .env.example. Проверьте, что команда запущена из каталога проекта.');
  process.exit(1);
}

const secret = crypto.randomBytes(48).toString('hex');
const template = fs.readFileSync(templatePath, 'utf8');
const backupKey = crypto.randomBytes(32).toString('hex');
const configured = template
  .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`)
  .replace(/^BACKUP_ENCRYPTION_KEY=.*$/m, `BACKUP_ENCRYPTION_KEY=${backupKey}`);
fs.writeFileSync(envPath, configured, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
console.log('Создан .env; сгенерированы уникальные JWT_SECRET и BACKUP_ENCRYPTION_KEY. Файл не добавляется в архив/репозиторий.');
