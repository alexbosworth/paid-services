const {createHash} = require('node:crypto');

const asyncAuto = require('async/auto');
const asyncDoUntil = require('async/doUntil');
const {getInvoices} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const tradeInvoicePreimage = require('./trade_invoice_preimage');
const tradeMemo = require('./trade_memo');

const isShort = invoices => invoices.length < pageLimit;
const marginMs = 60000;
const pageLimit = 100;
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');
const since = date => new Date(new Date(date).getTime() - marginMs);

/** Find the LND invoices of a trade, made since the trade was created

  Invoices are paged from the newest back to the time the trade was created,
  and those with the memo of the trade are returned, when they are paid to
  the preimage that the record key derives for the nonce of the memo.

  {
    created_at: <Trade Created At ISO 8601 Date String>
    key: <Record Key Hex String>
    lnd: <Authenticated LND API Object>
    service_id: <Trade Offer Service Id Hex String>
  }

  @returns via cbk or Promise
  {
    invoices: [{
      [confirmed_at]: <Invoice Settled At ISO 8601 Date String>
      expires_at: <Invoice Expires At ISO 8601 Date String>
      held_mtokens: <Held Payment Millitokens String>
      id: <Payment Hash Hex String>
      is_canceled: <Invoice Is Canceled Bool>
      is_confirmed: <Invoice Is Settled Bool>
      is_held: <Invoice Has a Held Payment Bool>
      nonce: <Invoice Nonce Hex String>
      received_mtokens: <Received Millitokens String>
      [sealed]: <Sealed Buyer Details Base64url String>
      secret_id: <Id of the Trade Secret in the Invoice Hex String>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.created_at) {
          return cbk([400, 'ExpectedCreatedAtToFindTradeInvoices']);
        }

        if (!args.key) {
          return cbk([400, 'ExpectedRecordKeyToFindTradeInvoices']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToFindTradeInvoices']);
        }

        if (!args.service_id) {
          return cbk([400, 'ExpectedServiceIdToFindTradeInvoices']);
        }

        return cbk();
      },

      // Page through the invoices made since the trade was created
      getInvoices: ['validate', ({}, cbk) => {
        const after = since(args.created_at).toISOString();
        const found = [];
        let token;

        // The first page is limited by date, and later pages by the token
        const page = () => {
          // Exit early when paging on from an earlier page
          if (!!token) {
            return {token};
          }

          return {created_after: after, limit: pageLimit};
        };

        return asyncDoUntil(
          cbk => getInvoices({lnd: args.lnd, ...page()}, (err, res) => {
            if (!!err) {
              return cbk(err);
            }

            // LND gives a page that is not full only once it has looked
            // through all of its invoices, so there is no page after it
            token = isShort(res.invoices) ? undefined : res.next;

            found.push(...res.invoices);

            return cbk();
          }),
          cbk => cbk(null, !token),
          err => !!err ? cbk(err) : cbk(null, found)
        );
      }],

      // The invoices with the memo of the trade
      invoices: ['getInvoices', ({getInvoices}, cbk) => {
        // An invoice of the trade is paid to the preimage derived for the
        // nonce in its memo, so an invoice that another maker of invoices
        // on this node gave the memo of the trade is not one
        const isDerived = ({invoice, memo}) => {
          const {preimage} = tradeInvoicePreimage({
            key: args.key,
            nonce: memo.nonce,
            service_id: args.service_id,
          });

          return sha256(preimage) === invoice.id;
        };

        const invoices = getInvoices
          .map(invoice => ({
            invoice,
            memo: tradeMemo({
              memo: invoice.description,
              service_id: args.service_id,
            }),
          }))
          .filter(n => !!n.memo.nonce)
          .filter(isDerived)
          .map(({invoice, memo}) => ({
            confirmed_at: invoice.confirmed_at,
            expires_at: invoice.expires_at,
            held_mtokens: invoice.held_mtokens,
            id: invoice.id,
            is_canceled: !!invoice.is_canceled,
            is_confirmed: !!invoice.is_confirmed,
            is_held: !!invoice.is_held,
            nonce: memo.nonce,
            received_mtokens: invoice.received_mtokens,
            sealed: memo.sealed,
            secret_id: memo.secret_id,
          }));

        return cbk(null, {invoices});
      }],
    },
    returnResult({reject, resolve, of: 'invoices'}, cbk));
  });
};
