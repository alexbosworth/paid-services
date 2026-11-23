const {callOrThrow} = require('./../offers');
const {decodeRecords} = require('./../service_records');
const {decodeSafeNumber} = require('./../service_records');
const {hasUnknownEvenRecord} = require('./../offers');
const {knownEntryTypes} = require('./known_record_types');
const {maxTradeSecretBytes} = require('./constants');
const {typeEntryExpiresAt} = require('./constants');
const {typeEntrySecret} = require('./constants');

const byteLength = hex => hex.length / 2;
const decoder = () => new TextDecoder('utf-8', decoding);
const decoding = {fatal: true, ignoreBOM: true};
const error = 'ExpectedSafeNumberInTradeRecord';
const findRecord = (records, type) => records.find(n => n.type === type);
const hexAsUtf8 = hex => decoder().decode(Buffer.from(hex, 'hex'));
const secondsAsDate = n => new Date(n * 1e3).toISOString();

/** Decode a secret entry of a trade record: a secret, and when it expires

  {
    encoded: <Secret Entry TLV Stream Hex String>
  }

  @throws
  <Error>

  @returns
  {
    [expires_at]: <Secret Expires At ISO 8601 Date String>
    secret: <Trade Secret Text String>
  }
*/
module.exports = ({encoded}) => {
  const records = callOrThrow({
    error: 'ExpectedTlvStreamSecretEntryInTradeRecord',
    method: () => decodeRecords({encoded}).records,
  });

  const unknown = hasUnknownEvenRecord({records, known: knownEntryTypes});

  // Unknown even records cannot be ignored
  if (unknown.is_unknown_even) {
    throw new Error('UnexpectedUnknownRequiredRecordInTradeSecretEntry');
  }

  const expiresAt = findRecord(records, typeEntryExpiresAt);
  const secret = findRecord(records, typeEntrySecret);

  // A secret is 1 to 100 bytes
  if (!secret || !secret.value) {
    throw new Error('ExpectedTradeSecretInTradeRecord');
  }

  if (byteLength(secret.value) > maxTradeSecretBytes) {
    throw new Error('ExpectedTradeSecretOfAtMost100BytesInTradeRecord');
  }

  // A secret is UTF-8 text
  const text = callOrThrow({
    error: 'ExpectedUtf8TradeSecretInTradeRecord',
    method: () => hexAsUtf8(secret.value),
  });

  // Exit early when the secret does not expire
  if (!expiresAt) {
    return {expires_at: undefined, secret: text};
  }

  const seconds = decodeSafeNumber({error, encoded: expiresAt.value}).number;

  return {expires_at: secondsAsDate(seconds), secret: text};
};
