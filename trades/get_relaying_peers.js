const asyncAuto = require('async/auto');
const {getChannels} = require('ln-service');
const {getPeers} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const blindingBits = [24, 25];
const hasBit = (features, bits) => !!features.find(n => bits.includes(n.bit));
const relayBits = [38, 39];

/** Get the peers that a node without public channels can be reached through

  Buyers reach such a node through a peer: the peer passes on their invoice
  requests, which are onion messages, and forwards their payments over a
  blinded path. So the peer is connected, relays onion messages, feature
  bit 38 or 39, supports route blinding, feature bit 24 or 25, and has an
  active channel with the node.

  {
    lnd: <Authenticated LND API Object>
  }

  @returns via cbk or Promise
  {
    ids: [<Peer Public Key Hex String>]
  }
*/
module.exports = ({lnd}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToGetRelayingPeers']);
        }

        return cbk();
      },

      // Get the channels that a payment can arrive over
      getChannels: ['validate', ({}, cbk) => {
        return getChannels({lnd, is_active: true}, cbk);
      }],

      // Get the connected peers, and the features that they support
      getPeers: ['validate', ({}, cbk) => getPeers({lnd}, cbk)],

      // The peers that can pass on both requests and payments
      peers: ['getChannels', 'getPeers', ({getChannels, getPeers}, cbk) => {
        const partners = getChannels.channels.map(n => n.partner_public_key);

        const ids = getPeers.peers
          .filter(n => hasBit(n.features || [], relayBits))
          .filter(n => hasBit(n.features || [], blindingBits))
          .map(n => n.public_key)
          .filter(id => partners.includes(id));

        return cbk(null, {ids});
      }],
    },
    returnResult({reject, resolve, of: 'peers'}, cbk));
  });
};
