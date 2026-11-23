const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const {member} = require('./fixtures/group_members');
const requestBeforeLock = require('./fixtures/request_before_lock');
const requestFanoutBeforeLock =
  require('./fixtures/request_fanout_before_lock');
const requestNonmember = require('./fixtures/request_nonmember');
const requestOtherGroup = require('./fixtures/request_other_group');
const requestProposal = require('./fixtures/request_proposal');
const {serviceTypeRegisterPendingFanout} = require('./../../service_types');
const {serviceTypeRegisterPendingOpen} = require('./../../service_types');
const {serviceTypeRegisterSignedFanout} = require('./../../service_types');
const {serviceTypeRegisterSignedOpen} = require('./../../service_types');

const denied = [403, 'MembershipNotPresentInLockedInMembers'];
const fanout = 'FanoutMembersAreNotLockedInToRegister';
const pending = [503, 'GroupMembersAreNotLockedInToRegisterPendingOpen'];
const signed = [503, 'GroupMembersAreNotLockedInToRegisterSignedOpen'];

const tests = [
  {
    args: {type: serviceTypeRegisterPendingOpen},
    description: 'A pending open before membership locks returns a failure',
    expected: {failures: [pending, pending], partners: {inbound: member}},
    method: requestBeforeLock,
  },
  {
    args: {type: serviceTypeRegisterSignedOpen},
    description: 'A signed open before membership locks returns a failure',
    expected: {failures: [signed, signed], partners: {inbound: member}},
    method: requestBeforeLock,
  },
  {
    args: {type: serviceTypeRegisterPendingOpen},
    description: 'A pending open for another group is ignored before locking',
    expected: undefined,
    method: requestOtherGroup,
  },
  {
    args: {type: serviceTypeRegisterSignedOpen},
    description: 'A signed open for another group is ignored before locking',
    expected: undefined,
    method: requestOtherGroup,
  },
  {
    args: {type: serviceTypeRegisterPendingOpen},
    description: 'A pending open from a nonmember is rejected after locking',
    expected: denied,
    method: requestNonmember,
  },
  {
    args: {type: serviceTypeRegisterSignedOpen},
    description: 'A signed open from a nonmember is rejected after locking',
    expected: denied,
    method: requestNonmember,
  },
  {
    args: {tokens: 50000},
    description: 'A proposal with inputs that cannot fund it is refused',
    expected: [400, 'ExpectedInputsToFundPendingGroupChannel'],
    method: requestProposal,
  },
  {
    args: {tokens: 50001},
    description: 'A proposal that cannot pay its chain fee fails the funding',
    expected: [503, 'FailedToAssembleFunding'],
    method: requestProposal,
  },
  {
    args: {type: serviceTypeRegisterPendingFanout},
    description: 'A pending fanout before membership locks returns a failure',
    expected: [503, `${fanout}PendingFanout`],
    method: requestFanoutBeforeLock,
  },
  {
    args: {type: serviceTypeRegisterSignedFanout},
    description: 'A signed fanout before membership locks returns a failure',
    expected: [503, `${fanout}SignedFanout`],
    method: requestFanoutBeforeLock,
  },
];

tests.forEach(({args, description, expected, method}) => {
  test(description, async () => {
    deepStrictEqual(await method(args), expected, 'Got expected result');
  });
});
