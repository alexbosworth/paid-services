const {createUnsignedInvoiceRequest} = require('invoices');
const {isPoint} = require('tiny-secp256k1');
const {parseOffer} = require('invoices');

const addRequestRecords = require('./add_request_records');
const {convertedPriceMarginBasisPoints} = require('./constants');
const issuerPath = require('./issuer_path');
const {maxExperimentalRequestType} = require('./constants');
const {minExperimentalRequestType} = require('./constants');

const basisPoints = BigInt(10000);
const highest = n => highestFor(BigInt(n)).toString();
const highestFor = n => n * (basisPoints + margin) / basisPoints;
const {isArray} = Array;
const isConverted = n => n === undefined || isMtokens(n);
const isExperimental = n => isTypeAtLeast(n) && isTypeAtMost(n);
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})*$/i.test(n);
const isKey = n => /^[0-9a-f]{66}$/i.test(n) && isPoint(Buffer.from(n, 'hex'));
const isMtokens = n => typeof n === 'string' && /^[1-9]\d*$/.test(n);
const isName = n => typeof n === 'string' && /^[\w.-]+@[\w.-]+$/.test(n);
const isRecord = n => !!n && isType(n.type) && isHex(n.value);
const isType = n => typeof n === 'string' && /^\d+$/.test(n);
const isTypeAtLeast = n => BigInt(n.type) >= BigInt(minExperimentalRequestType);
const isTypeAtMost = n => BigInt(n.type) <= BigInt(maxExperimentalRequestType);
const margin = BigInt(convertedPriceMarginBasisPoints);

/** Make an unsigned BOLT 12 invoice request for an offer, with a payer id

  `mtokens` defaults to the offer amount, and is required when the offer has
  no amount. An offer with an amount in a currency needs `converted_mtokens`,
  the offer amount converted to millitokens at the payer's rate. Its request
  has no amount, unless `mtokens` is given, so the recipient converts the
  price, and the invoice can be for at most 2% over `converted_mtokens`.

  Give the `bip353_name` that the offer was found with, as BOLT 12 requires,
  so that the recipient knows which name was used

  More `records` can be added to the request, in the experimental range of
  invoice requests, like for a protocol that the recipient knows

  Sign `root` with `tag` as the tagged hash tag, with the key of `payer_id`,
  and give the signature to `createSignedInvoiceRequest` to finish the request

  The request is sent over the `paths`: the paths of the offer, or a path to
  the issuer id of an offer that has no paths, as BOLT 12 requires

  {
    [bip353_name]: <BIP 353 Human Readable Name Offer Was Found With String>
    [converted_mtokens]: <Currency Offer Amount In Millitokens String>
    [mtokens]: <Millitokens to Pay String>
    network: <Network Name String>
    offer: <BOLT 12 Offer String>
    payer_id: <Payer Public Key Hex String>
    [payer_note]: <Payer Note String>
    [records]: [{
      type: <Invoice Request Experimental Record Type Number String>
      value: <Record Value Hex String>
    }]
  }

  @throws
  <Error>

  @returns
  {
    [description]: <Offer Description String>
    encoded: <Unsigned Invoice Request TLV Stream Hex String>
    [max_mtokens]: <Most Millitokens Invoice Can Be For String>
    [mtokens]: <Requested Millitokens String>
    paths: [{
      hops: [{
        encrypted_data: <Encrypted Recipient Data Hex String>
        relay_key: <Blinded Relaying Node Public Key Hex String>
      }]
      [introduction_edge]: <Introduction Node Edge Format Channel Id String>
      [introduction_node]: <Introduction Node Public Key Hex String>
      key: <First Hop Path Key Public Key Hex String>
    }]
    root: <Merkle Root Hash To Sign Hex String>
    tag: <Signature Tagged Hash Tag String>
  }
*/
module.exports = args => {
  if (args.bip353_name !== undefined && !isName(args.bip353_name)) {
    throw new Error('ExpectedUserAtDomainBip353NameToPayOffer');
  }

  if (!isConverted(args.converted_mtokens)) {
    throw new Error('ExpectedPositiveConvertedMillitokensToPayOffer');
  }

  if (args.mtokens !== undefined && !isMtokens(args.mtokens)) {
    throw new Error('ExpectedPositiveMillitokensToPayOffer');
  }

  if (!args.network) {
    throw new Error('ExpectedNetworkToPayOffer');
  }

  if (!isKey(args.payer_id)) {
    throw new Error('ExpectedPayerIdPublicKeyToPayOffer');
  }

  if (!!args.records && !isArray(args.records)) {
    throw new Error('ExpectedArrayOfRecordsToPayOffer');
  }

  if (!(args.records || []).every(isRecord)) {
    throw new Error('ExpectedRecordsOfTypesAndHexValuesToPayOffer');
  }

  // Records that are added are in the experimental range of requests
  if (!(args.records || []).every(isExperimental)) {
    throw new Error('ExpectedExperimentalRecordTypesToPayOffer');
  }

  // Exit early when the offer cannot be read
  try {
    parseOffer({offer: args.offer});
  } catch (err) {
    throw new Error('ExpectedValidOfferToPay');
  }

  const details = parseOffer({offer: args.offer});

  if (details.is_expired) {
    throw new Error('ExpectedUnexpiredOfferToPay');
  }

  if (!details.networks.includes(args.network)) {
    throw new Error('ExpectedOfferForNetworkToPay');
  }

  // Requests for a quantity are not supported
  if (details.max_quantity !== undefined) {
    throw new Error('ExpectedOfferWithoutQuantityToPay');
  }

  // An amount in a currency needs an exchange rate, which the caller gives
  if (!!details.currency && !args.converted_mtokens) {
    throw new Error('UnsupportedCurrencyAmountInOfferToPay');
  }

  // The offer amount of an offer with a currency is its converted amount
  const offerMtokens = details.mtokens || args.converted_mtokens;

  // An offer in a currency is asked for without an amount, so the recipient
  // converts its price, unless the payer chooses an amount
  const amount = args.mtokens || (!details.currency ? offerMtokens : undefined);

  // An offer without an amount is paid the amount the payer chooses
  if (!amount && !details.currency) {
    throw new Error('ExpectedMillitokensToPayOfferWithoutAmount');
  }

  // An offer with an amount is paid at least that amount
  if (!!amount && !!offerMtokens && BigInt(amount) < BigInt(offerMtokens)) {
    throw new Error('ExpectedAtLeastOfferAmountToPayOffer');
  }

  // A request is sent over the offer paths, or to the issuer id without them
  const paths = details.paths || [issuerPath({id: details.issuer_id})];

  const unsigned = createUnsignedInvoiceRequest({
    bip353_name: args.bip353_name,
    mtokens: amount,
    network: args.network,
    offer: args.offer,
    payer_id: args.payer_id,
    payer_note: args.payer_note,
  });

  // The recipient of an offer in a currency chooses the amount, up to a
  // margin over the payer's own conversion
  const isConverting = !!details.currency && !amount;

  const request = {
    paths,
    description: details.description,
    max_mtokens: isConverting ? highest(args.converted_mtokens) : undefined,
    mtokens: amount,
    tag: unsigned.tag,
  };

  // Exit early when no records are added to the request
  if (!args.records) {
    return {...request, encoded: unsigned.encoded, root: unsigned.root};
  }

  // Records that are added change the Merkle root that the signature signs
  const added = addRequestRecords({
    encoded: unsigned.encoded,
    records: args.records,
  });

  return {...request, encoded: added.encoded, root: added.root};
};
