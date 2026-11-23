const {createHash} = require('crypto');
const {randomBytes} = require('crypto');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncMap = require('async/map');
const asyncMapSeries = require('async/mapSeries');
const asyncRace = require('async/race');
const asyncReflect = require('async/reflect');
const asyncTimeout = require('async/timeout');
const {beginGroupSigningSession} = require('ln-service');
const {broadcastChainTransaction} = require('ln-service');
const {cancelSwapOut} = require('goldengate');
const {componentsOfTransaction} = require('@alexbosworth/blockchain');
const {confirmationFee} = require('goldengate');
const {controlBlock} = require('p2tr');
const {createChainAddress} = require('ln-service');
const {diffieHellmanComputeSecret} = require('ln-service');
const {encodeBech32Address} = require('@alexbosworth/blockchain');
const {findConfirmedOutput} = require('ln-sync');
const {findDeposit} = require('goldengate');
const {getChainFeeRate} = require('ln-service');
const {getCoopSignedTx} = require('goldengate');
const {getHeight} = require('ln-service');
const {getIdentity} = require('ln-service');
const {getNetwork} = require('ln-sync');
const {getPayment} = require('ln-service');
const {getPublicKey} = require('ln-service');
const {hashForTree} = require('p2tr');
const {idForTransaction} = require('@alexbosworth/blockchain');
const {lightningLabsSwapAuth} = require('goldengate');
const {lightningLabsSwapService} = require('goldengate');
const {parsePaymentRequest} = require('ln-service');
const {pay} = require('ln-service');
const {payViaPaymentDetails} = require('ln-service');
const {pointAdd} = require('tiny-secp256k1');
const {pointFromScalar} = require('tiny-secp256k1');
const {privateAdd} = require('tiny-secp256k1');
const {releaseSwapOutSecret} = require('goldengate');
const {returnResult} = require('asyncjs-util');
const {scriptAsScriptElements} = require('@alexbosworth/blockchain');
const {signTransaction} = require('ln-service');
const {sizeOfTransaction} = require('@alexbosworth/blockchain');
const {subscribeToBlocks} = require('ln-service');
const {subscribeToPastPayment} = require('ln-service');
const {subscribeToSpend} = require('goldengate');
const {swapScriptBranches} = require('goldengate');
const {taprootClaimTransaction} = require('goldengate');
const {taprootCoopTransaction} = require('goldengate');
const {transactionFromComponents} = require('@alexbosworth/blockchain');
const {v1OutputScript} = require('p2tr');

const {bech32Prefixes} = require('./../config');
const checkSwapCosts = require('./check_swap_costs');
const decodeLoopResponse = require('./decode_loop_response');
const decodeOffToOnRecovery = require('./decode_off_to_on_recovery');
const decodeOffToOnResponse = require('./decode_off_to_on_response');
const {invoiceNetworks} = require('./constants');
const isRefundSpend = require('./is_refund_spend');
const {minConfirmations} = require('./constants');
const {typePayMetadata} = require('./swap_field_types');

const blockMs = 1000 * 60 * 10;
const bufferAsHex = buffer => buffer.toString('hex');
const {ceil} = Math;
const confsFor = (n, net) => n || minConfirmations[net] || defaultConfsCount;
const decompileScript = script => scriptAsScriptElements({script}).elements;
const defaultConfsCount = 1;
const defaultDepositSettleTimeoutMs = 1000 * 60 * 10;
const defaultMaxDeposit = 31000;
const defaultMaxFeeMultiplier = 1000;
const defaultMaxPreimagePushFee = 10;
const defaultMinSweepBlocks = 20;
const defaultWaitForChainFundingMs = 1000 * 60 * 60 * 3;
const externalKeyAsOutputScript = key => `5120${key}`;
const family = 805;
const {floor} = Math;
const format = 'p2tr';
const {from} = Buffer;
const fuzzBlocks = 100;
const fuzzTimelock = 1;
const getLoopCoopSignedTransaction = asyncTimeout(getCoopSignedTx, 1000 * 30);
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const {isArray} = Array;
const isDisclosed = n => !n.is_failed || !!(n.failed || {}).is_invalid_payment;
const isNotFound = err => isArray(err) && err.slice().shift() === 404;
const {max} = Math;
const maxClaimMultiple = (r, t) => Math.min(1000, ((1000 + t) / 150) / r);
const maxCoopMultiple = (r, t) => Math.min(1000, ((1000 + t) / 100) / r);
const maxWaitMs = 2147483647;
const messageRejected = 'PaymentRejectedByDestination';
const {min} = Math;
const maxDepositOf = n => n === undefined ? defaultMaxDeposit : n;
const mtokensOf = request => parsePaymentRequest({request}).mtokens;
const minBlockMs = 1000 * 60;
const minTimeoutBlocks = 60;
const minTokens = 10000;
const pollInterval = {btcregtest: 100};
const ppmRate = (fee, total) => fee * 1e6 / total;
const preimageByteLength = 32;
const pubKeyAsInternalKey = key => Buffer.from(key).slice(1).toString('hex');
const publicKeyFor = key => Buffer.from(pointFromScalar(key));
const pushSecret = asyncTimeout(releaseSwapOutSecret, 1000 * 30);
const sha256 = preimage => createHash('sha256').update(preimage).digest('hex');
const sighashDefault = 0;
const slowConfs = 144 * 7;
const sumOf = arr => arr.reduce((sum, n) => sum + n, 0);
const sweepInputIndex = 0;
const times = n => Array(n).fill(null).map((_, i) => i);
const tokensForPushPreimage = 1;
const uniqBy = (a,b) => a.filter((e,i) => a.findIndex(n => n[b] == e[b]) == i);
const witnessVersionTaproot = 1;

