const {parseInvoice} = require('invoices');
const {parseInvoiceError} = require('invoices');
const {parseOffer} = require('invoices');

const {typeInvoiceError} = require('./constants');

const isAtMost = (n, max) => !!max && BigInt(n) <= BigInt(max);

/** Check that a reply to an invoice request is an invoice for the request

  An invoice error reply from the recipient, or an invoice that is not valid,
  that has expired, or that is not for the request, is a failed reply

  An invoice for an offer without an issuer id has to be signed by the final
  node of the `path` that the request was sent over, as BOLT 12 requires

  An invoice for a request with an amount is for that amount. An invoice for
  a request without one, where the recipient chooses the amount, is for at
  most `max_mtokens`

  {
    path: {
      hops: [{
        encrypted_data: <Encrypted Recipient Data Hex String>
        relay_key: <Blinded Relaying Node Public Key Hex String>
      }]
    }
    reply: {
      type: <Reply Message Payload Record Type Number String>
      value: <Reply Message Payload Hex String>
    }
    request: {
      [max_mtokens]: <Most Millitokens Unrequested Amount Can Be String>
      [mtokens]: <Requested Millitokens String>
      request: <BOLT 12 Invoice Request String>
    }
  }

  @returns
  {
    [error]: [<Error Code Number>, <Error Message String>, <Details Object>]
    [invoice]: {
      expires_at: <Invoice Expires At ISO 8601 Date String>
      features: [{
        bit: <BOLT 09 Feature Bit Number>
        is_required: <Feature Support is Required To Pay Bool>
        type: <Feature Type String>
      }]
      id: <Payment Hash Hex String>
      invoice: <BOLT 12 Invoice String>
      mtokens: <Invoice Amount Millitokens String>
      paths: [{
        base_fee_mtokens: <Accumulated Base Fee Millitokens String>
        cltv_delta: <Accumulated CLTV Expiry Delta Number>
        features: [{
          bit: <BOLT 09 Feature Bit Number>
          is_required: <Feature Support is Required To Pay Bool>
          type: <Feature Type String>
        }]
        fee_rate: <Accumulated Fee Rate Millitokens Per Million Number>
        hops: [{
          encrypted_data: <Encrypted Recipient Data Hex String>
          relay_key: <Blinded Relaying Node Public Key Hex String>
        }]
        [introduction_edge]: <Introduction Node Edge Format Channel Id String>
        [introduction_node]: <Introduction Node Public Key Hex String>
        key: <First Hop Path Key Public Key Hex String>
        max_htlc_mtokens: <Maximum HTLC Millitokens String>
        min_htlc_mtokens: <Minimum HTLC Millitokens String>
      }]
    }
  }
*/
module.exports = ({path, reply, request}) => {
  // Exit early when the recipient sent back an invoice error
  if (reply.type === typeInvoiceError) {
    try {
      const error = parseInvoiceError({encoded: reply.value});

      return {
        error: [503, 'OfferInvoiceRequestFailed', {
          erroneous_field: error.erroneous_field,
          message: error.message,
        }],
      };
    } catch (err) {
      return {error: [503, 'OfferInvoiceRequestFailed', {}]};
    }
  }

  // Exit early when the invoice cannot be read or is not for the request
  try {
    parseInvoice({encoded: reply.value, request: request.request});
  } catch (err) {
    return {error: [503, 'ExpectedValidInvoiceForOffer', {err: err.message}]};
  }

  const invoice = parseInvoice({
    encoded: reply.value,
    request: request.request,
  });

  // The offer that the invoice is for is copied into the invoice
  const offer = parseOffer({offer: invoice.offer});

  // An offer without an issuer id has its invoices signed by the path ends
  const [finalHop] = [].concat(path.hops).reverse();

  if (!offer.issuer_id && invoice.node_id !== finalHop.relay_key) {
    return {error: [503, 'ExpectedInvoiceSignedByFinalNodeOfOfferPathUsed']};
  }

  if (invoice.is_expired) {
    return {error: [503, 'ExpectedUnexpiredInvoiceForOffer']};
  }

  // Exit early when the invoice is not for the amount that was asked for
  if (!!request.mtokens && invoice.mtokens !== request.mtokens) {
    return {error: [503, 'ExpectedInvoiceForRequestedAmount']};
  }

  // Exit early when the amount the recipient chose is too high
  if (!request.mtokens && !isAtMost(invoice.mtokens, request.max_mtokens)) {
    return {error: [503, 'ExpectedInvoiceAmountWithinConvertedPriceForOffer']};
  }

  if (!invoice.paths.length) {
    return {error: [503, 'ExpectedPaymentPathsInInvoiceForOffer']};
  }

  return {
    invoice: {
      expires_at: invoice.expires_at,
      features: invoice.features,
      id: invoice.id,
      invoice: invoice.invoice,
      mtokens: invoice.mtokens,
      paths: invoice.paths,
    },
  };
};
