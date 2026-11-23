const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const encodePeerResponse = require('./../../p2p/encode_peer_response');
const makeLnd = require('./../groups/fixtures/make_lnd');
const {member} = require('./../groups/fixtures/group_members');
const method = require('./../../p2p/make_peer_request');
const {other} = require('./../groups/fixtures/group_members');

const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const records = [{type: '1', value: 'aa'}];
const type = '8050001';
const unreadable = '626f73ffff';

// Make a request to a peer, give messages from peers before the response
// of the peer arrives, and get the response
const request = async ({before}) => {
  const {lnd, replies, subscription} = makeLnd();

  const requesting = method({lnd, type, timeout: 1000, to: member});

  // Wait for the request to be sent
  while (!replies.length) {
    await nextTurn();
  }

  const [{request}] = replies;

  const {message} = encodePeerResponse({records, id: request.id});

  const response = {message, from: member};

  before.concat([response]).forEach(({from, message}) => {
    return subscription.emit('data', {
      data: hexAsBuffer(message),
      peer: hexAsBuffer(from),
      type: 32768,
    });
  });

  return await requesting;
};

const tests = [
  {
    args: {before: []},
    description: 'The response of the peer is returned',
    expected: {records},
  },
  {
    args: {before: [{from: member, message: unreadable}]},
    description: 'A message of the peer that cannot be read is passed over',
    expected: {records},
  },
  {
    args: {before: [{from: other, message: unreadable}]},
    description: 'A message of another peer is passed over',
    expected: {records},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, async () => {
    deepStrictEqual(await request(args), expected, 'Got expected result');
  });
});
