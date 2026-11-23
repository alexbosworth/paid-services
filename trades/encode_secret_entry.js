const {encodeTlvStream} = require('bolt01');

const {numberAsTruncated} = require('./../service_records');
const {typeEntryExpiresAt} = require('./constants');
const {typeEntrySecret} = require('./constants');

const asSeconds = date => Math.floor(new Date(date).getTime() / 1e3);
const truncated = number => numberAsTruncated({number}).encoded;
const utf8AsHex = text => Buffer.from(text, 'utf8').toString('hex');

/** Encode a secret entry of a trade record: a secret, and when it expires

  {
    [expires_at]: <Secret Expires At ISO 8601 Date String>
    secret: <Trade Secret Text String>
  }

  @returns
  {
    encoded: <Secret Entry TLV Stream Hex String>
  }
*/
module.exports = args => {
  const secret = {type: typeEntrySecret, value: utf8AsHex(args.secret)};

  // Exit early when the secret does not expire
  if (!args.expires_at) {
    return encodeTlvStream({records: [secret]});
  }

  // The expiry is kept in seconds
  const expiry = {
    type: typeEntryExpiresAt,
    value: truncated(asSeconds(args.expires_at)),
  };

  return encodeTlvStream({records: [secret, expiry]});
};
