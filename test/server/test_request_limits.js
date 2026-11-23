const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../server/request_limits');

const hourMs = 1000 * 60 * 60;
const times = count => [...Array(count).keys()];

// Take places for requests, finishing or leaving active each one
const taken = ({count, finish, limits}) => {
  return times(count).map(() => {
    const place = limits.take();

    if (finish && place.is_taken) {
      limits.release();
    }

    return place.is_taken;
  })
  .filter(n => !!n).length;
};

// Count the requests over a limit that have a place to be refused
const refused = ({count, limits}) => {
  return times(count).filter(() => limits.take().is_refusing).length;
};

const tests = [
  {
    args: {max_per_hour: 1.5},
    description: 'A limit is a whole number',
    error: 'ExpectedMaxRequestsPerHourForRequestLimits',
  },
  {
    args: {},
    description: 'No more than the default are served in an hour',
    expected: {after: 0, first: 60, hour: 60},
    take: {count: 100, finish: true, release: 0},
  },
  {
    args: {max_per_hour: 3},
    description: 'No more than the given limit are served in an hour',
    expected: {after: 0, first: 3, hour: 3},
    take: {count: 100, finish: true, release: 0},
  },
  {
    args: {max_per_hour: 1000},
    description: 'No more than the active limit are served at once',
    expected: {after: 2, first: 10, hour: 0},
    take: {count: 100, finish: false, release: 2},
  },
];

tests.forEach(({args, description, error, expected, take}) => {
  test(description, ({mock}) => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    mock.timers.enable({apis: ['Date'], now: hourMs});

    const limits = method(args);

    const first = taken({limits, count: take.count, finish: take.finish});

    // Later in the same hour, only finished requests leave a place
    mock.timers.tick(hourMs - 1);

    times(take.release).forEach(() => limits.release());

    const after = taken({limits, count: take.count, finish: false});

    // An hour after the first requests, they no longer count
    mock.timers.tick(hourMs);

    const hour = taken({limits, count: take.count, finish: take.finish});

    deepStrictEqual({after, first, hour}, expected, 'Got expected result');
  });
});

test('Only so many requests over a limit are refused at once', () => {
  const limits = method({max_per_hour: 1});

  limits.take();

  const first = refused({limits, count: 100});

  limits.released();

  const after = refused({limits, count: 100});

  deepStrictEqual({after, first}, {after: 1, first: 10}, 'Got refusals');
});
