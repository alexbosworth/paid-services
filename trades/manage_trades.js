const asyncAuto = require('async/auto');
const {diffieHellmanComputeSecret} = require('ln-service');
const {getIdentity} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const buyTrade = require('./buy_trade');
const createTrade = require('./create_trade');
const manageOpenTrade = require('./manage_open_trade');

const buyAction = 'buy';
const manageAction = 'manage';
const sellAction = 'sell';

/** Buy and sell trade secrets, as closed trades with a node or open trades

  An open trade is served when it is created, and its `service_record` is
  logged: keep the record to serve the trade again or to restock it.

  {
    ask: <Ask Function>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    request: <Request Function>
    separator: <Create Separator Function>
  }

  @returns via cbk or Promise
*/
module.exports = ({ask, lnd, logger, request, separator}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToManageTrades']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToManageTrades']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedLoggerToManageTrades']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToManageTrades']);
        }

        if (!separator) {
          return cbk([400, 'ExpectedSeparatorFunctionToManageTrades']);
        }

        return cbk();
      },

      // Get node identity
      getIdentity: ['validate', ({}, cbk) => getIdentity({lnd}, cbk)],

      // Select a trade option
      select: ['validate', ({}, cbk) => {
        return ask({
          choices: [
            {name: 'Buy Secret', value: buyAction},
            {name: 'Sell Secret', value: sellAction},
            separator(),
            {name: 'Manage Trade', value: manageAction},
          ],
          loop: false,
          message: 'Trade?',
          name: 'action',
          type: 'select',
        },
        res => cbk(null, res));
      }],

      // Confirm that signer RPC is enabled, this is required for trade secret
      checkSigner: ['getIdentity', ({getIdentity}, cbk) => {
        return diffieHellmanComputeSecret({
          lnd,
          partner_public_key: getIdentity.public_key,
        },
        cbk);
      }],

      // Buy the secret of a trade
      buy: ['checkSigner', 'select', ({select}, cbk) => {
        // Exit early when not buying a trade
        if (select.action !== buyAction) {
          return cbk();
        }

        return buyTrade({ask, lnd, logger, request}, cbk);
      }],

      // Create a new trade
      create: ['checkSigner', 'select', ({select}, cbk) => {
        // Exit early when not creating a new trade
        if (select.action !== sellAction) {
          return cbk();
        }

        return createTrade({ask, lnd, logger, request}, cbk);
      }],

      // A closed trade was created
      created: ['create', ({create}, cbk) => {
        // Exit early when there is no closed trade to give to the buyer
        if (!create || !create.trade) {
          return cbk();
        }

        logger.info({encoded_trade_created: create.trade});

        return cbk();
      }],

      // Manage an open trade as its seller
      manage: ['checkSigner', 'select', ({select}, cbk) => {
        // Exit early when not managing an open trade
        if (select.action !== manageAction) {
          return cbk();
        }

        return manageOpenTrade({ask, lnd, logger, request, separator}, cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
