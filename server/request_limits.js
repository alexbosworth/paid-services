const {maxActiveRefusals} = require('./constants');
const {maxActiveRequests} = require('./constants');
const {maxRequestsPerHour} = require('./constants');

const hourMs = 1000 * 60 * 60;
const {isSafeInteger} = Number;
const isLimit = n => isSafeInteger(n) && n > 0;
const now = () => Date.now();

/** Limit the paid service requests served at once and in an hour

  {
    [max_per_hour]: <Maximum Requests Served In An Hour Number>
  }

  @throws
  <Error>

  @returns
  {
    refuse: <Take A Place To Answer With A Failure Function> () => {
      is_refusing: <Request Has A Place To Be Answered With A Failure Bool>
    }
    release: <Finish A Request That Took A Place Function> () => {}
    released: <Finish Refusing A Request Function> () => {}
    take: <Take A Place For A Request Function> () => {
      is_refusing: <Request Has A Place To Be Answered With A Failure Bool>
      is_taken: <Request Has A Place To Be Served Bool>
    }
  }
*/
module.exports = args => {
  const max = args.max_per_hour || maxRequestsPerHour;

  if (!isLimit(max)) {
    throw new Error('ExpectedMaxRequestsPerHourForRequestLimits');
  }

  let active = Number();
  let refusing = Number();
  let times = [];

  // A request that finished leaves its place to another
  const release = () => {
    active--;

    return;
  };

  // A request that was answered with a failure leaves its place to another
  const released = () => {
    refusing--;

    return;
  };

  // A request over a limit is answered with a failure when not too many are
  const refuse = () => {
    // Exit early when too many requests are being answered with a failure
    if (refusing >= maxActiveRefusals) {
      return {is_refusing: false, is_taken: false};
    }

    refusing++;

    return {is_refusing: true, is_taken: false};
  };

  const take = () => {
    const hourAgo = now() - hourMs;

    // Requests from over an hour ago no longer count
    times = times.filter(time => time > hourAgo);

    // Exit early when too many requests are being served
    if (active >= maxActiveRequests) {
      return refuse();
    }

    // Exit early when too many requests were served in the last hour
    if (times.length >= max) {
      return refuse();
    }

    active++;

    times.push(now());

    return {is_refusing: false, is_taken: true};
  };

  return {refuse, release, released, take};
};
