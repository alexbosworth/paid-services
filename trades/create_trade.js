const asyncAuto = require('async/auto');
const {getWalletInfo} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const createClosedTrade = require('./create_closed_trade');
const createOpenTrade = require('./create_open_trade');

const isPublicKey = n => !!n && /^0[2-3][0-9A-F]{64}$/i.test(n);
const toAnyone = 'anyone';
const toNode = 'node';

/** Create a new trade: a closed trade with a node, or an open trade that is
  served until its secrets are sold

  {
    ask: <Ask Function>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    request: <Request Function>
  }

  @returns via cbk or Promise
  {
    [trade]: <Hex Encoded Closed Trade String>
  }
*/
module.exports = ({ask, lnd, logger, request}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToCreateTrade']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToCreateTrade']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedWinstonLoggerToCreateTrade']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToCreateTrade']);
        }

        return cbk();
      },

      // Get the node identity key
      getIdentity: ['validate', ({}, cbk) => getWalletInfo({lnd}, cbk)],

      // Ask who the secret is for sale to
      select: ['getIdentity', ({}, cbk) => {
        return ask({
          choices: [
            {name: 'Anyone, with an offer', value: toAnyone},
            {name: 'One node, with its public key', value: toNode},
          ],
          message: 'Sell to?',
          name: 'to',
          type: 'select',
        },
        res => cbk(null, res));
      }],

      // Ask for the public key of the node to trade with
      askForNodeId: ['getIdentity', 'select', ({getIdentity, select}, cbk) => {
        // Exit early when the trade is open to anyone
        if (select.to !== toNode) {
          return cbk(null, {});
        }

        return ask({
          message: "Public key of the buyer's node?",
          name: 'id',
          type: 'input',
          validate: input => {
            if (!isPublicKey(input)) {
              return 'Expected public key of node to trade with';
            }

            if (input.toLowerCase() === getIdentity.public_key) {
              return 'Expected public key of other node';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Create the trade
      create: ['askForNodeId', ({askForNodeId}, cbk) => {
        // Exit early when there is no specific node: the trade is open
        if (!askForNodeId.id) {
          return createOpenTrade({ask, lnd, logger, request}, cbk);
        }

        return createClosedTrade({ask, lnd, to: askForNodeId.id}, cbk);
      }],

      // The closed trade to give to the buyer
      created: ['create', ({create}, cbk) => {
        // Exit early when the trade was open, as it was served
        if (!create) {
          return cbk(null, {});
        }

        return cbk(null, {trade: create.trade});
      }],
    },
    returnResult({reject, resolve, of: 'created'}, cbk));
  });
};
