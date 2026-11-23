const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');

const method = require('./../../trades/record_as_node');

const encode = records => encodeTlvStream({records}).encoded;
const id = Buffer.alloc(33, 2).toString('hex');
const ip4 = '010203042607';
const ip6 = `${'20010db8'.padEnd(32, '0')}2607`;

const tests = [
  {
    args: {encoded: encode([{type: '2', value: id}])},
    description: 'A node with no sockets is decoded',
    expected: {node: {id, sockets: []}},
  },
  {
    args: {
      encoded: encode([
        {type: '2', value: id},
        {type: '3', value: ip4 + ip4},
      ]),
    },
    description: 'A node with IPv4 sockets is decoded',
    expected: {node: {id, sockets: ['1.2.3.4:9735', '1.2.3.4:9735']}},
  },
  {
    args: {
      encoded: encode([
        {type: '2', value: id},
        {type: '3', value: `${ip4}0102`},
      ]),
    },
    description: 'A list of IPv4 sockets is a list of whole sockets',
    error: 'ExpectedListOfIpV4SocketsToMapRecordToNode',
  },
  {
    args: {
      encoded: encode([
        {type: '2', value: id},
        {type: '4', value: `${ip6}0102`},
      ]),
    },
    description: 'A list of IPv6 sockets is a list of whole sockets',
    error: 'ExpectedListOfIpV6SocketsToMapRecordToNode',
  },
  {
    args: {
      encoded: encode([
        {type: '2', value: id},
        {type: '5', value: '0102'},
      ]),
    },
    description: 'A list of Tor sockets is a list of whole sockets',
    error: 'ExpectedListOfTorV3SocketsToMapRecordToNode',
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    const res = method(args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
