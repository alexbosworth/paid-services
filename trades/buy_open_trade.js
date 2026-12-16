const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const {buyRequestTries} = require('./constants');
const buyTradeSecret = require('./buy_trade_secret');
const convertFiatAmount = require('./convert_fiat_amount');
const isTradeOffer = require('./is_trade_offer');
const mtokensAsText = require('./mtokens_as_text');
const shownText = require('./shown_text');
const tradeOfferSummary = require('./trade_offer_summary');

const again = n => `No answer yet. Asking again (${n.attempt} of ${n.tries})`;
const asking = () => `Asking the seller for an invoice. ${takesUpTo()}`;
const {ceil} = Math;
const feeAsBigUnit = mtokens => (ceil(Number(mtokens) / 1e3) / 1e8).toFixed(8);
const gotInvoice = 'Got the invoice. Checking the route and fee';
const keepNote = 'If no secret shows below, enter this invoice in Buy Secret';
const paying = 'Paying the seller';
const secondsPerAsk = 30; // How long a seller is waited for each time
const takesUpTo = () => `This can take up to ${waitSeconds}s`;
const waitSeconds = buyRequestTries * secondsPerAsk;

/** Buy a secret of an open trade: get an invoice from its trade offer, find
  a route, and pay once the amount and fee are confirmed

  {
    ask: <Ask Function>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    offer: <BOLT 12 Trade Offer String>
    request: <Request Function>
  }

  @returns via cbk or Promise
*/
module.exports = ({ask, lnd, logger, offer, request}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToBuyOpenTrade']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToBuyOpenTrade']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedWinstonLoggerToBuyOpenTrade']);
        }

        if (!offer || !isTradeOffer({offer}).is_trade_offer) {
          return cbk([400, 'ExpectedTradeOfferToBuyOpenTrade']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToBuyOpenTrade']);
        }

        return cbk();
      },

      // Show what is for sale, and its price
      show: ['validate', ({}, cbk) => {
        try {
          const summary = tradeOfferSummary({offer});

          logger.info({buying: summary.description, price: summary.price});

          return cbk();
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Get an invoice, find a route to pay it, and pay when confirmed
      buy: ['show', ({}, cbk) => {
        const sent = {};

        // The seller can take a while to answer, and so can finding a route,
        // so what is waited for is said
        logger.info({status: asking()});

        return buyTradeSecret({
          lnd,
          offer,
          confirm: (args, cbk) => {
            const amount = mtokensAsText({mtokens: args.mtokens});
            const fee = feeAsBigUnit(args.fee_mtokens);

            return ask({
              message: `Pay ${amount.text} and ${fee} fee?`,
              name: 'pay',
              type: 'confirm',
            },
            res => {
              // Exit early when the payment is not made
              if (!res.pay) {
                return cbk(null, {is_confirmed: false});
              }

              // The invoice and its payment open the secret again when
              // buying is interrupted, so it is shown before it is paid
              logger.info({invoice: sent.invoice, keep: keepNote});
              logger.info({status: paying});

              return cbk(null, {is_confirmed: true});
            });
          },
          convert_fiat: ({amount, currency}, cbk) => {
            return convertFiatAmount({amount, currency, request}, cbk);
          },
          // A seller can be slow to start answering, like while it looks up
          // its past sales, so the same request is sent again
          resending: n => logger.info({status: again(n)}),
          save_invoice: ({invoice}, cbk) => {
            // The invoice to pay is asked about once a route to it is found
            sent.invoice = invoice;

            logger.info({status: gotInvoice});

            return cbk();
          },
          tries: buyRequestTries,
        },
        cbk);
      }],

      // Show the secret that was bought
      bought: ['buy', ({buy}, cbk) => {
        logger.info({
          paid: mtokensAsText({mtokens: buy.mtokens}).text,
          fee: feeAsBigUnit(buy.fee_mtokens),
          // The secret is written by the seller
          secret_purchased: shownText({text: buy.secret}).text,
        });

        return cbk();
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
