import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(projectDirectory, '.env');
const templatePath = path.join(projectDirectory, '.env.docker.example');
const defaults = {
  COMPOSE_PROJECT_NAME: 'taskflow',
  JWT_SECRET: () => crypto.randomBytes(48).toString('hex'),
  ANALYTICS_HASH_SECRET: () => crypto.randomBytes(48).toString('hex'),
  GRAFANA_ADMIN_PASSWORD: () => crypto.randomBytes(24).toString('base64url'),
  BACKUP_ENCRYPTION_KEY: () => crypto.randomBytes(32).toString('hex')
};

if (!fs.existsSync(templatePath)) {
  console.error('Не найден .env.docker.example. Проверьте каталог проекта.');
  process.exit(1);
}

const existedBefore = fs.existsSync(envPath);
const existing = existedBefore ? fs.readFileSync(envPath, 'utf8') : fs.readFileSync(templatePath, 'utf8');
const lines = existing.split(/\r?\n/);
const updated = new Set();
const configured = lines.map((line) => {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (!match || !(match[1] in defaults)) {
    return line;
  }
  const [, key, value] = match;
  if (value && !value.startsWith('replace-with-')) {
    return line;
  }
  updated.add(key);
  const generated = typeof defaults[key] === 'function' ? defaults[key]() : defaults[key];
  return `${key}=${generated}`;
});

for (const [key, generator] of Object.entries(defaults)) {
  if (updated.has(key) || configured.some((line) => line.startsWith(`${key}=`))) {
    continue;
  }
  const generated = typeof generator === 'function' ? generator() : generator;
  configured.push(`${key}=${generated}`);
}

const content = `${configured.filter((line, index, list) => index < list.length - 1 || line !== '').join('\n').replace(/\n*$/, '')}\n`;
fs.writeFileSync(envPath, content, { encoding: 'utf8', mode: 0o600 });
try {
  fs.chmodSync(envPath, 0o600);
} catch (error) {
  console.warn('Не удалось изменить права доступа к .env автоматически:', error.message);
}
console.log(`Файл .env ${existedBefore ? 'дополнен' : 'создан'}.`);
console.log('Проверены COMPOSE_PROJECT_NAME и все секреты, необходимые compose.yaml.');
console.log('Существующие непустые секреты сохранены; не публикуйте и не добавляйте .env в Git.');
