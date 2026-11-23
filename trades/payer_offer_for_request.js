const {parseOffer} = require('invoices');

const {contactSecretBytes} = require('./constants');
const {maxPayerOfferBytes} = require('./constants');
const {typeInvoiceRequestContactSecret} = require('./constants');
const {typeInvoiceRequestPayerOffer} = require('./constants');

const byteLength = hex => hex.length / 2;
const isContactSecret = n => n.type === typeInvoiceRequestContactSecret;
const isPayerOffer = n => n.type === typeInvoiceRequestPayerOffer;
const isSecretSize = hex => byteLength(hex) === contactSecretBytes;

/** Get the bLIP 42 payer offer of an invoice request, to pay the secret back

  The payer offer is the TLV stream of an offer, in the invoice request
  record `invreq_payer_offer`. It is only used when it is a valid offer of at
  most 300 bytes, as bLIP 42 asks, that has not expired, for an amount that
  the payer picks, on a network of the trade.

  The bLIP 42 contact secret of the request, `invreq_contact_secret`, is
  given with the offer when it has one, so that it can be given back when
  paying the secret back, for the wallet of the buyer to know the payment.

  {
    networks: [<Trade Offer Network Name String>]
    records: [{
      type: <Invoice Request Record Type Number String>
      value: <Invoice Request Record Value Hex String>
    }]
  }

  @returns
  {
    [contact_secret]: <bLIP 42 Contact Secret Hex String>
    [offer]: <BOLT 12 Payer Offer String>
  }
*/
module.exports = ({networks, records}) => {
  const record = records.find(isPayerOffer);

  // Exit early when the request has no payer offer
  if (!record || !record.value) {
    return {};
  }

  // Exit early when the payer offer is too large to keep in the memo
  if (byteLength(record.value) > maxPayerOfferBytes) {
    return {};
  }

  let offer;

  try {
    offer = parseOffer({encoded: record.value});
  } catch (err) {
    // An offer that cannot be read is not used
    return {};
  }

  // Exit early when the payer offer expired
  if (!!offer.is_expired) {
    return {};
  }

  // Exit early when the payer offer has an amount, as the seller picks it
  if (!!offer.amount || !!offer.currency || !!offer.mtokens) {
    return {};
  }

  // Exit early when the payer offer is on another network
  if (!offer.networks.some(network => networks.includes(network))) {
    return {};
  }

  const contact = records.find(isContactSecret);

  // Exit early when there is no contact secret of a known size
  if (!contact || !isSecretSize(contact.value)) {
    return {offer: offer.offer};
  }

  return {contact_secret: contact.value, offer: offer.offer};
};
