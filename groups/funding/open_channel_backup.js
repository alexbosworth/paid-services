const {createDecipheriv} = require('crypto');

const hchachaSubkey = require('./hchacha_subkey');

const cipher = 'chacha20-poly1305';
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const nonceBytes = 24;
const nonceEndPadding = Buffer.alloc(4);
const subkeyNonceBytes = 16;
const tagBytes = 16;

/** Open an encrypted single channel backup that LND made

  A backup is a 24 byte nonce and then the channel details, encrypted with
  XChaCha20-Poly1305, with the nonce as the associated data.

  {
    backup: <Encrypted Channel Backup Hex String>
    key: <Backup Encryption Key Hex String>
  }

  @throws
  <Error>

  @returns
  {
    details: <Serialized Channel Backup Details Hex String>
  }
*/
module.exports = ({backup, key}) => {
  if (!isHex(backup)) {
    throw new Error('ExpectedEncryptedBackupToOpenChannelBackup');
  }

  if (!isHex(key)) {
    throw new Error('ExpectedEncryptionKeyToOpenChannelBackup');
  }

  const packed = hexAsBuffer(backup);

  if (packed.length <= nonceBytes + tagBytes) {
    throw new Error('ExpectedLongerBackupToOpenChannelBackup');
  }

  const nonce = packed.subarray(0, nonceBytes);
  const sealed = packed.subarray(nonceBytes, packed.length - tagBytes);
  const tag = packed.subarray(packed.length - tagBytes);

  // The start of the nonce makes a subkey, and its end is the cipher nonce
  const {subkey} = hchachaSubkey({
    key,
    nonce: nonce.subarray(0, subkeyNonceBytes).toString('hex'),
  });

  const nonceEnd = nonce.subarray(subkeyNonceBytes);

  const iv = Buffer.concat([nonceEndPadding, nonceEnd]);

  try {
    const decipher = createDecipheriv(cipher, hexAsBuffer(subkey), iv, {
      authTagLength: tagBytes,
    });

    decipher.setAAD(nonce);
    decipher.setAuthTag(tag);

    const opened = [decipher.update(sealed), decipher.final()];

    return {details: Buffer.concat(opened).toString('hex')};
  } catch (err) {
    throw new Error('FailedToOpenChannelBackupWithEncryptionKey');
  }
};
