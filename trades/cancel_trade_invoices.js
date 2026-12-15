const asyncAuto = require('async/auto');
const asyncMap = require('async/map');
const asyncRetry = require('async/retry');
const {cancelHodlInvoice} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const findTradeInvoices = require('./find_trade_invoices');

const isOpen = n => !n.is_canceled && !n.is_confirmed;
const retry = {interval: 500, times: 3};

/** Cancel the invoices of a trade that can still be paid, so that payments
  held on them go back to their buyers and no payment is held later

  {
    created_at: <Trade Created At ISO 8601 Date String>
    key: <Record Key Hex String>
    lnd: <Authenticated LND API Object>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns via cbk or Promise
  {
    failed: <Invoices That Could Not Be Canceled Count Number>
    returned: <Held Payments Returned Count Number>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToCancelTradeInvoices']);
        }

        return cbk();
      },

      // Find the invoices of the trade that can still be paid
      getOpen: ['validate', ({}, cbk) => {
        return findTradeInvoices({
          created_at: args.created_at,
          key: args.key,
          lnd: args.lnd,
          service_id: args.service_id,
        },
        (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          return cbk(null, res.invoices.filter(isOpen));
        });
      }],

      // Cancel the invoices, trying a few times. One that cannot be
      // canceled is counted, as it can still be paid
      cancel: ['getOpen', ({getOpen}, cbk) => {
        return asyncMap(getOpen, (invoice, cbk) => {
          return asyncRetry(retry, cbk => {
            return cancelHodlInvoice({id: invoice.id, lnd: args.lnd}, cbk);
          },
          err => cbk(null, {is_failed: !!err, is_held: invoice.is_held}));
        },
        cbk);
      }],

      // Count the payments that went back, and the invoices left open
      counts: ['cancel', ({cancel}, cbk) => {
        const canceled = cancel.filter(n => !n.is_failed);

        return cbk(null, {
          failed: cancel.filter(n => n.is_failed).length,
          returned: canceled.filter(n => n.is_held).length,
        });
      }],
    },
    returnResult({reject, resolve, of: 'counts'}, cbk));
  });
};
