const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const node = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const peer = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';

// The channels with the peer, and the channels that policies were read of
const channels = [];
const read = [];

// The policy of a node to forward over a channel, with the most that it
// forwards in a payment, and if it has stopped forwarding
const policy = (key, max, isDisabled, baseFee) => ({
  base_fee_mtokens: baseFee || '1000',
  cltv_delta: 80,
  fee_rate: 100,
  is_disabled: isDisabled,
  max_htlc_mtokens: max || '990000000',
  min_htlc_mtokens: '1000',
  public_key: key,
});

mock.method(lnService, 'getChannel', ({id}, cbk) => {
  const [channel] = channels.filter(n => n.id === id);

  read.push(id);

  // Exit early when the channel cannot be looked up
  if (!!channel.is_unknown) {
    return cbk([404, 'FullChannelDetailsNotFound']);
  }

  const max = channel.max_htlc_mtokens;

  const policies = [
    policy(peer, max, channel.is_disabled, channel.base_fee_mtokens),
    policy(node, max),
  ];

  return cbk(null, {id, policies});
});

mock.method(lnService, 'getChannels', (args, cbk) => {
  // Only active channels with the peer can be paid over
  if (!args.is_active || args.partner_public_key !== peer) {
    return cbk(null, {channels: []});
  }

  return cbk(null, {channels});
});

mock.method(lnService, 'getHeight', ({}, cbk) => {
  return cbk(null, {current_block_height: 800000});
});

mock.method(lnService, 'getIdentity', ({}, cbk) => {
  return cbk(null, {public_key: node});
});

const method = require('./../../trades/payment_paths_from_peer');

// Make paths on a node with channels, and summarize the path that is made
const make = async args => {
  channels.splice(0, channels.length, ...(args.channels || []));
  read.splice(0);

  const {paths} = await method({
    cltv_delta: 80,
    id: '01'.repeat(32),
    lnd: {},
    mtokens: args.mtokens,
    peer: args.peer || peer,
  });

  const [path] = paths;

  return {
    read,
    base_fee_mtokens: path.base_fee_mtokens,
    cltv_delta: path.cltv_delta,
    fee_rate: path.fee_rate,
    hops: path.hops.length,
    introduction_node: path.introduction_node,
    paths: paths.length,
  };
};

const tests = [
  {
    args: {
      channels: [
        {id: '100x1x0', remote_balance: 5000},
        {id: '200x1x0', remote_balance: 500000},
        {id: '300x1x0', remote_balance: 5},
      ],
      mtokens: '1000000',
    },
    description: 'A path starts at the peer, over its channel with the most',
    expected: {
      base_fee_mtokens: '1000',
      cltv_delta: 160,
      fee_rate: 100,
      hops: 3,
      introduction_node: peer,
      paths: 1,
      read: ['200x1x0', '100x1x0'],
    },
  },
  {
    args: {
      channels: [
        {id: '100x1x0', remote_balance: 5000},
        {id: '200x1x0', max_htlc_mtokens: '999', remote_balance: 500000},
        {id: '300x1x0', is_unknown: true, remote_balance: 50000},
      ],
      mtokens: '1000000',
    },
    description: 'A channel that cannot pass the payment is passed over',
    expected: {
      base_fee_mtokens: '1000',
      cltv_delta: 160,
      fee_rate: 100,
      hops: 3,
      introduction_node: peer,
      paths: 1,
      read: ['200x1x0', '300x1x0', '100x1x0'],
    },
  },
  {
    args: {
      channels: [
        {base_fee_mtokens: '2000', id: '100x1x0', remote_balance: 5000},
        {id: '200x1x0', is_disabled: true, remote_balance: 500000},
        {id: '300x1x0', remote_balance: 400000, remote_reserve: 399500},
      ],
      mtokens: '1000000',
    },
    description: 'A channel in reserve, or not forwarded over, is passed over',
    expected: {
      base_fee_mtokens: '2000',
      cltv_delta: 160,
      fee_rate: 100,
      hops: 3,
      introduction_node: peer,
      paths: 1,
      read: ['200x1x0', '100x1x0'],
    },
  },
  {
    args: {
      channels: [
        {id: '200x1x0', max_htlc_mtokens: '999', remote_balance: 500000},
      ],
      mtokens: '1000000',
    },
    description: 'No path is made when no channel can pass the payment',
    error: [503, 'FailedToMakePaymentPathFromPeer'],
  },
  {
    args: {channels: [{id: '300x1x0', remote_balance: 5}], mtokens: '1000000'},
    description: 'A peer with too little to send on cannot be paid through',
    error: [503, 'ExpectedChannelWithPeerToReceiveTradePayment'],
  },
  {
    args: {mtokens: '1000000', peer: node},
    description: 'A node that is not a peer with a channel has no path',
    error: [503, 'ExpectedChannelWithPeerToReceiveTradePayment'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(make(args), error, 'Got error');
    }

    deepStrictEqual(await make(args), expected, 'Got expected path');
  });
});
