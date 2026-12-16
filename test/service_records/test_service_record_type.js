const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');

const encode = require('./../../service_records/encode_service_record');
const method = require('./../../service_records/service_record_type');
const {serviceTypes} = require('./../../service_records/constants');
const {tradeSecretServiceType} = require('./../../trades/constants');

const key = '01'.repeat(32);
const prefix = '626f73ff';
const salt = '03'.repeat(32);

// A service record for a type of service
const recordOf = type => encode({
  key,
  salt,
  type,
  data: '0001aa',
  record_key_index: 5,
  version: 1,
})
.record;

// A record with the prefix of a service record, and records of its own
const framed = records => prefix + encodeTlvStream({records}).encoded;

const tests = [
  {
    args: {record: recordOf(serviceTypes.support)},
    description: 'A support record is for support',
    expected: {service: 'support', type: '1'},
  },
  {
    args: {record: recordOf(tradeSecretServiceType)},
    description: 'A trade record is for trade secrets',
    expected: {service: 'trade_secrets', type: '2975068355'},
  },
  {
    args: {record: recordOf(tradeSecretServiceType).toUpperCase()},
    description: 'A record in uppercase is read',
    expected: {service: 'trade_secrets', type: '2975068355'},
  },
  {
    args: {record: recordOf('9')},
    description: 'A record of a type that is not known has no service',
    expected: {service: undefined, type: '9'},
  },
  {
    args: {record: 'lno1offer'},
    description: 'An offer is not a service record',
    error: 'ExpectedHexServiceRecordToReadServiceType',
  },
  {
    args: {},
    description: 'A record is expected',
    error: 'ExpectedHexServiceRecordToReadServiceType',
  },
  {
    args: {record: '00'.repeat(40)},
    description: 'Hex without the prefix is not a service record',
    error: 'ExpectedPaidServicesPrefixForServiceRecord',
  },
  {
    args: {record: `${prefix}00`},
    description: 'A record that is cut short is not a service record',
    error: 'ExpectedTlvStreamServiceRecordToDecode',
  },
  {
    args: {record: framed([{type: '2', value: '01'}])},
    description: 'A record without a type is not a service record',
    error: 'ExpectedTypeAndVersionInServiceRecord',
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    deepStrictEqual(method(args), expected, 'Got expected type');
  });
});
