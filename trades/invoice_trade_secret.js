const {parseInvoice} = require('invoices');

const {decodeRecords} = require('./../service_records');
const {maxTradeSecretBytes} = require('./constants');
const {preimageSealSaltBytes} = require('./../offers');
const {typeInvoiceTradeSecret} = require('./constants');

const byteLength = hex => hex.length / 2;
const lengthTagBytes = 16;
const maxBytes = preimageSealSaltBytes + maxTradeSecretBytes + lengthTagBytes;
const minBytes = preimageSealSaltBytes + lengthTagBytes;

/** Get the sealed trade secret of a BOLT 12 invoice

  An invoice has a trade secret when it has an `invoice_trade_secret` record
  of 33 to 132 bytes. It can only be opened with the payment preimage.

  {
    invoice: <BOLT 12 Invoice String>
  }

  @throws
  <Error>

  @returns
  {
    [encoded]: <Sealed Trade Secret Hex String>
    id: <Payment Hash Hex String>
  }
*/
module.exports = ({invoice}) => {
  let details;

  try {
    details = parseInvoice({invoice});
  } catch (err) {
    throw new Error('ExpectedValidInvoiceToGetTradeSecret');
  }

  const {records} = decodeRecords({encoded: details.encoded});

  const record = records.find(n => n.type === typeInvoiceTradeSecret);

  // Exit early when there is no trade secret
  if (!record) {
    return {id: details.id};
  }

  const bytes = byteLength(record.value);

  // Exit early when the record cannot be a sealed secret
  if (bytes <= minBytes || bytes > maxBytes) {
    return {id: details.id};
  }

  return {encoded: record.value, id: details.id};
};
