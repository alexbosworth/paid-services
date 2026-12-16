const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const {getOfferInvoice} = require('./../offers');
const invoiceTradeSecret = require('./invoice_trade_secret');
const openSealedTradeSecret = require('./open_sealed_trade_secret');
const {payOfferInvoice} = require('./../offers');
const {typeInvoiceRequestTradeSecret} = require('./constants');

const tradeRecord = {type: typeInvoiceRequestTradeSecret, value: String()};

/** Get an invoice for a trade offer, pay it, and open its secret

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
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Get an invoice for the offer, saying that the secret can be opened,
      // as a seller only sends an invoice to a buyer that can open it
      getInvoice: cbk => {
        return getOfferInvoice({
          bip353_name: args.bip353_name,
          convert_fiat: args.convert_fiat,
          is_large: true,
          lnd: args.lnd,
          mtokens: args.mtokens,
          offer: args.offer,
          records: [tradeRecord],
          resending: args.resending,
          tries: args.tries,
        },
        cbk);
      },

      // Check the invoice has a sealed trade secret before paying it
      sealed: ['getInvoice', asyncify(({getInvoice}) => {
        const {encoded} = invoiceTradeSecret({invoice: getInvoice.invoice});

        if (!encoded) {
          throw [503, 'ExpectedTradeSecretInInvoice'];
        }

        return encoded;
      })],

      // Give the invoice to the caller to keep before it is paid, so that the
      // secret can be opened again when buying is interrupted
      save: ['getInvoice', 'sealed', ({getInvoice}, cbk) => {
        // Exit early when the caller does not keep the invoice
        if (!args.save_invoice) {
          return cbk();
        }

        return args.save_invoice({
          id: getInvoice.id,
          invoice: getInvoice.invoice,
        },
        err => {
          if (!!err) {
            return cbk([503, 'FailedToSaveInvoiceToBuyTradeSecret', {err}]);
          }

          return cbk();
        });
      }],

      // Pay the invoice once it is kept
      pay: ['getInvoice', 'save', 'sealed', ({getInvoice}, cbk) => {
        return payOfferInvoice({
          confirm: args.confirm,
          invoice: getInvoice.invoice,
          lnd: args.lnd,
          max_fee_mtokens: args.max_fee_mtokens,
        },
        cbk);
      }],

      // Open the secret with the payment preimage
      open: [
        'getInvoice',
        'pay',
        'sealed',
        asyncify(({getInvoice, pay, sealed}) =>
      {
        try {
          return openSealedTradeSecret({encoded: sealed, preimage: pay.secret});
        } catch (err) {
          // The invoice was paid, so its proof of payment is given
          throw [503, 'FailedToOpenPaidTradeSecret', {
            err,
            id: pay.id,
            invoice: getInvoice.invoice,
            preimage: pay.secret,
          }];
        }
      })],

      // The secret that was bought
      bought: [
        'getInvoice',
        'open',
        'pay',
        ({getInvoice, open, pay}, cbk) =>
      {
        return cbk(null, {
          fee_mtokens: pay.fee_mtokens,
          id: pay.id,
          invoice: getInvoice.invoice,
          mtokens: pay.mtokens,
          payer_id: getInvoice.payer_id,
          payer_key_index: getInvoice.payer_key_index,
          preimage: pay.secret,
          secret: open.secret,
        });
      }],
    },
    returnResult({reject, resolve, of: 'bought'}, cbk));
  });
};
