const crypto = require('crypto');
const { encryptBackup, decryptBackup } = require('../src/utils/backup-crypto');

const key = crypto.randomBytes(32).toString('hex');

describe('encrypted SQLite backup format', () => {
  test('AES-256-GCM backup can be decrypted with the same key', () => {
    const source = Buffer.from('TaskFlow SQLite backup fixture');
    const encrypted = encryptBackup(source, key);
    expect(encrypted.subarray(0, 5).toString('ascii')).toBe('TFBK1');
    expect(encrypted.equals(source)).toBe(false);
    expect(decryptBackup(encrypted, key)).toEqual(source);
  });

  test('tampered backup and wrong key are rejected', () => {
    const encrypted = encryptBackup(Buffer.from('sensitive database bytes'), key);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 1;
    expect(() => decryptBackup(tampered, key)).toThrow();
    expect(() => decryptBackup(encrypted, crypto.randomBytes(32).toString('hex'))).toThrow();
  });
});
