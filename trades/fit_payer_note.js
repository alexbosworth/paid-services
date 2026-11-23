const {maxInvoiceDescriptionBytes} = require('./constants');
const sealBuyerDetails = require('./seal_buyer_details');
const tradeMemo = require('./trade_memo');

const byteLength = text => Buffer.byteLength(text, 'utf8');
const charactersOf = text => Array.from(text);
const midpoint = (low, high) => Math.floor((low + high) / 2);
const placeholderHex = bytes => '00'.repeat(bytes);
const utf8AsHex = text => Buffer.from(text, 'utf8').toString('hex');

/** Check that the payer note of a buyer fits in the memo of its invoice

  The memo holds the sealed details of the buyer, and has to fit in the
  description of an LND invoice. When the note does not fit, the longest
  start of the note that fits, in whole characters, is suggested.

  {
    [contact_secret]: <bLIP 42 Contact Secret Hex String>
    [is_note_delivery]: <Secret Is Delivered To the Payer Note Bool>
    [note]: <Buyer Payer Note String>
    payer_id: <Buyer Payer Id Public Key Hex String>
    [payer_offer]: <BOLT 12 Payer Offer To Pay Secret Back To String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns
  {
    is_fitting: <Payer Note Fits in the Invoice Memo Bool>
    [suggested_value]: <Longest Note Start That Fits UTF-8 Hex String>
  }
*/
module.exports = args => {
  // Exit early when there is no note
  if (!args.note) {
    return {is_fitting: true};
  }

  // The memo is as long for any key, nonce, and secret id of these sizes
  const nonce = placeholderHex(16);

  // A note fits when the memo with it fits in the invoice description
  const isFitting = note => {
    const {sealed} = sealBuyerDetails({
      nonce,
      note,
      contact_secret: args.contact_secret,
      is_note_delivery: args.is_note_delivery,
      key: placeholderHex(32),
      payer_id: args.payer_id,
      payer_offer: args.payer_offer,
      service_id: args.service_id,
    });

    const {memo} = tradeMemo({
      nonce,
      sealed,
      secret_id: placeholderHex(16),
      service_id: args.service_id,
    });

    return byteLength(memo) <= maxInvoiceDescriptionBytes;
  };

  // Exit early when the note fits
  if (isFitting(args.note)) {
    return {is_fitting: true};
  }

  const chars = charactersOf(args.note);

  const startOf = count => chars.slice(Number(), count).join(String());

  // Find the most characters that fit, between a count that fits and a
  // count that does not, halving the space between them each time
  const mostThatFit = (fits, fails) => {
    // Exit early when there is no count left between them
    if (fails - fits === 1) {
      return fits;
    }

    const middle = midpoint(fits, fails);

    // Exit early and look higher when the middle count fits
    if (isFitting(startOf(middle))) {
      return mostThatFit(middle, fails);
    }

    return mostThatFit(fits, middle);
  };

  const fitted = startOf(mostThatFit(Number(), chars.length));

  // Exit early when no part of the note fits
  if (!fitted) {
    return {is_fitting: false};
  }

  return {is_fitting: false, suggested_value: utf8AsHex(fitted)};
};
