const {randomBytes} = require('node:crypto');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {createOffer} = require('invoices');
const {getNetwork} = require('ln-sync');
const {getPublicKey} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const {addServiceLabel} = require('./../service_records');
const {createNetworkPath} = require('./../network');
const {derivedKeyFamily} = require('./../offers');
const encodeTradeOfferRecord = require('./encode_trade_offer_record');
const {getRecordKey} = require('./../service_records');
const {maxTradeDescriptionLength} = require('./constants');
const {maxTradeSecretBytes} = require('./constants');
const {serviceIdBytes} = require('./constants');
const {tradeRecordVersion} = require('./constants');
const {tradeSecretServiceType} = require('./constants');

const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const byteLength = text => Buffer.byteLength(text, 'utf8');
const isAmount = n => Number.isSafeInteger(n) && n > 0;
const {isArray} = Array;
const isCurrency = n => typeof n === 'string' && /^[A-Z]{3}$/.test(n);
const isFuture = date => new Date(date).getTime() > Date.now();
const isLimit = n => n === undefined || (Number.isSafeInteger(n) && n > 0);
const isLiveSecret = n => n.expires_at === undefined || isFuture(n.expires_at);
const isMtokens = n => typeof n === 'string' && /^[1-9]\d*$/.test(n);
const isPublicKey = n => typeof n === 'string' && /^[0-9A-F]{66}$/i.test(n);
const isShortSecret = n => byteLength(n) <= maxTradeSecretBytes;
const isText = n => typeof n === 'string' && !!n;
const isUnique = items => new Set(items).size === items.length;
const now = () => new Date().toISOString();
const secretOf = n => !!n ? n.secret : undefined;

