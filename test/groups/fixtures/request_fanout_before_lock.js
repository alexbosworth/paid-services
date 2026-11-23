const coordinateFanout = require('./../../../groups/fanout/coordinate_fanout');
const {identity} = require('./group_members');
const makeLnd = require('./make_lnd');
const requestGroup = require('./request_group');

/** Send a request to a fanout coordinator before its group has filled

  {
    type: <Peer Request Type Number String>
  }

  @returns
  <Peer Response Failure Array>
*/
module.exports = ({type}) => {
  const {lnd, replies, subscription} = makeLnd();

  const group = coordinateFanout({
    identity,
    lnd,
    capacity: 100000,
    count: 3,
    rate: 1,
  });

  const reply = requestGroup({group, replies, subscription, request: {type}});

  return reply.response.failure;
};
