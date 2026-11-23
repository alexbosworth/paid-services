const {createHmac} = require('node:crypto');

const {secretIdBytes} = require('./constants');
const {secretIdTag} = require('./constants');

const bufferAsHex = buffer => buffer.toString('hex');
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isKey = n => typeof n === 'string' && /^[0-9a-f]{64}$/i.test(n);
const isText = n => typeof n === 'string' && !!n;
const utf8AsBuffer = text => Buffer.from(text, 'utf8');

/** Get the id of a trade secret, which names it in the memos of its invoices

  The id is keyed with the record key, so that a memo does not show a secret
  that could be guessed, like a short code. The same secret has the same id,
  so a secret that is loaded again is known to be sold.

  {
    key: <Record Key Hex String>
    secret: <Trade Secret Text String>
  }

  @throws
  <Error>

  @returns
  {
    id: <Trade Secret Id Hex String>
  }
*/
module.exports = ({key, secret}) => {
  if (!isKey(key)) {
    throw new Error('ExpectedRecordKeyToGetTradeSecretId');
  }

  if (!isText(secret)) {
    throw new Error('ExpectedTradeSecretToGetTradeSecretId');
  }

  const tag = utf8AsBuffer(secretIdTag);

  // The tag keeps ids apart from other uses of the record key
  const message = Buffer.concat([tag, utf8AsBuffer(secret)]);

  const hmac = createHmac('sha256', hexAsBuffer(key)).update(message);

  // The id is the start of the hash, enough to tell secrets apart
  const id = hmac.digest().subarray(Number(), secretIdBytes);

  return {id: bufferAsHex(id)};
};