/** Create a BOLT 12 offer that sells trade secrets, like invite codes, each
  to one buyer, to be serviced with `serviceTradeOffer`

  The price is `mtokens`, or an `amount` in the minor units of the ISO 4217
  `currency`, like cents, which the service converts. The description is at
  most 100 characters and each secret is 1 to 100 bytes of UTF-8 text.

  The offer has its own issuer id, a derived key that is not linked to the
  node identity, and a blinded path to self that starts at a connected
  `introduction` peer, or at self when none is given.

  The `record` holds the trade, with its secrets, sealed with the record key
  at `record_key_index`, zero by default. Store it to service the offer, and
  keep it private, as it has the secrets. Change the secrets of the trade
  with `updateTradeSecrets`.

  Buyers see one offer, which the `service_id` names, however many secrets
  it sells. The offer has no end unless it has an `expires_at`, so it can be
  restocked with `updateTradeSecrets` for as long as it is serviced.

  A secret can have an `expires_at`, after which it is not sold, like for an
  invite link that stops working. Set it early enough that a buyer has time
  to use the secret.

  {
    [amount]: <Price in Currency Minor Units Number>
    [currency]: <ISO 4217 Currency Code String>
    description: <Trade Description String>
    [expires_at]: <Trade Expires At ISO 8601 Date String>
    [introduction]: <Introduction Peer Public Key Hex String>
    lnd: <Authenticated LND API Object>
    [max_requests_per_hour]: <Maximum Requests Answered Per Hour Number>
    [max_unpaid_invoices_per_hour]: <Maximum Unpaid Invoices Per Hour Number>
    [mtokens]: <Price Millitokens String>
    [record_key_index]: <Seal Record With Record Key Index Number>
    secrets: [{
      [expires_at]: <Stop Selling Secret At ISO 8601 Date String>
      secret: <Trade Secret String>
    }]
  }

  @returns via cbk or Promise
  {
    offer: <BOLT 12 Offer String>
    record: <Service Record Hex String>
    service_id: <Trade Offer Service Id Hex String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (args.amount !== undefined && !isAmount(args.amount)) {
          return cbk([400, 'ExpectedPositiveCurrencyAmountForTradeOffer']);
        }

        if (args.amount !== undefined && !isCurrency(args.currency)) {
          return cbk([400, 'ExpectedCurrencyCodeForTradeOfferAmount']);
        }

        if (args.amount === undefined && args.currency !== undefined) {
          return cbk([400, 'ExpectedAmountForTradeOfferCurrency']);
        }

        if (args.mtokens !== undefined && !isMtokens(args.mtokens)) {
          return cbk([400, 'ExpectedPositiveMillitokensForTradeOffer']);
        }

        // A trade has one price, in millitokens or in a currency
        if ((args.amount === undefined) === (args.mtokens === undefined)) {
          return cbk([400, 'ExpectedEitherMillitokensOrAmountForTradeOffer']);
        }

        if (!isText(args.description)) {
          return cbk([400, 'ExpectedDescriptionForTradeOffer']);
        }

        if (args.description.length > maxTradeDescriptionLength) {
          return cbk([400, 'ExpectedShorterDescriptionForTradeOffer']);
        }

        // A trade offer without an expiry is for sale until it sells out
        if (!!args.expires_at && !isFuture(args.expires_at)) {
          return cbk([400, 'ExpectedFutureExpiryForTradeOffer']);
        }

        if (!!args.introduction && !isPublicKey(args.introduction)) {
          return cbk([400, 'ExpectedIntroductionPublicKeyForTradeOffer']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToCreateTradeOffer']);
        }

        if (!isLimit(args.max_requests_per_hour)) {
          return cbk([400, 'ExpectedPositiveMaxRequestsForTradeOffer']);
        }

        if (!isLimit(args.max_unpaid_invoices_per_hour)) {
          return cbk([400, 'ExpectedPositiveMaxUnpaidForTradeOffer']);
        }

        if (!isArray(args.secrets) || !args.secrets.length) {
          return cbk([400, 'ExpectedTradeSecretsForTradeOffer']);
        }

        const texts = args.secrets.map(secretOf);

        if (!texts.every(isText)) {
          return cbk([400, 'ExpectedTradeSecretForTradeOffer']);
        }

        if (!texts.every(isShortSecret)) {
          return cbk([400, 'ExpectedTradeSecretOfAtMost100BytesForTradeOffer']);
        }

        // A secret is sold once, so it is given once
        if (!isUnique(texts)) {
          return cbk([400, 'ExpectedUniqueTradeSecretsForTradeOffer']);
        }

        // A secret that expires is for sale for a time
        if (!args.secrets.every(isLiveSecret)) {
          return cbk([400, 'ExpectedFutureSecretExpiryForTradeOffer']);
        }

        return cbk();
      },

      // Get the network of the node
      getNetwork: ['validate', ({}, cbk) => getNetwork({lnd: args.lnd}, cbk)],

      // Get the key to seal the trade record with
      getRecordKey: ['validate', ({}, cbk) => {
        return getRecordKey({
          index: args.record_key_index,
          lnd: args.lnd,
        },
        cbk);
      }],

      // Get a new derived key for the offer to sign invoices with
      getKey: ['validate', ({}, cbk) => {
        return getPublicKey({family: derivedKeyFamily, lnd: args.lnd}, cbk);
      }],

      // Create a blinded path to self to receive invoice requests on
      createPath: ['validate', ({}, cbk) => {
        return createNetworkPath({
          introduction: args.introduction,
          lnd: args.lnd,
        },
        cbk);
      }],

      // Create the offer and its record
      create: [
        'createPath',
        'getKey',
        'getNetwork',
        'getRecordKey',
        asyncify(({createPath, getKey, getNetwork, getRecordKey}) =>
      {
        // Offer networks are named the same as bitcoinjs networks
        if (!getNetwork.bitcoinjs) {
          throw [400, 'ExpectedBitcoinNetworkToCreateTradeOffer'];
        }

        // A currency amount is encoded as a string of minor units
        const amount = !args.amount ? undefined : String(args.amount);

        try {
          const unlabeled = createOffer({
            amount,
            currency: args.currency,
            description: args.description,
            expires_at: args.expires_at,
            issuer_id: getKey.public_key,
            mtokens: args.mtokens,
            networks: [getNetwork.bitcoinjs],
            paths: [createPath.path],
          });

          // The service id names the offer, for each secret that it sells
          const id = bufferAsHex(randomBytes(serviceIdBytes));

          // The offer is labeled with its service type, version, and id
          const {offer} = addServiceLabel({
            id,
            offer: unlabeled.offer,
            type: tradeSecretServiceType,
            version: tradeRecordVersion,
          });

          // The record has what is needed to service the offer
          const {record} = encodeTradeOfferRecord({
            offer,
            created_at: now(),
            key: getRecordKey.key,
            key_index: getKey.index,
            max_requests_per_hour: args.max_requests_per_hour,
            max_unpaid_invoices_per_hour: args.max_unpaid_invoices_per_hour,
            path_ids: [createPath.id],
            record_key_index: getRecordKey.index,
            secrets: args.secrets,
          });

          return {offer, record, service_id: id};
        } catch (err) {
          throw [400, 'FailedToCreateTradeOffer', {err}];
        }
      })],
    },
    returnResult({reject, resolve, of: 'create'}, cbk));
  });
};
