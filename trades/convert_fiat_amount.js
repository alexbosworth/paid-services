const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const convertFiat = require('./convert_fiat');
const fiatPrice = require('./fiat_price');

const tokensAsMtokens = tokens => (BigInt(tokens) * BigInt(1e3)).toString();

/** Convert an amount of a currency in minor units to millitokens

  {
    amount: <Amount in Currency Minor Units Number>
    currency: <ISO 4217 Currency Code String>
    request: <Request Function>
  }

  @returns via cbk or Promise
  {
    mtokens: <Millitokens String>
  }
*/
module.exports = ({amount, currency, request}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!amount) {
          return cbk([400, 'ExpectedAmountToConvertFiatAmount']);
        }

        if (!currency) {
          return cbk([400, 'ExpectedCurrencyToConvertFiatAmount']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToConvertFiatAmount']);
        }

        return cbk();
      },

      // The amount as a price expression, like 0.05*USD
      price: ['validate', ({}, cbk) => {
        try {
          return cbk(null, fiatPrice({amount, currency}).price);
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Get the cost of the price at the current rate
      getCost: ['price', ({price}, cbk) => convertFiat({price, request}, cbk)],

      // The cost in millitokens
      converted: ['getCost', ({getCost}, cbk) => {
        // A price too low to be a token cannot be charged
        if (!getCost.cost) {
          return cbk([400, 'ExpectedHigherAmountToConvertFiatAmount']);
        }

        return cbk(null, {mtokens: tokensAsMtokens(getCost.cost)});
      }],
    },
    returnResult({reject, resolve, of: 'converted'}, cbk));
  });
};
