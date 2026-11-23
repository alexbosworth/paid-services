const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const encodeTradeOfferRecord = require('./encode_trade_offer_record');
const findTradeInvoices = require('./find_trade_invoices');
const getTradeRecord = require('./get_trade_record');
const {maxTradeSecretBytes} = require('./constants');
const {redeliverWindowMs} = require('./constants');
const tradeSecretId = require('./trade_secret_id');

const asMs = date => new Date(date).getTime();
const byteLength = text => Buffer.byteLength(text, 'utf8');
const {isArray} = Array;
const isFuture = date => new Date(date).getTime() > Date.now();
const isLiveSecret = n => n.expires_at === undefined || isFuture(n.expires_at);
const isRecent = date => !!date && asMs(date) > Date.now() - redeliverWindowMs;
const isShortSecret = n => byteLength(n) <= maxTradeSecretBytes;
const isText = n => typeof n === 'string' && !!n;
const isUnique = items => new Set(items).size === items.length;
const secretOf = n => !!n ? n.secret : undefined;

/** Update the secrets of a trade offer, getting a new record for the offer

  The new record has the `secrets` in place of the secrets of the `record`.
  The offer stays the same, and secrets that were sold stay sold. Each secret
  is 1 to 100 bytes of UTF-8 text, and can have an `expires_at`, after which
  it is not sold. Get the secrets of the record, and which were sold or have
  expired, with `getTradeSecrets`.

  Secrets of the record that were sold in the last day are kept in the new
  record, so that they can be given to `deliver` again after a restart, and
  are not sold again.

  Keep the new record in place of the old one, and start `serviceTradeOffer`
  again with it to sell the new secrets.

  {
    lnd: <Authenticated LND API Object>
    record: <Trade Service Record Hex String>
    secrets: [{
      [expires_at]: <Stop Selling Secret At ISO 8601 Date String>
      secret: <Trade Secret String>
    }]
  }

  @returns via cbk or Promise
  {
    record: <Trade Service Record Hex String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToUpdateTradeSecrets']);
        }

        if (!args.record || typeof args.record !== 'string') {
          return cbk([400, 'ExpectedTradeRecordToUpdateTradeSecrets']);
        }

        if (!isArray(args.secrets) || !args.secrets.length) {
          return cbk([400, 'ExpectedTradeSecretsToUpdateTradeSecrets']);
        }

        const texts = args.secrets.map(secretOf);

        if (!texts.every(isText)) {
          return cbk([400, 'ExpectedTradeSecretTextToUpdateTradeSecrets']);
        }

        if (!texts.every(isShortSecret)) {
          return cbk([
            400,
            'ExpectedTradeSecretOfAtMost100BytesToUpdateTradeSecrets',
          ]);
        }

        // A secret is sold once, so it is given once
        if (!isUnique(texts)) {
          return cbk([400, 'ExpectedUniqueTradeSecretsToUpdateTradeSecrets']);
        }

        // A secret that expires is for sale for a time
        if (!args.secrets.every(isLiveSecret)) {
          return cbk([400, 'ExpectedFutureSecretExpiryToUpdateTradeSecrets']);
        }

        return cbk();
      },

      // Read the trade of the record, which this node made
      trade: ['validate', ({}, cbk) => {
        return getTradeRecord({lnd: args.lnd, record: args.record}, cbk);
      }],

      // Find the invoices of the trade, to know which secrets sold lately
      findInvoices: ['trade', ({trade}, cbk) => {
        return findTradeInvoices({
          created_at: trade.created_at,
          key: trade.key,
          lnd: args.lnd,
          service_id: trade.service_id,
        },
        cbk);
      }],

      // Keep the secrets of the record that sold in the last day
      recent: ['findInvoices', 'trade', ({findInvoices, trade}, cbk) => {
        const texts = args.secrets.map(secretOf);

        const sold = findInvoices.invoices
          .filter(n => n.is_confirmed && isRecent(n.confirmed_at))
          .map(n => n.secret_id);

        const recent = trade.secrets
          .filter(n => !texts.includes(n.secret))
          .filter(n => {
            const {id} = tradeSecretId({key: trade.key, secret: n.secret});

            return sold.includes(id);
          });

        return cbk(null, recent);
      }],

      // Make the record again with the new secrets, keeping the record key
      // and the date the trade was created, so that the invoices made for
      // the trade are still found, and their preimages are derived again
      update: ['recent', 'trade', ({recent, trade}, cbk) => {
        try {
          return cbk(null, encodeTradeOfferRecord({
            created_at: trade.created_at,
            key: trade.key,
            key_index: trade.key_index,
            max_requests_per_hour: trade.max_requests_per_hour,
            max_unpaid_invoices_per_hour: trade.max_unpaid_invoices_per_hour,
            offer: trade.offer,
            path_ids: trade.path_ids,
            record_key_index: trade.record_key_index,
            secrets: args.secrets.concat(recent),
          }));
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],
    },
    returnResult({reject, resolve, of: 'update'}, cbk));
  });
};
