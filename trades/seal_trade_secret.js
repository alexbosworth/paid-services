const {maxTradeSecretBytes} = require('./constants');
const {sealToPreimage} = require('./../offers');
const {tradeSecretTag} = require('./constants');

const byteLength = text => Buffer.byteLength(text, 'utf8');
const isText = n => typeof n === 'string' && !!n;
const utf8AsHex = text => Buffer.from(text, 'utf8').toString('hex');

/** Seal a trade secret of 1 to 100 bytes of UTF-8 text to the payment
  preimage of an invoice, with a random salt

  A `salt` is only for making test vectors. A salt must never be used for
  two seals.

  {
    preimage: <Payment Preimage Hex String>
    [salt]: <Seal 16 Byte Salt Hex String>
    secret: <Trade Secret Text String>
  }

  @throws
  <Error>

  @returns
  {
    encoded: <Sealed Trade Secret Hex String>
  }
*/
module.exports = ({preimage, salt, secret}) => {
  if (!isText(secret)) {
    throw new Error('ExpectedTradeSecretTextToSealTradeSecret');
  }

  if (byteLength(secret) > maxTradeSecretBytes) {
    throw new Error('ExpectedShorterTradeSecretToSeal');
  }

  return sealToPreimage({
    preimage,
    salt,
    data: utf8AsHex(secret),
    tag: tradeSecretTag,
  });
};
