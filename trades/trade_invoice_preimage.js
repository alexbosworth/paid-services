const {createHmac} = require('node:crypto');

const {preimageTag} = require('./constants');

const bufferAsHex = buffer => buffer.toString('hex');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const isKey = n => isHex(n) && n.length === 64;
const utf8AsBuffer = text => Buffer.from(text, 'utf8');

/** Derive the payment preimage of a trade invoice from the record key

  The preimage of each hold invoice of a trade can be derived again from its
  nonce, so a held payment can be settled after the service is started again.

  {
    key: <Record Key Hex String>
    nonce: <Invoice Nonce Hex String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @throws
  <Error>

  @returns
  {
    preimage: <Payment Preimage Hex String>
  }
*/
module.exports = args => {
  if (!isKey(args.key)) {
    throw new Error('ExpectedRecordKeyToDeriveTradeInvoicePreimage');
  }

  if (!isHex(args.nonce)) {
    throw new Error('ExpectedNonceToDeriveTradeInvoicePreimage');
  }

  if (!isHex(args.service_id)) {
    throw new Error('ExpectedServiceIdToDeriveTradeInvoicePreimage');
  }

  // The tag keeps preimages apart from other uses of the record key
  const message = Buffer.concat([
    utf8AsBuffer(preimageTag),
    hexAsBuffer(args.service_id),
    hexAsBuffer(args.nonce),
  ]);

  const hmac = createHmac('sha256', hexAsBuffer(args.key)).update(message);

  return {preimage: bufferAsHex(hmac.digest())};
};
