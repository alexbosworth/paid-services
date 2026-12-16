const asyncAuto = require('async/auto');
const asyncMap = require('async/map');
const {getChannels} = require('ln-service');
const {getNode} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const askForSecrets = require('./ask_for_secrets');
const convertFiatAmount = require('./convert_fiat_amount');
const createTradeOffer = require('./create_trade_offer');
const getRelayingPeers = require('./get_relaying_peers');
const {maxTradeDescriptionLength} = require('./constants');
const serveOpenTrade = require('./serve_open_trade');
const shownText = require('./shown_text');

const asMtokens = n => (BigInt(Number(n)) * BigInt(1e3)).toString();
const byChannels = (a, b) => b.channels - a.channels;
const currency = 'USD';
const daysAsMs = days => Number(days) * 1000 * 60 * 60 * 24;
const daysQuestion = 'How many days should this be for sale?';
const defaultFiatPrice = '0.01';
const defaultTokensPrice = '1';
const dollarsAsCents = usd => round(Number(usd) * 100);
const futureDate = ms => new Date(Date.now() + ms).toISOString();
const {isArray} = Array;
const isDate = ms => !isNaN(new Date(Date.now() + ms));
const isNumber = n => !isNaN(n);
const {isSafeInteger} = Number;
const isUnknown = err => isArray(err) && err.slice().shift() === notFound;
const keep = 'Save the service record to manage or resume this trade';
const noPublicChannels = 'Your node has no public channels.';
const noRelay = "None of your peers can pass buyers' requests to you.";
const notFound = 404;
const priceFiat = 'set-price-fiat';
const priceTokens = 'set-price-tokens';
const recommended = '(recommended)';
const {round} = Math;
const secretAsEntry = secret => ({secret});
const toFix = 'Open a channel with a peer that can, or sell to one node';
const whichPeer = 'Which peer should buyers reach you through?';

