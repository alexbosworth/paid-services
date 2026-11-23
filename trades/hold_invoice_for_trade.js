const {createHash} = require('node:crypto');
const {randomBytes} = require('node:crypto');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {cancelHodlInvoice} = require('ln-service');
const {createHodlInvoice} = require('ln-service');
const {parsePaymentRequest} = require('invoices');
const {returnResult} = require('asyncjs-util');

const {finalCltvDelta} = require('./constants');
const {maxInvoiceDescriptionBytes} = require('./constants');
const paymentPathsToSelf = require('./payment_paths_to_self');
const sealBuyerDetails = require('./seal_buyer_details');
const tradeInvoicePreimage = require('./trade_invoice_preimage');
const tradeMemo = require('./trade_memo');
const {tradeNonceBytes} = require('./constants');

const bufferAsHex = buffer => buffer.toString('hex');
const byteLength = text => Buffer.byteLength(text, 'utf8');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const {isArray} = Array;
const isFunction = n => typeof n === 'function';
const sha256 = hex => createHash('sha256').update(hexAsBuffer(hex)).digest();

/** Create an LND hold invoice for a request to buy a trade, with blinded
  payment paths to self that pay it

  The preimage is derived from the record key and a new nonce, which is kept
  in the memo of the invoice with the id of its secret, so that both can be
  known again. The details of the buyer are sealed in the memo too, and the
  memo has to fit in the invoice description.

  The payment paths are made by `get_payment_paths` when it is given, and
  otherwise are one path that starts at self, padded out with dummy hops.

  {
    [buyer]: {
      [contact_secret]: <bLIP 42 Contact Secret Hex String>
      [is_note_delivery]: <Secret Is Delivered To the Payer Note Bool>
      [note]: <Buyer Payer Note String>
      payer_id: <Buyer Payer Id Public Key Hex String>
      [payer_offer]: <BOLT 12 Payer Offer To Pay Secret Back To String>
    }
    expires_at: <Invoice Expires At ISO 8601 Date String>
    [get_payment_paths]: <Get Payment Paths Function>
    key: <Record Key Hex String>
    lnd: <Authenticated LND API Object>
    mtokens: <Invoice Amount Millitokens String>
    secret_id: <Id of the Trade Secret in the Invoice Hex String>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns via cbk or Promise
  {
    created_at: <Invoice Created At ISO 8601 Date String>
    expires_at: <Invoice Expires At ISO 8601 Date String>
    id: <Payment Hash Hex String>
    mtokens: <Invoice Amount Millitokens String>
    paths: [<Blinded Payment Path Object>]
    secret: <Payment Preimage Hex String>
  }

    get_payment_paths:
    {
      cltv_delta: <Final CLTV Delta Of Invoice Number>
      id: <Invoice Payment Address As Final Hop Path Id Hex String>
      mtokens: <Invoice Amount Millitokens String>
    }

    @returns via cbk
    {
      paths: [<Blinded Payment Path Object>]
    }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.expires_at) {
          return cbk([400, 'ExpectedExpiryToCreateHoldInvoiceForTrade']);
        }

        if (!!args.get_payment_paths && !isFunction(args.get_payment_paths)) {
          return cbk([400, 'ExpectedPaymentPathsFunctionForTradeHoldInvoice']);
        }

        if (!args.key) {
          return cbk([400, 'ExpectedRecordKeyToCreateHoldInvoiceForTrade']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToCreateHoldInvoiceForTrade']);
        }

        if (!args.mtokens) {
          return cbk([400, 'ExpectedMillitokensToCreateHoldInvoiceForTrade']);
        }

        if (!args.secret_id) {
          return cbk([400, 'ExpectedSecretIdToCreateHoldInvoiceForTrade']);
        }

        if (!args.service_id) {
          return cbk([400, 'ExpectedServiceIdToCreateHoldInvoiceForTrade']);
        }

        return cbk();
      },

      // Derive the preimage of the invoice from a new nonce
      preimage: ['validate', asyncify(({}) => {
        const nonce = bufferAsHex(randomBytes(tradeNonceBytes));

        const {preimage} = tradeInvoicePreimage({
          nonce,
          key: args.key,
          service_id: args.service_id,
        });

        return {nonce, preimage};
      })],

      // Make the memo, with the nonce, secret id, and sealed buyer details
      memo: ['preimage', asyncify(({preimage}) => {
        // Make the memo with buyer details, or with some of them
        const memoWith = buyer => {
          // Exit early when there are no buyer details to keep
          if (!buyer) {
            return tradeMemo({
              nonce: preimage.nonce,
              secret_id: args.secret_id,
              service_id: args.service_id,
            });
          }

          const {sealed} = sealBuyerDetails({
            contact_secret: buyer.contact_secret,
            is_note_delivery: buyer.is_note_delivery,
            key: args.key,
            nonce: preimage.nonce,
            note: buyer.note,
            payer_id: buyer.payer_id,
            payer_offer: buyer.payer_offer,
            service_id: args.service_id,
          });

          return tradeMemo({
            sealed,
            nonce: preimage.nonce,
            secret_id: args.secret_id,
            service_id: args.service_id,
          });
        };

        const made = memoWith(args.buyer);

        // A note that is too long is refused before the invoice is made
        if (byteLength(made.memo) > maxInvoiceDescriptionBytes) {
          throw [400, 'ExpectedBuyerDetailsToFitInTradeInvoiceMemo'];
        }

        return made;
      })],

      // Create the hold invoice, with the memo that marks it
      create: ['memo', 'preimage', ({memo, preimage}, cbk) => {
        return createHodlInvoice({
          cltv_delta: finalCltvDelta,
          description: memo.memo,
          expires_at: args.expires_at,
          id: bufferAsHex(sha256(preimage.preimage)),
          lnd: args.lnd,
          mtokens: args.mtokens,
        },
        cbk);
      }],

      // Get the payment address that the blinded paths have as their path id
      payment: ['create', asyncify(({create}) => {
        try {
          const {payment} = parsePaymentRequest({request: create.request});

          if (!payment) {
            throw new Error('ExpectedPaymentAddressInHoldInvoice');
          }

          return payment;
        } catch (err) {
          throw [503, 'FailedToReadHoldInvoiceForTrade', {err}];
        }
      })],

      // Make blinded payment paths to self that pay the invoice
      getPaths: ['create', 'payment', ({create, payment}, cbk) => {
        const request = {
          cltv_delta: finalCltvDelta,
          id: payment,
          mtokens: args.mtokens,
        };

        // A caller can make the paths, or there is a path that starts at self
        const getPaths = cbk => {
          // Exit early when making the default path
          if (!args.get_payment_paths) {
            return paymentPathsToSelf({...request, lnd: args.lnd}, cbk);
          }

          return args.get_payment_paths(request, (err, res) => {
            if (!!err) {
              return cbk([503, 'FailedToGetPaymentPathsForTrade', {err}]);
            }

            if (!res || !isArray(res.paths) || !res.paths.length) {
              return cbk([503, 'ExpectedPaymentPathsForTradeInvoice']);
            }

            return cbk(null, {paths: res.paths});
          });
        };

        return getPaths((err, res) => {
          // Exit early when there are paths to pay the invoice over
          if (!err) {
            return cbk(null, res);
          }

          // An invoice that cannot be paid is canceled
          return cancelHodlInvoice({id: create.id, lnd: args.lnd}, () => {
            return cbk(err);
          });
        });
      }],

      // The invoice can be paid over its blinded paths
      invoice: [
        'create',
        'getPaths',
        'preimage',
        ({create, getPaths, preimage}, cbk) =>
      {
        return cbk(null, {
          created_at: create.created_at,
          expires_at: args.expires_at,
          id: create.id,
          mtokens: args.mtokens,
          paths: getPaths.paths,
          secret: preimage.preimage,
        });
      }],
    },
    returnResult({reject, resolve, of: 'invoice'}, cbk));
  });
};
