const {encodeTlvStream} = require('bolt01');
const {parseOffer} = require('invoices');

const {callOrThrow} = require('./../offers');
const encodeSecretEntry = require('./encode_secret_entry');
const {encodeServiceRecord} = require('./../service_records');
const {listAsHex} = require('./../service_records');
const {maxKeyIndex} = require('./constants');
const {maxTradeSecretBytes} = require('./constants');
const {minPathIdBytes} = require('./constants');
const {numberAsTruncated} = require('./../service_records');
const {tradeRecordVersion} = require('./constants');
const {tradeSecretServiceType} = require('./constants');
const {typeRecordCreatedAt} = require('./constants');
const {typeRecordKeyIndex} = require('./constants');
const {typeRecordMaxRequests} = require('./constants');
const {typeRecordMaxUnpaid} = require('./constants');
const {typeRecordOffer} = require('./constants');
const {typeRecordPathIds} = require('./constants');
const {typeRecordSecrets} = require('./constants');

const asSeconds = date => Math.floor(new Date(date).getTime() / 1e3);
const asEntry = n => encodeSecretEntry(n).encoded;
const asSecrets = entries => listAsHex({items: entries.map(asEntry)}).encoded;
const byteLength = text => Buffer.byteLength(text, 'utf8');
const {isArray} = Array;
const isDate = n => !!n && !Number.isNaN(new Date(n).getTime());
const isExpiry = n => n.expires_at === undefined || isDate(n.expires_at);
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const isKeyIndex = n => Number.isSafeInteger(n) && n >= 0 && n <= maxKeyIndex;
const isLimit = n => n === undefined || (Number.isSafeInteger(n) && n > 0);
const isLongPathId = n => n.length / 2 >= minPathIdBytes;
const isSecret = n => typeof n === 'string' && !!n;
const isShort = n => byteLength(n) <= maxTradeSecretBytes;
const isUnique = items => new Set(items).size === items.length;
const secretOf = n => !!n ? n.secret : undefined;
const truncated = number => numberAsTruncated({number}).encoded;

/** Encode a trade secret service record

  The record is a service record of the trade secret service type. Its data
  is a TLV stream of the offer, its secrets, and what is needed to service
  it. A `salt` is only for making test vectors.

  {
    created_at: <Trade Created At ISO 8601 Date String>
    key: <Record Key Hex String>
    key_index: <Derived Signing Key Index Number>
    [max_requests_per_hour]: <Maximum Requests Answered Per Hour Number>
    [max_unpaid_invoices_per_hour]: <Maximum Unpaid Invoices Per Hour Number>
    offer: <BOLT 12 Trade Offer String>
    path_ids: [<Offer Blinded Path Identifier Hex String>]
    record_key_index: <Record Key Index Number>
    [salt]: <Salt Hex String>
    secrets: [{
      [expires_at]: <Secret Expires At ISO 8601 Date String>
      secret: <Trade Secret Text String>
    }]
  }

  @throws
  <Error>

  @returns
  {
    record: <Trade Service Record Hex String>
  }
*/
module.exports = args => {
  if (!isDate(args.created_at)) {
    throw new Error('ExpectedCreatedAtDateToEncodeTradeRecord');
  }

  if (!isKeyIndex(args.key_index)) {
    throw new Error('ExpectedKeyIndexToEncodeTradeRecord');
  }

  if (!isLimit(args.max_requests_per_hour)) {
    throw new Error('ExpectedPositiveMaxRequestsToEncodeTradeRecord');
  }

  if (!isLimit(args.max_unpaid_invoices_per_hour)) {
    throw new Error('ExpectedPositiveMaxUnpaidToEncodeTradeRecord');
  }

  if (!args.offer || typeof args.offer !== 'string') {
    throw new Error('ExpectedOfferToEncodeTradeRecord');
  }

  if (!isArray(args.path_ids) || !args.path_ids.length) {
    throw new Error('ExpectedPathIdsToEncodeTradeRecord');
  }

  // Path ids are at least 16 random bytes, so they cannot be guessed
  if (!args.path_ids.every(n => isHex(n) && isLongPathId(n))) {
    throw new Error('ExpectedPathIdsOfAtLeast16BytesToEncodeTradeRecord');
  }

  if (!isArray(args.secrets) || !args.secrets.length) {
    throw new Error('ExpectedTradeSecretsToEncodeTradeRecord');
  }

  const texts = args.secrets.map(secretOf);

  if (!texts.every(isSecret)) {
    throw new Error('ExpectedTradeSecretToEncodeTradeRecord');
  }

  if (!texts.every(isShort)) {
    throw new Error('ExpectedTradeSecretOfAtMost100BytesToEncodeTradeRecord');
  }

  // A secret is sold once, so it is in the record once
  if (!isUnique(texts)) {
    throw new Error('ExpectedUniqueTradeSecretsToEncodeTradeRecord');
  }

  if (!args.secrets.every(isExpiry)) {
    throw new Error('ExpectedTradeSecretExpiryDateToEncodeTradeRecord');
  }

  // The offer is kept as its TLV stream bytes
  const offer = callOrThrow({
    error: 'ExpectedValidOfferToEncodeTradeRecord',
    method: () => parseOffer({offer: args.offer}).encoded,
  });

  // A limit is left out when there is no limit
  const limit = (type, max) => !max ? null : {type, value: truncated(max)};

  const records = [
    {type: typeRecordOffer, value: offer},
    {type: typeRecordKeyIndex, value: truncated(args.key_index)},
    {
      type: typeRecordPathIds,
      value: listAsHex({items: args.path_ids}).encoded,
    },
    limit(typeRecordMaxUnpaid, args.max_unpaid_invoices_per_hour),
    limit(typeRecordMaxRequests, args.max_requests_per_hour),
    {type: typeRecordSecrets, value: asSecrets(args.secrets)},
    {type: typeRecordCreatedAt, value: truncated(asSeconds(args.created_at))},
  ];

  const data = encodeTlvStream({records: records.filter(n => !!n)});

  return encodeServiceRecord({
    data: data.encoded,
    key: args.key,
    record_key_index: args.record_key_index,
    salt: args.salt,
    type: tradeSecretServiceType,
    version: tradeRecordVersion,
  });
};
