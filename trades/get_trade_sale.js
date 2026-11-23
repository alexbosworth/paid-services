const {createHash} = require('crypto');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {getInvoice} = require('ln-service');
const {parseInvoice} = require('invoices');
const {parseOffer} = require('invoices');
const {returnResult} = require('asyncjs-util');

const buyerDetailsOfInvoice = require('./buyer_details_of_invoice');
const getTradeRecord = require('./get_trade_record');
const openTradeSecret = require('./open_trade_secret');
const tradeInvoicePreimage = require('./trade_invoice_preimage');
const tradeMemo = require('./trade_memo');
const tradeSecretId = require('./trade_secret_id');

const codeNotFound = 5;
const errorDetails = err => Array.isArray(err) && err[2] || {};
const isGone = err => (errorDetails(err).err || {}).code === codeNotFound;
const isPreimage = n => typeof n === 'string' && /^[0-9a-f]{64}$/i.test(n);
const notFound = [404, 'TradeSaleNotFound'];
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');

/** Get a sale of a trade from the payment preimage that its buyer has

  A buyer only learns the payment preimage once the seller settles its
  payment, so a preimage shows that the buyer paid. Use this to check a
  buyer that asks for its secret after the fact, like one whose secret could
  not be delivered, and then send it the secret by hand.

  The preimage of a payment is also learned by the nodes that routed it, so
  compare something that only the buyer knows, like the payer note that it
  wrote, before sending the secret.

  A buyer that also gives the BOLT 12 invoice that it paid shows more: the
  invoice went only to the buyer, and it is checked to be signed for the
  trade offer. Its secret is then opened with the preimage, even when the
  secret is no longer in the record. Without the invoice, the `secret` is
  given when it is still in the record.

  {
    [invoice]: <BOLT 12 Invoice the Buyer Paid String>
    lnd: <Authenticated LND API Object>
    preimage: <Payment Preimage Hex String>
    record: <Trade Service Record Hex String>
  }

  @returns via cbk or Promise
  {
    id: <Sale Payment Hash Hex String>
    is_invoice_shown: <Buyer Showed the Invoice Signed For the Trade Bool>
    mtokens: <Received Millitokens String>
    [payer_id]: <Buyer Payer Id Public Key Hex String>
    [payer_note]: <Buyer Payer Note String>
    [payer_offer]: <Buyer BOLT 12 Payer Offer String>
    [secret]: <Sold Trade Secret String>
    sold_at: <Sold At ISO 8601 Date String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToGetTradeSale']);
        }

        if (!!args.invoice && typeof args.invoice !== 'string') {
          return cbk([400, 'ExpectedInvoiceStringToGetTradeSale']);
        }

        if (!isPreimage(args.preimage)) {
          return cbk([400, 'ExpectedPaymentPreimageToGetTradeSale']);
        }

        if (!args.record || typeof args.record !== 'string') {
          return cbk([400, 'ExpectedTradeRecordToGetTradeSale']);
        }

        return cbk();
      },

      // Get the trade of the record
      trade: ['validate', ({}, cbk) => {
        return getTradeRecord({lnd: args.lnd, record: args.record}, cbk);
      }],

      // Open the secret of the invoice that the buyer shows, once the invoice
      // is checked to be signed for the trade offer and paid with the preimage
      shown: ['trade', asyncify(({trade}) => {
        // Exit early when the buyer shows no invoice
        if (!args.invoice) {
          return {};
        }

        const issuer = parseOffer({offer: trade.offer}).issuer_id;

        let details;

        // The invoice signature is checked when it is parsed
        try {
          details = parseInvoice({invoice: args.invoice});
        } catch (err) {
          throw [400, 'ExpectedValidInvoiceToGetTradeSale'];
        }

        // Exit early when the invoice is not signed for the trade offer
        if (details.node_id !== issuer) {
          throw [400, 'ExpectedInvoiceSignedForTradeOfferToGetTradeSale'];
        }

        // Exit early when the invoice was not paid with the preimage
        if (details.id !== sha256(args.preimage)) {
          throw [400, 'ExpectedInvoicePaidWithPreimageToGetTradeSale'];
        }

        try {
          return openTradeSecret({
            invoice: args.invoice,
            preimage: args.preimage,
          });
        } catch (err) {
          throw [400, 'ExpectedTradeSecretInInvoiceToGetTradeSale'];
        }
      })],

      // Get the invoice that the preimage pays
      getInvoice: ['validate', ({}, cbk) => {
        const id = sha256(args.preimage);

        return getInvoice({id, lnd: args.lnd}, (err, res) => {
          // Exit early when the node has no invoice for the preimage
          if (!!err && isGone(err)) {
            return cbk(notFound);
          }

          if (!!err) {
            return cbk([503, 'UnexpectedErrorGettingTradeSaleInvoice', {err}]);
          }

          return cbk(null, res);
        });
      }],

      // The details of the sale, when the invoice is a paid one of the trade
      sale: [
        'getInvoice',
        'shown',
        'trade',
        ({getInvoice, shown, trade}, cbk) =>
      {
        const memo = tradeMemo({
          memo: getInvoice.description,
          service_id: trade.service_id,
        });

        // Exit early when the invoice is not for the trade, or is not paid
        if (!memo.nonce || !getInvoice.is_confirmed) {
          return cbk(notFound);
        }

        const derived = tradeInvoicePreimage({
          key: trade.key,
          nonce: memo.nonce,
          service_id: trade.service_id,
        });

        // Exit early when the invoice was not made for the trade by this
        // node, which derives the preimage of each of its invoices
        if (sha256(derived.preimage) !== getInvoice.id) {
          return cbk(notFound);
        }

        const buyer = buyerDetailsOfInvoice({
          invoice: {nonce: memo.nonce, sealed: memo.sealed},
          key: trade.key,
          service_id: trade.service_id,
        });

        // The secret is known from its id while it is in the record
        const sold = trade.secrets.find(entry => {
          const {id} = tradeSecretId({key: trade.key, secret: entry.secret});

          return id === memo.secret_id;
        });

        // A secret opened from the invoice is what the buyer was sold
        const secret = shown.secret || (!!sold ? sold.secret : undefined);

        return cbk(null, {
          secret,
          id: getInvoice.id,
          is_invoice_shown: !!shown.secret,
          mtokens: getInvoice.received_mtokens,
          payer_id: buyer.payer_id,
          payer_note: buyer.note,
          payer_offer: buyer.payer_offer,
          sold_at: getInvoice.confirmed_at,
        });
      }],
    },
    returnResult({reject, resolve, of: 'sale'}, cbk));
  });
};
