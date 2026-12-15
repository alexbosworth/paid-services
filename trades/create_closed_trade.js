const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const finalizeTrade = require('./finalize_trade');

const daysAsMs = days => Number(days) * 1000 * 60 * 60 * 24;
const defaultExpirationDays = 1;
const describe = 'Description of what you are selling, for the buyer to see?';
const futureDate = ms => new Date(Date.now() + ms).toISOString();
const isDate = ms => !isNaN(new Date(Date.now() + ms));
const isNumber = n => !isNaN(n);
const {isSafeInteger} = Number;
const maxDescriptionLength = 100;
const maxSecretLength = 100;

/** Create a closed trade that sells a secret to a specific node

  {
    ask: <Ask Function>
    lnd: <Authenticated LND API Object>
    to: <Buyer Node Public Key Hex String>
  }

  @returns via cbk or Promise
  {
    trade: <Hex Encoded Trade String>
  }
*/
module.exports = ({ask, lnd, to}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToCreateClosedTrade']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToCreateClosedTrade']);
        }

        if (!to) {
          return cbk([400, 'ExpectedBuyerPublicKeyToCreateClosedTrade']);
        }

        return cbk();
      },

      // Ask for how to describe the payload
      askForDescription: ['validate', ({}, cbk) => {
        return ask({
          message: describe,
          name: 'description',
          type: 'input',
          validate: input => {
            if (!input) {
              return false;
            }

            if (input.length > maxDescriptionLength) {
              return 'Expected shorter description';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Ask for the actual payload of the trade
      askForSecret: ['askForDescription', ({}, cbk) => {
        return ask({
          message: 'Secret to sell?',
          name: 'secret',
          type: 'input',
          validate: input => {
            if (!input) {
              return false;
            }

            if (input.length > maxSecretLength) {
              return 'Expected shorter secret value';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Ask for the price of the secret
      askForTokensPrice: ['askForSecret', ({}, cbk) => {
        return ask({
          default: '1',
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

            // Disallow fractional values and giving the secret away
            if (!isSafeInteger(Number(input)) || Number(input) < 1) {
              return 'Expected a whole number above zero';
            }

            return true;
          },
        },
        res => cbk(null, res));
      }],

      // Ask for the expiration of the trade
      askForExpiration: ['askForTokensPrice', ({}, cbk) => {
        return ask({
          default: defaultExpirationDays,
          message: 'How many days should this be for sale?',
          name: 'days',
          validate: input => {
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

      // Finalize the trade with an encrypted secret and an invoice
      finalize: [
        'askForDescription',
        'askForExpiration',
        'askForSecret',
        'askForTokensPrice',
        ({
          askForDescription,
          askForExpiration,
          askForSecret,
          askForTokensPrice,
        },
        cbk) =>
      {
        return finalizeTrade({
          lnd,
          to,
          description: askForDescription.description,
          expires_at: futureDate(daysAsMs(askForExpiration.days)),
          secret: askForSecret.secret,
          tokens: Number(askForTokensPrice.tokens),
        },
        cbk);
      }],
    },
    returnResult({reject, resolve, of: 'finalize'}, cbk));
  });
};
