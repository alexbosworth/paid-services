const asyncAuto = require('async/auto');
const asyncUntil = require('async/until');
const {returnResult} = require('asyncjs-util');

const {maxTradeSecretBytes} = require('./constants');

const another = 'Another secret to sell? (Leave blank to finish)';
const byteLength = text => Buffer.byteLength(text, 'utf8');
const first = 'Secret to sell?';

/** Ask for the secrets to sell, one at a time, until a blank answer

  {
    ask: <Ask Function>
    [taken]: [<Secret Already For Sale String>]
  }

  @returns via cbk or Promise
  {
    secrets: [<Secret String>]
  }
*/
module.exports = ({ask, taken}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToAskForSecrets']);
        }

        return cbk();
      },

      // Ask for a secret until there is no other secret to add
      askForSecrets: ['validate', ({}, cbk) => {
        const entry = {secrets: []};

        return asyncUntil(
          cbk => cbk(null, !!entry.is_done),
          cbk => {
            return ask({
              message: !entry.secrets.length ? first : another,
              name: 'secret',
              type: 'input',
              validate: input => {
                // At least one secret is needed
                if (!input && !entry.secrets.length) {
                  return 'Expected a secret to sell';
                }

                if (byteLength(input) > maxTradeSecretBytes) {
                  return 'Expected shorter secret value';
                }

                // A secret is sold once, so it is given once
                if (entry.secrets.concat(taken || []).includes(input)) {
                  return 'Expected a secret that is not already for sale';
                }

                return true;
              },
            },
            res => {
              // Exit early when there is nothing more to add
              if (!res.secret) {
                entry.is_done = true;

                return cbk();
              }

              entry.secrets.push(res.secret);

              return cbk();
            });
          },
          err => {
            if (!!err) {
              return cbk(err);
            }

            return cbk(null, {secrets: entry.secrets});
          }
        );
      }],
    },
    returnResult({reject, resolve, of: 'askForSecrets'}, cbk));
  });
};
