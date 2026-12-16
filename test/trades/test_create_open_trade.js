const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const makeAsk = require('./fixtures/make_ask');

const bigPeer = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const createPath = require.resolve('./../../trades/create_trade_offer');
const dayMs = 1000 * 60 * 60 * 24;
const daysQuestion = 'How many days should this be for sale?';
const daysUntil = date => !date ? undefined : round(msUntil(date) / dayMs);
const keep = 'Save the service record to manage or resume this trade';
const msUntil = date => new Date(date) - new Date();
const noLimit = '(Leave blank for no limit)';
const noRelay = "None of your peers can pass buyers' requests to you.";
const peer = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';
const privatePeer = '0256b328b30c8bf5839e24058747879408bdb36241dc9c2e7c619faa12b2920967';
const relaysPath = require.resolve('./../../trades/get_relaying_peers');
const {round} = Math;
const servePath = require.resolve('./../../trades/serve_open_trade');
const whichPeer = 'Which peer should buyers reach you through?';

// The public channels of the node, the offers that were created, the
// errors of looking up peers, and the records that were served
const channels = [];
const created = [];
const failures = [];
const relays = [];
const served = [];

mock.method(lnService, 'getChannels', ({}, cbk) => cbk(null, {channels}));


mock.method(lnService, 'getNode', (args, cbk) => {
  // Exit early when the graph cannot be looked in
  if (!!failures.length) {
    return cbk(failures.slice().shift());
  }

  // Exit early when the peer is not in the graph
  if (args.public_key === privatePeer) {
    return cbk([404, 'NodeIsUnknown']);
  }

  // Exit early when the peer has many public channels
  if (args.public_key === bigPeer) {
    return cbk(null, {alias: 'big', channel_count: 5});
  }

  return cbk(null, {alias: 'peer', channel_count: 1});
});

[createPath, relaysPath, servePath].forEach(path => require(path));

// The node can be reached through a peer without public channels, a peer
// with a public channel, and a peer with more of them, or through no peer
require.cache[relaysPath].exports = ({}, cbk) => {
  return cbk(null, {ids: relays.slice()});
};

require.cache[createPath].exports = ({lnd, ...args}, cbk) => {
  created.push(args);

  return cbk(null, {offer: 'lno1offer', record: '00'});
};

require.cache[servePath].exports = (args, cbk) => {
  served.push({
    is_new: args.is_new,
    keep_private: args.keep_private,
    record: args.record,
  });

  return cbk();
};

const method = require('./../../trades/create_open_trade');

// The peers that can relay to the node, and what was shown to the seller
const allRelays = [privatePeer, peer, bigPeer];
const logged = [];

// A request function that gives an exchange rate of 100,000 per coin
const request = ({}, cbk) => {
  return cbk(null, {statusCode: 200}, {rates: {usd: {value: 100000}}});
};

// Create a trade with scripted answers, on a node with or without public
// channels, and get what was asked, created, and served
const create = async args => {
  const {ask, asked, labels, refused} = makeAsk({answers: args.answers});

  channels.splice(0, channels.length, ...[{}].filter(() => !args.is_private));
  created.splice(0);
  failures.splice(0, failures.length, ...(args.failures || []));
  logged.splice(0);
  relays.splice(0, relays.length, ...(args.relays || allRelays));
  served.splice(0);

  const logger = {info: n => logged.push(n)};

  await method({ask, logger, request, lnd: {}});

  const [offer] = created;

  return {
    refused,
    asked: asked.slice(-2),
    choices: labels.filter(n => !!n.length),
    days: daysUntil(offer.expires_at),
    offer: {...offer, expires_at: undefined},
    served: served.slice(),
  };
};

// The record of a new trade is served as new, without a lookup of its
// past sales, and shown with a note to keep it
const serving = [{is_new: true, keep_private: keep, record: '00'}];

const tests = [
  {
    args: {
      answers: ['Codes', 'a', 'b', '', 'set-price-tokens', '0', '25.0', ''],
    },
    description: 'A trade with an absolute price does not expire by default',
    expected: {
      asked: ['Price in sats?', `${daysQuestion} ${noLimit}`],
      choices: [['BTC', 'USD']],
      days: undefined,
      offer: {
        amount: undefined,
        currency: undefined,
        description: 'Codes',
        expires_at: undefined,
        introduction: undefined,
        mtokens: '25000',
        secrets: [{secret: 'a'}, {secret: 'b'}],
      },
      refused: ['Expected a whole number above zero'],
      served: serving,
    },
  },
  {
    args: {
      answers: [
        'Codes',
        'a',
        '',
        'set-price-fiat',
        '0.001',
        'Infinity',
        '1.5',
        'x',
        '1e20',
        '2',
      ],
    },
    description: 'A trade can have a price in dollars, and days to expiry',
    expected: {
      asked: ['Price in USD?', `${daysQuestion} ${noLimit}`],
      choices: [['BTC', 'USD']],
      days: 2,
      offer: {
        amount: 150,
        currency: 'USD',
        description: 'Codes',
        expires_at: undefined,
        introduction: undefined,
        mtokens: undefined,
        secrets: [{secret: 'a'}],
      },
      refused: [
        'Expected a price of at least one cent',
        'Expected a price of at least one cent',
        'Expected a number of days',
        'Expected fewer days',
      ],
      served: serving,
    },
  },
  {
    args: {
      answers: ['Codes', 'a', '', 'set-price-tokens', '1', '', peer],
      is_private: true,
    },
    description: 'A node without public channels starts its offer at a peer',
    expected: {
      asked: [
        `${daysQuestion} ${noLimit}`,
        `Your node has no public channels. ${whichPeer}`,
      ],
      choices: [
        ['BTC', 'USD'],
        [`big ${bigPeer} (recommended)`, `peer ${peer}`],
      ],
      days: undefined,
      offer: {
        amount: undefined,
        currency: undefined,
        description: 'Codes',
        expires_at: undefined,
        introduction: peer,
        mtokens: '1000',
        secrets: [{secret: 'a'}],
      },
      refused: [],
      served: serving,
    },
  },
  {
    args: {
      answers: ['Codes', 'a', '', 'set-price-tokens', '1', ''],
      failures: [[503, 'FailedToRetrieveNodeDetails']],
      is_private: true,
    },
    description: 'A trade is not created when peers cannot be looked up',
    error: [503, 'FailedToRetrieveNodeDetails'],
  },
  {
    args: {answers: [], is_private: true, relays: [privatePeer]},
    description: 'A node that buyers cannot reach is told before it is asked',
    error: [400, 'ExpectedPeerToReachNodeToCreateOpenTrade'],
    logged: [{
      instead: 'Open a channel with a peer that can, or sell to one node',
      unreachable: `Your node has no public channels. ${noRelay}`,
    }],
  },
  {
    args: {},
    description: 'An ask function is expected',
    error: [400, 'ExpectedAskFunctionToCreateOpenTrade'],
  },
];

tests.forEach(({args, description, error, expected, logged: shown}) => {
  test(description, async () => {
    if (!!error) {
      // Arguments are checked without scripted answers
      const run = !args.answers ? method : create;

      await rejects(run(args), error, 'Got error');

      // What the seller is told is checked when it is given
      return deepStrictEqual(logged, shown || logged, 'Got expected logs');
    }

    deepStrictEqual(await create(args), expected, 'Got expected trade');
  });
});
