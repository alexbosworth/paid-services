const {callOrThrow} = require('./../offers');
const {maxTradeSecretBytes} = require('./constants');
const {openPreimageSeal} = require('./../offers');
const {preimageSealSaltBytes} = require('./../offers');
const {tradeSecretTag} = require('./constants');

const decoder = () => new TextDecoder('utf-8', decoding);
const decoding = {fatal: true, ignoreBOM: true};
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const hexAsUtf8 = hex => decoder().decode(hexAsBuffer(hex));
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})*$/i.test(n);
const lengthTagBytes = 16;
const maxBytes = preimageSealSaltBytes + maxTradeSecretBytes + lengthTagBytes;
const minBytes = preimageSealSaltBytes + lengthTagBytes;

/** Open a sealed trade secret with the payment preimage of its invoice

  A sealed secret is a 16 byte salt, then the ciphertext, then the 16 byte
  tag, so it is 33 to 132 bytes.

  {
    encoded: <Sealed Trade Secret Hex String>
    preimage: <Payment Preimage Hex String>
  }

  @throws
  <Error>

  @returns
  {
    secret: <Trade Secret Text String>
  }
*/
module.exports = ({encoded, preimage}) => {
  if (!isHex(encoded)) {
    throw new Error('ExpectedSealedTradeSecretToOpen');
  }

  const sealed = hexAsBuffer(encoded);

  // A secret is at least one byte
  if (sealed.length <= minBytes) {
    throw new Error('ExpectedLongerSealedTradeSecret');
  }

  // A secret is at most 100 bytes
  if (sealed.length > maxBytes) {
    throw new Error('ExpectedShorterSealedTradeSecret');
  }

  const {data} = callOrThrow({
    error: 'ExpectedTradeSecretSealedToPaymentPreimage',
    method: () => openPreimageSeal({encoded, preimage, tag: tradeSecretTag}),
  });

  // A leading byte order mark is part of the secret, so it is kept
  const secret = callOrThrow({
    error: 'ExpectedUtf8TextInTradeSecret',
    method: () => hexAsUtf8(data),
  });

  return {secret};
};
