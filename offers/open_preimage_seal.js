const {createDecipheriv} = require('node:crypto');

const callOrThrow = require('./call_or_throw');
const preimageSealKey = require('./preimage_seal_key');
const {preimageSealSaltBytes} = require('./constants');

const algorithm = 'chacha20-poly1305';
const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})*$/i.test(n);
const lengthNonceBytes = 12;
const lengthTagBytes = 16;
const minSealedBytes = preimageSealSaltBytes + lengthTagBytes;

/** Open data sealed to a payment preimage with `sealToPreimage`

  A seal that is not sealed to the preimage with the tag, or that has no
  data, cannot be opened.

  {
    encoded: <Sealed Data Hex String>
    preimage: <Payment Preimage Hex String>
    tag: <Seal Tag String>
  }

  @throws
  <Error>

  @returns
  {
    data: <Opened Data Hex String>
  }
*/
module.exports = ({encoded, preimage, tag}) => {
  if (!isHex(encoded)) {
    throw new Error('ExpectedSealedDataToOpenPreimageSeal');
  }

  const sealed = hexAsBuffer(encoded);

  // A seal has a salt and a tag around data of at least one byte
  if (sealed.length <= minSealedBytes) {
    throw new Error('ExpectedLongerSealedDataToOpenPreimageSeal');
  }

  const salt = bufferAsHex(sealed.subarray(Number(), preimageSealSaltBytes));
  const tagStart = sealed.length - lengthTagBytes;

  const {key} = preimageSealKey({preimage, salt, tag});

  const decipher = createDecipheriv(
    algorithm,
    hexAsBuffer(key),
    Buffer.alloc(lengthNonceBytes),
    {authTagLength: lengthTagBytes}
  );

  decipher.setAuthTag(sealed.subarray(tagStart));

  const data = callOrThrow({
    error: 'ExpectedDataSealedToPaymentPreimage',
    method: () => Buffer.concat([
      decipher.update(sealed.subarray(preimageSealSaltBytes, tagStart)),
      decipher.final(),
    ]),
  });

  return {data: bufferAsHex(data)};
};
