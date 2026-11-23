const {createHash} = require('node:crypto');
const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {decryptBlindedPath} = require('bolt04');
const {makeLnd} = require('mock-lnd');
const {pointFromScalar} = require('tiny-secp256k1');
const {pointMultiply} = require('tiny-secp256k1');

const method = require('./../../trades/payment_paths_to_self');

const address = '0a'.repeat(32);
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const identity = Buffer.from(pointFromScalar(Buffer.alloc(32, 1)));
const sha256 = n => createHash('sha256').update(n).digest('hex');

// Decrypt a hop of a path with the secret of the node, which is every hop
const decryptHop = ({hop, key}) => decryptBlindedPath({
  key,
  encrypted: hop.encrypted_data,
  secret: sha256(pointMultiply(hexAsBuffer(key), Buffer.alloc(32, 1))),
});

// Make the paths and read where each hop of each path goes
const readPaths = async args => {
  const {paths} = await method(args);

  return paths.map(path => {
    const hops = path.hops.reduce((read, hop) => {
      const [last] = read.slice(-1);

      const key = !last ? path.key : last.next_path_key;

      return read.concat(decryptHop({hop, key}));
    },
    []);

    return {
      cltv_delta: path.cltv_delta,
      hops: hops.map(n => n.id || n.next_node_id),
      introduction_node: path.introduction_node,
    };
  });
};

const tests = [
  {
    args: {
      cltv_delta: 80,
      id: address,
      lnd: makeLnd({secret: Buffer.alloc(32, 1).toString('hex')}),
      mtokens: '1000000',
    },
    description: 'A path starts at self and is padded out with dummy hops',
    expected: [{
      cltv_delta: 80,
      hops: [identity.toString('hex'), identity.toString('hex'), address],
      introduction_node: identity.toString('hex'),
    }],
  },
  {
    args: {cltv_delta: 80, lnd: {}, mtokens: '1000'},
    description: 'A payment address is expected',
    error: [400, 'ExpectedPaymentAddressToMakePaymentPathsToSelf'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await readPaths(args), expected, 'Got expected result');
  });
});
