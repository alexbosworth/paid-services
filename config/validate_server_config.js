const byteLength = str => Buffer.byteLength(str, 'utf8');
const isCount = n => /^[1-9]\d*$/.test(n) && isSafeInteger(Number(n));
const isPublicKey = n => !!n && /^[0-9A-F]{66}$/i.test(n);
const {isSafeInteger} = Number;
const isUrl = n => {try { return !!(new URL(n)); } catch (e) { return !e; }};
const maxProfileByteLength = 400;
const maxRequests = env => env.PAID_SERVICES_MAX_REQUESTS_PER_HOUR;
const nodes = env => (env.PAID_SERVICES_NETWORK_NODES || '').split(',');
const profile = env => env.PAID_SERVICES_PROFILE_FOR_NODE || String();
const links = env => env.PAID_SERVICES_PROFILE_URLS || String();
const split = n => n.split('\n');

/** Check server configuration environment variables

  {
    env: <Environment Variables Object>
  }

  @throws
  <Error>
*/
module.exports = ({env}) => {
  if (!env) {
    throw new Error('ExpectedEnvironmentVariablesToValidateServerConfig');
  }

  if (nodes(env).filter(n => !!n).some(n => !isPublicKey(n))) {
    throw new Error('ExpectedCommaSeparatedListOfNetworkNodes');
  }

  if (byteLength(profile(env) + links(env)) > maxProfileByteLength) {
    throw new Error('ExpectedLessProfileDataForProfileResponse');
  }

  if (!!maxRequests(env) && !isCount(maxRequests(env))) {
    throw new Error('ExpectedMaxRequestsPerHourCountInServerConfig');
  }

  if (split(links(env)).filter(n => !!n).some(n => !isUrl(n))) {
    throw new Error('ExpectedValidProfileLinksInServerConfig');
  }

  return;
};
