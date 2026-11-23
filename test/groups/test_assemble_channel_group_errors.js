const {deepStrictEqual} = require('node:assert/strict');
const EventEmitter = require('node:events');
const {mock} = require('node:test');
const {test} = require('node:test');

const assemble = require('./../../groups/assemble');
const p2p = require('./../../groups/p2p');

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const state = {};

// Make a coordinator that only has events and partners
const makeCoordinator = () => {
  state.events = new EventEmitter();

  return {
    connected: () => {},
    events: state.events,
    id: '00',
    partners: () => ({inbound: 'a', outbound: 'b'}),
  };
};

mock.method(assemble, 'coordinateGroup', makeCoordinator);

// Peering fails when the test says so
mock.method(p2p, 'peerWithPartners', () => {
  return new Promise((resolve, reject) => state.failPeering = reject);
});

const method = require('./../../groups/assemble_channel_group');

// Fail a group twice: its coordinator fails while a step of its own is
// still going on, and then that step fails too
const failTwice = async ({count}) => {
  const errors = [];

  const group = method({
    count,
    capacity: 100000,
    identity: 'identity',
    lnd: {},
    rate: 1,
  });

  group.events.once('error', err => errors.push(err));

  // The group fills and starts a step that does not finish
  state.events.emit('joined', {ids: ['identity', 'a', 'b']});

  await nextTurn();

  state.events.emit('error', 'CoordinatorFailure');

  state.failPeering('PeeringFailure');

  await nextTurn();

  return {errors: errors.length};
};

const tests = [
  {
    args: {count: 3},
    description: 'A second failure of a channel group is not thrown',
    expected: {errors: 1},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, async () => {
    const res = await failTwice(args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
