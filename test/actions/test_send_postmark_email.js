const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../actions/send_postmark_email');

const {keys} = Object;

// Make arguments for the method, replacing defaults with overrides
const makeArgs = overrides => {
  const args = {
    fetch: () => new Promise(resolve => resolve({status: 200})),
    from: 'from',
    key: 'key',
    subject: 'subject',
    text: 'text',
    to: 'to',
  };

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({fetch: undefined}),
    description: 'A fetch method is required',
    error: [400, 'ExpectedFetchFunctionToSendPostmarkEmail'],
  },
  {
    args: makeArgs({from: undefined}),
    description: 'A from email is required',
    error: [400, 'ExpectedFromEmailToSendPostmarkEmail'],
  },
  {
    args: makeArgs({key: undefined}),
    description: 'A postmark auth key is required',
    error: [400, 'ExpectedPostmarkApiKeyToSendEmail'],
  },
  {
    args: makeArgs({subject: undefined}),
    description: 'An email subject line is required',
    error: [400, 'ExpectedSubjectToSendEmail'],
  },
  {
    args: makeArgs({text: undefined}),
    description: 'An email body is required',
    error: [400, 'ExpectedTextToSendPostmarkEmail'],
  },
  {
    args: makeArgs({to: undefined}),
    description: 'A destination email is required',
    error: [400, 'ExpectedToAddressToSendPostmarkEmail'],
  },
  {
    args: makeArgs({fetch: () => new Promise((n, reject) => reject('err'))}),
    description: 'A postmark email is not sent',
    error: [500, 'UnexpectedErrorPostingEmailToPostmark', {err: 'err'}],
  },
  {
    args: makeArgs({
      fetch: () => new Promise(resolve => resolve({status: 401})),
    }),
    description: 'A postmark email that is refused is not sent',
    error: [503, 'UnexpectedPostmarkStatus', {code: 401}],
  },
  {
    args: makeArgs({}),
    description: 'A postmark email is sent',
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(
        method(args),
        err => {
          deepStrictEqual(err, error, 'Got error');

          return true;
        },
        'Got error'
      );
    } else {
      const res = await method(args);

      deepStrictEqual(res, expected, 'Got expected result');
    }
  });
});
