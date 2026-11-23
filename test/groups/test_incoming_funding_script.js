const {deepStrictEqual, rejects, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {getPublicKey} = require('ln-service');
const {makeLnd} = require('mock-lnd');

const aggregateKeys = require('./../../groups/funding/aggregate_keys');
const fundingKeys = require('./../../groups/funding/backup_funding_keys');
const fundingScript = require('./../../groups/funding/channel_funding_script');
const getFor = require('./../../groups/funding/get_incoming_funding_script');
const hchachaSubkey = require('./../../groups/funding/hchacha_subkey');
const makeChannelBackup = require('./fixtures/make_channel_backup');
const openBackup = require('./../../groups/funding/open_channel_backup');
const taprootScript = require('./../../groups/funding/taproot_funding_script');

const id = Buffer.alloc(32, 1).toString('hex');
const key = '02'.repeat(33);
const {keys} = Object;
const local = '023da092f6980e58d2c037173180e9a465476026ee50f96695963e8efe436f54eb';
const remote = '030e9f7b623d2ccc7c9bd44d66d5ce21ce504c0acf6385a132cec6d3c39fa711c1';
const script = '0020c015c4a6be010e21657068fc2e6a9d02b27ebe4d490a25846f7237f104d1a3cd';
const sequence = Buffer.from([...Array(32).keys()]).toString('hex');
const wrongKey = '03'.repeat(33);

// The public keys of the BIP 327 key aggregation test vectors
const vectorKeys = {
  a: '02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9',
  b: '03dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659',
  c: '023590a94e768f8e1815c2f24b4d80a8e3149316c3518ce7b7ad338368d038ca66',
};

// Make a channel backup, replacing defaults with overrides
const makeBackup = overrides => {
  const args = {id, key, index: 3, remote_key: remote, vout: 1};

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return makeChannelBackup(args);
};

// Get the funding script from an LND that has a backup of a channel
const getFromLnd = async ({backup, vout}) => {
  const lnd = makeLnd({});

  const made = makeBackup({
    ...backup,
    key: (await getPublicKey({lnd, family: 7, index: 0})).public_key,
  });

  lnd.default.exportChannelBackup = ({}, cbk) => {
    return cbk(null, {chan_backup: Buffer.from(made.backup, 'hex')});
  };

  const res = await getFor({id, lnd, vout});

  // The script is made with the local key that the backup points at
  const local = await getPublicKey({lnd, family: 0, index: 3});

  const makeScript = backup.version === 5 ? taprootScript : fundingScript;

  const expected = makeScript({keys: [local.public_key, remote]}).script;

  return {is_local_key_script: res.script === expected, script: !!res.script};
};

const methods = {
  aggregateKeys,
  taprootScript,
  fundingKeys,
  fundingScript,
  getFromLnd,
  hchachaSubkey,
  open: args => fundingKeys(openBackup(args)),
};

const tests = [
  {
    args: {keys: [vectorKeys.a, vectorKeys.b, vectorKeys.c]},
    description: 'Keys are aggregated as in the BIP 327 test vector',
    expected: {
      key: '0290539eede565f5d054f32cc0c220126889ed1e5d193baf15aef344fe59d4610c',
    },
    method: 'aggregateKeys',
  },
  {
    args: {keys: [vectorKeys.c, vectorKeys.b, vectorKeys.a]},
    description: 'Keys are aggregated in the order that they are given',
    expected: {
      key: '036204de8b083426dc6eaf9502d27024d53fc826bf7d2012148a0575435df54b2b',
    },
    method: 'aggregateKeys',
  },
  {
    args: {keys: [vectorKeys.a, vectorKeys.a, vectorKeys.b, vectorKeys.b]},
    description: 'Repeated keys are aggregated as in the BIP 327 test vector',
    expected: {
      key: '0369bc22bfa5d106306e48a20679de1d7389386124d07571d0d872686028c26a3e',
    },
    method: 'aggregateKeys',
  },
  {
    args: {keys: [vectorKeys.a, '00'.repeat(33)]},
    description: 'Aggregated keys are public keys',
    error: 'ExpectedPublicKeysToAggregateKeys',
    method: 'aggregateKeys',
  },
  {
    args: {keys: [local]},
    description: 'A taproot funding script needs two keys',
    error: 'ExpectedTwoPublicKeysToDeriveTaprootFundingScript',
    method: 'taprootScript',
  },
  {
    args: {key: sequence, nonce: '000000090000004a0000000031415927'},
    description: 'A subkey is derived as in the XChaCha20 draft test vector',
    expected: {
      subkey: '82413b4227b27bfed30e42508a877d73a0f9e4d58a74a853c12ec41326d3ecdc',
    },
    method: 'hchachaSubkey',
  },
  {
    args: {key: sequence, nonce: '00'},
    description: 'A subkey needs the start of a nonce',
    error: 'ExpectedNonceStartToDeriveHchachaSubkey',
    method: 'hchachaSubkey',
  },
  {
    args: {keys: [local, remote]},
    description: 'A funding script is derived as in the BOLT 3 test vector',
    expected: {script},
    method: 'fundingScript',
  },
  {
    args: {keys: [remote, local]},
    description: 'A funding script does not depend on the order of the keys',
    expected: {script},
    method: 'fundingScript',
  },
  {
    args: {keys: [local, '00'.repeat(33)]},
    description: 'A funding script needs two public keys',
    error: 'ExpectedTwoPublicKeysToDeriveChannelFundingScript',
    method: 'fundingScript',
  },
  {
    args: {
      backup: makeBackup({}).backup,
      key: makeBackup({}).key_hash,
    },
    description: 'A backup is opened and its funding keys are read',
    expected: {
      is_taproot: false,
      is_taproot_with_scripts: false,
      local_key_index: 3,
      remote_key: remote,
      transaction_id: id,
      transaction_vout: 1,
    },
    method: 'open',
  },
  {
    args: {details: makeBackup({addresses: '00'.repeat(19)}).details},
    description: 'Funding keys are read after the addresses of the peer',
    expected: {
      is_taproot: false,
      is_taproot_with_scripts: false,
      local_key_index: 3,
      remote_key: remote,
      transaction_id: id,
      transaction_vout: 1,
    },
    method: 'fundingKeys',
  },
  {
    args: {details: makeBackup({version: 0x85}).details},
    description: 'A taproot channel backup with a close transaction is read',
    expected: {
      is_taproot: true,
      is_taproot_with_scripts: false,
      local_key_index: 3,
      remote_key: remote,
      transaction_id: id,
      transaction_vout: 1,
    },
    method: 'fundingKeys',
  },
  {
    args: {details: makeBackup({version: 8}).details},
    description: 'An unknown backup version is not read',
    error: 'UnexpectedVersionOfBackupToReadBackupFundingKeys',
    method: 'fundingKeys',
  },
  {
    args: {details: makeBackup({family: 1}).details},
    description: 'A local funding key is in the multisig key family',
    error: 'ExpectedMultiSigKeyFamilyInBackupFundingKeys',
    method: 'fundingKeys',
  },
  {
    args: {details: makeBackup({}).details.slice(0, 200)},
    description: 'Backup details that end early are not read',
    error: 'ExpectedMoreBackupDetailsToReadBackupFundingKeys',
    method: 'fundingKeys',
  },
  {
    args: {
      backup: makeBackup({}).backup,
      key: makeBackup({key: wrongKey}).key_hash,
    },
    description: 'A backup is not opened with another key',
    error: 'FailedToOpenChannelBackupWithEncryptionKey',
    method: 'open',
  },
  {
    args: {backup: {}, vout: 1},
    description: 'The funding script of a channel is made from its backup',
    expected: {is_local_key_script: true, script: true},
    method: 'getFromLnd',
  },
  {
    args: {backup: {version: 5}, vout: 1},
    description: 'The funding script of a taproot channel is made',
    expected: {is_local_key_script: true, script: true},
    method: 'getFromLnd',
  },
  {
    args: {backup: {version: 6}, vout: 1},
    description: 'A taproot channel with scripts in its key has no script',
    expected: {is_local_key_script: false, script: false},
    method: 'getFromLnd',
  },
  {
    args: {backup: {}, vout: 0},
    description: 'A backup of another output is not used',
    error: [503, 'ExpectedBackupOfIncomingChannelFundingOutput'],
    method: 'getFromLnd',
  },
];

tests.forEach(({args, description, error, expected, method}) => {
  test(description, async () => {
    if (typeof error === 'string') {
      return throws(() => methods[method](args), new Error(error), 'Got err');
    }

    if (!!error) {
      return await rejects(methods[method](args), error, 'Got error');
    }

    const res = await methods[method](args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
