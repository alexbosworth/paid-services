const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncMap = require('async/map');
const {getChannel} = require('ln-service');
const {getChannels} = require('ln-service');
const {getHeight} = require('ln-service');
const {getIdentity} = require('ln-service');
const {paymentPathFromChannels} = require('bolt04');
const {returnResult} = require('asyncjs-util');

const {defaultPaymentPathHops} = require('./constants');

const byInbound = (a, b) => inbound(b) - inbound(a);
const {ceil} = Math;
const inbound = n => n.remote_balance - (n.remote_reserve || Number());
const isForwarding = policy => !!policy && policy.is_disabled !== true;
const tokensFor = mtokens => ceil(Number(mtokens) / 1e3);

/** Make a blinded payment path to self that starts at a peer, to pay an LND
  invoice over a channel with the peer

  A node without public channels is not found by payers, so its invoices are
  paid through a peer that is. The path goes over the channel with the peer
  that can receive the most, of the channels that can pass the payment, as
  a channel can have a limit, a reserve, or forwarding that is off. Its
  path id is the payment address of the invoice, which is how LND finds the
  invoice that a blinded payment pays.

  {
    cltv_delta: <Final CLTV Delta Of Invoice Number>
    id: <Invoice Payment Address Hex String>
    lnd: <Authenticated LND API Object>
    mtokens: <Invoice Amount Millitokens String>
    peer: <Peer That the Path Starts At Public Key Hex String>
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
          return cbk([400, 'ExpectedCltvDeltaForPaymentPathsFromPeer']);
        }

        if (!args.id) {
          return cbk([400, 'ExpectedPaymentAddressForPaymentPathsFromPeer']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedLndForPaymentPathsFromPeer']);
        }

        if (!args.mtokens) {
          return cbk([400, 'ExpectedMillitokensForPaymentPathsFromPeer']);
        }

        if (!args.peer) {
          return cbk([400, 'ExpectedPeerForPaymentPathsFromPeer']);
        }

        return cbk();
      },

      // Get the channels with the peer that a payment can arrive over
      getChannels: ['validate', ({}, cbk) => {
        return getChannels({
          is_active: true,
          lnd: args.lnd,
          partner_public_key: args.peer,
        },
        cbk);
      }],

      // Get the current block height, which the path expires after
      getHeight: ['validate', ({}, cbk) => getHeight({lnd: args.lnd}, cbk)],

      // Get the identity key of self, where the path ends
      getIdentity: ['validate', ({}, cbk) => {
        return getIdentity({lnd: args.lnd}, cbk);
      }],

      // The channels with the peer that can receive the payment, starting
      // with the one that can receive the most
      channels: ['getChannels', ({getChannels}, cbk) => {
        const tokens = tokensFor(args.mtokens);

        // The peer keeps a reserve in a channel that it cannot send
        const ids = getChannels.channels
          .filter(n => inbound(n) >= tokens)
          .sort(byInbound)
          .map(n => n.id);

        // A payment cannot arrive when the peer has too little to send on
        if (!ids.length) {
          return cbk([503, 'ExpectedChannelWithPeerToReceiveTradePayment']);
        }

        return cbk(null, ids);
      }],

      // Get the policies of the channels, as the peer charges to forward.
      // A channel that cannot be looked up is passed over
      getPolicies: ['channels', ({channels}, cbk) => {
        return asyncMap(channels, (id, cbk) => {
          return getChannel({id, lnd: args.lnd}, (err, res) => {
            return cbk(null, {err, id, policies: !res ? [] : res.policies});
          });
        },
        cbk);
      }],

      // Make the path from the peer to self, padded out with dummy hops,
      // over the first of the channels that a path can be made over: a
      // channel can have a limit on a payment that is under the amount
      paths: [
        'getHeight',
        'getIdentity',
        'getPolicies',
        asyncify(({getHeight, getIdentity, getPolicies}) =>
      {
        const made = getPolicies.map(channel => {
          // Exit early when the channel could not be looked up
          if (!!channel.err) {
            return {err: channel.err};
          }

          const [policy] = channel.policies.filter(n => {
            return n.public_key === args.peer;
          });

          // Exit early when the peer does not forward over the channel
          if (!isForwarding(policy)) {
            return {err: new Error('ExpectedChannelThatPeerForwardsOver')};
          }

          try {
            const {id, ...path} = paymentPathFromChannels({
              channels: [{id: channel.id, policies: channel.policies}],
              cltv_delta: args.cltv_delta,
              current_block_height: getHeight.current_block_height,
              destination: getIdentity.public_key,
              hop_count: defaultPaymentPathHops,
              id: args.id,
              max_mtokens: args.mtokens,
            });

            return {path};
          } catch (err) {
            return {err};
          }
        });

        const [found] = made.filter(n => !!n.path);

        if (!found) {
          const [{err}] = made;

          throw [503, 'FailedToMakePaymentPathFromPeer', {err}];
        }

        return {paths: [found.path]};
      })],
    },
    returnResult({reject, resolve, of: 'paths'}, cbk));
  });
};
