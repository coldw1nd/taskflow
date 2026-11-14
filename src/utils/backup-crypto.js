const crypto = require('crypto');

const MAGIC = Buffer.from('TFBK1', 'ascii');
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function parseKey(keyHex) {
  if (typeof keyHex !== 'string' || !/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error('BACKUP_ENCRYPTION_KEY должен содержать 64 шестнадцатеричных символа.');
  }
  return Buffer.from(keyHex, 'hex');
}

function encryptBackup(plainBytes, keyHex) {
  const key = parseKey(keyHex);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBytes), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted]);
}

function decryptBackup(payload, keyHex) {
  const key = parseKey(keyHex);
  if (!Buffer.isBuffer(payload) || payload.length < MAGIC.length + IV_LENGTH + AUTH_TAG_LENGTH
      || !payload.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Неизвестный формат резервной копии.');
  }

  const ivStart = MAGIC.length;
  const tagStart = ivStart + IV_LENGTH;
  const ciphertextStart = tagStart + AUTH_TAG_LENGTH;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, payload.subarray(ivStart, tagStart));
  decipher.setAuthTag(payload.subarray(tagStart, ciphertextStart));
  return Buffer.concat([decipher.update(payload.subarray(ciphertextStart)), decipher.final()]);
}

module.exports = { encryptBackup, decryptBackup };
