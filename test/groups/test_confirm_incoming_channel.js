const {rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {getPublicKey} = require('ln-service');
const {idForTransaction} = require('@alexbosworth/blockchain');
const {makeLnd} = require('mock-lnd');
const {transactionFromComponents} = require('@alexbosworth/blockchain');

const fundingScript = require('./../../groups/funding/channel_funding_script');
const makeChannelBackup = require('./fixtures/make_channel_backup');
const {member} = require('./fixtures/group_members');
const method = require('./../../groups/funding/confirm_incoming_channel');
const {other} = require('./fixtures/group_members');
const taprootScript = require('./../../groups/funding/taproot_funding_script');

const capacity = 100000;
const half = n => n / 2;
const p2wpkh = byte => `0014${byte.repeat(20)}`;
const p2wsh = byte => `0020${byte.repeat(32)}`;
const remote = '030e9f7b623d2ccc7c9bd44d66d5ce21ce504c0acf6385a132cec6d3c39fa711c1';
const scripts = {0: fundingScript, 5: taprootScript};
const stranger = '023da092f6980e58d2c037173180e9a465476026ee50f96695963e8efe436f54eb';

// Make the group funding: two channel outputs, change, and a regular output
// of the size of a channel
const makeFunding = ({script}) => {
  const {transaction} = transactionFromComponents({
    inputs: [{id: '01'.repeat(32), script: '', sequence: 0, vout: 0}],
    locktime: 0,
    outputs: [
      {script, tokens: capacity},
      {script: p2wsh('bb'), tokens: capacity},
      {script: p2wpkh('cc'), tokens: 500},
      {script: p2wpkh('dd'), tokens: capacity},
    ],
    version: 2,
  });

  return {transaction, id: idForTransaction({transaction}).id};
};

// A pending channel that is opening with the group funding, as LND gives it
const opening = ({from, id, to, vout}) => ({
  channel: {
    capacity: String(capacity),
    channel_point: `${id}:${vout}`,
    commitment_type: 'ANCHORS',
    initiator: !!from ? 'INITIATOR_REMOTE' : 'INITIATOR_LOCAL',
    local_balance: String(half(capacity)),
    local_chan_reserve_sat: '1000',
    remote_balance: String(half(capacity)),
    remote_chan_reserve_sat: '1000',
    remote_node_pub: from || to,
  },
  commit_fee: '1',
  commit_weight: '1',
  confirmation_height: 0,
  fee_per_kw: '1',
});

// Confirm the incoming channel of a node that has pending channels: one from
// its inbound partner, and one to its outbound partner unless it has none
const confirm = async ({incoming, keys, outgoing, stray, version}) => {
  const lnd = makeLnd({});

  const backupKey = await getPublicKey({lnd, family: 7, index: 0});
  const local = await getPublicKey({lnd, family: 0, index: 3});

  const makeScript = scripts[version || 0] || taprootScript;

  // The first output is the channel of the funding keys, unless others fund
  const {script} = makeScript({keys: keys || [local.public_key, remote]});

  const {id, transaction} = makeFunding({script});

  const channels = [opening({id, from: member, vout: incoming})];

  // Another peer can open a pending channel that names the transaction
  if (!!stray) {
    channels.unshift(opening({id, from: other, vout: incoming}));
  }

  // A member of a pair has no outgoing channel
  if (outgoing !== undefined) {
    channels.push(opening({id, to: other, vout: outgoing}));
  }

  const {backup} = makeChannelBackup({
    id,
    version,
    index: 3,
    key: backupKey.public_key,
    remote_key: remote,
    vout: incoming,
  });

  lnd.default.exportChannelBackup = ({}, cbk) => {
    return cbk(null, {chan_backup: Buffer.from(backup, 'hex')});
  };

  lnd.default.pendingChannels = ({}, cbk) => cbk(null, {
    pending_force_closing_channels: [],
    pending_open_channels: channels,
    waiting_close_channels: [],
  });

  return method({
    capacity,
    id,
    lnd,
    transaction,
    from: member,
    to: outgoing === undefined ? undefined : other,
  });
};

const tests = [
  {
    args: {incoming: 0, outgoing: 1},
    description: 'An incoming channel funded by a channel output is confirmed',
  },
  {
    args: {incoming: 0},
    description: 'An incoming channel is confirmed without an outgoing one',
  },
  {
    args: {incoming: 0, outgoing: 1, stray: true},
    description: 'A pending channel of another peer is passed over',
  },
  {
    args: {incoming: 0, outgoing: 1, version: 5},
    description: 'An incoming taproot channel is confirmed',
  },
  {
    args: {incoming: 0, keys: [remote, stranger], outgoing: 1, version: 5},
    description: 'An incoming taproot channel is funded to its funding keys',
    error: [503, 'ExpectedIncomingChannelFundedToItsFundingKeys'],
  },
  {
    args: {incoming: 0, outgoing: 1, version: 6},
    description: 'A taproot channel with scripts in its key is not confirmed',
    error: [503, 'UnsupportedTypeOfIncomingGroupChannel'],
  },
  {
    args: {incoming: 0, keys: [remote, stranger], outgoing: 1},
    description: 'An incoming channel is funded to its own funding keys',
    error: [503, 'ExpectedIncomingChannelFundedToItsFundingKeys'],
  },
  {
    args: {incoming: 2, outgoing: 1},
    description: 'An incoming channel is funded by an output of its capacity',
    error: [503, 'FailedToFindIncomingChannelFundingOutput'],
  },
  {
    args: {incoming: 9, outgoing: 1},
    description: 'An incoming channel is funded by an output that exists',
    error: [503, 'FailedToFindIncomingChannelFundingOutput'],
  },
  {
    args: {incoming: 3, outgoing: 1},
    description: 'An incoming channel is funded by a channel output',
    error: [503, 'ExpectedChannelFundingOutputForIncomingChannel'],
  },
  {
    args: {incoming: 1, outgoing: 1},
    description: 'An incoming channel has a funding output of its own',
    error: [503, 'ExpectedIncomingChannelFundedByItsOwnOutput'],
  },
];

tests.forEach(({args, description, error}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(confirm(args), error, 'Got error');
    }

    return await confirm(args);
  });
});
