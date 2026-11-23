const {createCipheriv} = require('node:crypto');
const {randomBytes} = require('node:crypto');

const preimageSealKey = require('./preimage_seal_key');
const {preimageSealSaltBytes} = require('./constants');

const algorithm = 'chacha20-poly1305';
const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isData = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const lengthNonceBytes = 12;
const lengthTagBytes = 16;
const randomSalt = () => bufferAsHex(randomBytes(preimageSealSaltBytes));

/** Seal data to the payment preimage of an invoice, with a random salt

  The sealed data is the 16 byte salt, then the ciphertext, then the 16 byte
  tag, with the key from the tag and a nonce of zeros.

  A `salt` is only for making test vectors. A salt must never be used for
  two seals.

  {
    data: <Data To Seal Hex String>
    preimage: <Payment Preimage Hex String>
    [salt]: <Seal 16 Byte Salt Hex String>
    tag: <Seal Tag String>
  }

  @throws
  <Error>

  @returns
  {
    encoded: <Sealed Data Hex String>
  }
*/
module.exports = ({data, preimage, salt, tag}) => {
  if (!isData(data)) {
    throw new Error('ExpectedDataToSealToPreimage');
  }

  const sealSalt = salt || randomSalt();

  const {key} = preimageSealKey({preimage, tag, salt: sealSalt});

  const cipher = createCipheriv(
    algorithm,
    hexAsBuffer(key),
    Buffer.alloc(lengthNonceBytes),
    {authTagLength: lengthTagBytes}
  );

  const sealed = Buffer.concat([
    hexAsBuffer(sealSalt),
    cipher.update(hexAsBuffer(data)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return {encoded: bufferAsHex(sealed)};
};
