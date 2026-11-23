const {equal} = require('node:assert').strict;
const test = require('node:test');

const asyncRetry = require('async/retry');
const {componentsOfTransaction} = require('@alexbosworth/blockchain');
const {getChainTransactions} = require('ln-service');
const {getPendingChannels} = require('ln-service');
const {openChannel} = require('ln-service');
const {spawnLightningCluster} = require('ln-docker-daemons');

const {getIncomingFundingScript} = require('./../../groups/funding');

const capacity = 1e5;
const count = 101;
const interval = 10;
const size = 2;
const taprootChannels = ['--protocol.simple-taproot-chans'];
const times = 2000;

const tests = [
  {
    description: 'Get the funding script of an incoming channel',
    open: {},
  },
  {
    configuration: taprootChannels,
    description: 'Get the funding script of an incoming taproot channel',
    open: {is_private: true, is_simplified_taproot: true},
  },
];

// The funding script of an incoming pending channel is read from its backup
tests.forEach(({configuration, description, open}) => {
  test(description, async () => {
    const {kill, nodes} = await spawnLightningCluster({
      size,
      lnd_configuration: configuration,
    });

    const [control, target] = nodes;

    const {generate, lnd} = control;

    try {
      // Make some funds for control
      await generate({count});

      // Open a channel to target, which is left unconfirmed
      const opened = await asyncRetry({interval, times}, async () => {
        return await openChannel({
          lnd,
          ...open,
          local_tokens: capacity,
          partner_public_key: target.id,
          partner_socket: target.socket,
        });
      });

      // Wait for target to see the incoming pending channel
      const pending = await asyncRetry({interval, times}, async () => {
        const channels = (await getPendingChannels({lnd: target.lnd}))
          .pending_channels;

        const channel = channels.find(n => {
          return n.transaction_id === opened.transaction_id;
        });

        if (!channel) {
          throw new Error('ExpectedIncomingPendingChannel');
        }

        return channel;
      });

      // Target derives the funding script without seeing the transaction
      const {script} = await getIncomingFundingScript({
        id: pending.transaction_id,
        lnd: target.lnd,
        vout: pending.transaction_vout,
      });

      const {transactions} = await getChainTransactions({lnd});

      const funding = transactions.find(n => n.id === opened.transaction_id);

      const {outputs} = componentsOfTransaction({
        transaction: funding.transaction,
      });

      const output = outputs.find((n, i) => i === pending.transaction_vout);

      equal(script, output.script, 'Got the script of the funding output');
    } finally {
      await kill({});
    }
  });
});
