const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {getHeight} = require('ln-service');
const {getIdentity} = require('ln-service');
const {paymentPathFromChannels} = require('bolt04');
const {returnResult} = require('asyncjs-util');

const {defaultPaymentPathHops} = require('./constants');

/** Make a blinded payment path to self that pays an LND invoice

  The path starts at self, as its introduction node, and is padded out with
  dummy hops to self, so that the path does not show how far self is from
  the payer. Its path id is the payment address of the invoice, which is how
  LND finds the invoice that a blinded payment pays.

  {
    cltv_delta: <Final CLTV Delta Of Invoice Number>
    id: <Invoice Payment Address Hex String>
    lnd: <Authenticated LND API Object>
    mtokens: <Invoice Amount Millitokens String>
  }

  @returns via cbk or Promise
  {
    paths: [{
      base_fee_mtokens: <Accumulated Base Fee Millitokens String>
      cltv_delta: <Accumulated CLTV Expiry Delta Number>
      fee_rate: <Accumulated Fee Rate Millitokens Per Million Number>
      hops: [{
        encrypted_data: <Encrypted Recipient Data Hex String>
        relay_key: <Blinded Relaying Node Public Key Hex String>
      }]
      introduction_node: <Introduction Node Public Key Hex String>
      key: <First Hop Path Key Public Key Hex String>
      max_htlc_mtokens: <Maximum HTLC Millitokens String>
      min_htlc_mtokens: <Minimum HTLC Millitokens String>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (args.cltv_delta === undefined) {
          return cbk([400, 'ExpectedCltvDeltaToMakePaymentPathsToSelf']);
        }

        if (!args.id) {
          return cbk([400, 'ExpectedPaymentAddressToMakePaymentPathsToSelf']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToMakePaymentPathsToSelf']);
        }

        if (!args.mtokens) {
          return cbk([400, 'ExpectedMillitokensToMakePaymentPathsToSelf']);
        }

        return cbk();
      },

      // Get the current block height, which the path expires after
      getHeight: ['validate', ({}, cbk) => getHeight({lnd: args.lnd}, cbk)],

      // Get the identity key of self, where the path starts and ends
      getIdentity: ['validate', ({}, cbk) => getIdentity({lnd: args.lnd}, cbk)],

      // Make the path from self to self, padded out with dummy hops
      paths: [
        'getHeight',
        'getIdentity',
        asyncify(({getHeight, getIdentity}) =>
      {
        try {
          const {id, ...path} = paymentPathFromChannels({
            channels: [],
            cltv_delta: args.cltv_delta,
            current_block_height: getHeight.current_block_height,
            destination: getIdentity.public_key,
            hop_count: defaultPaymentPathHops,
            id: args.id,
            max_mtokens: args.mtokens,
          });

          return {paths: [path]};
        } catch (err) {
          throw [503, 'FailedToMakePaymentPathToSelf', {err}];
        }
      })],
    },
    returnResult({reject, resolve, of: 'paths'}, cbk));
  });
};
