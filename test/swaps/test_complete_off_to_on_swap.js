const {createHash} = require('node:crypto');
const EventEmitter = require('node:events');
const {rejects} = require('node:assert/strict');
const {strictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const {createSignedRequest} = require('invoices');
const {createUnsignedRequest} = require('invoices');
const {diffieHellmanComputeSecret} = require('ln-service');
const {getIdentity} = require('ln-service');
const {makeLnd} = require('mock-lnd');
const {pointFromScalar} = require('tiny-secp256k1');
const {sign} = require('tiny-secp256k1');

const encodeOffToOnRequest = require('./../../swaps/encode_off_to_on_request');
const encodeOffToOnResponse =
  require('./../../swaps/encode_off_to_on_response');
const method = require('./../../swaps/complete_off_to_on_swap');

const askedToPay = 'external_funding_pay_to_fund_swap_offchain';
const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const family = 805;
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const key = n => Buffer.alloc(32, n);
const {keys} = Object;
const notFound = {details: `payment isn't initiated`};
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');
const sweepAddress = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const tokens = 100000;

// The public key of a private key that is 32 bytes of a number
const publicKey = n => bufferAsHex(pointFromScalar(key(n)));

// Make arguments for the method, replacing defaults with overrides
const makeArgs = overrides => {
  const args = {
    emitter: new EventEmitter(),
    lnd: {},
    max_fee_deposit: 1,
    max_fee_funding: 1,
    recovery: '00',
    response: '00',
  };

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// A payment request from the swap responder
const makeRequest = ({id, mtokens}) => {
  const {hash, hrp, tags} = createUnsignedRequest({
    id,
    mtokens,
    cltv_delta: 40,
    created_at: '2024-01-01T00:00:00.000Z',
    description: 'swap',
    expires_at: '2100-01-01T00:00:00.000Z',
    network: 'testnet',
    payment: bufferAsHex(key(4)),
  });

  return createSignedRequest({
    hrp,
    tags,
    destination: publicKey(1),
    signature: bufferAsHex(sign(hexAsBuffer(hash), key(1))),
  });
};

// Make a fake LND at height 1 that has made no payments, or only payments
// that failed to find a route
const makeTestLnd = ({is_failing}) => {
  const lnd = makeLnd({
    keys: [{family, index: 0, secret: bufferAsHex(key(6))}],
    network: 'testnet',
  });

  const {deriveKey} = lnd.wallet;

  // The key index of a swap is a number string, which LND takes as a number
  lnd.wallet.deriveKey = (args, cbk) => {
    return deriveKey({...args, key_index: Number(args.key_index)}, cbk);
  };

  // Looking up a payment finds that it was never made
  lnd.router.trackPaymentV2 = () => {
    const stream = new EventEmitter();

    stream.cancel = () => {};

    process.nextTick(() => {
      // Exit early when the payment was never made
      if (!is_failing) {
        return stream.emit('error', notFound);
      }

      stream.emit('data', {
        failure_reason: 'FAILURE_REASON_NO_ROUTE',
        htlcs: [],
        payment_hash: '00'.repeat(32),
        status: 'FAILED',
      });

      return stream.emit('end');
    });

    return stream;
  };

  // Watching the chain fails, which ends a swap that waits for its funding
  lnd.chain.registerConfirmationsNtfn = () => {
    const stream = new EventEmitter();

    stream.cancel = () => {};

    process.nextTick(() => stream.emit('error', {details: 'ChainFailure'}));

    return stream;
  };

  return lnd;
};

// Make arguments to complete a swap of a request that this node made, with
// the response of a responder that asks for a deposit and for funding
const makeSwapArgs = async swap => {
  const lnd = makeTestLnd({is_failing: swap.is_failing_payments});

  const identity = await getIdentity({lnd});

  const encrypt = await diffieHellmanComputeSecret({
    lnd,
    partner_public_key: identity.public_key,
  });

  const coopKeyHash = sha256(publicKey(3));
  const hash = sha256(bufferAsHex(key(2)));

  const {recovery} = encodeOffToOnRequest({
    hash,
    tokens,
    coop_private_key: bufferAsHex(key(3)),
    coop_public_key_hash: coopKeyHash,
    encrypt: encrypt.secret,
    key_index: 0,
    public_key: publicKey(6),
    secret: bufferAsHex(key(2)),
  });

  const {response} = encodeOffToOnResponse({
    hash,
    tokens,
    claim_public_key: publicKey(6),
    coop_private_key: bufferAsHex(key(5)),
    coop_public_key: swap.coop_public_key || publicKey(5),
    coop_public_key_hash: coopKeyHash,
    deposit: makeRequest({
      id: sha256(bufferAsHex(key(5))),
      mtokens: swap.deposit_mtokens || '1000000',
    }).request,
    encrypt: bufferAsHex(key(8)),
    key_index: 0,
    push: makeRequest({id: coopKeyHash, mtokens: '1000'}).request,
    refund_public_key: publicKey(10),
    request: makeRequest({id: hash, mtokens: '100100000'}).request,
    timeout: swap.timeout || 500,
  });

  return makeArgs({
    lnd,
    recovery,
    response,
    max_deposit: swap.max_deposit,
    max_swap_fee: swap.max_swap_fee,
    is_external_funding: swap.is_external_funding,
    sweep_address: sweepAddress,
  });
};

const tests = [
  {
    args: makeArgs({emitter: undefined}),
    description: 'An event emitter is expected',
    error: [400, 'ExpectedEventEmitterToCompleteOnchainSwap'],
  },
  {
    args: makeArgs({lnd: undefined}),
    description: 'LND is expected',
    error: [400, 'ExpectedAuthenticatedLndToCompleteOffToOnSwap'],
  },
  {
    args: makeArgs({max_fee_deposit: undefined}),
    description: 'A max deposit routing fee is expected',
    error: [400, 'ExpectedMaxRoutingFeeForDepositInOffToOnSwap'],
  },
  {
    args: makeArgs({max_fee_funding: undefined}),
    description: 'A max funding routing fee is expected',
    error: [400, 'ExpectedMaxRoutingFeeForFundingOffToOnSwap'],
  },
  {
    args: makeArgs({recovery: undefined}),
    description: 'A recovery is expected',
    error: [400, 'ExpectedRecoveryDetailsToCompleteOffToOnSwap'],
  },
  {
    args: makeArgs({response: undefined}),
    description: 'A response is expected',
    error: [400, 'ExpectedRequestResponseToCompleteOffToOnSwap'],
  },
  {
    description: 'A deposit over the default limit is not paid',
    error: [400, 'ExpectedLowerDepositAmountForSwap'],
    swap: {deposit_mtokens: '31001000'},
  },
  {
    description: 'A deposit over a given limit is not paid',
    error: [400, 'ExpectedLowerDepositAmountForSwap'],
    swap: {max_deposit: 999},
  },
  {
    description: 'A deposit is not paid when the limit is zero',
    error: [400, 'ExpectedLowerDepositAmountForSwap'],
    swap: {max_deposit: 0},
  },
  {
    description: 'A secret push that found no route did not reveal the secret',
    error: [400, 'ExpectedLaterTimeoutHeightForOffToOnSwap'],
    swap: {is_failing_payments: true, timeout: 60},
  },
  {
    asked: true,
    description: 'A swap that another wallet pays for asks to be paid for',
    error: {details: 'ChainFailure'},
    swap: {is_external_funding: true},
  },
  {
    asked: false,
    description: 'A late swap that another wallet pays for is not asked for',
    error: {details: 'ChainFailure'},
    swap: {is_external_funding: true, timeout: 60},
  },
  {
    description: 'A swap that costs more than the fee limit is not paid',
    error: [400, 'ExpectedLowerSwapFeeForSwap'],
    swap: {max_swap_fee: 1099},
  },
  {
    description: 'A swap that times out too soon is not paid',
    error: [400, 'ExpectedLaterTimeoutHeightForOffToOnSwap'],
    swap: {timeout: 60},
  },
  {
    description: 'A responder key that is not a point is refused',
    error: [400, 'FailedToDecodeResponseDetails', {
      err: new Error('ExpectedValidCoopPublicKeyInOffToOnResponse'),
    }],
    swap: {coop_public_key: `02${'ff'.repeat(32)}`},
  },
];

tests.forEach(({args, asked, description, error, swap}) => {
  test(description, async () => {
    const made = !swap ? args : await makeSwapArgs(swap);
    const updates = [];

    // The updates of a swap that has an emitter are noted
    if (!!made.emitter) {
      made.emitter.on('update', update => updates.push(update));
    }

    await rejects(method(made), error, 'Got error');

    // Exit early when the test is not about what the swap asks to be paid
    if (asked === undefined) {
      return;
    }

    const isAsked = updates.some(n => !!n[askedToPay]);

    strictEqual(isAsked, asked, 'Got expected ask to pay for the swap');
  });
});
