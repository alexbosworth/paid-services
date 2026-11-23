const {encodePendingProposal} = require('./../../../groups/messages');
const {identity} = require('./group_members');
const makeGroup = require('./make_group');
const {serviceTypeFindGroupPartners} = require('./../../../service_types');
const {serviceTypeRegisterPendingOpen} = require('./../../../service_types');

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const p2wpkh = byte => `0014${byte.repeat(20)}`;
const p2wsh = byte => `0020${byte.repeat(32)}`;

// Make an input of a proposal that is worth an amount
const makeInput = (byte, tokens) => ({
  transaction_id: byte.repeat(32),
  transaction_vout: 0,
  witness_utxo: {tokens, script_pub: p2wpkh(byte)},
});

/** Register the pending open of the member of a locked group of a pair
  that opens a channel of 100000, after the proposal of the coordinator,
  and get the failure that the member is sent

  {
    tokens: <Member Proposal Input Tokens Number>
  }

  @returns via Promise
  <Peer Response Failure Array>
*/
module.exports = async ({tokens}) => {
  const group = makeGroup();

  group.request({type: serviceTypeFindGroupPartners});

  // The coordinator funds its half of the channel
  group.proposed({
    change: p2wpkh('66'),
    id: identity,
    utxos: [makeInput('77', 60000)],
  });

  const {records} = encodePendingProposal({
    change: p2wpkh('88'),
    funding: p2wsh('99'),
    id: group.id,
    utxos: [makeInput('aa', tokens)],
  });

  group.request({records, type: serviceTypeRegisterPendingOpen});

  // The funding is assembled before the member is answered
  await nextTurn();

  const [reply] = group.replies.slice().reverse();

  return reply.response.failure;
};
