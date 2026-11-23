const {createCipheriv} = require('node:crypto');
const {createHash} = require('node:crypto');

const hchachaSubkey = require('./../../../groups/funding/hchacha_subkey');

const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const reversed = hex => Buffer.from(hex, 'hex').reverse();
const sha256 = n => createHash('sha256').update(hexAsBuffer(n)).digest('hex');
const uint16 = n => Buffer.from([n >> 8, n & 255]);
const uint32 = n => Buffer.concat([uint16(n >>> 16), uint16(n & 65535)]);
const uint64 = n => Buffer.concat([uint32(0), uint32(n)]);

/** Make a single channel backup, as LND serializes and encrypts one

  {
    [addresses]: <Serialized Peer Addresses Hex String>
    [family]: <Local MultiSig Key Family Number>
    id: <Funding Transaction Id Hex String>
    index: <Local MultiSig Key Index Number>
    key: <Backup Key Public Key Hex String>
    remote_key: <Remote MultiSig Public Key Hex String>
    [version]: <Backup Version Number>
    vout: <Funding Transaction Output Index Number>
  }

  @returns
  {
    backup: <Encrypted Channel Backup Hex String>
    details: <Serialized Channel Backup Details Hex String>
    key_hash: <Backup Encryption Key Hex String>
  }
*/
module.exports = args => {
  const addresses = hexAsBuffer(args.addresses || '');
  const locator = (family, index) => [uint32(family), uint32(index)];
  const peer = Buffer.alloc(33, 2);

  const fields = Buffer.concat([
    Buffer.from([1]),
    Buffer.alloc(32, 9),
    reversed(args.id),
    uint16(args.vout),
    uint64(1),
    peer,
    uint16(addresses.length),
    addresses,
    uint64(1e5),
    uint16(144),
    ...locator(args.family || 0, args.index),
    ...[1, 2, 3, 4].flatMap(family => locator(family, args.index)),
    uint16(144),
    hexAsBuffer(args.remote_key),
    ...[1, 2, 3, 4].map(() => peer),
    Buffer.alloc(33),
    ...locator(5, args.index),
  ]);

  const version = Buffer.from([args.version || 0]);

  const details = Buffer.concat([version, uint16(fields.length), fields]);
  const nonce = Buffer.alloc(24, 7);

  const {subkey} = hchachaSubkey({
    key: sha256(args.key),
    nonce: nonce.subarray(0, 16).toString('hex'),
  });

  const iv = Buffer.concat([Buffer.alloc(4), nonce.subarray(16)]);

  const cipher = createCipheriv('chacha20-poly1305', hexAsBuffer(subkey), iv, {
    authTagLength: 16,
  });

  cipher.setAAD(nonce);

  const sealed = [cipher.update(details), cipher.final()];

  const backup = Buffer.concat([nonce, ...sealed, cipher.getAuthTag()]);

  return {
    backup: backup.toString('hex'),
    details: details.toString('hex'),
    key_hash: sha256(args.key),
  };
};
