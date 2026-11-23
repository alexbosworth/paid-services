const {createHash} = require('node:crypto');

const invoiceTradeSecret = require('./invoice_trade_secret');
const openSealedTradeSecret = require('./open_sealed_trade_secret');

const bufferAsHex = buffer => buffer.toString('hex');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isPreimage = n => typeof n === 'string' && /^[0-9a-f]{64}$/i.test(n);
const sha256 = hex => createHash('sha256').update(hexAsBuffer(hex)).digest();

/** Open the trade secret of a paid BOLT 12 invoice with its payment preimage

  Use this to open a secret again from a stored invoice and preimage, like
  after buying was interrupted, with the preimage from `getPayment`, or for
  an invoice paid by a wallet that does not know trade secrets.

  {
    invoice: <BOLT 12 Invoice String>
    preimage: <Payment Preimage Hex String>
  }

  @throws
  <Error>

  @returns
  {
    secret: <Trade Secret Text String>
  }
*/
module.exports = ({invoice, preimage}) => {
  if (!isPreimage(preimage)) {
    throw new Error('ExpectedPaymentPreimageToOpenTradeSecret');
  }

  if (!invoice || typeof invoice !== 'string') {
    throw new Error('ExpectedInvoiceToOpenTradeSecret');
  }

  const {encoded, id} = invoiceTradeSecret({invoice});

  // The preimage is the one that the invoice is paid with
  if (bufferAsHex(sha256(preimage)) !== id) {
    throw new Error('ExpectedPaymentPreimageOfInvoiceToOpenTradeSecret');
  }

  if (!encoded) {
    throw new Error('ExpectedTradeSecretInInvoice');
  }

  return openSealedTradeSecret({encoded, preimage});
};
