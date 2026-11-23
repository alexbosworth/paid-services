const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const buyerDetailsOfInvoice = require('./buyer_details_of_invoice');
const findTradeInvoices = require('./find_trade_invoices');
const getTradeRecord = require('./get_trade_record');
const tradeSecretId = require('./trade_secret_id');

const isPast = date => !!date && new Date(date).getTime() <= Date.now();

/** Get the secrets of a trade offer, and which were sold or have expired

  The `record` is from `createTradeOffer` or `updateTradeSecrets`. A secret
  is sold once an invoice for it is paid, and is not sold after it expires.
  To change the secrets, give the ones to keep and any new ones to
  `updateTradeSecrets`.

  A sold secret has the payment hash of its sale, and the payer note and
  payer offer of a buyer that the secret was sent to.

  {
    lnd: <Authenticated LND API Object>
    record: <Trade Service Record Hex String>
  }

  @returns via cbk or Promise
  {
    secrets: [{
      [expires_at]: <Stop Selling Secret At ISO 8601 Date String>
      is_expired: <Secret Expired Bool>
      is_sold: <Secret Was Sold Bool>
      [payer_note]: <Buyer Payer Note String>
      [payer_offer]: <Buyer BOLT 12 Payer Offer String>
      [sale_id]: <Sale Payment Hash Hex String>
      secret: <Trade Secret String>
      [sold_at]: <Sold At ISO 8601 Date String>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToGetTradeSecrets']);
        }

        if (!args.record || typeof args.record !== 'string') {
          return cbk([400, 'ExpectedTradeRecordToGetTradeSecrets']);
        }

        return cbk();
      },

      // Read the trade of the record, which this node made
      trade: ['validate', ({}, cbk) => {
        return getTradeRecord({lnd: args.lnd, record: args.record}, cbk);
      }],

      // Find the invoices made for the trade since it was created
      findInvoices: ['trade', ({trade}, cbk) => {
        return findTradeInvoices({
          created_at: trade.created_at,
          key: trade.key,
          lnd: args.lnd,
          service_id: trade.service_id,
        },
        cbk);
      }],

      // A secret was sold when an invoice for it was paid
      secrets: ['findInvoices', 'trade', ({findInvoices, trade}, cbk) => {
        const paid = findInvoices.invoices.filter(n => n.is_confirmed);

        const secrets = trade.secrets.map(entry => {
          const {id} = tradeSecretId({key: trade.key, secret: entry.secret});

          const sale = paid.find(n => n.secret_id === id) || {};

          // The details of the buyer that the secret was sent to
          const buyer = buyerDetailsOfInvoice({
            invoice: sale,
            key: trade.key,
            service_id: trade.service_id,
          });

          return {
            expires_at: entry.expires_at,
            is_expired: isPast(entry.expires_at),
            is_sold: !!sale.id,
            payer_note: buyer.note,
            payer_offer: buyer.payer_offer,
            sale_id: sale.id,
            secret: entry.secret,
            sold_at: sale.confirmed_at,
          };
        });

        return cbk(null, {secrets});
      }],
    },
    returnResult({reject, resolve, of: 'secrets'}, cbk));
  });
};
