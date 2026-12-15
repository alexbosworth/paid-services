const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const buyClosedTrade = require('./buy_closed_trade');
const buyOpenTrade = require('./buy_open_trade');
const recoverTradeSecret = require('./recover_trade_secret');

const isInvoice = n => /^lni1/i.test(n);
const isOffer = n => /^lno1/i.test(n);

/** Buy the secret of a trade: a closed trade, an open trade that is a trade
  offer, or the paid invoice of an open trade, to open its secret again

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
          return cbk([400, 'ExpectedAskFunctionToBuyTrade']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToBuyTrade']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedWinstonLoggerToBuyTrade']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToBuyTrade']);
        }

        return cbk();
      },

      // Ask for the trade to buy
      askForTrade: ['validate', ({}, cbk) => {
        return ask({
          message: 'Trade or offer to buy?',
          name: 'trade',
          type: 'input',
          validate: input => !!input.trim(),
        },
        res => cbk(null, res.trade.trim()));
      }],

      // Buy the secret of the trade
      buy: ['askForTrade', ({askForTrade}, cbk) => {
        // Exit early when this is a paid invoice of an open trade
        if (isInvoice(askForTrade)) {
          return recoverTradeSecret({
            lnd,
            logger,
            invoice: askForTrade,
          },
          cbk);
        }

        // Exit early when this is an open trade
        if (isOffer(askForTrade)) {
          return buyOpenTrade({
            ask,
            lnd,
            logger,
            request,
            offer: askForTrade,
          },
          cbk);
        }

        return buyClosedTrade({ask, lnd, logger, trade: askForTrade}, cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
