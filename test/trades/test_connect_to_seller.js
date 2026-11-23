const {rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {makeLnd} = require('mock-lnd');

const method = require('./../../trades/connect_to_seller');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const id = `02${'ab'.repeat(32)}`;
const settleMs = 100;

const tests = [
  {
    args: {nodes: [{node: {id, sockets: []}}]},
    description: 'A seller that cannot be connected to is an error',
    error: [503, 'FailedToConnectToNode'],
  },
  {
    args: {nodes: [{}]},
    description: 'A seller that is not known is an error',
    error: [404, 'FailedToFindSellerNodeDetails'],
  },
];

tests.forEach(({args, description, error}) => {
  test(description, async () => {
    await rejects(
      method({lnd: makeLnd({}), logger: {info: () => {}}, nodes: args.nodes}),
      error,
      'Got expected error'
    );

    // Nothing is thrown after the error is returned
    await delay(settleMs);
  });
});
