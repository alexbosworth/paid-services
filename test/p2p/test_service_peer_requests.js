const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const encodePeerRequest = require('./../../p2p/encode_peer_request');
const makeLnd = require('./../groups/fixtures/make_lnd');
const {member} = require('./../groups/fixtures/group_members');
const method = require('./../../p2p/service_peer_requests');

const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const type = '8050001';

// Service requests of a type with a listener, send a request from a peer,
// and get the errors that the service reports and the replies it sends
const serve = ({listener}) => {
  const errors = [];
  const {lnd, replies, subscription} = makeLnd();

  const service = method({lnd});

  service.error(([code, message]) => errors.push([code, message]));
  service.request({type}, listener);

  const {message} = encodePeerRequest({type, id: '00'.repeat(32)});

  subscription.emit('data', {
    data: hexAsBuffer(message),
    peer: hexAsBuffer(member),
    type: 32768,
  });

  return {errors, replies: replies.map(n => n.response.failure)};
};

const tests = [
  {
    args: {listener: (req, res) => res.failure([400, 'BadRequest'])},
    description: 'A listener answers a request',
    expected: {errors: [], replies: [[400, 'BadRequest']]},
  },
  {
    args: {listener: () => { throw new Error('Failure'); }},
    description: 'A listener that throws is reported and does not throw',
    expected: {
      errors: [[503, 'UnexpectedErrorInRequestListener']],
      replies: [],
    },
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(serve(args), expected, 'Got expected result');
  });
});