/** Create an open trade that sells secrets to any buyer, and serve it

  {
    ask: <Ask Function>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    request: <Request Function>
  }

  @returns via cbk or Promise
*/
module.exports = ({ask, lnd, logger, request}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToCreateOpenTrade']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToCreateOpenTrade']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedWinstonLoggerToCreateOpenTrade']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToCreateOpenTrade']);
        }

        return cbk();
      },

      // Get the public channels, as buyers reach a node over them
      getPublic: ['validate', ({}, cbk) => {
        return getChannels({lnd, is_public: true}, cbk);
      }],

      // Get the peers that a node without public channels is reached through
      getRelays: ['getPublic', ({getPublic}, cbk) => {
        // Exit early when the node has public channels
        if (!!getPublic.channels.length) {
          return cbk(null, {ids: []});
        }

        return getRelayingPeers({lnd}, cbk);
      }],

      // Find the peers that buyers can reach, which have public channels
      getPublicPeers: ['getRelays', ({getRelays}, cbk) => {
        return asyncMap(getRelays.ids, (id, cbk) => {
          return getNode({
            lnd,
            is_omitting_channels: true,
            public_key: id,
          },
          (err, res) => {
            // A peer that is not in the graph has no public channels
            if (isUnknown(err)) {
              return cbk();
            }

            if (!!err) {
              return cbk(err);
            }

            // Exit early when the peer has no public channels
            if (!res.channel_count) {
              return cbk();
            }

            return cbk(null, {
              id,
              alias: res.alias,
              channels: res.channel_count,
            });
          });
        },
        (err, peers) => {
          if (!!err) {
            return cbk(err);
          }

          // The peer with the most public channels is the first choice
          return cbk(null, peers.filter(n => !!n).sort(byChannels));
        });
      }],

      // Check that buyers can reach the node, before asking for anything
      reachable: [
        'getPublic',
        'getPublicPeers',
        ({getPublic, getPublicPeers}, cbk) =>
      {
        // Exit early when buyers reach the node, or reach it through a peer
        if (!!getPublic.channels.length || !!getPublicPeers.length) {
          return cbk();
        }

        // Say why an offer of the node could not be bought from
        logger.info({
          unreachable: `${noPublicChannels} ${noRelay}`,
          instead: toFix,
        });

        return cbk([400, 'ExpectedPeerToReachNodeToCreateOpenTrade']);
      }],

      // Ask for how to describe the secrets
      askForDescription: ['reachable', ({}, cbk) => {
        return ask({
          message: 'Public description of what you are selling?',
          name: 'description',
          type: 'input',
          validate: input => {
            if (!input) {
              return false;
            }

            if (input.length > maxTradeDescriptionLength) {
              return 'Expected shorter description';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Ask for the secrets to sell, each to one buyer
      askForSecrets: ['askForDescription', ({}, cbk) => {
        return askForSecrets({ask}, cbk);
      }],

      // Select pricing type
      selectPriceType: ['askForSecrets', ({}, cbk) => {
        return ask({
          choices: [
            {name: 'BTC', value: priceTokens},
            {name: 'USD', value: priceFiat},
          ],
          message: 'Price in?',
          name: 'type',
          type: 'select',
        },
        res => cbk(null, res));
      }],

      // Ask for the fiat price of a secret
      askForFiatPrice: ['selectPriceType', ({selectPriceType}, cbk) => {
        // Exit early when not setting a fiat price
        if (selectPriceType.type !== priceFiat) {
          return cbk();
        }

        return ask({
          default: defaultFiatPrice,
          message: 'Price in USD?',
          name: 'usd',
          type: 'input',
          validate: input => {
            if (!input) {
              return false;
            }

            // Price of sale should be numeric
            if (!isNumber(input)) {
              return 'Not a number of dollars, try a number?';
            }

            const cents = dollarsAsCents(input);

            // The price is charged in cents
            if (!isSafeInteger(cents) || cents < 1) {
              return 'Expected a price of at least one cent';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Ask for the price of a secret
      askForTokensPrice: ['selectPriceType', ({selectPriceType}, cbk) => {
        // Exit early when not asking for an absolute price
        if (selectPriceType.type !== priceTokens) {
          return cbk();
        }

        return ask({
          default: defaultTokensPrice,
          message: 'Price in sats?',
          name: 'tokens',
          type: 'input',
          validate: input => {
            if (!input) {
              return false;
            }

            // Price of sale should be numeric
            if (!isNumber(input)) {
              return 'Not a number, try a number?';
            }

            // Disallow fractional values and giving secrets away
            if (!isSafeInteger(Number(input)) || Number(input) < 1) {
              return 'Expected a whole number above zero';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Check that the fiat price can be converted, before asking for more
      checkFiat: ['askForFiatPrice', ({askForFiatPrice}, cbk) => {
        // Exit early if not using fiat
        if (!askForFiatPrice) {
          return cbk();
        }

        return convertFiatAmount({
          currency,
          request,
          amount: dollarsAsCents(askForFiatPrice.usd),
        },
        cbk);
      }],

      // Ask for the expiration of the trade, which is open ended by default
      askForExpiration: ['askForTokensPrice', 'checkFiat', ({}, cbk) => {
        return ask({
          message: `${daysQuestion} (Leave blank for no limit)`,
          name: 'days',
          type: 'input',
          validate: input => {
            // Exit early when the trade does not expire
            if (!input) {
              return true;
            }

            // Days must be a number
            if (!isNumber(input) || !(Number(input) > 0)) {
              return 'Expected a number of days';
            }

            // The trade expires at a date that exists
            if (!isDate(daysAsMs(input))) {
              return 'Expected fewer days';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // A node with only private channels starts its offer at a public peer
      askForIntroduction: [
        'askForExpiration',
        'getPublicPeers',
        ({getPublicPeers}, cbk) =>
      {
        // Exit early when the offer starts at this node
        if (!getPublicPeers.length) {
          return cbk(null, {});
        }

        const [best] = getPublicPeers;

        return ask({
          choices: getPublicPeers.map(({alias, id}) => {
            // The alias is written by the peer
            const shown = shownText({text: alias || ''});

            const label = `${shown.text} ${id}`.trim();

            // Exit early when this is not the peer to suggest
            if (id !== best.id) {
              return {name: label, value: id};
            }

            return {name: `${label} ${recommended}`, value: id};
          }),
          message: `${noPublicChannels} ${whichPeer}`,
          name: 'id',
          type: 'select',
        },
        res => cbk(null, res));
      }],

      // The price of a secret, absolute or in the currency
      price: [
        'askForFiatPrice',
        'askForTokensPrice',
        'checkFiat',
        ({askForFiatPrice, askForTokensPrice}, cbk) =>
      {
        // Exit early when the price is in the currency
        if (!!askForFiatPrice) {
          const amount = dollarsAsCents(askForFiatPrice.usd);

          return cbk(null, {amount, currency});
        }

        return cbk(null, {mtokens: asMtokens(askForTokensPrice.tokens)});
      }],

      // The date the trade expires, when it has one
      expiry: ['askForExpiration', ({askForExpiration}, cbk) => {
        // Exit early when the trade does not expire
        if (!askForExpiration.days) {
          return cbk(null, {});
        }

        const date = futureDate(daysAsMs(askForExpiration.days));

        return cbk(null, {expires_at: date});
      }],

      // Create the offer that buyers pay, and the record to serve it with
      create: [
        'askForDescription',
        'askForIntroduction',
        'askForSecrets',
        'expiry',
        'price',
        ({
          askForDescription,
          askForIntroduction,
          askForSecrets,
          expiry,
          price,
        },
        cbk) =>
      {
        return createTradeOffer({
          lnd,
          amount: price.amount,
          currency: price.currency,
          description: askForDescription.description,
          expires_at: expiry.expires_at,
          introduction: askForIntroduction.id,
          mtokens: price.mtokens,
          secrets: askForSecrets.secrets.map(secretAsEntry),
        },
        cbk);
      }],

      // Show the record that resumes the trade later, and serve the trade
      // right away, until its secrets are sold. The trade was just made, so
      // it has no past sales to look up
      serve: ['create', ({create}, cbk) => {
        return serveOpenTrade({
          lnd,
          logger,
          request,
          is_new: true,
          keep_private: keep,
          record: create.record,
        },
        cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
