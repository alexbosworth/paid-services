const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');
const {makeLnd} = require('mock-lnd');

const method = require('./../../services/response_for_connect');

const asHex = utf8 => Buffer.from(utf8, 'utf8').toString('hex');
const encode = records => encodeTlvStream({records}).encoded;
const {keys} = Object;
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const retryWaitMs = 1000 * 30;
const socketArg = socket => encode([{type: '1', value: asHex(socket)}]);

// Make arguments for the method, replacing defaults with overrides
const makeArgs = overrides => {
  const args = {
    env: {PAID_SERVICES_CONNECT: '1'},
    lnd: makeLnd({}),
    to: Buffer.alloc(33, 2).toString('hex'),
  };

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// Make an LND that knows the node with addresses, and notes what it dials
const makeGraphLnd = ({addresses, dialed}) => {
  const lnd = makeLnd({});

  lnd.default.connectPeer = (args, cbk) => {
    dialed.push(args.addr.host);

    return cbk({details: 'failure'});
  };

  lnd.default.getNodeInfo = ({}, cbk) => cbk(null, {
    channels: [],
    node: {
      addresses: addresses.map(addr => ({addr, network: 'tcp'})),
      alias: 'alias',
      color: '#000000',
      features: {},
      last_update: 1,
      pub_key: Buffer.alloc(33, 2).toString('hex'),
    },
    num_channels: 0,
    total_capacity: '0',
  });

  return lnd;
};

// Wait for a request to end, skipping the waits between the dials of a
// socket, as a dial that fails is tried again after longer and longer waits
const untilDone = async requesting => {
  const request = {};

  const ended = () => request.is_ended = true;

  requesting.then(ended, ended);

  mock.timers.enable({apis: ['setTimeout']});

  try {
    while (!request.is_ended) {
      mock.timers.tick(retryWaitMs);

      await nextTurn();
    }
  } finally {
    mock.timers.reset();
  }

  return await requesting;
};

const dials = [];

const tests = [
  {
    args: makeArgs({
      lnd: makeGraphLnd({
        dialed: dials,
        addresses: ['127.0.0.1:9735', '10.0.0.5:9735', '1.2.3.4:9735'],
      }),
    }),
    description: 'Only public addresses of a node are dialed, a few times',
    dialed: ['1.2.3.4:9735', '1.2.3.4:9735', '1.2.3.4:9735'],
    error: [503, 'FailedToConnect'],
  },
  {
    args: makeArgs({env: {}}),
    description: 'The connect service is not enabled',
    error: [404, 'ConnectServiceNotEnabled'],
  },
  {
    args: makeArgs({arguments: socketArg('127.0.0.1:8080')}),
    description: 'A local socket is not connected to',
    error: [400, 'ExpectedPublicSocketToConnectTo'],
  },
  {
    args: makeArgs({arguments: socketArg('internal.example.com:9735')}),
    description: 'A host name is not connected to',
    error: [400, 'ExpectedPublicSocketToConnectTo'],
  },
];

tests.forEach(({args, description, dialed, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(untilDone(method(args)), error, 'Got expected error');

      // A socket that cannot be dialed is dialed a few times
      return deepStrictEqual(!dialed ? [] : dials, dialed || [], 'Got dials');
    }

    const res = await method(args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
