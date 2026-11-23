const {deepStrictEqual, strictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');

const method = require('./../../records/request_records_as_request');

const coffeeRecords = '0001c2017a0b25fe64410d00004080c1014181c20240004080c1014181c20240004080c1014181c202404081a0a189031bab81031b7b33332b2818020f3a258e6e9a0538d9a2752e46fc497c40d46d576815ec0191ea36aebae2a43257c583e7569b83de747f0ae5908e2e5138be92a99df1bc08351991caae10af5d4380400205fe0ee6b280';
const coffeeRequest = 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp';
const donationRecords = '0001e801910b25fe64410d00004080c1014181c20240004080c1014181c20240004080c1014181c202404081a1fa83632b0b9b29031b7b739b4b232b91039bab83837b93a34b733903a3434b990383937b532b1ba038ec6891345e204145be8a3a99de38e98a39d6a569434e1845c8af7205afcfcc7f425fcd1463e93c32881ead0d6e356d467ec8c02553f9aab15e5738b11f127f00';
const donationRequest = 'lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq8rkx3yf5tcsyz3d73gafnh3cax9rn449d9p5uxz9ezhhypd0elx87sjle52x86fux2ypatgddc6k63n7erqz25le42c4u4ecky03ylcqca784w';
const encode = records => encodeTlvStream({records}).encoded;
const recordsWithoutNetwork = '00790b25fe64410d00004080c1014181c20240004080c1014181c20240004080c1014181c202404081a0a189031bab81031b7b33332b2818020f3a258e6e9a0538d9a2752e46fc497c40d46d576815ec0191ea36aebae2a43257c583e7569b83de747f0ae5908e2e5138be92a99df1bc08351991caae10af5d43800105fe0ee6b280';

const tests = [
  {
    args: {
      encoded: encode([
        {type: '0', value: '14'},
        {type: '1', value: 'ff'.repeat(40)},
        {type: '2', value: 'fd03e8'},
      ]),
      network: 'bitcoin',
    },
    description: 'Details that decode are expected to be a payment request',
    error: 'ExpectedValidPaymentRequestInRequestRecords',
  },
  {
    args: {},
    description: 'An encoded payment request is expected',
    error: 'ExpectectedEncodedPaymentRequestRecordsToDecode',
  },
  {
    args: {
      encoded: recordsWithoutNetwork,
    },
    description: 'A network payment request is expected',
    error: 'ExpectedNetworkNameToDeriveRequestFromRequestRecords',
  },
  {
    args: {encoded: '00', network: 'bitcoin'},
    description: 'A valid TLV stream is expected',
    error: 'ExpectedTlvEncodedPaymentRecordsToDecodeRequest',
  },
  {
    args: {
      encoded: encode([{type: '2', value: 'fa'}]),
      network: 'network',
    },
    description: 'Word count is expected',
    error: 'ExpectedWordCountRecordInPaymentTlvRecord',
  },
  {
    args: {
      encoded: encode([{type: '0', value: 'fd00fc'}]),
      network: 'network',
    },
    description: 'Valid word count is expected',
    error: 'ExpectedPaymentRequestWordCountInRequestRecords',
  },
  {
    args: {
      encoded: encode([{type: '0', value: 'fa'}, {type: '2', value: 'fa'}]),
      network: 'network',
    },
    description: 'Request details are expected',
    error: 'ExpectedEncodedPaymentDetailsInPaymentTlvRecord',
  },
  {
    args: {
      encoded: encode([
        {type: '0', value: 'fa'},
        {type: '1', value: '00'},
        {type: '2', value: 'fd00fc'},
      ]),
      network: 'bitcoin',
    },
    description: 'Valid amount is expected',
    error: 'ExpectedPaymentRequestTokensInPaymentRecords',
  },
  {
    args: {
      encoded: coffeeRecords,
      network: 'network',
    },
    description: 'A request is returned',
    error: 'ExpectedValidPaymentRequestDetailsToDecodeRecords',
  },
  {
    args: {
      encoded: donationRecords,
      network: 'bitcoin',
    },
    description: 'A zero amount request is returned',
    expected: {
      request: donationRequest,
    },
  },
  {
    args: {
      encoded: coffeeRecords,
      network: 'bitcoin',
    },
    description: 'A request is returned',
    expected: {
      request: coffeeRequest,
    },
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    if (!!error) {
      throws(
        () => method(args),
        err => {
          strictEqual(err.message, error, 'Got error');

          return true;
        },
        'Got error'
      );
    } else {
      const res = method(args);

      deepStrictEqual(res, expected, 'Got expected result');
    }
  });
});