/** Complete the off to on swap

  {
    emitter: <Event Emitter Object>
    [is_avoiding_broadcast]: <Avoid Sweep Broadcast Bool>
    [is_external_funding]: <Externally Fund Swap Bool>
    [is_loop_service]: <Complete Swap With Lightning Loop Service Bool>
    [is_uncooperative]: <Avoid Cooperative Signing Bool>
    lnd: <Autenticated LND API Object>
    [max_deposit]: <Max Deposit Tokens Number> // default: 31000
    max_fee_deposit: <Max Routing Fee Tokens For Deposit Number>
    max_fee_funding: <Max Routing Fee Tokens For Funding Number>
    [max_swap_fee]: <Max Deposit and Funding Over Swap Tokens Number>
    [min_confirmations]: <Confirmation Blocks Number>
    recovery: <Swap Request Recovery Hex String>
    [request]: <Request Function>
    response: <Swap Response Hex String>
    [socket]: <Custom Swap Service Socket String>
    [sweep_address]: <Sweep Chain Address String>
  }

  @returns via cbk or Promise
  {
    paid_chain_fee: <Paid Sweep Chain Fee Tokens Number>
    [paid_execution_routing_fee]: <Paid Deposit Routing Fee Tokens Number>
    [paid_funding_routing_fee]: <Paid Funding Routing Fee Tokens Number>
    [paid_swap_fee]: <Paid Swap Service Fee Tokens Number>
    tokens: <Swapped Tokens Number>
    total_fee: <Total Fees Paid Tokens Number>
    total_fee_rate: <Total Fees Parts Per Million Rate Number>
    transaction_fee_rate: <Sweep Transaction Fee Rate Tokens Per VByte Number>
  }

  // Signed unilateral claim transactions
  @event 'unilateral_claims'
  {
    claims: [{
      fee_rate: <Fee Tokens Per VByte Number>
      height: <Broadcast at Block Height Number>
      transaction: <Signed Unilateral Claim Transaction Hex String>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.emitter) {
          return cbk([400, 'ExpectedEventEmitterToCompleteOnchainSwap']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToCompleteOffToOnSwap']);
        }

        if (args.max_fee_deposit === undefined) {
          return cbk([400, 'ExpectedMaxRoutingFeeForDepositInOffToOnSwap']);
        }

        if (args.max_fee_funding === undefined) {
          return cbk([400, 'ExpectedMaxRoutingFeeForFundingOffToOnSwap']);
        }

        if (!args.recovery) {
          return cbk([400, 'ExpectedRecoveryDetailsToCompleteOffToOnSwap']);
        }

        if (!args.response) {
          return cbk([400, 'ExpectedRequestResponseToCompleteOffToOnSwap']);
        }

        return cbk();
      },

      // Create a sweep address
      createAddress: ['validate', ({}, cbk) => {
        // Exit early when there is no need to create a sweep address
        if (!!args.sweep_address) {
          return cbk(null, {address: args.sweep_address});
        }

        return createChainAddress({format, lnd: args.lnd}, cbk);
      }],

      // Get the current chain fee rate for the sweep fee rate calculation
      getFeeRate: ['validate', ({}, cbk) => {
        return getChainFeeRate({
          confirmation_target: slowConfs,
          lnd: args.lnd,
        },
        cbk);
      }],

      // Get the current height of the chain for start height calculations
      getHeight: ['validate', ({}, cbk) => getHeight({lnd: args.lnd}, cbk)],

      // Get the self public key to use for the decryption key
      getIdentity: ['validate', ({}, cbk) => {
        return getIdentity({lnd: args.lnd}, cbk);
      }],

      // Get the network to use for parsing payment requests and addresses
      getNetwork: ['validate', ({}, cbk) => getNetwork({lnd: args.lnd}, cbk)],

      // Get the encryption key to decode the recovery secrets
      getDecrypt: ['getIdentity', ({getIdentity}, cbk) => {
        return diffieHellmanComputeSecret({
          lnd: args.lnd,
          partner_public_key: getIdentity.public_key,
        },
        cbk);
      }],

      // Decode the request details
      requestDetails: ['getDecrypt', asyncify(({getDecrypt}) => {
        try {
          decodeOffToOnRecovery({
            decrypt: getDecrypt.secret,
            recovery: args.recovery,
          });
        } catch (err) {
          throw [400, 'FailedToDecodeRequestDetails', {err}];
        }

        const details = decodeOffToOnRecovery({
          decrypt: getDecrypt.secret,
          recovery: args.recovery,
        });

        if (details.tokens < minTokens) {
          throw [400, 'ExpectedHigherAmountToSwap'];
        }

        return {
          coop_private_key: details.coop_private_key,
          key_index: details.key_index,
          secret: details.secret,
          solo_private_key: details.solo_private_key,
          tokens: details.tokens,
        };
      })],

      // Decode the response details
      responseDetails: [
        'getNetwork',
        'requestDetails',
        asyncify(({getNetwork, requestDetails}) =>
      {
        // Exit early when using the Lightning Loop service
        if (!!args.is_loop_service) {
          try {
            const details = decodeLoopResponse({
              network: invoiceNetworks[getNetwork.network],
              response: args.response,
            });

            return {
              auth_macaroon: details.auth_macaroon,
              auth_preimage: details.auth_preimage,
              deposit_id: details.deposit_id,
              deposit_request: details.deposit_request,
              funding_hash: details.fund_id,
              funding_payment: details.fund_payment,
              request: details.fund_request,
              refund_public_key: details.remote_public_key,
              timeout: details.timeout,
            };
          } catch (err) {
            throw [400, 'FailedToDecodeLoopResponseDetails', {err}];
          }
        }

        try {
          // Decode the response
          const decoded = decodeOffToOnResponse({
            network: invoiceNetworks[getNetwork.network],
            response: args.response,
          });

          return {
            coop_private_key_hash: decoded.coop_private_key_hash,
            coop_public_key: decoded.coop_public_key,
            deposit_id: decoded.coop_private_key_hash,
            deposit_mtokens: decoded.deposit_mtokens,
            deposit_payment: decoded.deposit_payment,
            incoming_peer: decoded.incoming_peer,
            push: decoded.push,
            refund_public_key: decoded.refund_public_key,
            request: decoded.request,
            timeout: decoded.timeout,
          };
        } catch (err) {
          throw [400, 'FailedToDecodeResponseDetails', {err}];
        }
      })],

      // Get the deposit payment details
      getDepositPayment: ['responseDetails', ({responseDetails}, cbk) => {
        const id = responseDetails.coop_private_key_hash;
        const request = responseDetails.deposit_request;

        return getPayment({
          id: id || parsePaymentRequest({request}).id,
          lnd: args.lnd,
        },
        (err, res) => {
          // Ignore payment not found errors
          if (isArray(err) && err.slice().shift() === 404) {
            return cbk(null, {});
          }

          return cbk(err, res);
        });
      }],

      // Get the funding payment details
      getFundPayment: ['responseDetails', ({responseDetails}, cbk) => {
        return getPayment({
          id: parsePaymentRequest({request: responseDetails.request}).id,
          lnd: args.lnd,
        },
        (err, res) => {
          // Ignore payment not found errors
          if (isArray(err) && err.slice().shift() === 404) {
            return cbk(null, {});
          }

          return cbk(err, res);
        });
      }],

      // Check that the swap id matches the request
      checkSwapId: [
        'requestDetails',
        'responseDetails',
        ({requestDetails, responseDetails}, cbk) =>
      {
        const request = responseDetails.request;
        const swapId = sha256(hexAsBuffer(requestDetails.secret));

        if (parsePaymentRequest({request}).id !== swapId) {
          return cbk([400, 'IncorrectSwapResponseForSwapRequest']);
        }

        return cbk();
      }],

      // Check that the deposit and the funding ask for no more than allowed
      checkCosts: [
        'checkSwapId',
        'requestDetails',
        'responseDetails',
        asyncify(({requestDetails, responseDetails}) =>
      {
        const deposit = responseDetails.deposit_request;

        try {
          return checkSwapCosts({
            // A Loop deposit is a payment request for its amount
            deposit_mtokens: !deposit ? responseDetails.deposit_mtokens : (
              mtokensOf(deposit)
            ),
            funding_mtokens: mtokensOf(responseDetails.request),
            max_deposit: maxDepositOf(args.max_deposit),
            max_swap_fee: args.max_swap_fee,
            tokens: requestDetails.tokens,
          });
        } catch (err) {
          throw [400, err.message];
        }
      })],

      // Find out if the secret was pushed before, like before a restart
      getPushPayment: ['requestDetails', ({requestDetails}, cbk) => {
        // Exit early when the secret is not pushed with a payment
        if (!!args.is_loop_service) {
          return cbk(null, {});
        }

        const privateKey = hexAsBuffer(requestDetails.coop_private_key);

        const id = sha256(publicKeyFor(privateKey));

        return getPayment({id, lnd: args.lnd}, (err, res) => {
          // Exit early when no payment pushed the secret
          if (isNotFound(err)) {
            return cbk(null, {});
          }

          if (!!err) {
            return cbk(err);
          }

          // A push that failed before its destination did not give the
          // secret away, like a push that found no route
          return cbk(null, {is_pushed: isDisclosed(res)});
        });
      }],

      // Check that a swap that is not paid for yet times out late enough to
      // have time to sweep its funds
      checkTimeout: [
        'getFundPayment',
        'getHeight',
        'getPushPayment',
        'responseDetails',
        ({getFundPayment, getHeight, getPushPayment, responseDetails}, cbk) =>
      {
        // Exit early when the swap was paid for before, like before a restart
        if (!!getFundPayment.payment || !!getFundPayment.pending) {
          return cbk(null, {});
        }

        // Exit early when the secret is out, as the funds have to be swept
        if (!!getPushPayment.is_pushed) {
          return cbk(null, {});
        }

        const {timeout} = responseDetails;

        const blocks = timeout - getHeight.current_block_height;

        // Exit early when there is time to pay for the swap and to sweep it
        if (blocks >= minTimeoutBlocks) {
          return cbk(null, {});
        }

        // A swap that another wallet pays for can be paid for already, so its
        // funds are still looked for, but nothing more is paid or asked for
        if (!!args.is_external_funding) {
          return cbk(null, {is_late: true});
        }

        return cbk([400, 'ExpectedLaterTimeoutHeightForOffToOnSwap']);
      }],

      // Initiate the Loop service connection for swap cosigning and releases
      loopService: [
        'getNetwork',
        'responseDetails',
        ({getNetwork, responseDetails}, cbk) =>
      {
        // Exit early when not using the Lightning Loop service
        if (!args.is_loop_service) {
          return cbk();
        }

        const {metadata} = lightningLabsSwapAuth({
          macaroon: responseDetails.auth_macaroon,
          preimage: responseDetails.auth_preimage,
        });

        const {service} = lightningLabsSwapService({
          network: getNetwork.network,
          socket: args.socket,
        });

        return cbk(null, {metadata, service});
      }],

      // Get the claim public key
      getClaimKey: ['requestDetails', ({requestDetails}, cbk) => {
        // Exit early when a private key is defined
        if (!!requestDetails.solo_private_key) {
          const privateKey = hexAsBuffer(requestDetails.solo_private_key);

          const publicKey = publicKeyFor(privateKey);

          return cbk(null, {public_key: bufferAsHex(publicKey)});
        }

        return getPublicKey({
          family,
          index: requestDetails.key_index,
          lnd: args.lnd,
        },
        cbk);
      }],

      // Pay the funding request that is locked to the swap hash
      payToFund: [
        'checkCosts',
        'checkSwapId',
        'checkTimeout',
        'getFundPayment',
        'responseDetails',
        asyncReflect(({checkTimeout, getFundPayment, responseDetails}, cbk) =>
      {
        // Exit early when the payment is pending
        if (!!getFundPayment.payment || !!getFundPayment.pending) {
          return cbk();
        }

        // Exit early when it is too late to ask for the swap to be paid for
        if (!!checkTimeout.is_late) {
          args.emitter.emit('update', {too_late_to_pay_for_swap: true});

          return cbk();
        }

        const request = responseDetails.request;

        // Exit early when not paying to fund in-flow
        if (!!args.is_external_funding) {
          args.emitter.emit('update', {
            external_funding_pay_to_fund_swap_offchain: request,
            must_be_in_through: responseDetails.incoming_peer || undefined,
          });

          return cbk();
        }

        args.emitter.emit('update', {funding_swap_offchain: request});

        return pay({
          request,
          incoming_peer: responseDetails.incoming_peer || undefined,
          lnd: args.lnd,
          max_fee: args.max_fee_funding,
        },
        cbk);
      })],

      // Cancel the swap when funding fails to release the deposit hold
      cancelSwap: [
        'loopService',
        'payToFund',
        'responseDetails',
        ({loopService, payToFund, responseDetails}, cbk) =>
      {
        // Exit early when not using Lightning Loop and no way to cancel swap
        if (!args.is_loop_service) {
          return cbk(payToFund.error);
        }

        // Exit early when there is no need to cancel the swap
        if (!payToFund.error) {
          return cbk();
        }

        const fund = parsePaymentRequest({request: responseDetails.request});

        return cancelSwapOut({
          id: fund.id,
          metadata: loopService.metadata,
          payment: fund.payment,
          service: loopService.service,
        },
        err => {
          if (!!err) {
            return cbk(err);
          }

          return cbk(payToFund.error);
        });
      }],

      // Calculate the deadline for the swap on-chain HTLC to confirm
      deadline: [
        'getHeight',
        'responseDetails',
        ({getHeight, responseDetails}, cbk) =>
      {
        const maxHeight = responseDetails.timeout - defaultMinSweepBlocks;

        // Funding is waited for until it would confirm too late to use
        const blocks = maxHeight - getHeight.current_block_height;

        // Wait at least the default time, and no longer than a timer allows
        const waitMs = max(defaultWaitForChainFundingMs, blocks * blockMs);

        return cbk(null, {
          max_reveal_height: maxHeight,
          remaining_ms: min(waitMs, maxWaitMs),
        });
      }],

      // Calculate a starting height for the swap to look for the HTLC output
      startHeight: [
        'getHeight',
        'responseDetails',
        ({getHeight, responseDetails}, cbk) =>
      {
        // Start looking for the on-chain HTLC at around request creation date
        const {request} = responseDetails;

        const createdAt = new Date(parsePaymentRequest({request}).created_at);

        const blocksSinceRequest = ceil((new Date() - createdAt) / minBlockMs);

        return cbk(null, getHeight.current_block_height - blocksSinceRequest);
      }],

      // Derive the swap script branches
      branches: [
        'getClaimKey',
        'requestDetails',
        'responseDetails',
        ({getClaimKey, requestDetails, responseDetails}, cbk) =>
      {
        const swapScript = swapScriptBranches({
          claim_public_key: getClaimKey.public_key,
          hash: sha256(hexAsBuffer(requestDetails.secret)),
          refund_public_key: responseDetails.refund_public_key,
          timeout: responseDetails.timeout,
        });

        return cbk(null, {
          branches: swapScript.branches,
          claim: swapScript.claim,
          hash: hashForTree({branches: swapScript.branches}).hash,
          timeout: responseDetails.timeout,
        });
      }],

      // Derive the output script
      joined: [
        'branches',
        'getClaimKey',
        'requestDetails',
        'responseDetails',
        ({branches, getClaimKey, requestDetails, responseDetails}, cbk) =>
      {
        // Exit early when using MuSig2 with Lightning Loop
        if (!!args.is_loop_service) {
          return beginGroupSigningSession({
            lnd: args.lnd,
            key_family: family,
            key_index: requestDetails.key_index,
            public_keys: [
              getClaimKey.public_key,
              responseDetails.refund_public_key,
            ],
            root_hash: branches.hash,
          },
          cbk);
        }

        const privateKey = requestDetails.coop_private_key;

        const jointPublicKey = pointAdd(
          publicKeyFor(hexAsBuffer(privateKey)),
          hexAsBuffer(responseDetails.coop_public_key)
        );

        const output = v1OutputScript({
          hash: branches.hash,
          internal_key: bufferAsHex(from(jointPublicKey)),
        });

        return cbk(null, {
          external_key: output.external_key,
          internal_key: pubKeyAsInternalKey(jointPublicKey),
          output_script: output.script,
        });
      }],

      // Overall swap details
      swap: ['branches', 'joined', ({branches, joined}, cbk) => {
        // Exit early when using Lightning Loop swap service
        if (!!args.is_loop_service) {
          const output = v1OutputScript({
            hash: branches.hash,
            internal_key: joined.internal_key,
          });

          return cbk(null, {
            claim_script: branches.claim,
            external_key: output.external_key,
            internal_key: joined.internal_key,
            output_script: externalKeyAsOutputScript(joined.external_key),
            script_branches: branches.branches,
            timeout: branches.timeout,
          });
        }

        return cbk(null, {
          claim_script: branches.claim,
          external_key: joined.external_key,
          internal_key: joined.internal_key,
          output_script: joined.output_script,
          script_branches: branches.branches,
          timeout: branches.timeout,
        });
      }],

      // Lock funds off-chain to the deposit
      payToDeposit: [
        'checkCosts',
        'checkSwapId',
        'checkTimeout',
        'deadline',
        'getDepositPayment',
        'getNetwork',
        'requestDetails',
        'responseDetails',
        'startHeight',
        'swap',
        ({
          checkTimeout,
          deadline,
          getNetwork,
          getDepositPayment,
          requestDetails,
          responseDetails,
          startHeight,
          swap,
        },
        cbk) =>
      {
        const confs = confsFor(args.min_confirmations, getNetwork.network);

        // Exit early when deposit payment is already existing
        if (!!getDepositPayment.payment || !!getDepositPayment.pending) {
          return cbk();
        }

        // Exit early when it is too late to pay or ask for the deposit
        if (!!checkTimeout.is_late) {
          return cbk();
        }

        const request = responseDetails.deposit_request;

        if (!!args.is_external_funding && !!args.is_loop_service) {
          args.emitter.emit('update', {external_pay_deposit_request: request});

          return cbk();
        }

        // Exit early when using the Lightning Loop service
        if (!!args.is_loop_service) {
          return pay({
            request,
            max_fee: args.max_fee_deposit,
            lnd: args.lnd,
          },
          err => {
            if (!!err) {
              return cbk([503, 'UnexpectedErrorOnDepositPayment', {err}]);
            }

            return cbk();
          });
        }

        return asyncRace([
          // Don't bother waiting for the deposit to be taken
          cbk => {
            // Exit early when using explorer API
            if (!!args.request) {
              return findDeposit({
                after: startHeight,
                confirmations: confs,
                network: getNetwork.network,
                output_script: swap.output_script,
                poll_interval_ms: pollInterval[getNetwork.network],
                request: args.request,
                timeout: deadline.remaining_ms,
                tokens: requestDetails.tokens,
              },
              cbk);
            }

            // Look for the HTLC output on chain
            return findConfirmedOutput({
              lnd: args.lnd,
              min_confirmations: confs,
              output_script: swap.output_script,
              start_height: startHeight,
              timeout_ms: deadline.remaining_ms,
              tokens: requestDetails.tokens,
            },
            cbk);
          },

          // Pay to the deposit invoice
          cbk => {
            // The deposit will include the cooperative key for top level key
            const privateKey = hexAsBuffer(requestDetails.coop_private_key);

            const id = responseDetails.coop_private_key_hash;
            const {request} = responseDetails;

            const to = parsePaymentRequest({request});

            args.emitter.emit('update', {paying_execution: id});

            return payViaPaymentDetails({
              id,
              cltv_delta: to.cltv_delta,
              destination: to.destination,
              features: to.features,
              incoming_peer: responseDetails.incoming_peer || undefined,
              lnd: args.lnd,
              max_fee: args.max_fee_deposit,
              messages: [{
                type: typePayMetadata,
                value: bufferAsHex(publicKeyFor(privateKey)),
              }],
              mtokens: responseDetails.deposit_mtokens,
              payment: responseDetails.deposit_payment,
              routes: to.routes,
            },
            err => {
              // Exit early when there is no error paying the deposit
              if (!err) {
                return cbk();
              }

              const [, message] = err;

              // Exit early and ignore rejections from the destination
              if (message === 'PaymentRejectedByDestination') {
                return cbk();
              }

              return cbk(err);
            });
          },
        ],
        cbk);
      }],

      // Find the output on chain
      findOutput: [
        'checkCosts',
        'checkTimeout',
        'deadline',
        'getNetwork',
        'requestDetails',
        'startHeight',
        'swap',
        ({deadline, getNetwork, requestDetails, startHeight, swap}, cbk) =>
      {
        const confs = confsFor(args.min_confirmations, getNetwork.network);
        const [, key] = decompileScript(swap.output_script);
        const outputScript = swap.output_script;
        const prefix = bech32Prefixes[getNetwork.network];

        const {address} = encodeBech32Address({
          prefix,
          program: key,
          version: witnessVersionTaproot,
        });

        args.emitter.emit('update', {
          waiting_for_chain_funding: address,
          required_confirmations: confs,
        });

        if (!!args.request) {
          return findDeposit({
            after: startHeight,
            confirmations: confs,
            network: getNetwork.network,
            output_script: outputScript,
            poll_interval_ms: pollInterval[getNetwork.network],
            request: args.request,
            timeout: deadline.remaining_ms,
            tokens: requestDetails.tokens,
          },
          cbk);
        }

        return findConfirmedOutput({
          lnd: args.lnd,
          min_confirmations: confs,
          output_script: outputScript,
          start_height: startHeight,
          timeout_ms: deadline.remaining_ms,
          tokens: requestDetails.tokens,
        },
        (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          return cbk(null, {
            confirm_height: res.confirmation_height,
            transaction_id: res.transaction_id,
            transaction_vout: res.transaction_vout,
          });
        });
      }],

      // Check the found output to make sure it's valid for the swap
      checkOutput: [
        'deadline',
        'findOutput',
        ({deadline, findOutput}, cbk) =>
      {
        args.emitter.emit('update', findOutput);

        // Make sure the HTLC isn't funded from a cb output to avoid maturity
        if (findOutput.is_coinbase) {
          return cbk([501, 'CoinbaseSwapFundingUnsupported']);
        }

        // Make sure the confirmation height is before the deadline
        if (findOutput.confirm_height >= deadline.max_reveal_height) {
          return cbk([503, 'SwapConfirmedTooLateToCompleteOffChain']);
        }

        return cbk();
      }],

      // Check that there is still time to sweep before the secret is revealed
      checkReveal: [
        'checkOutput',
        'deadline',
        'getPushPayment',
        'responseDetails',
        ({deadline, getPushPayment, responseDetails}, cbk) =>
      {
        // The height is looked up again, as funding can take long to confirm
        return getHeight({lnd: args.lnd}, (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          // Exit early when there is time to sweep before the timeout
          if (res.current_block_height < deadline.max_reveal_height) {
            return cbk();
          }

          // Exit early when the secret is out, as the funds have to be swept
          if (!!getPushPayment.is_pushed) {
            return cbk();
          }

          const {request} = responseDetails;

          const {id} = parsePaymentRequest({request});

          return getPayment({id, lnd: args.lnd}, (err, res) => {
            // Exit early when the funding was taken, which took the secret
            if (!err && !!res.is_confirmed) {
              return cbk();
            }

            // A secret revealed now could be used off-chain while the
            // funds are refunded on-chain at the timeout
            return cbk([503, 'TooLateToRevealSwapSecretBeforeTimeout']);
          });
        });
      }],

      // Generate claim transactions
      claimTxs: [
        'checkOutput',
        'createAddress',
        'deadline',
        'findOutput',
        'getFeeRate',
        'getNetwork',
        'requestDetails',
        'swap',
        ({
          createAddress,
          deadline,
          findOutput,
          getFeeRate,
          getNetwork,
          requestDetails,
          swap,
        },
        cbk) =>
      {
        const period = deadline.max_reveal_height - findOutput.confirm_height;
        const rates = {};
        const startRate = getFeeRate.tokens_per_vbyte;

        const multiplier = maxClaimMultiple(startRate, requestDetails.tokens);

        const feeRates = times(period).map(blocks => {
          const {rate} = confirmationFee({
            multiplier,
            before: deadline.max_reveal_height - findOutput.confirm_height,
            cursor: blocks,
            fee: startRate,
          });

          const feeRate = floor(rate);

          return {rate: feeRate, height: findOutput.confirm_height + blocks};
        });

        const claims = feeRates.map(({rate, height}) => {
          const {transaction} = taprootClaimTransaction({
            block_height: height - fuzzTimelock,
            claim_script: swap.claim_script,
            external_key: swap.external_key,
            fee_tokens_per_vbyte: rate,
            internal_key: swap.internal_key,
            network: getNetwork.network,
            output_script: swap.output_script,
            private_key: requestDetails.solo_private_key,
            script_branches: swap.script_branches,
            secret: requestDetails.secret,
            sends: [],
            sweep_address: createAddress.address,
            tokens: requestDetails.tokens,
            transaction_id: findOutput.transaction_id,
            transaction_vout: findOutput.transaction_vout,
          });

          if (!!rates[rate]) {
            return;
          }

          rates[rate] = true;

          return {height, transaction};
        });

        return cbk(null, claims.filter(n => !!n));
      }],

      // Sign claim transactions
      signClaims: [
        'claimTxs',
        'requestDetails',
        'swap',
        ({claimTxs, requestDetails, swap}, cbk) =>
      {
        // Exit early when using a direct private key
        if (!!requestDetails.solo_private_key) {
          return cbk(null, claimTxs);
        }

        args.emitter.emit('update', {signing_unilateral_claim_tx: true});

        return asyncMap(claimTxs, ({height, transaction}, cbk) => {
          return signTransaction({
            transaction,
            inputs: [{
              key_family: family,
              key_index: requestDetails.key_index,
              output_script: swap.output_script,
              output_tokens: requestDetails.tokens,
              sighash: sighashDefault,
              vin: sweepInputIndex,
              witness_script: swap.claim_script,
            }],
            lnd: args.lnd,
          },
          (err, res) => {
            if (!!err) {
              return cbk(err);
            }

            const [signature] = res.signatures;

            const {block} = controlBlock({
              internal_key: swap.internal_key,
              external_key: swap.external_key,
              leaf_script: swap.claim_script,
              script_branches: swap.script_branches,
            });

            const witness = [
              requestDetails.secret,
              signature,
              swap.claim_script,
              block,
            ];

            const tx = componentsOfTransaction({transaction});

            // Add the signature to the sweep
            const signed = transactionFromComponents({
              inputs: tx.inputs.map(input => ({
                witness,
                id: input.id,
                script: input.script,
                sequence: input.sequence,
                vout: input.vout,
              })),
              locktime: tx.locktime,
              outputs: tx.outputs,
              version: tx.version,
            });

            return cbk(null, {height, transaction: signed.transaction});
          });
        },
        cbk);
      }],

      // Emit every signed claim before a claim can release the secret
      emitClaims: [
        'requestDetails',
        'signClaims',
        ({requestDetails, signClaims}, cbk) =>
      {
        // The fee rate is what the signed claim pays, after any fee cap
        const claims = signClaims.map(({height, transaction}) => {
          const {outputs} = componentsOfTransaction({transaction});
          const {vsize} = sizeOfTransaction({transaction});

          const outputTokens = sumOf(outputs.map(n => n.tokens));

          const fee = requestDetails.tokens - outputTokens;

          return {height, transaction, fee_rate: fee / vsize};
        });

        // Claims have their own event so update listeners don't get them all
        args.emitter.emit('unilateral_claims', {claims});

        return cbk();
      }],

      // Push the preimage to allow for a cooperative swap
      pushPreimage: [
        'checkReveal',
        'emitClaims',
        'findOutput',
        'loopService',
        'requestDetails',
        'responseDetails',
        'signClaims',
        asyncReflect(({
          loopService,
          requestDetails,
          responseDetails,
          signClaims,
        },
        cbk) =>
      {
        const [{transaction}] = signClaims;

        args.emitter.emit('update', {unilateral_claim_tx: transaction});

        // Exit early when pushing the preimage to the Lightning Loop service
        if (!!args.is_loop_service) {
          args.emitter.emit('update', {releasing_funds: true});

          return pushSecret({
            metadata: loopService.metadata,
            secret: requestDetails.secret,
            service: loopService.service,
          },
          err => {
            if (!!err) {
              return cbk([503, 'UnexpectedErrorPushingSwapSecret', {err}]);
            }

            return cbk();
          });
        }

        // Exit early when performing an uncooperative spend swap
        if (!!args.is_uncooperative) {
          return cbk();
        }

        const privateKey = requestDetails.coop_private_key;
        const to = parsePaymentRequest({request: responseDetails.request});

        const pubKey = publicKeyFor(hexAsBuffer(privateKey));

        const id = sha256(pubKey);

        args.emitter.emit('update', {requesting_cooperative_swap: id});

        return payViaPaymentDetails({
          id,
          cltv_delta: to.cltv_delta,
          destination: to.destination,
          features: to.features,
          lnd: args.lnd,
          max_fee: defaultMaxPreimagePushFee,
          payment: responseDetails.push,
          routes: to.routes,
          tokens: tokensForPushPreimage,
          messages: [{type: typePayMetadata, value: requestDetails.secret}],
        },
        err => {
          const [, message] = err;

          if (message !== messageRejected) {
            return cbk([503, 'ExpectedRejectedPaymentFromDestination']);
          }

          args.emitter.emit('update', {coop_request_received: to.destination});

          return cbk();
        });
      })],

      // Get the cooperative key from the settled deposit payment
      findCoopKey: [
        'pushPreimage',
        'responseDetails',
        asyncReflect(({responseDetails}, cbk) =>
      {
        // Exit early when not needing the coop key for Lightning Loop request
        if (!!args.is_loop_service) {
          return cbk();
        }

        // Exit early not pursuing a cooperative swap flow
        if (!!args.is_avoiding_broadcast || !!args.is_uncooperative) {
          return cbk();
        }

        const id = responseDetails.coop_private_key_hash;

        // Listen for the preimage to arrive from the deposit
        const sub = subscribeToPastPayment({id, lnd: args.lnd});

        // The deposit is expected to resolve after the preimage is pushed
        const timeout = setTimeout(() => {
          sub.removeAllListeners();

          return cbk([503, 'TimedOutWaitingForCooperativeKey']);
        },
        defaultDepositSettleTimeoutMs);

        const done = (err, res) => {
          clearTimeout(timeout);

          sub.removeAllListeners();

          return cbk(err, res);
        };

        // Wait for the deposit to clear
        sub.on('confirmed', ({secret}) => done(null, secret));

        sub.on('error', err => {
          return done([503, 'FailedToFindDepositPayment', {err}]);
        });

        return;
      })],

      // Generate cooperative sweep transactions
      coopTx: [
        'branches',
        'createAddress',
        'deadline',
        'findCoopKey',
        'findOutput',
        'getClaimKey',
        'getFeeRate',
        'getNetwork',
        'loopService',
        'payToDeposit',
        'requestDetails',
        'responseDetails',
        'swap',
        asyncReflect(({
          branches,
          createAddress,
          deadline,
          findCoopKey,
          findOutput,
          getClaimKey,
          getFeeRate,
          getNetwork,
          loopService,
          requestDetails,
          responseDetails,
          swap,
        },
        cbk) =>
      {
        // Exit early when not expecting a cooperative sweep
        if (!!args.is_avoiding_broadcast || !!args.is_uncooperative) {
          return cbk();
        }

        const period = deadline.max_reveal_height - findOutput.confirm_height;
        const rates = {};
        const startRate = getFeeRate.tokens_per_vbyte;

        const multiplier = maxCoopMultiple(startRate, requestDetails.tokens);

        const feeRates = times(period).map(blocks => {
          const {rate} = confirmationFee({
            multiplier,
            before: deadline.max_reveal_height - findOutput.confirm_height,
            cursor: blocks,
            fee: startRate,
          });

          return {
            height: findOutput.confirm_height + blocks,
            rate: floor(rate),
          };
        });

        // Exit early when using MuSig2 with Loop service
        if (!!args.is_loop_service) {
          args.emitter.emit('update', {requesting_coop_signatures: true});

          return asyncMapSeries(feeRates, ({height, rate}, cbk) => {
            // Exit early when this rate is already signed for
            if (!!rates[rate]) {
              return cbk();
            }

            // Skip signing for this rate in the future
            rates[rate] = true;

            return getLoopCoopSignedTransaction({
              fee_tokens_per_vbyte: rate,
              funding_hash: responseDetails.funding_hash,
              funding_payment: responseDetails.funding_payment,
              key_family: family,
              key_index: requestDetails.key_index,
              lnd: args.lnd,
              metadata: loopService.metadata,
              network: getNetwork.network,
              output_script: swap.output_script,
              public_keys: [
                getClaimKey.public_key,
                responseDetails.refund_public_key,
              ],
              root_hash: branches.hash,
              script_branches: swap.script_branches,
              service: loopService.service,
              sweep_address: createAddress.address,
              tokens: requestDetails.tokens,
              transaction_id: findOutput.transaction_id,
              transaction_vout: findOutput.transaction_vout,
            },
            (err, res) => {
              if (!!err) {
                return cbk([503, 'UnexpecctedErrorGettingCoopSign', {err}]);
              }

              return cbk(null, {height, transaction: res.transaction});
            });
          },
          (err, res) => {
            if (!!err) {
              return cbk(err);
            }

            return cbk(null, res.filter(n => !!n));
          });
        }

        if (!findCoopKey.value) {
          return cbk([503, 'FailedToFindCoopKey']);
        }

        const partnerKey = findCoopKey.value;

        const privateKeysHex = [requestDetails.coop_private_key, partnerKey];

        const privateKeys = privateKeysHex.map(hexAsBuffer);

        const coopKey = publicKeyFor(from(privateAdd(...privateKeys)));

        const coopPrivateKey = hexAsBuffer(requestDetails.coop_private_key);

        const jointPublicKey = pointAdd(
          publicKeyFor(coopPrivateKey),
          hexAsBuffer(responseDetails.coop_public_key)
        );

        // The public key from the private keys should be the combined pubkeys
        if (!coopKey.equals(from(jointPublicKey))) {
          return cbk([503, 'ReceivedIncorrectPrivateCoopKey']);
        }

        // Derive sweep transactions at different fee rates
        const coop = feeRates.map(({height, rate}) => {
          const {transaction} = taprootCoopTransaction({
            fee_tokens_per_vbyte: rate,
            network: getNetwork.network,
            output_script: swap.output_script,
            private_keys: privateKeysHex,
            script_branches: swap.script_branches,
            sweep_address: createAddress.address,
            tokens: requestDetails.tokens,
            transaction_id: findOutput.transaction_id,
            transaction_vout: findOutput.transaction_vout,
          });

          return {height, transaction};
        });

        const [{transaction}] = coop;

        args.emitter.emit('update', {cooperative_claim_tx: transaction});

        return cbk(null, coop);
      })],

      // Sweeps to publish
      sweeps: [
        'coopTx',
        'findOutput',
        'signClaims',
        'swap',
        ({coopTx, findOutput, signClaims, swap}, cbk) =>
      {
        return cbk(null, {
          confirm_height: findOutput.confirm_height,
          output_script: swap.output_script,
          transactions: coopTx.value || signClaims,
          transaction_id: findOutput.transaction_id,
          transaction_vout: findOutput.transaction_vout,
        });
      }],

      // Publish the sweeps
      publish: [
        'findOutput',
        'getNetwork',
        'requestDetails',
        'swap',
        'sweeps',
        ({findOutput, getNetwork, requestDetails, swap, sweeps}, cbk) =>
      {
        // Exit early when avoiding broadcast of the sweep
        if (!!args.is_avoiding_broadcast) {
          return cbk();
        }

        const subBlocks = subscribeToBlocks({lnd: args.lnd});

        const subSpend = subscribeToSpend({
          delay_ms: pollInterval[getNetwork.network],
          lnd: args.lnd,
          min_height: findOutput.confirm_height - fuzzBlocks,
          network: getNetwork.network,
          output_script: swap.output_script,
          request: args.request,
          transaction_id: findOutput.transaction_id,
          transaction_vout: findOutput.transaction_vout,
        });

        const done = (err, res) => {
          subBlocks.removeAllListeners();
          subSpend.removeAllListeners();

          return cbk(err, res);
        };

        const [start] = sweeps.transactions;

        // Broadcast sweeps into a block
        subBlocks.on('block', block => {
          const broadcast = sweeps.transactions.filter(sweep => {
            return sweep.height <= block.height;
          });

          if (!broadcast.length) {
            return;
          }

          const [{transaction}] = broadcast.reverse();

          const {outputs} = componentsOfTransaction({transaction});

          const outputTokens = sumOf(outputs.map(n => n.tokens));

          const fee = requestDetails.tokens - outputTokens;
          const {vsize} = sizeOfTransaction({transaction});

          args.emitter.emit('update', {
            blocks_until_potential_funds_forfeit: swap.timeout - block.height,
            broadcasting_fee_rate: fee / vsize,
            broadcasting_tx_to_resolve_swap: transaction,
            broadcasting_tx_id: idForTransaction({transaction}).id,
          });

          return broadcastChainTransaction({
            transaction,
            lnd: args.lnd,
          },
          err => {});
        });

        subBlocks.on('error', err => done(err));

        // Look for the sweep to confirm
        subSpend.on('confirmation', ({transaction}) => {
          const spend = isRefundSpend({
            transaction,
            transaction_id: findOutput.transaction_id,
            transaction_vout: findOutput.transaction_vout,
          });

          // Exit early when the funds were taken back at the timeout
          if (!!spend.is_refund) {
            return done([503, 'SwapFundsRefundedAtTimeout', {transaction}]);
          }

          const {outputs} = componentsOfTransaction({transaction});

          const outputTokens = sumOf(outputs.map(n => n.tokens));

          const fee = requestDetails.tokens - outputTokens;

          const {vsize} = sizeOfTransaction({transaction});

          return done(null, {fee: fee, rate: fee / vsize});
        });

        subSpend.on('error', err => done(err));

        return;
      }],

      // Get the funding payment if a funding payment was made
      getFunding: ['responseDetails', 'publish', ({responseDetails}, cbk) => {
        const {id} = parsePaymentRequest({request: responseDetails.request});

        return getPayment({id, lnd: args.lnd}, cbk);
      }],

      // Get the execution payment to see what was paid and what fee
      getDeposit: ['responseDetails', 'publish', ({responseDetails}, cbk) => {
        return getPayment({
          id: responseDetails.deposit_id,
          lnd: args.lnd,
        },
        cbk);
      }],

      // Summarize swap
      summary: [
        'getFunding',
        'getDeposit',
        'publish',
        'requestDetails',
        ({getFunding, getDeposit, publish, requestDetails}, cbk) =>
      {
        const deposit = getDeposit.payment || {};
        const funding = getFunding.payment || {};

        const paid = [deposit.tokens, funding.tokens].filter(n => !!n);
        const routing = [deposit.fee, funding.fee].filter(n => !!n);

        const destinationFee = sumOf(paid) - requestDetails.tokens;

        const allFees = destinationFee + sumOf(routing) + publish.fee;

        return cbk(null, {
          paid_chain_fee: publish.fee,
          paid_execution_routing_fee: deposit.fee || undefined,
          paid_funding_routing_fee: funding.fee || undefined,
          paid_swap_fee: destinationFee || undefined,
          tokens: requestDetails.tokens,
          total_fee: allFees,
          total_fee_rate: ppmRate(allFees, requestDetails.tokens),
          transaction_fee_rate: publish.rate,
        });
      }],
    },
    returnResult({reject, resolve, of: 'summary'}, cbk));
  });
};
