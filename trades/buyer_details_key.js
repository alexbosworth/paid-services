const {createHmac} = require('node:crypto');

const {buyerDetailsTag} = require('./constants');

const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const utf8AsBuffer = text => Buffer.from(text, 'utf8');

/** Derive the key that seals the buyer details of a trade invoice

  {
    key: <Record Key Hex String>
    nonce: <Invoice Nonce Hex String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns
  {
    key: <Buyer Details 32 Byte Key Buffer Object>
  }
*/
module.exports = args => {
  // The tag keeps this key apart from the preimage of the same invoice
  const message = Buffer.concat([
    utf8AsBuffer(buyerDetailsTag),
    hexAsBuffer(args.service_id),
    hexAsBuffer(args.nonce),
  ]);

  const hmac = createHmac('sha256', hexAsBuffer(args.key)).update(message);

  return {key: hmac.digest()};
};
