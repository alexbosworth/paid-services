const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {createInvoice} = require('ln-service');
const {getChannels} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const encodeTradeSecret = require('./encode_trade_secret');
const encryptTradeSecret = require('./encrypt_trade_secret');

const utf8AsHex = utf8 => Buffer.from(utf8, 'utf8').toString('hex');

/** Create a trade secret for a node

  {
    description: <Trade Description String>
    expires_at: <Trade Expires At ISO 8601 Date String>
    lnd: <Authenticated LND API Object>
    secret: <Secret Payload String>
    to: <To Public Key Hex Encoded String>
    tokens: <Price Tokens Number>
  }

  @returns via cbk or Promise
  {
    id: <Payment Hash Hex String>
    secret: <Hex Encoded Payment Secret String>
    trade: <Hex Encoded Trade String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.description) {
          return cbk([400, 'ExpectedDescriptionToFinalizeTrade']);
        }

        if (!args.expires_at) {
          return cbk([400, 'ExpectedExpiresAtDateToFinalizeTrade']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToFinalizeTrade']);
        }

        if (!args.secret) {
          return cbk([400, 'ExpectedSecretValueToFinalizeTrade']);
        }

        if (!args.to) {
          return cbk([400, 'ExpectedToPublicKeyToFinalizeTrade']);
        }

        if (!args.tokens) {
          return cbk([400, 'ExpectedTokensPriceToFinalizeTrade']);
        }

        return cbk();
      },

      // Encrypt the secret data
      encrypt: ['validate', ({}, cbk) => {
        return encryptTradeSecret({
          lnd: args.lnd,
          secret: utf8AsHex(args.secret),
          to: args.to,
        },
        cbk);
      }],

      // Get the public channels, as the buyer finds the node over them
      getPublic: ['validate', ({}, cbk) => {
        return getChannels({is_public: true, lnd: args.lnd}, cbk);
      }],

      // Create the final purchasing invoice
      createInvoice: ['encrypt', 'getPublic', ({encrypt, getPublic}, cbk) => {
        return createInvoice({
          description: args.description,
          expires_at: args.expires_at,
          // A node without public channels is not found by the buyer, so
          // its invoice has hints to its private channels to be paid over
          is_including_private_channels: !getPublic.channels.length,
          lnd: args.lnd,
          secret: encrypt.payment_secret,
          tokens: args.tokens,
        },
        cbk);
      }],

      // Encode all the trade data into wire format
      encode: [
        'createInvoice',
        'encrypt',
        asyncify(({createInvoice, encrypt}) =>
      {
        try {
          // Encode the trade secret records
          const {trade} = encodeTradeSecret({
            auth: encrypt.trade_auth_tag,
            payload: encrypt.trade_cipher,
            request: createInvoice.request,
          });

          return {
            trade,
            id: createInvoice.id,
            secret: encrypt.payment_secret,
          };
        } catch (err) {
          throw [500, err.message];
        }
      })],
    },
    returnResult({reject, resolve, of: 'encode'}, cbk));
  });
};
