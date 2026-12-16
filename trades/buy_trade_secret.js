const asyncAuto = require('async/auto');
const asyncRetry = require('async/retry');
const {returnResult} = require('asyncjs-util');

const {buyTradeSecretTries} = require('./constants');
const payForTradeSecret = require('./pay_for_trade_secret');

const detailsOf = err => isArray(err) && err[2] || {};
const failuresOf = err => detailsOf(err).failures;
const {isArray} = Array;
const isFailed = err => isArray(failuresOf(err)) && !!failuresOf(err).length;
const isFunction = n => typeof n === 'function';
const isLost = err => isFailed(err) && failuresOf(err).every(isRouting);
const isMtokens = n => typeof n === 'string' && /^\d+$/.test(n);
const isNumber = n => typeof n === 'number';
const isOptionalMtokens = n => n === undefined || isMtokens(n);
const isRouting = failure => isNumber(detailsOf(failure).index);
const {isSafeInteger} = Number;
const isTaken = err => detailsOf(err).message === taken;
const isTries = n => n === undefined || (isSafeInteger(n) && n > 0);
const taken = 'TradeSecretUnavailable';

/** Buy a trade secret from a trade offer: get an invoice, check that it has
  a sealed trade secret, pay it, and open the secret with the preimage

  A trade priced in a currency needs `convert_fiat` to convert the price to
  millitokens at the buyer's rate. The seller converts the price, and an
  invoice for more than 2% over the buyer's conversion is not paid. Give the
  `bip353_name` that the offer was found with, as BOLT 12 requires.

  The secret can only be opened with the invoice and the preimage of its
  payment, and a payment can succeed even when buying is interrupted. Give
  `save_invoice` to keep the invoice before it is paid. To open the secret
  again, look up the payment of the invoice `id` with `getPayment`, and once
  it is confirmed, give its preimage and the invoice to `openTradeSecret`.

  Another buyer can buy the secret of an invoice first, when buyers pay at
  once, and then the payment fails. A new invoice is asked for and paid,
  which can have another secret, up to 3 times. A payment whose result is
  not known, like when LND could not be reached while paying, is not tried
  again, as it can still succeed.

  Give `confirm` to be asked before each invoice is paid, with the fee of the
  route that was found. A fee limit is only required without it.

  Give `tries` to ask the seller for an invoice again, with the same request,
  when no answer comes within 30 seconds, as a seller can be slow to start
  answering, and `resending` to be told before each time it asks again.

  The error `FailedToOpenPaidTradeSecret` means that the invoice was paid
  and its secret could not be opened. Its details have the `id`, `invoice`,
  and `preimage` of the payment, to show to the seller.

  {
    [bip353_name]: <BIP 353 Human Readable Name Offer Was Found With String>
    [confirm]: <Confirm Payment Function> ({fee_mtokens, mtokens}, cbk) => {}
    [convert_fiat]: <Convert Fiat Function> ({amount, currency}, cbk) => {}
    lnd: <Authenticated LND API Object>
    [max_fee_mtokens]: <Maximum Routing Fee Millitokens String>
    [mtokens]: <Millitokens to Pay String>
    offer: <BOLT 12 Trade Offer String>
    [resending]: <Asking Again Function> ({attempt, tries}) => {}
    [save_invoice]: <Save Invoice Function> ({id, invoice}, cbk) => {}
    [tries]: <Ask For an Invoice Over Each Path Up To Times Number>
  }

  @returns via cbk or Promise
  {
    fee_mtokens: <Fee Paid Millitokens String>
    id: <Payment Hash Hex String>
    invoice: <BOLT 12 Invoice String>
    mtokens: <Invoice Amount Millitokens String>
    payer_id: <Payer Public Key Hex String>
    payer_key_index: <Payer Id Key Index Number>
    preimage: <Payment Preimage Hex String>
    secret: <Trade Secret Text String>
  }

    confirm:
    {
      fee_mtokens: <Route Fee Millitokens String>
      mtokens: <Invoice Amount Millitokens String>
    }

    @returns via cbk
    {
      is_confirmed: <Pay the Invoice Bool>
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

    resending:
    {
      attempt: <Ask Number, Starting From 2 Number>
      tries: <Asks Over the Path In All Number>
    }

    save_invoice:
    {
      id: <Payment Hash Hex String>
      invoice: <BOLT 12 Invoice String>
    }

    @returns via cbk once the invoice is saved
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!!args.confirm && !isFunction(args.confirm)) {
          return cbk([400, 'ExpectedConfirmFunctionToBuyTradeSecret']);
        }

        if (!!args.convert_fiat && !isFunction(args.convert_fiat)) {
          return cbk([400, 'ExpectedConvertFiatFunctionToBuyTradeSecret']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToBuyTradeSecret']);
        }

        // A fee limit is required so that fees cannot run up unchecked,
        // unless the fee is confirmed before paying
        if (!args.confirm && !isMtokens(args.max_fee_mtokens)) {
          return cbk([400, 'ExpectedMaxFeeMillitokensToBuyTradeSecret']);
        }

        if (!isOptionalMtokens(args.max_fee_mtokens)) {
          return cbk([400, 'ExpectedMaxFeeMillitokensToBuyTradeSecret']);
        }

        if (!args.offer || typeof args.offer !== 'string') {
          return cbk([400, 'ExpectedTradeOfferToBuyTradeSecret']);
        }

        if (!!args.resending && !isFunction(args.resending)) {
          return cbk([400, 'ExpectedResendingFunctionToBuyTradeSecret']);
        }

        if (!!args.save_invoice && !isFunction(args.save_invoice)) {
          return cbk([400, 'ExpectedSaveInvoiceFunctionToBuyTradeSecret']);
        }

        if (!isTries(args.tries)) {
          return cbk([400, 'ExpectedPositiveTriesToBuyTradeSecret']);
        }

        return cbk();
      },

      // Buy the secret, asking for a new invoice when another buyer bought
      // the secret of the invoice first
      buy: ['validate', ({}, cbk) => {
        return asyncRetry({
          // A payment that failed for sure, and a secret taken while it was
          // invoiced, are tried again, as the seller can have another secret.
          // A payment failed for sure when each of its failures is a routing
          // failure, which has the index of the hop that failed it. An error
          // from LND, like a lost connection, can leave a payment that still
          // succeeds, and a seller that did not reply was not paid
          errorFilter: err => isLost(err) || isTaken(err),
          times: buyTradeSecretTries,
        },
        cbk => payForTradeSecret(args, cbk),
        cbk);
      }],
    },
    returnResult({reject, resolve, of: 'buy'}, cbk));
  });
};
