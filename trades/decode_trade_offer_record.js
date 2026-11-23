const {parseOffer} = require('invoices');

const {callOrThrow} = require('./../offers');
const {decodeRecords} = require('./../service_records');
const {decodeSafeNumber} = require('./../service_records');
const decodeSecretEntry = require('./decode_secret_entry');
const {decodeServiceRecord} = require('./../service_records');
const {hasUnknownEvenRecord} = require('./../offers');
const {hexAsList} = require('./../service_records');
const {knownRecordTypes} = require('./known_record_types');
const {maxKeyIndex} = require('./constants');
const {minPathIdBytes} = require('./constants');
const {tradeRecordVersion} = require('./constants');
const {tradeSecretServiceType} = require('./constants');
const {typeRecordCreatedAt} = require('./constants');
const {typeRecordKeyIndex} = require('./constants');
const {typeRecordMaxRequests} = require('./constants');
const {typeRecordMaxUnpaid} = require('./constants');
const {typeRecordOffer} = require('./constants');
const {typeRecordPathIds} = require('./constants');
const {typeRecordSecrets} = require('./constants');

const error = 'ExpectedSafeNumberInTradeRecord';
const findRecord = (records, type) => records.find(n => n.type === type);
const isPathId = n => n.length / 2 >= minPathIdBytes;
const isUnique = items => new Set(items).size === items.length;
const secondsAsDate = n => new Date(n * 1e3).toISOString();

/** Decode a trade secret service record

  The record is opened with the record key, which checks it was made by this
  node, and is checked to be a trade secret service record with a version
  that is supported. Unknown odd records are ignored.

  {
    key: <Record Key Hex String>
    record: <Trade Service Record Hex String>
  }

  @throws
  <Error>

  @returns
  {
    created_at: <Trade Created At ISO 8601 Date String>
    key_index: <Derived Signing Key Index Number>
    [max_requests_per_hour]: <Maximum Requests Answered Per Hour Number>
    [max_unpaid_invoices_per_hour]: <Maximum Unpaid Invoices Per Hour Number>
    offer: <BOLT 12 Trade Offer String>
    path_ids: [<Offer Blinded Path Identifier Hex String>]
    secrets: [{
      [expires_at]: <Secret Expires At ISO 8601 Date String>
      secret: <Trade Secret Text String>
    }]
  }
*/
module.exports = ({key, record}) => {
  const {data, type, version} = decodeServiceRecord({key, record});

  if (type !== tradeSecretServiceType) {
    throw new Error('ExpectedTradeSecretServiceRecord');
  }

  // A different version is not compatible with this version
  if (version !== tradeRecordVersion) {
    throw new Error('UnsupportedTradeSecretServiceRecordVersion');
  }

  const fields = callOrThrow({
    error: 'ExpectedTlvStreamTradeRecordData',
    method: () => decodeRecords({encoded: data}).records,
  });

  const unknown = hasUnknownEvenRecord({
    known: knownRecordTypes,
    records: fields,
  });

  // Unknown even records cannot be ignored
  if (unknown.is_unknown_even) {
    throw new Error('UnexpectedUnknownRequiredRecordInTradeRecord');
  }

  const createdAt = findRecord(fields, typeRecordCreatedAt);
  const keyIndex = findRecord(fields, typeRecordKeyIndex);
  const maxRequests = findRecord(fields, typeRecordMaxRequests);
  const maxUnpaid = findRecord(fields, typeRecordMaxUnpaid);
  const offer = findRecord(fields, typeRecordOffer);
  const pathIds = findRecord(fields, typeRecordPathIds);
  const secrets = findRecord(fields, typeRecordSecrets);

  if (!offer || !keyIndex || !pathIds || !secrets || !createdAt) {
    throw new Error('ExpectedTradeFieldsInTradeRecord');
  }

  // Numbers in a trade record are safe numbers
  const asNumber = n => decodeSafeNumber({error, encoded: n.value}).number;

  // The signing key index is below 2^31, so it is a valid key index
  if (asNumber(keyIndex) > maxKeyIndex) {
    throw new Error('ExpectedKeyIndexBelowMaximumInTradeRecord');
  }

  const ids = hexAsList({encoded: pathIds.value}).items;

  if (!ids.length) {
    throw new Error('ExpectedPathIdsInTradeRecord');
  }

  // A path id that is too short could be guessed
  if (!ids.every(isPathId)) {
    throw new Error('ExpectedPathIdsOfAtLeast16BytesInTradeRecord');
  }

  // The secrets are a list of entries, each after its length
  const items = callOrThrow({
    error: 'ExpectedTradeSecretsListInTradeRecord',
    method: () => hexAsList({encoded: secrets.value}).items,
  });

  if (!items.length) {
    throw new Error('ExpectedTradeSecretsInTradeRecord');
  }

  const entries = items.map(encoded => decodeSecretEntry({encoded}));

  const texts = entries.map(n => n.secret);

  // A secret is sold once, so it is in the record once
  if (!isUnique(texts)) {
    throw new Error('ExpectedUniqueTradeSecretsInTradeRecord');
  }

  // The offer is kept as its TLV stream bytes
  const offerString = callOrThrow({
    error: 'ExpectedValidOfferInTradeRecord',
    method: () => parseOffer({encoded: offer.value}).offer,
  });

  // A limit is at least one
  const asLimit = record => {
    if (!asNumber(record)) {
      throw new Error('ExpectedPositiveLimitInTradeRecord');
    }

    return asNumber(record);
  };

  return {
    created_at: secondsAsDate(asNumber(createdAt)),
    key_index: asNumber(keyIndex),
    max_requests_per_hour: !maxRequests ? undefined : asLimit(maxRequests),
    max_unpaid_invoices_per_hour: !maxUnpaid ? undefined : asLimit(maxUnpaid),
    offer: offerString,
    path_ids: ids,
    secrets: entries,
  };
};
