const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const getOfferInvoice = require('./get_offer_invoice');
const payOfferInvoice = require('./pay_offer_invoice');

const isMtokens = n => typeof n === 'string' && /^\d+$/.test(n);
const isTimeout = n => Number.isSafeInteger(n) && n > 0;

/** Pay a BOLT 12 offer: `getOfferInvoice` and then `payOfferInvoice`

  `mtokens` defaults to the offer amount, and is required when the offer has
  no amount. Give the `bip353_name` that the offer was found with, as BOLT 12
  requires.

  An offer with an amount in a currency is paid only with a `convert_fiat`
  function, which is given the offer amount in the minor units of the
  currency, like cents, and returns it in millitokens at the payer's rate.
  The recipient converts the price, unless `mtokens` is given, and an
  invoice for more than 2% over the payer's conversion is refused.

  The `payer_id` is a new key that LND derives in key family 808 at
  `payer_key_index`. Keep the index to be able to prove that the request and
  the payment were made by the payer.

  {
    [bip353_name]: <BIP 353 Human Readable Name Offer Was Found With String>
    [convert_fiat]: <Convert Fiat Function> ({amount, currency}, cbk) => {}
    lnd: <Authenticated LND API Object>
    max_fee_mtokens: <Maximum Routing Fee Millitokens String>
    [mtokens]: <Millitokens to Pay String>
    offer: <BOLT 12 Offer String>
    [payer_note]: <Payer Note String>
    [timeout]: <Wait For Invoice Over Each Offer Path Milliseconds Number>
  }

  @returns via cbk or Promise
  {
    fee_mtokens: <Fee Paid Millitokens String>
    id: <Payment Hash Hex String>
    invoice: <BOLT 12 Invoice String>
    mtokens: <Invoice Amount Millitokens String>
    payer_id: <Payer Public Key Hex String>
    payer_key_index: <Payer Id Key Index Number>
    secret: <Payment Preimage Hex String>
  }

    convert_fiat:
    {
      amount: <Amount in Currency Minor Units Number>
      currency: <ISO 4217 Currency Code String>
    }

    @returns via cbk
    {
      mtokens: <Millitokens String>
    }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToPayOffer']);
        }

        // A fee limit is required so that fees cannot run up unchecked
        if (!isMtokens(args.max_fee_mtokens)) {
          return cbk([400, 'ExpectedMaxFeeMillitokensToPayOffer']);
        }

        if (!args.offer || typeof args.offer !== 'string') {
          return cbk([400, 'ExpectedOfferToPay']);
        }

        if (args.timeout !== undefined && !isTimeout(args.timeout)) {
          return cbk([400, 'ExpectedTimeoutMillisecondsToPayOffer']);
        }

        return cbk();
      },

      // Get an invoice for the offer
      getInvoice: ['validate', ({}, cbk) => {
        return getOfferInvoice({
          bip353_name: args.bip353_name,
          convert_fiat: args.convert_fiat,
          lnd: args.lnd,
          mtokens: args.mtokens,
          offer: args.offer,
          payer_note: args.payer_note,
          timeout: args.timeout,
        },
        cbk);
      }],

      // Pay the invoice
      pay: ['getInvoice', ({getInvoice}, cbk) => {
        return payOfferInvoice({
          invoice: getInvoice.invoice,
          lnd: args.lnd,
          max_fee_mtokens: args.max_fee_mtokens,
        },
        cbk);
      }],

      // The payment of the offer
      paid: ['getInvoice', 'pay', ({getInvoice, pay}, cbk) => {
        return cbk(null, {
          fee_mtokens: pay.fee_mtokens,
          id: pay.id,
          invoice: getInvoice.invoice,
          mtokens: pay.mtokens,
          payer_id: getInvoice.payer_id,
          payer_key_index: getInvoice.payer_key_index,
          secret: pay.secret,
        });
      }],
    },
    returnResult({reject, resolve, of: 'paid'}, cbk));
  });
};
