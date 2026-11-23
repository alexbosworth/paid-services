const asyncAuto = require('async/auto');
const {componentsOfTransaction} = require('@alexbosworth/blockchain');
const {getPendingChannels} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const getIncomingFundingScript = require('./get_incoming_funding_script');

const half = n => n / 2;
const isChannelScript = n => /^(0020|5120)[0-9a-f]{64}$/.test(n);

/** Confirm incoming group channel

  {
    capacity: <Channel Capacity Tokens Number>
    from: <Look for Incoming Channel From Identity Public Key Hex String>
    id: <Channel Transaction id Hex String>
    lnd: <Authenticated LND API Object>
    [to]: <Look for Outgoing Channel To Identity Public Key Hex String>
    transaction: <Unsigned Channel Funding Transaction Hex String>
  }

  @returns via cbk or Promise
*/
module.exports = ({capacity, from, id, lnd, to, transaction}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!capacity) {
          return cbk([400, 'ExpectedCapacityToConfirmIncomingGroupChannel']);
        }

        if (!from) {
          return cbk([400, 'ExpectedIncomingIdToConfirmIncomingGroupChannel']);
        }

        if (!id) {
          return cbk([400, 'ExpectedTransactionIdToConfirmIncomingChannel']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToConfirmChannel']);
        }

        if (!transaction) {
          return cbk([400, 'ExpectedFundingTransactionToConfirmChannel']);
        }

        return cbk();
      },

      // Get the pending channels
      getPending: ['validate', ({}, cbk) => getPendingChannels({lnd}, cbk)],

      // Find the pending incoming channel
      incoming: ['getPending', ({getPending}, cbk) => {
        // Only a channel from the inbound peer is looked at, as any peer
        // can open a pending channel that names the transaction
        const pending = getPending.pending_channels
          .filter(channel => channel.partner_public_key === from)
          .filter(channel => channel.is_partner_initiated)
          .find(channel => channel.transaction_id === id);

        // Make sure there is a pending channel for the transaction
        if (!pending || !pending.is_opening) {
          return cbk([503, 'FailedToFindIncomingPendingChannelWithTxId']);
        }

        // Make sure the channel is the expected size
        if (pending.capacity !== capacity) {
          return cbk([503, 'FailedToFindIncomingPendingChannelWithCapacity']);
        }

        // Make sure the channel has the starting balance
        if (pending.local_balance !== half(capacity)) {
          return cbk([503, 'FailedToFindIncomingChannelWithLocalBalance']);
        }

        const vout = pending.transaction_vout;

        const {outputs} = componentsOfTransaction({transaction});

        const output = outputs.find((n, index) => index === vout);

        // Make sure the channel is funded by an output of its capacity, as a
        // channel that the transaction does not fund would never open
        if (!output || output.tokens !== capacity) {
          return cbk([503, 'FailedToFindIncomingChannelFundingOutput']);
        }

        // Make sure the output is one that can fund a channel
        if (!isChannelScript(output.script)) {
          return cbk([503, 'ExpectedChannelFundingOutputForIncomingChannel']);
        }

        return cbk(null, {vout, script: output.script});
      }],

      // Get the script that the funding keys of the incoming channel make
      getScript: ['incoming', ({incoming}, cbk) => {
        return getIncomingFundingScript({id, lnd, vout: incoming.vout}, cbk);
      }],

      // Make sure the incoming channel is funded to its own funding keys, as
      // the partner chose the output and LND only checks it when it confirms
      funded: ['getScript', 'incoming', ({getScript, incoming}, cbk) => {
        // A channel type with no known funding script cannot be checked
        if (!getScript.script) {
          return cbk([503, 'UnsupportedTypeOfIncomingGroupChannel']);
        }

        if (getScript.script !== incoming.script) {
          return cbk([503, 'ExpectedIncomingChannelFundedToItsFundingKeys']);
        }

        return cbk();
      }],

      // Double check that there is also a twin outgoing channel
      outgoing: ['getPending', 'incoming', ({getPending, incoming}, cbk) => {
        // Exit early when there is no outgoing channel
        if (!to) {
          return cbk();
        }

        const pending = getPending.pending_channels.find(chan => {
          return !chan.is_partner_initiated && chan.transaction_id === id;
        });

        // Make sure there is a pending channel for the transaction
        if (!pending || !pending.is_opening) {
          return cbk([503, 'FailedToFindOutgoingPendingChannelWithTxId']);
        }

        // Make sure the channel is the expected size
        if (pending.capacity !== capacity) {
          return cbk([503, 'FailedToFindOutgoingPendingChannelWithCapacity']);
        }

        // Make sure the channel has the starting remote balance
        if (pending.remote_balance !== half(capacity)) {
          return cbk([503, 'FailedToFindOutgoingChannelWithRemoteBalance']);
        }

        // Make sure the channel is to the outbound peer
        if (pending.partner_public_key !== to) {
          return cbk([503, 'FailedToFindOutgoingChannelToSpecifiedPeer']);
        }

        // Make sure the incoming channel has a funding output of its own
        if (pending.transaction_vout === incoming.vout) {
          return cbk([503, 'ExpectedIncomingChannelFundedByItsOwnOutput']);
        }

        return cbk();
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
