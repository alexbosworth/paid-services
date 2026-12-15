const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const blinding = {bit: 25};
const relaying = {bit: 39};

// The active channels of the node, and its connected peers
const channels = [];
const peers = [];

mock.method(lnService, 'getChannels', (args, cbk) => {
  // Only channels that are active can be paid over
  if (!args.is_active) {
    return cbk([400, 'ExpectedActiveChannels']);
  }

  return cbk(null, {channels});
});

mock.method(lnService, 'getPeers', ({}, cbk) => cbk(null, {peers}));

const method = require('./../../trades/get_relaying_peers');

// Get the relaying peers of a node with peers, some of which have channels
const get = async args => {
  const partners = args.channels.map(id => ({partner_public_key: id}));

  channels.splice(0, channels.length, ...partners);
  peers.splice(0, peers.length, ...args.peers);

  return await method({lnd: {}});
};

const tests = [
  {
    args: {
      channels: ['a', 'b', 'c', 'e'],
      peers: [
        {features: [relaying, blinding], public_key: 'a'},
        {features: [relaying], public_key: 'b'},
        {features: [blinding], public_key: 'c'},
        {features: [{bit: 38}, {bit: 24}], public_key: 'd'},
        {features: [{bit: 38}, {bit: 24}], public_key: 'e'},
        {public_key: 'f'},
      ],
    },
    description: 'A peer relays requests and payments over a channel',
    expected: {ids: ['a', 'e']},
  },
  {
    args: {channels: [], peers: []},
    description: 'A node without peers is not reached through any',
    expected: {ids: []},
  },
  {
    args: {},
    description: 'LND is expected',
    error: [400, 'ExpectedAuthenticatedLndToGetRelayingPeers'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await get(args), expected, 'Got expected peers');
  });
});
